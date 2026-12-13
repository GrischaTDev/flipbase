import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { creditCheckout, creditStatus, reconcileCreditPayment } from './credit-purchase.ts';

const account = '62400000-0000-4000-8000-000000000001';
const attempt = '62400000-0000-4000-8000-000000000002';
const checkoutId = 'cs_test_creditpurchase';
const priceId = 'price_demo500';
const paymentIntent = 'pi_demopurchase';
async function recordCredits(reference: string, terms: string) {
  assert(reference === `credit:${account}:${attempt}:500`, 'Eindeutiger Vertragsbezug');
  assert(terms.includes('Einmalzahlung 9,90 €'), 'Gespeicherter Einmalpreis');
}

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const creditSettings = [
  'STRIPE_SECRET_KEY',
  'STRIPE_CLOUD_WEBHOOK_SECRET',
  'STRIPE_CREDIT_500_PRICE_ID',
  'STRIPE_CREDIT_1200_PRICE_ID',
  'STRIPE_CREDIT_3000_PRICE_ID',
  'LISTING_AI_MONTHLY_CREDITS',
] as const;

async function withCreditSettings(
  values: Partial<Record<(typeof creditSettings)[number], string>>,
  run: () => Promise<void>,
) {
  const before = creditSettings.map((name) => [name, Deno.env.get(name)] as const);
  for (const name of creditSettings) {
    const value = values[name];
    if (value === undefined) Deno.env.delete(name);
    else Deno.env.set(name, value);
  }
  try {
    await run();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

function creditDatabase(operator: boolean) {
  return {
    from(table: string) {
      assert(
        ['platform_operators', 'cloud_beta_subscriptions'].includes(table),
        'Unerwartete Tabelle',
      );
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => ({
              data: table === 'platform_operators' && operator ? { user_id: account } : null,
              error: null,
            }),
          }),
        }),
      };
    },
    rpc(name: string) {
      if (name === 'account_beta_credit_balance')
        return { data: { credits: 250, planUsed: 90, personalUsed: 100 }, error: null };
      assert(name === 'listing_ai_purchased_credit_balance', 'Unerwartete Guthabenabfrage');
      return { data: 42, error: null };
    },
  } as unknown as SupabaseClient;
}

function creditCheckoutStripe() {
  return {
    prices: {
      retrieve(id: string) {
        assert(id === priceId, 'Nur der konfigurierte Preis darf abgerechnet werden');
        return {
          id,
          active: true,
          type: 'one_time',
          currency: 'eur',
          unit_amount: 990,
          billing_scheme: 'per_unit',
          tax_behavior: 'inclusive',
        };
      },
    },
    checkout: {
      sessions: { create: () => ({ url: 'https://checkout.stripe.com/c/test' }) },
    },
  } as unknown as Stripe;
}

Deno.test(
  'Live-Admins sehen alle Credit-Pakete und den Sperrgrund ohne einen Kauf auszulösen',
  async () => {
    await withCreditSettings(
      {
        STRIPE_SECRET_KEY: 'sk_live_local',
        STRIPE_CLOUD_WEBHOOK_SECRET: 'whsec_local',
        STRIPE_CREDIT_500_PRICE_ID: priceId,
        STRIPE_CREDIT_1200_PRICE_ID: 'price_demo1200',
        STRIPE_CREDIT_3000_PRICE_ID: 'price_demo3000',
      },
      async () => {
        const db = creditDatabase(true);
        const status = await creditStatus(db, account, null);
        assert(
          'purchaseBlockedReason' in status && status.purchaseBlockedReason === 'admin_live',
          'Die Adminsperre muss ausdrücklich erkennbar sein',
        );
        assert(status.packs.length === 3, 'Alle Pakete bleiben sichtbar');
        assert(
          status.packs.every((pack) => 'available' in pack && pack.available === false),
          'Kein Live-Paket ist für Betreiber kaufbar',
        );
        assert(
          status.planAvailable === 160 && status.purchasedAvailable === 42,
          'Die Kaufsperre verändert das vorhandene Guthaben nicht',
        );
        assert(
          (await creditCheckout(
            {} as Stripe,
            db,
            account,
            undefined,
            500,
            attempt,
            'https://app.flipbase.test',
            recordCredits,
          )) === null,
          'Auch ein direkter Checkout darf die Adminsperre nicht umgehen',
        );
      },
    );
  },
);

Deno.test('Betreiber können konfigurierte Credit-Pakete im Stripe-Testmodus buchen', async () => {
  await withCreditSettings(
    {
      STRIPE_SECRET_KEY: 'sk_test_local',
      STRIPE_CLOUD_WEBHOOK_SECRET: 'whsec_local',
      STRIPE_CREDIT_500_PRICE_ID: priceId,
    },
    async () => {
      const db = creditDatabase(true);
      const status = await creditStatus(db, account, null);
      assert(
        'purchaseBlockedReason' in status && status.purchaseBlockedReason === null,
        'Der Testmodus darf Betreiber nicht sperren',
      );
      const pack = status.packs.find((candidate) => candidate.credits === 500);
      assert(pack && 'available' in pack && pack.available === true, 'Testpaket ist kaufbar');
      assert(
        await creditCheckout(
          creditCheckoutStripe(),
          db,
          account,
          undefined,
          500,
          attempt,
          'https://app.flipbase.test',
          recordCredits,
        ),
        'Testcheckout muss erreichbar sein',
      );
    },
  );
});

