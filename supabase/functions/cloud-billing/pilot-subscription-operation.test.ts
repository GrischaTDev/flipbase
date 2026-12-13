import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { checkout, reconcile, type Booking } from './stripe-subscription.ts';
import { ContractConsentError } from './contract-confirmation.ts';

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`Erwartet ${JSON.stringify(expected)}, erhalten ${JSON.stringify(actual)}`);
}

function fixture() {
  const row: Booking = {
    workspace_id: 'workspace',
    account_id: null,
    checkout_attempt: 'attempt',
    attempt_started_at: '2026-12-01T00:00:00.000Z',
    checkout_session_id: null,
    customer_id: 'cus_pilot',
    subscription_id: 'sub_pilot',
    subscription_status: 'active',
    paid_until: '2027-01-01T00:00:00.000Z',
    revision: 1,
    pilot_operation_id: null,
    pilot_operation_details: null,
  };
  const sub = {
    id: 'sub_pilot',
    start_date: 1796083200,
    status: 'active',
    canceled_at: null as number | null,
    cancel_at: null,
    cancel_at_period_end: false,
    customer: row.customer_id,
    metadata: { workspace_id: row.workspace_id, attempt: row.checkout_attempt },
    items: {
      data: [{ id: 'item', price: { id: 'price' }, quantity: 1, current_period_end: 1798761600 }],
    },
    latest_invoice: {
      id: 'invoice',
      status: 'paid',
      currency: 'eur',
      amount_paid: 999,
      lines: {
        data: [
          {
            pricing: { price_details: { price: 'price' } },
            quantity: 1,
            parent: { subscription_item_details: { subscription_item: 'item' } },
            period: { start: 1796083200, end: 1798761600 },
          },
        ],
      },
    },
  };
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      equal(name, 'account_subscription_pilot_mutation_release');
      equal(args.p_operation_id, row.pilot_operation_id);
      row.pilot_operation_id = null;
      row.pilot_operation_details = null;
      return {};
    },
    from: () => {
      let updates: Partial<Booking> | null = null;
      const query = {
        select: () => query,
        eq: () => query,
        update: (value: Partial<Booking>) => {
          updates = value;
          return query;
        },
        maybeSingle: async () => {
          if (row.account_id) return { data: null };
          if (updates) Object.assign(row, updates);
          return { data: structuredClone(row) };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  const refunds: string[] = [];
  let session: Stripe.Checkout.SessionCreateParams | null = null;
  const expired: string[] = [];
  const stripe = {
    prices: {
      retrieve: async () => ({
        active: true,
        currency: 'eur',
        unit_amount: 999,
        recurring: { interval: 'month', interval_count: 1 },
        tax_behavior: 'inclusive',
      }),
    },
    checkout: {
      sessions: {
        list: async () => ({ data: [] }),
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          equal(params.locale, 'de');
          equal(params.mode, 'subscription');
          equal(
            params.custom_text?.submit && params.custom_text.submit.message.includes('/kuendigen'),
            true,
          );
          session = params;
          return { id: 'new_session', url: 'https://checkout.stripe.test/session' };
        },
        retrieve: async (id: string) => ({
          ...session,
          id,
          status: 'open',
          url: 'https://checkout.stripe.test/open',
        }),
        expire: async (id: string) => {
          expired.push(id);
          return { status: 'expired' };
        },
      },
    },
    subscriptions: { retrieve: async () => structuredClone(sub) },
    invoices: { retrieve: async () => sub.latest_invoice },
    invoicePayments: { list: async () => ({ data: [{ payment: { payment_intent: 'payment' } }] }) },
    refunds: {
      list: async () => ({ data: [] }),
      create: async (_params: unknown, options: Stripe.RequestOptions) => {
        refunds.push(options.idempotencyKey!);
        if (refunds.length === 1) throw new Error('Stripe-Antwort verloren');
      },
    },
  } as unknown as Stripe;
  return {
    row,
    sub,
    refunds,
    expired,
    rebook: (changedOwner = false) =>
      checkout(
        stripe,
        db,
        structuredClone(row),
        'https://app.example.test',
        'price',
        async (reference, terms, mode) => {
          equal(reference, 'subscription:' + row.checkout_attempt);
          equal(terms.includes('9,99 € pro Monat'), true);
          if (mode === 'verify' && changedOwner) throw new ContractConsentError('Inhaber geändert');
        },
      ),
    run: (snapshot = structuredClone(row)) => reconcile(stripe, db, snapshot, sub.id, 'price'),
  };
}

Deno.test('Bezahlter Pilot bleibt ohne Abfrage der Testlaufzeit aktiv', async () => {
  const f = fixture();
  f.row.paid_until = null;
  await f.run();
  equal(f.row.subscription_status, 'active');
  equal(f.row.paid_until, '2027-01-01T00:00:00.000Z');
  equal(f.row.first_paid_at, '2026-12-01T00:00:00.000Z');
  equal(f.refunds.length, 0);
});

Deno.test(
  'Inhaberwechsel verwirft den offenen Pilot-Checkout und reserviert einen neuen Nachweis',
  async () => {
    const f = fixture();
    f.row.subscription_status = 'canceled';
    await f.rebook();
    const attempt = f.row.checkout_attempt;
    equal(await f.rebook(), 'https://checkout.stripe.test/open');
    equal(f.expired, []);
    equal(await f.rebook(true), 'https://checkout.stripe.test/session');
    equal(f.expired, ['new_session']);
    equal(f.row.checkout_attempt === attempt, false);
  },
);

Deno.test('Eine neue Pilotkasse erhält die Zahlungshistorie des alten Vertrags', async () => {
  const f = fixture();
  f.row.subscription_status = 'canceled';
  f.sub.status = 'canceled';
  await f.rebook();
  equal(f.row.first_paid_at, '2026-12-01T00:00:00.000Z');
  equal(f.row.paid_until, null);
  equal(f.row.subscription_id, null);
});

Deno.test(
  'Ein übernommener Pilot wird durch einen veralteten Abgleich nicht verändert',
  async () => {
    const f = fixture();
    const previous = structuredClone(f.row);
    f.row.account_id = 'account';
    await f.run(previous);
    equal(f.row.revision, 1);
  },
);

Deno.test(
  'Offene automatische Pilotkündigungen werden nur mit dem Stripe-Stand abgeglichen',
  async () => {
    for (const kind of ['cancel', 'cancel_at_period_end'] as const) {
      for (const scheduled of [false, true]) {
        const f = fixture();
        f.row.pilot_operation_id = 'old';
        f.row.pilot_operation_details = { kind, subscriptionId: f.sub.id };
        f.sub.cancel_at_period_end = scheduled;
        await f.run();
        equal(f.row.subscription_status, 'active');
        equal(f.row.pilot_operation_id, null);
        equal(f.row.pilot_operation_details, null);
        equal(f.row.cancels_at, scheduled ? f.row.paid_until : null);
        equal(f.refunds.length, 0);
      }
    }
  },
);

Deno.test(
  'Eine ausstehende Erstattung für einen beendeten Pilotvertrag bleibt bis zur Bestätigung reserviert',
  async () => {
    const f = fixture();
    f.sub.status = 'canceled';
    f.sub.canceled_at = 1797000000;
    f.row.pilot_operation_id = 'old';
    f.row.pilot_operation_details = {
      kind: 'cancel',
      subscriptionId: f.sub.id,
      refund: {
        invoiceId: 'invoice',
        period: f.sub.latest_invoice.lines.data[0].period,
        cutoff: null,
      },
    };
    const message = await f.run().then(
      () => '',
      (error: Error) => error.message,
    );
    equal(message, 'Stripe-Antwort verloren');
    equal(f.row.pilot_operation_id, 'old');
    await f.run();
    equal(f.refunds, ['cloud-beta-refund-invoice', 'cloud-beta-refund-invoice']);
    equal(f.row.pilot_operation_id, null);
    equal(f.row.subscription_status, 'canceled');
  },
);
