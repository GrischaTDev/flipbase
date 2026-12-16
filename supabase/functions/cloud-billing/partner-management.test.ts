import { strict as assert } from 'node:assert';
import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { promotionInput, planProducts, managePartners } from './partner-management.ts';
import { checkoutPromotion } from './checkout-promotion.ts';
import { receiptDetails } from './partner-receipts.ts';
const prices = { base: '', standard: 'standard', proxy: 'proxy', legacyExtra: '' };
const body = {
  plans: ['standard'],
  code: 'START10',
  percent: 10,
  cents: null,
  months: 1,
  limit: null,
  expires: null,
  newOnly: true,
};
Deno.test(
  'Rabatte sind an verfügbare Tarife gebunden und lassen einen positiven Preis übrig',
  () => {
    assert.equal(promotionInput(body, prices).percent_off, 10);
    for (const invalid of [
      { percent: 0 },
      { percent: 100 },
      { percent: 1.5 },
      { plans: ['proxy'] },
      { plans: ['beta'] },
      { cents: 100 },
      { percent: null, cents: 1999 },
      { limit: -1 },
      { months: -2 },
      { expires: '2020-01-01' },
    ])
      assert.throws(() => promotionInput({ ...body, ...invalid }, prices));
  },
);
Deno.test('Partneraktionen prüfen die Betreiberrolle vor jedem Stripe-Aufruf', async () => {
  const db = {
    from: (table: string) => {
      assert.equal(table, 'platform_operators');
      return { select: () => ({ eq: () => ({ maybeSingle: () => ({ data: null }) }) }) };
    },
  } as unknown as SupabaseClient;
  assert.equal(
    await managePartners(
      db,
      () => {
        throw new Error('Stripe aufgerufen');
      },
      'user',
      { operation: 'create' },
      prices,
    ),
    null,
  );
});
Deno.test(
  'Rabatt gilt nur für den Tarif, auch beim gemeinsamen Kauf mit zusätzlichen Plätzen',
  async () => {
    const stripe = {
      promotionCodes: {
        retrieve: () => ({
          id: 'promo_1',
          active: true,
          promotion: { coupon: { valid: true, applies_to: { products: ['main'] } } },
        }),
      },
    } as unknown as Stripe;
    const db = {
      from: () => ({
        select: () => ({
          eq() {
            return this;
          },
          maybeSingle: () => ({ data: { stripe_code_id: 'promo_1', plan_keys: ['standard'] } }),
        }),
      }),
    } as unknown as SupabaseClient;
    const check = (product: string, bundled = false) =>
      checkoutPromotion(
        db,
        stripe,
        'START10',
        'standard',
        'main',
        { product } as Stripe.Price,
        bundled,
      );
    assert.equal(await check('extra'), 'promo_1');
    await assert.rejects(check('main'));
    await assert.rejects(check('extra', true));
    assert.equal(await checkoutPromotion(db, stripe, '', 'standard', 'main', null, false), null);
  },
);
Deno.test(
  'Ein gemeinsames Produkt für Tarif und Zusatzkonto verhindert die Codeanlage',
  async () => {
    const stripe = {
      prices: {
        retrieve: () => ({
          product: 'shared',
          active: true,
          currency: 'eur',
          unit_amount: 1999,
          recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
          billing_scheme: 'per_unit',
          tax_behavior: 'inclusive',
        }),
      },
    } as unknown as Stripe;
    await assert.rejects(planProducts(stripe, prices, ['standard']), /eigene Stripe-Produkte/);
  },
);
Deno.test('Nur bezahlte Tarifrechnungen übernehmen den tatsächlich eingelösten Code', () => {
  const invoice = {
    id: 'in_1',
    status: 'paid',
    currency: 'eur',
    amount_remaining: 0,
    amount_due: 1799,
    amount_paid: 1799,
    billing_reason: 'subscription_create',
    status_transitions: { paid_at: 1000 },
    discounts: [{ promotion_code: 'promo_1' }],
    total_discount_amounts: [{ amount: 200 }],
  } as unknown as Stripe.Invoice;
  assert.equal(receiptDetails(invoice)?.stripe_code_id, 'promo_1');
  assert.equal(receiptDetails(invoice)?.discount_cents, 200);
  assert.equal(receiptDetails({ ...invoice, amount_remaining: 1 }), null);
  assert.equal(receiptDetails({ ...invoice, billing_reason: 'subscription_update' }), null);
});