Deno.test(
  'Fehlende Zahlungskonfiguration lässt den Credit-Katalog sichtbar und sperrt den Kauf',
  async () => {
    for (const values of [
      { STRIPE_CLOUD_WEBHOOK_SECRET: 'whsec_local', STRIPE_CREDIT_500_PRICE_ID: priceId },
      { STRIPE_SECRET_KEY: 'sk_test_local', STRIPE_CREDIT_500_PRICE_ID: priceId },
      { STRIPE_SECRET_KEY: 'sk_test_local', STRIPE_CLOUD_WEBHOOK_SECRET: 'whsec_local' },
    ]) {
      await withCreditSettings(values, async () => {
        const db = creditDatabase(false);
        const status = await creditStatus(db, account, null);
        assert(
          'purchaseBlockedReason' in status && status.purchaseBlockedReason === 'unavailable',
          'Fehlende Konfiguration erhält einen eigenen Sperrgrund',
        );
        assert(
          JSON.stringify(status.packs.map(({ credits, cents }) => ({ credits, cents }))) ===
            JSON.stringify([
              { credits: 500, cents: 990 },
              { credits: 1200, cents: 1990 },
              { credits: 3000, cents: 3990 },
            ]),
          'Mengen und Einmalpreise bleiben ohne Kasse sichtbar',
        );
        assert(
          status.packs.every((pack) => 'available' in pack && pack.available === false),
          'Unkonfigurierte Pakete sind nicht kaufbar',
        );
        assert(
          (await creditCheckout(
            {} as Stripe,
            db,
            account,
            undefined,
            500,
            attempt,
            'https://app.flipbase.test',
            recordCredits,
          )) === null,
          'Ohne Zahlungskonfiguration darf keine Stripe-Sitzung entstehen',
        );
      });
    }
  },
);

Deno.test(
  'Teilweise konfigurierte Credit-Pakete zeigen pro Paket die tatsächliche Verfügbarkeit',
  async () => {
    await withCreditSettings(
      {
        STRIPE_SECRET_KEY: 'sk_live_local',
        STRIPE_CLOUD_WEBHOOK_SECRET: 'whsec_local',
        STRIPE_CREDIT_500_PRICE_ID: priceId,
        STRIPE_CREDIT_1200_PRICE_ID: 'invalid-price',
      },
      async () => {
        const db = creditDatabase(false);
        const status = await creditStatus(db, account, null);
        assert(
          'purchaseBlockedReason' in status && status.purchaseBlockedReason === null,
          'Ein buchbares Paket hält den Kauf erreichbar',
        );
        assert(status.packs.length === 3, 'Auch unkonfigurierte Pakete bleiben sichtbar');
        assert(
          status.packs.every(
            (pack) => 'available' in pack && pack.available === (pack.credits === 500),
          ),
          'Nur das Paket mit gültiger Preis-ID ist kaufbar',
        );
        assert(
          status.packs.every((pack) => !('priceId' in pack) && !('priceSetting' in pack)),
          'Interne Preiskonfiguration wird nicht an den Browser ausgegeben',
        );
        assert(
          (await creditCheckout(
            {} as Stripe,
            db,
            account,
            undefined,
            1200,
            attempt,
            'https://app.flipbase.test',
            recordCredits,
          )) === null,
          'Eine ungültige Preis-ID darf nicht abgerechnet werden',
        );
        assert(
          await creditCheckout(
            creditCheckoutStripe(),
            db,
            account,
            undefined,
            500,
            attempt,
            'https://app.flipbase.test',
            recordCredits,
          ),
          'Das gültige Paket bleibt kaufbar',
        );
      },
    );
  },
);

