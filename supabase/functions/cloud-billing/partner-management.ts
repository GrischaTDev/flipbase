import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  accountPlanPrice,
  accountPlans,
  configuredAccountPlans,
  isAccountPlan,
  validAccountPrice,
  type AccountPrices,
} from './account-subscription-plans.ts';

type Input = Record<string, unknown>;
export class PromotionError extends Error {}
function requireValue(condition: unknown, message = 'Prüfe deine Eingaben.'): asserts condition {
  if (!condition) throw new PromotionError(message);
}
const integer = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
export function promotionInput(body: Input, prices: AccountPrices) {
  const { plans, code, percent, cents, months, limit, expires, newOnly } = body;
  requireValue(typeof code === 'string' && /^[A-Z0-9-]{3,40}$/.test(code));
  requireValue(
    Array.isArray(plans) &&
      plans.length > 0 &&
      plans.every((k) => isAccountPlan(k) && accountPlanPrice(prices, k)),
    'Mindestens ein gewählter Tarif ist nicht verfügbar.',
  );
  const selected = plans.filter(isAccountPlan);
  requireValue(
    (integer(percent, 1, 99) && cents === null) ||
      (percent === null &&
        integer(cents, 1, Math.min(...selected.map((k) => accountPlans[k].cents)) - 1)),
    'Der Rabatt muss kleiner als der Tarifpreis sein.',
  );
  requireValue(
    integer(months, 0, 36) &&
      typeof newOnly === 'boolean' &&
      (limit === null || integer(limit, 1, 10000000)),
  );
  requireValue(
    expires === null || (typeof expires === 'string' && Date.parse(expires) > Date.now() + 60000),
    'Das Ablaufdatum muss in der Zukunft liegen.',
  );
  return {
    code,
    plan_keys: selected,
    percent_off: percent,
    cents_off: cents,
    duration_months: months,
    new_only: newOnly,
    redemption_limit: limit,
    expires_at: expires,
  };
}
export async function planProducts(stripe: Stripe, prices: AccountPrices, selected: string[]) {
  const picked = new Set<string>(),
    excluded = new Set<string>();
  const keys = configuredAccountPlans(prices);
  await Promise.all(
    keys.map(async (k) => {
      const p = await stripe.prices.retrieve(accountPlanPrice(prices, k));
      requireValue(
        validAccountPrice(p, accountPlans[k].cents) && typeof p.product === 'string',
        'Tarifpreis konnte nicht geprüft werden.',
      );
      (selected.includes(k) ? picked : excluded).add(p.product);
    }),
  );
  for (const id of new Set([prices.proxy, prices.legacyExtra].filter(Boolean))) {
    const p = await stripe.prices.retrieve(id!);
    excluded.add(typeof p.product === 'string' ? p.product : p.product.id);
  }
  requireValue(
    ![...picked].some((id) => excluded.has(id)),
    'Die gewählten Tarife brauchen eigene Stripe-Produkte, damit der Rabatt nur dort gilt.',
  );
  return [...picked].sort();
}
async function createPromotion(
  db: SupabaseClient,
  stripe: Stripe,
  actor: string,
  body: Input,
  prices: AccountPrices,
) {
  const input = promotionInput(body, prices);
  const products = await planProducts(stripe, prices, input.plan_keys);
  let request = String(body.request);
  requireValue(/^[0-9a-f-]{36}$/i.test(request));
  const partner = body.partner;
  let partnerId = body.partnerId;
  if (partner && typeof partner === 'object') {
    const { name, handle, reward, recurring, days } = partner as Input;
    requireValue(
      typeof name === 'string' &&
        name.trim() &&
        name.length <= 80 &&
        typeof handle === 'string' &&
        /^[a-z0-9._-]{1,50}$/.test(handle) &&
        integer(reward, 1, 1000000) &&
        integer(days, 0, 365) &&
        typeof recurring === 'boolean',
    );
    const { error } = await db.from('referral_partners').upsert(
      {
        name: name.trim(),
        handle,
        reward_cents: reward,
        hold_days: days,
        recurring,
        created_by: actor,
      },
      { onConflict: 'handle', ignoreDuplicates: true },
    );
    if (error) throw error;
    const { data: row, error: readError } = await db
      .from('referral_partners')
      .select('*')
      .eq('handle', handle)
      .single();
    if (readError) throw readError;
    requireValue(
      row.name === name.trim() &&
        row.reward_cents === reward &&
        row.hold_days === days &&
        row.recurring === recurring,
      'Dieses Profil gehört bereits zu einem Partner. Wähle den vorhandenen Partner.',
    );
    partnerId = row.id;
  }
  requireValue(partnerId === null || integer(partnerId, 1, Number.MAX_SAFE_INTEGER));
  const intent = { ...input, request_id: request, partner_id: partnerId, created_by: actor };
  const { error } = await db
    .from('billing_promotions')
    .upsert(intent, { onConflict: 'code', ignoreDuplicates: true });
  if (error) throw error;
  const { data: row, error: readError } = await db
    .from('billing_promotions')
    .select('*')
    .eq('code', input.code)
    .single();
  if (readError) throw readError;
  requireValue(
    Object.entries(intent).every(([key, v]) =>
      key === 'request_id' && !row.stripe_code_id
        ? true
        : key === 'expires_at'
          ? Date.parse(String(row[key]) || '') === Date.parse(String(v)) || v === row[key]
          : JSON.stringify(row[key]) === JSON.stringify(v),
    ),
    'Der Code ist bereits vergeben. Wähle einen anderen Code.',
  );
  if (row.stripe_code_id) return;
  // Nach einem Verbindungsabbruch mit derselben Stripe-Anfrage fortsetzen.
  request = row.request_id;
  const metadata = { flipbase_request: request };
  const coupon = await stripe.coupons.create(
    {
      name: input.code,
      metadata,
      applies_to: { products },
      ...(input.percent_off
        ? { percent_off: input.percent_off }
        : { amount_off: input.cents_off!, currency: 'eur' }),
      ...(input.duration_months > 1
        ? { duration: 'repeating', duration_in_months: input.duration_months }
        : { duration: input.duration_months ? 'once' : 'forever' }),
    },
    { idempotencyKey: 'coupon-' + request },
  );
  const promo = await stripe.promotionCodes.create(
    {
      promotion: { type: 'coupon', coupon: coupon.id },
      metadata,
      code: input.code,
      ...(input.new_only ? { restrictions: { first_time_transaction: true } } : {}),
      ...(input.redemption_limit ? { max_redemptions: input.redemption_limit } : {}),
      ...(input.expires_at ? { expires_at: Math.floor(Date.parse(input.expires_at) / 1000) } : {}),
    },
    { idempotencyKey: 'promotion-' + request },
  );
  const { error: saveError } = await db
    .from('billing_promotions')
    .update({ stripe_code_id: promo.id, active: promo.active })
    .eq('request_id', request)
    .is('stripe_code_id', null);
  if (saveError) throw saveError;
}

