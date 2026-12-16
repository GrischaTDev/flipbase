import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import type Stripe from 'npm:stripe@23.2.0';
import { PromotionError } from './partner-management.ts';

export async function checkoutPromotion(
  db: SupabaseClient,
  stripe: Stripe,
  code: string,
  plan: string,
  product: Stripe.Price['product'],
  proxy: Stripe.Price | null,
  bundled: boolean,
) {
  if (!code) return null;
  const invalid = new PromotionError('Dieser Rabattcode ist für die Buchung nicht gültig.');
  if (bundled || !/^[A-Z0-9-]{3,40}$/.test(code)) throw invalid;
  const { data, error } = await db
    .from('billing_promotions')
    .select('stripe_code_id,plan_keys,expires_at')
    .eq('active', true)
    .eq('code', code)
    .maybeSingle();
  if (error) throw error;
  if (
    !data ||
    !data.plan_keys.includes(plan) ||
    (data.expires_at && Date.parse(data.expires_at) <= Date.now())
  )
    throw invalid;
  const promo = await stripe.promotionCodes.retrieve(data.stripe_code_id, {
    expand: ['promotion.coupon.applies_to'],
  });
  const coupon = promo.promotion.coupon;
  if (
    !promo.active ||
    !coupon ||
    typeof coupon === 'string' ||
    !coupon.valid ||
    !coupon.applies_to?.products.includes(typeof product === 'string' ? product : product.id) ||
    (proxy &&
      coupon.applies_to.products.includes(
        typeof proxy.product === 'string' ? proxy.product : proxy.product.id,
      ))
  )
    throw invalid;
  return promo.id;
}
