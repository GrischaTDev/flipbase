import {
  accountCheckout,
  accountPaidPeriod,
  reconcileAccount,
  type AccountBooking,
} from './account-subscription.ts';
import {
  checkoutEnabled,
  nextBillingDate,
  reconcile,
  type Booking,
} from './stripe-subscription.ts';
import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error('Erwartet ' + expected + ', erhalten ' + actual);
}
Deno.test('Pilotfreigabe gilt genau für die ausgewählten Arbeitsplätze', () => {
  equal(checkoutEnabled('a', undefined), false);
  equal(checkoutEnabled('a', 'ba,b'), false);
  equal(checkoutEnabled('a', 'b, a'), true);
  equal(checkoutEnabled('a', '*'), true);
});
Deno.test(
  'Monatsende folgt nach einem kurzen Februar wieder dem ursprünglichen Buchungstag',
  () => {
    const seconds = (value: string) => Date.parse(value) / 1000;
    const anchor = seconds('2028-01-31T12:15:00Z');
    equal(nextBillingDate(anchor, anchor), Date.parse('2028-02-29T12:15:00Z'));
    equal(
      nextBillingDate(seconds('2028-02-29T12:15:00Z'), anchor),
      Date.parse('2028-03-31T12:15:00Z'),
    );
  },
);

const booking: Booking = {
  workspace_id: 'workspace-a',
  customer_id: 'customer-a',
  checkout_attempt: 'attempt-a',
  attempt_started_at: '2026-01-01T00:00:00Z',
  checkout_session_id: null,
  subscription_id: null,
  subscription_status: 'available',
  paid_until: null,
  revision: 1,
};
function accountFixture() {
  const end = Date.parse('2026-02-01T00:00:00Z') / 1000;
  const item = { id: 'item', price: { id: 'price' }, quantity: 1, current_period_end: end };
  const invoice = {
    status: 'paid',
    currency: 'eur',
    amount_paid: 999,
    lines: {
      data: [
        {
          quantity: 1,
          pricing: { price_details: { price: 'price' } },
          parent: { subscription_item_details: { subscription_item: 'item' } },
          period: { start: Date.parse(booking.attempt_started_at) / 1000, end },
        },
      ],
    },
  };
  const subscription = {
    id: 'subscription',
    customer: booking.customer_id,
    metadata: { workspace_id: booking.workspace_id, attempt: booking.checkout_attempt },
    items: { data: [item] },
    status: 'active',
    latest_invoice: invoice,
  };
  const stripe = { subscriptions: { retrieve: async () => subscription } } as unknown as Stripe;
  const writes: Partial<Booking>[] = [];
  const query = {
    select: () => query,
    eq: () => query,
    update: (value: Partial<Booking>) => {
      writes.push(value);
      return query;
    },
    single: async () => ({ data: { status: 'active', ends_at: null, ended_at: null } }),
    maybeSingle: async () => ({ data: booking }),
  };
  const db = { from: () => query, rpc: async () => ({ data: true }) } as unknown as SupabaseClient;
  const sync = () => reconcile(stripe, db, booking, subscription.id, 'price');
  return { sync, writes, invoice, subscription };
}
Deno.test(
  'Nur die bezahlte Rechnungsposition des gebuchten Abos schaltet die Laufzeit frei',
  async () => {
    const { sync, writes, invoice } = accountFixture();
    invoice.status = 'open';
    await sync();
    equal(writes[0].paid_until, null);
    invoice.status = 'paid';
    invoice.lines.data[0].parent.subscription_item_details.subscription_item = 'other';
    await sync();
    equal(writes[1].paid_until, null);
    invoice.lines.data[0].parent.subscription_item_details.subscription_item = 'item';
    await sync();
    equal(writes[2].paid_until, '2026-02-01T00:00:00.000Z');
  },
);
Deno.test('Fremde Arbeitsplätze und überholte Checkout-Versuche ändern keinen Zugang', async () => {
  const { sync, writes, subscription } = accountFixture();
  subscription.metadata.workspace_id = 'workspace-b';
  await sync();
  subscription.metadata.workspace_id = booking.workspace_id;
  subscription.metadata.attempt = 'old-attempt';
  await sync();
  equal(writes.length, 0);
});