export async function managePartners(
  db: SupabaseClient,
  stripe: () => Stripe,
  actor: string,
  body: Input,
  prices: AccountPrices,
) {
  const { data: admin, error: denied } = await db
    .from('platform_operators')
    .select('user_id')
    .eq('user_id', actor)
    .maybeSingle();
  if (denied || !admin) return null;
  const { operation } = body;
  if (operation === 'create') await createPromotion(db, stripe(), actor, body, prices);
  else if (operation === 'toggle') {
    const { data, error } = await db
      .from('billing_promotions')
      .select('stripe_code_id')
      .eq('id', body.id)
      .single();
    if (error) throw error;
    requireValue(data.stripe_code_id && typeof body.active === 'boolean');
    const result = await stripe().promotionCodes.update(data.stripe_code_id, {
      active: body.active,
    });
    const saved = await db
      .from('billing_promotions')
      .update({ active: result.active })
      .eq('id', body.id);
    if (saved.error) throw saved.error;
  } else if (operation === 'payout') {
    const { error } = await db.rpc('confirm_partner_payout', {
      p_actor: actor,
      p_partner: body.id,
      p_request: body.request,
      p_expected: body.amount,
      p_items: body.items,
    });
    if (error)
      throw new PromotionError(
        'Abrechnung konnte nicht bestätigt werden. Aktualisiere die Übersicht.',
      );
  } else if (operation === 'grant') {
    const { error } = await db.rpc('grant_customer_extra', {
      p_actor: actor,
      p_account: body.account,
      p_request: body.request,
      p_kind: body.kind,
      p_quantity: body.quantity,
      p_expires: body.expires,
      p_note: body.note,
    });
    if (error) throw new PromotionError('Vergabe nicht möglich. Prüfe Menge, Kapazität und Abo.');
  } else if (operation === 'terms') {
    requireValue(
      integer(body.reward, 1, 1000000) &&
        integer(body.days, 0, 365) &&
        typeof body.recurring === 'boolean',
    );
    const { error } = await db
      .from('referral_partners')
      .update({ reward_cents: body.reward, hold_days: body.days, recurring: body.recurring })
      .eq('id', body.id)
      .select('id')
      .single();
    if (error) throw error;
  } else requireValue(operation === 'report');
  if (operation !== 'report') return { saved: true };
  const { data, error } = await db.rpc('partner_report', { p_actor: actor });
  if (error) throw error;
  return { ...data, plans: configuredAccountPlans(prices) };
}
