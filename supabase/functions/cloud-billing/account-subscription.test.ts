import {
  accountCheckout,
  accountPaidPeriod,
  accountPortalSession,
  accountPurchaseOptions,
  accountSalesEnabled,
  accountSubscriptionTeam,
  reconcileAccount,
  subscriptionCheckoutSummary,
  type AccountBooking,
} from './account-subscription.ts';
import { AccountChangeError } from './account-subscription-change.ts';
import { nextBillingDate } from './stripe-client.ts';
import type Stripe from 'npm:stripe@23.2.0';
import { ContractConsentError } from './contract-confirmation.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error('Erwartet ' + expected + ', erhalten ' + actual);
}
Deno.test('Stripe öffnet den Kündigungsdialog nur für das verknüpfte Abo', async () => {
  const setting = 'STRIPE_CLOUD_PORTAL_CONFIGURATION';
  const previous = Deno.env.get(setting);
  Deno.env.set(setting, 'portal-test');
  try {
    let parameters: Stripe.BillingPortal.SessionCreateParams | undefined;
    const stripe = {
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
        sessions: {
          create: async (params: Stripe.BillingPortal.SessionCreateParams) => {
            parameters = params;
            return { url: 'https://billing.stripe.com/p/session/cancel-test' };
          },
        },
      },
    } as unknown as Stripe;
    const returnUrl = 'https://app.example.test/settings/subscription';
    equal(
      await accountPortalSession(stripe, 'cus_test', returnUrl, 'sub_test'),
      'https://billing.stripe.com/p/session/cancel-test',
    );
    equal(parameters?.customer, 'cus_test');
    equal(parameters?.return_url, returnUrl);
    equal(parameters?.flow_data?.type, 'subscription_cancel');
    equal(parameters?.flow_data?.subscription_cancel?.subscription, 'sub_test');
    equal(
      parameters?.flow_data?.after_completion?.redirect?.return_url,
      returnUrl + '?cancellation=returned',
    );
    await accountPortalSession(stripe, 'cus_test', returnUrl);
    equal(parameters?.flow_data, undefined);
  } finally {
    if (previous === undefined) Deno.env.delete(setting);
    else Deno.env.set(setting, previous);
  }
});
function withSalesEnabled(run: (keys: string[]) => void) {
  const keys = [
    'STRIPE_SECRET_KEY',
    'STRIPE_CLOUD_WEBHOOK_SECRET',
    'CLOUD_BILLING_RECONCILE_TOKEN',
    'STRIPE_CLOUD_PORTAL_CONFIGURATION',
  ];
  const previous = keys.map((key) => [key, Deno.env.get(key)] as const);
  try {
    for (const key of keys) Deno.env.set(key, 'test');
    run(keys);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
}

Deno.test('Kontoweiter Checkout braucht die gemeinsame Stripe-Konfiguration', () => {
  const prices = { base: 'price_test', legacyExtra: '' };
  withSalesEnabled((keys) => {
    equal(accountSalesEnabled(prices), true);
    equal(accountSalesEnabled({ ...prices, base: '' }), false);
    for (const key of keys) {
      Deno.env.delete(key);
      equal(accountSalesEnabled(prices), false);
      Deno.env.set(key, 'test');
    }
  });
});

Deno.test('Nach Beta-Ende sind reguläre Preise nur für berechtigte Inhaber buchbar', () => {
  withSalesEnabled(() => {
    const prices = {
      base: 'beta',
      legacyExtra: '',
      standard: 'std',
      pro: 'pro',
      ultra: 'ultra',
      proxy: 'proxy',
    };
    const state = {
      eligible: true,
      betaEligible: false,
      status: null,
      paid: false,
      cancelsAt: null,
      scheduledPlanKey: null,
      pendingChangeId: null,
      capacityBlocked: false,
      seats: 0,
      capacity: 10,
    };
    const offered = accountPurchaseOptions(state, prices);
    equal(offered.canBook, true);
    equal(offered.availablePlans.join(), 'standard,pro,ultra');
    equal(offered.canBuyAdditionalSeats, false);
    equal(accountPurchaseOptions(state, { base: 'beta', legacyExtra: '' }).canBook, false);
    const paid = { ...state, status: 'active', paid: true, seats: 1 };
    equal(accountPurchaseOptions(paid, prices).canBook, false);
    equal(accountPurchaseOptions(paid, prices).canBuyAdditionalSeats, true);
    for (const blocked of [state, paid]) {
      const options = accountPurchaseOptions(
        { ...blocked, eligible: false, betaEligible: true },
        prices,
      );
      equal(options.canBook, false);
      equal(options.availablePlans.length, 0);
      equal(options.canBuyAdditionalSeats, false);
    }
  });
});

Deno.test(
  'Teamdaten stammen allein vom angemeldeten Inhaber und enthalten keine internen Felder',
  async () => {
    const member = {
      id: 'invitation:1',
      name: '',
      email: 'admin@example.invalid',
      role: 'admin',
      invitation: true,
    };
    const db = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        equal(name, 'account_subscription_team');
        equal(args.p_actor, 'owner');
        return { data: { members: [{ ...member, token_hash: 'unrelated-field' }] } };
      },
    } as unknown as SupabaseClient;
    const result = await accountSubscriptionTeam(db, 'owner');
    equal(JSON.stringify(result.members), JSON.stringify([member]));
  },
);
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