Deno.test('Stripe-Checkout berechnet genau ein serverseitig bestimmtes Credit-Paket', async () => {
  const settings = {
    STRIPE_SECRET_KEY: 'sk_test_local',
    STRIPE_CLOUD_WEBHOOK_SECRET: 'whsec_local',
    STRIPE_CREDIT_500_PRICE_ID: priceId,
  };
  const before = Object.keys(settings).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
  try {
    let checkout: Stripe.Checkout.SessionCreateParams | null = null;
    let key: string | undefined;
    const stripe = {
      prices: {
        retrieve(id: string) {
          assert(id === priceId, 'Der Browser darf keinen Stripe-Preis bestimmen');
          return {
            id,
            active: true,
            type: 'one_time',
            currency: 'eur',
            unit_amount: 990,
            billing_scheme: 'per_unit',
            tax_behavior: 'inclusive',
          };
        },
      },
      checkout: {
        sessions: {
          create(params: Stripe.Checkout.SessionCreateParams, options: Stripe.RequestOptions) {
            checkout = params;
            key = options.idempotencyKey;
            return { url: 'https://checkout.stripe.com/c/test' };
          },
        },
      },
    } as unknown as Stripe;
    const db = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: () => ({ data: null, error: null }) }) }),
      }),
    } as unknown as SupabaseClient;
    const app = 'https://app.flipbase.test';
    assert(
      (await creditCheckout(stripe, db, account, undefined, 999, attempt, app, recordCredits)) ===
        null,
      'Unbekanntes Paket',
    );
    assert(
      await creditCheckout(stripe, db, account, undefined, 500, attempt, app, recordCredits),
      'Checkout-URL erwartet',
    );
    const actual = checkout as Stripe.Checkout.SessionCreateParams | null;
    assert(actual?.mode === 'payment', 'Der Kauf ist eine Einmalzahlung');
    assert(actual.locale === 'de', 'Deutsche Stripe-Kasse für Einmalzahlungen');
    const notice = actual.custom_text?.submit;
    assert(
      notice &&
        notice.message.includes('Einmalzahlung 9,90 €') &&
        notice.message.includes(app + '/widerrufen') &&
        !notice.message.includes('/kuendigen') &&
        notice.message.includes('[Datenschutz & Impressum]') &&
        notice.message.match(/\]\(/g)?.length === 3,
      'Einmalpreis und Widerruf in Stripe',
    );
    assert(
      actual.metadata?.legal_version === '2026-12-12' && actual.metadata?.attempt === attempt,
      'Nachweis der Vertragsfassung',
    );
    assert(
      actual.line_items?.[0]?.quantity === 1 && actual.line_items[0].price === priceId,
      'Genau ein Paket',
    );
    assert(actual.metadata?.flipbase_account === account, 'Kauf gehört dem angemeldeten Konto');
    assert(
      actual.success_url === app + '/plans/credits?credit_checkout={CHECKOUT_SESSION_ID}' &&
        actual.cancel_url === app + '/plans/credits?credit_cancel=1',
      'Beide Rückwege führen zum Credit-Tab',
    );
    assert(key?.includes(attempt), 'Wiederholung derselben Bestellung ist idempotent');
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test(
  'Nur bezahlte Credit-Checkouts erzeugen einmal Guthaben, auch bei erneutem Webhook',
  async () => {
    let amount = 990;
    const recorded = new Map<string, Record<string, unknown>>();
    const metadata = {
      purpose: 'flipbase_credit_pack',
      flipbase_account: account,
      credit_pack: '500',
      price_id: priceId,
    };
    const stripe = {
      checkout: {
        sessions: {
          retrieve(id: string) {
            assert(id === checkoutId, 'Falscher Checkout');
            return {
              id,
              metadata,
              client_reference_id: account,
              status: 'complete',
              mode: 'payment',
              payment_status: 'paid',
              currency: 'eur',
              amount_total: amount,
              payment_intent: paymentIntent,
              line_items: {
                has_more: false,
                data: [{ quantity: 1, price: { id: priceId }, amount_total: amount }],
              },
            };
          },
        },
      },
    } as unknown as Stripe;
    const db = {
      from(table: string) {
        assert(table === 'listing_ai_credit_purchases', 'Falsche Buchungstabelle');
        return {
          upsert(
            row: Record<string, unknown>,
            options: { onConflict: string; ignoreDuplicates: boolean },
          ) {
            const unique = String(row[options.onConflict]);
            if (!options.ignoreDuplicates || !recorded.has(unique)) recorded.set(unique, row);
            return { error: null };
          },
        };
      },
    } as unknown as SupabaseClient;
    const event = (type: string, payment_status: string) =>
      ({
        type,
        data: { object: { id: checkoutId, metadata, payment_status } },
      }) as unknown as Stripe.Event;

    await reconcileCreditPayment(stripe, db, event('checkout.session.completed', 'unpaid'));
    assert(recorded.size === 0, 'Unbezahlte Sitzung hat kein Guthaben erzeugt');
    await reconcileCreditPayment(
      stripe,
      db,
      event('checkout.session.async_payment_succeeded', 'paid'),
    );
    await reconcileCreditPayment(stripe, db, event('checkout.session.completed', 'paid'));
    const row = recorded.get(checkoutId);
    assert(
      row?.credits === 500 && row.account_id === account && row.amount_cents === 990,
      'Kontogutschrift fehlt',
    );
    amount = 989;
    let rejected = false;
    try {
      await reconcileCreditPayment(stripe, db, event('checkout.session.completed', 'paid'));
    } catch {
      rejected = true;
    }
    assert(rejected, 'Geringerer Zahlungsbetrag muss abgelehnt werden');
  },
);
