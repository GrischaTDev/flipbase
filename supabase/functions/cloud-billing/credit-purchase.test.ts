import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { creditCheckout, reconcileCreditPayment } from './credit-purchase.ts';

const account = '62400000-0000-4000-8000-000000000001';
const attempt = '62400000-0000-4000-8000-000000000002';
const checkoutId = 'cs_test_creditpurchase';
const priceId = 'price_demo500';
const paymentIntent = 'pi_demopurchase';

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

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
      (await creditCheckout(stripe, db, account, undefined, 999, attempt, app)) === null,
      'Unbekanntes Paket',
    );
    assert(
      await creditCheckout(stripe, db, account, undefined, 500, attempt, app),
      'Checkout-URL erwartet',
    );
    const actual = checkout as Stripe.Checkout.SessionCreateParams | null;
    assert(actual?.mode === 'payment', 'Der Kauf ist eine Einmalzahlung');
    assert(
      actual.line_items?.[0]?.quantity === 1 && actual.line_items[0].price === priceId,
      'Genau ein Paket',
    );
    assert(actual.metadata?.flipbase_account === account, 'Kauf gehört dem angemeldeten Konto');
    assert(
      actual.success_url?.endsWith('?credit_checkout={CHECKOUT_SESSION_ID}'),
      'Rückweg zum Credit-Konto',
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