const booking = {
  customer_id: 'customer-a',
  checkout_attempt: 'attempt-a',
  attempt_started_at: '2026-01-01T00:00:00Z',
  checkout_session_id: null,
  subscription_id: null,
  subscription_status: 'available',
  paid_until: null,
  revision: 1,
};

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
    const prices = { base: 'base', legacyExtra: 'extra' };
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
        price: { id: prices.legacyExtra },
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
    // Bestehende Verträge behalten ihren Rechnungsbetrag.
    equal(grant()?.paid_until, new Date(end * 1000).toISOString());
    invoice.amount_paid = 2997;
    equal(grant(), null);
    // Neue Verträge verwenden dieselbe Preis-ID für alle Plätze.
    items.pop();
    items[0].quantity = 3;
    invoice.lines.data.pop();
    invoice.lines.data[0].quantity = 3;
    equal(grant()?.paid_until, new Date(end * 1000).toISOString());
    equal(
      accountPaidPeriod(sub, payer, { ...prices, legacyExtra: '' })?.paid_until,
      new Date(end * 1000).toISOString(),
    );
    invoice.amount_paid = 2999;
    equal(grant(), null);
    invoice.amount_paid = 2997;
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
  'Tariftext nennt einmal den gesamten Monatspreis und zählt zusätzliche Konten mit',
  () => {
    equal(
      subscriptionCheckoutSummary('standard', 0),
      'Flipbase Standard · regulär 19,99 € pro Monat für 1 Cloud-Konto mit eigener Proxy-IP und 500 KI-Credits (ohne Übertrag). Start nach Zahlung. Unbefristet, zum Ende jedes Abrechnungsmonats kündbar.',
    );
    const pro = subscriptionCheckoutSummary('pro', 2);
    equal(
      pro.includes(
        '55,97 € pro Monat für 5 Cloud-Konten mit je eigener Proxy-IP und 1500 KI-Credits',
      ),
      true,
    );
    equal(pro.match(/€/g)?.length, 1);
  },
);