Deno.test(
  'Kontoweite Freischaltung berücksichtigt Zahler, Monatsrechnung, Menge und Zahlungsperiode',
  async () => {
    const payer: AccountBooking = {
      ...booking,
      id: 1,
      seats: 3,
      account_id: 'payer',
      paid_from: null,
    };
    const prices = { base: 'base', extra: 'extra' };
    const start = 1704067200,
      end = 1706745600;
    const items = [
      {
        id: 'si-base',
        quantity: 1,
        price: { id: prices.base },
        current_period_start: start,
        current_period_end: end,
      },
      {
        id: 'si-extra',
        quantity: 2,
        price: { id: prices.extra },
        current_period_start: start,
        current_period_end: end,
      },
    ];
    const invoice = {
      status: 'paid',
      currency: 'eur',
      amount_paid: 2999,
      billing_reason: 'subscription_create',
      lines: {
        has_more: false,
        data: items.map((i) => ({
          pricing: { price_details: { price: i.price.id } },
          quantity: i.quantity,
          parent: { subscription_item_details: { subscription_item: i.id, proration: false } },
          period: { start, end },
        })),
      },
    };
    const actual = {
      id: 'sub',
      status: 'active',
      customer: payer.customer_id,
      metadata: { flipbase_account: payer.account_id, attempt: payer.checkout_attempt },
      items: { has_more: false, data: items },
      latest_invoice: invoice,
      billing_cycle_anchor: start,
    };
    const sub = actual as unknown as Stripe.Subscription;
    const grant = () => accountPaidPeriod(sub, payer, prices);
    equal(grant()?.paid_until, new Date(end * 1000).toISOString());
    invoice.billing_reason = 'subscription_cycle';
    equal(grant()?.paid_from, new Date(start * 1000).toISOString());
    invoice.status = 'open';
    equal(grant(), null);
    invoice.status = 'paid';
    invoice.amount_paid = 999;
    equal(grant(), null);
    invoice.amount_paid = 2999;
    invoice.lines.data[1].quantity = 1;
    equal(grant(), null);
    invoice.lines.data[1].quantity = 2;
    invoice.lines.data[1].parent.subscription_item_details.proration = true;
    equal(grant(), null);
    invoice.lines.data[1].parent.subscription_item_details.proration = false;
    invoice.lines.data[1].period.end--;
    equal(grant(), null);
    invoice.lines.data[1].period.end++;
    const writes: Partial<AccountBooking>[] = [];
    const query = { eq: () => query, select: () => query, single: async () => ({ data: payer }) };
    const db = {
      rpc: async () => ({ data: { access: true } }),
      from: () => ({
        update: (value: Partial<AccountBooking>) => {
          writes.push(value);
          return query;
        },
      }),
    } as unknown as SupabaseClient;
    const stripe = { subscriptions: { retrieve: async () => actual } } as unknown as Stripe;
    actual.metadata.flipbase_account = 'other';
    await reconcileAccount(stripe, db, payer, sub.id, prices);
    equal(writes.length, 0);
    actual.metadata.flipbase_account = payer.account_id;
    await reconcileAccount(stripe, db, payer, sub.id, prices);
    equal(writes[0].paid_until, grant()?.paid_until);
    await reconcileAccount(stripe, db, { ...payer, ...writes[0] }, sub.id, prices);
    equal(writes[1].paid_from, undefined);
    await reconcileAccount(
      stripe,
      db,
      { ...payer, paid_until: '2030-01-01T00:00:00Z' },
      sub.id,
      prices,
    );
    equal(writes[2].paid_until, undefined);
  },
);

Deno.test(
  'Stripe-Checkout enthält Grundpreis und genau die zusätzlich gewählten Plätze',
  async () => {
    const setting = 'STRIPE_CLOUD_PORTAL_CONFIGURATION';
    const previous = Deno.env.get(setting);
    Deno.env.set(setting, 'portal-test');
    try {
      const row: AccountBooking = {
        ...booking,
        id: 1,
        seats: 3,
        account_id: 'payer',
        paid_from: null,
        attempt_started_at: new Date().toISOString(),
      };
      const session = { id: 'cs_test', status: 'open', url: 'https://checkout.stripe.com/c/test' };
      let created = 0;
      const db = {
        rpc: async (name: string, args: { p_actor: string; p_seats: number }) => {
          equal(name, 'account_beta_checkout_claim');
          equal(args.p_actor, row.account_id);
          equal(args.p_seats, 3);
          return { data: row };
        },
        from: () => ({
          update: (changes: Partial<AccountBooking>) => {
            Object.assign(row, changes);
            return query;
          },
        }),
      } as unknown as SupabaseClient;
      const query = { eq: () => query, select: () => query, single: async () => ({ data: row }) };
      const stripe = {
        prices: {
          retrieve: async (id: string) => ({
            id,
            active: true,
            currency: 'eur',
            unit_amount: id === 'base' ? 999 : 1000,
            recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
            billing_scheme: 'per_unit',
            tax_behavior: 'inclusive',
          }),
        },
        billingPortal: {
          configurations: {
            retrieve: async () => ({
              id: 'portal-test',
              active: true,
              features: {
                subscription_cancel: { enabled: true, mode: 'at_period_end' },
                subscription_update: { enabled: false },
              },
            }),
          },
        },
        checkout: {
          sessions: {
            list: async () => ({ data: [] }),
            retrieve: async () => session,
            create: async (
              params: Stripe.Checkout.SessionCreateParams,
              options: Stripe.RequestOptions,
            ) => {
              created++;
              equal(params.mode, 'subscription');
              equal(params.client_reference_id, row.account_id);
              equal(params.subscription_data?.metadata?.flipbase_account, row.account_id);
              equal(params.line_items?.length, 2);
              equal(params.line_items?.[0].price, 'base');
              equal(params.line_items?.[0].quantity, 1);
              equal(params.line_items?.[1].price, 'extra');
              equal(params.line_items?.[1].quantity, 2);
              equal(options.idempotencyKey, 'flipbase-account-checkout-' + row.checkout_attempt);
              equal(
                params.success_url,
                'https://app.example.test/settings/subscription?checkout=success',
              );
              return session;
            },
          },
        },
      } as unknown as Stripe;
      const start = () =>
        accountCheckout(
          stripe,
          db,
          row.account_id,
          3,
          { base: 'base', extra: 'extra' },
          'https://app.example.test',
        );
      equal(await start(), session.url);
      equal(await start(), session.url);
      equal(created, 1);
    } finally {
      if (previous === undefined) Deno.env.delete(setting);
      else Deno.env.set(setting, previous);
    }
  },
);