Deno.test(
  'Stripe-Checkout ersetzt alte Sitzungen und enthält Gesamtpreis und Rechtstexte',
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
        checkout_session_id: 'cs_legacy',
        subscription_status: 'checkout_pending',
      };
      const session = {
        id: 'cs_test',
        locale: 'de',
        status: 'open',
        url: 'https://checkout.stripe.com/c/test',
        metadata: {
          seat_unit_amount: '999',
          legal_version: '2026-12-12',
          plan_key: 'beta',
          addon_seats: '2',
          attempt: 'new-attempt',
          flipbase_account: row.account_id,
        },
        custom_text: undefined as Stripe.Checkout.SessionCreateParams.CustomText | undefined,
      };
      const legacy = { id: 'cs_legacy', status: 'open', url: 'https://checkout.stripe.com/c/old' };
      let created = 0;
      let expired = 0;
      let verified = 0;
      let blocked = false;
      const db = {
        rpc: async (
          name: string,
          args: { p_actor: string; p_seats: number; p_plan_key: string },
        ) => {
          if (blocked) {
            equal(name, 'account_subscription_checkout_claim');
            equal(args.p_actor, row.account_id);
            equal(args.p_plan_key, 'standard');
            return { error: { code: 'P0001', message: 'team_limit_reached' } };
          }
          equal(name, 'account_beta_checkout_claim');
          equal(args.p_actor, row.account_id);
          equal(args.p_seats, 3);
          if (row.subscription_status === 'available') {
            row.checkout_attempt = created ? 'changed-attempt' : 'new-attempt';
            row.checkout_session_id = null;
            row.subscription_status = 'checkout_pending';
          }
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
            unit_amount: id === 'base' ? 999 : id === 'standard' ? 1999 : null,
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
            retrieve: async (id: string) => (id === legacy.id ? legacy : session),
            expire: async (id: string) => {
              equal(id, expired ? session.id : legacy.id);
              expired++;
              return { ...legacy, status: 'expired' };
            },
            create: async (
              params: Stripe.Checkout.SessionCreateParams,
              options: Stripe.RequestOptions,
            ) => {
              created++;
              equal(params.mode, 'subscription');
              equal(params.locale, 'de');
              equal(params.client_reference_id, row.account_id);
              equal(params.subscription_data?.metadata?.flipbase_account, row.account_id);
              equal(params.line_items?.length, 1);
              equal(params.line_items?.[0].price, 'base');
              equal(params.line_items?.[0].quantity, 3);
              equal(params.metadata?.seat_unit_amount, session.metadata.seat_unit_amount);
              equal(params.metadata?.legal_version, session.metadata.legal_version);
              equal(
                params.subscription_data?.metadata?.legal_version,
                session.metadata.legal_version,
              );
              const submit = params.custom_text?.submit;
              const notice = submit ? submit.message : '';
              for (const url of [
                'https://flipbase.de/agb/',
                'https://flipbase.de/datenschutz/',
                'https://app.example.test/widerrufen',
                'https://app.example.test/kuendigen',
              ]) {
                equal(notice.includes(`(${url})`), true);
              }
              equal(notice.match(/\]\(/g)?.length, 4);
              equal(
                notice.includes('Mit deiner Bestellung akzeptierst du die [AGB von Flipbase]'),
                true,
              );
              equal(notice.includes('[Datenschutz & Impressum]'), true);
              equal(notice.includes('[Vertrag widerrufen]'), true);
              equal(notice.includes('[Verträge hier kündigen]'), true);
              session.custom_text = params.custom_text;
              equal(notice.includes('29,97 € pro Monat'), true);
              equal(options.idempotencyKey, 'flipbase-account-checkout-' + row.checkout_attempt);
              equal(
                params.success_url,
                'https://app.example.test/settings/subscription?checkout=success',
              );
              return created === 1
                ? session
                : { ...session, id: 'cs_changed', url: session.url + '-changed' };
            },
          },
        },
      } as unknown as Stripe;
      const start = (changed = false) =>
        accountCheckout(
          stripe,
          db,
          row.account_id,
          3,
          { base: 'base', legacyExtra: '' },
          'https://app.example.test',
          async (reference, terms, mode) => {
            equal(reference, 'subscription:' + row.checkout_attempt);
            equal(terms.includes('29,97 € pro Monat'), true);
            if (mode === 'verify') {
              verified++;
              if (changed) throw new ContractConsentError('E-Mail-Adresse geändert');
            }
          },
        );
      equal(await start(), session.url);
      equal(await start(), session.url);
      equal(created, 1);
      equal(expired, 1);
      equal(verified, 1);
      equal(await start(true), session.url + '-changed');
      equal(created, 2);
      equal(expired, 2);
      equal(verified, 2);
      // Auch mit identischem Text darf eine automatisch lokalisierte Sitzung nicht zurückkehren.
      session.locale = 'auto';
      session.metadata.attempt = row.checkout_attempt;
      await start();
      equal(created, 3);
      equal(expired, 3);
      equal(verified, 2);
      // Ein Erstkauf darf keine Teammitglieder entfernen und keinen anderen Checkout verwerfen.
      blocked = true;
      const failure = await accountCheckout(
        stripe,
        db,
        row.account_id,
        'standard',
        { base: 'base', legacyExtra: '', standard: 'standard' },
        'https://app.example.test',
        async () => {
          throw new Error('Unzulässige Vertragsanlage');
        },
      ).catch((error: unknown) => error);
      equal(failure instanceof AccountChangeError && failure.message.includes('Teamplätze'), true);
      equal(created, 3);
      equal(expired, 3);
    } finally {
      if (previous === undefined) Deno.env.delete(setting);
      else Deno.env.set(setting, previous);
    }
  },
);
