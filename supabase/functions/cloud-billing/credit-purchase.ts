import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { personalMonthlyCredits } from '../_shared/listing-ai-credits.ts';
import { checkoutLegalText } from './stripe-subscription.ts';
import {
  euros,
  legalVersion,
  confirmContract,
  type RecordContract,
} from './contract-confirmation.ts';

const packs = [
  { credits: 500, cents: 990, priceSetting: 'STRIPE_CREDIT_500_PRICE_ID' },
  { credits: 1200, cents: 1990, priceSetting: 'STRIPE_CREDIT_1200_PRICE_ID' },
  { credits: 3000, cents: 3990, priceSetting: 'STRIPE_CREDIT_3000_PRICE_ID' },
] as const;
const purchaseType = 'flipbase_credit_pack';
const sessionPattern = /^cs_(test|live)_[A-Za-z0-9]+$/;
const accountPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function creditPurchaseAvailability(
  db: SupabaseClient,
  account: string,
): Promise<{
  offers: { credits: number; cents: number; priceId: string }[];
  purchaseBlockedReason: 'admin_live' | 'unavailable' | null;
}> {
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  if (!stripeKey || !Deno.env.get('STRIPE_CLOUD_WEBHOOK_SECRET'))
    return { offers: [], purchaseBlockedReason: 'unavailable' };
  if (!/^(sk|rk)_test_/.test(stripeKey)) {
    const operator = await db
      .from('platform_operators')
      .select('user_id')
      .eq('user_id', account)
      .maybeSingle();
    if (operator.error) throw operator.error;
    if (operator.data) return { offers: [], purchaseBlockedReason: 'admin_live' };
  }
  const offers = packs.flatMap(({ credits, cents, priceSetting }) => {
    const priceId = Deno.env.get(priceSetting);
    return priceId && /^price_[A-Za-z0-9]+$/.test(priceId) ? [{ credits, cents, priceId }] : [];
  });
  return { offers, purchaseBlockedReason: offers.length ? null : 'unavailable' };
}

export async function creditStatus(db: SupabaseClient, account: string, sessionId: unknown) {
  const [availability, monthly, purchased, receipt] = await Promise.all([
    creditPurchaseAvailability(db, account),
    db.rpc('account_beta_credit_balance', { p_actor: account, p_workspace: null }),
    db.rpc('listing_ai_purchased_credit_balance', { p_actor: account }),
    typeof sessionId === 'string' && sessionPattern.test(sessionId)
      ? db
          .from('listing_ai_credit_purchases')
          .select('credits, amount_cents, refunded_cents')
          .eq('account_id', account)
          .eq('stripe_session_id', sessionId)
          .maybeSingle()
      : { data: null, error: null },
  ]);
  if (monthly.error || !monthly.data || purchased.error || receipt.error)
    throw new Error('KI-Guthaben fehlt');
  const personalLimit = personalMonthlyCredits(monthly.data);
  return {
    packs: packs.map(({ credits, cents }) => ({
      credits,
      cents,
      available: availability.offers.some((offer) => offer.credits === credits),
    })),
    purchaseBlockedReason: availability.purchaseBlockedReason,
    planLimit: monthly.data.credits,
    planAvailable: Math.max(0, monthly.data.credits - monthly.data.planUsed),
    personalLimit,
    personalAvailable: Math.max(0, personalLimit - monthly.data.personalUsed),
    purchasedAvailable: purchased.data,
    receiptCredits: receipt.data
      ? receipt.data.credits -
        Math.ceil((receipt.data.credits * receipt.data.refunded_cents) / receipt.data.amount_cents)
      : null,
  };
}

export async function creditCheckout(
  stripe: Stripe,
  db: SupabaseClient,
  account: string,
  email: string | undefined,
  selected: unknown,
  attempt: unknown,
  appUrl: string,
  record: RecordContract,
) {
  const pack = (await creditPurchaseAvailability(db, account)).offers.find(
    (candidate) => candidate.credits === selected,
  );
  if (!pack || typeof attempt !== 'string' || !accountPattern.test(attempt)) return null;
  const [price, customer] = await Promise.all([
    stripe.prices.retrieve(pack.priceId),
    db
      .from('cloud_beta_subscriptions')
      .select('customer_id')
      .eq('account_id', account)
      .maybeSingle(),
  ]);
  if (customer.error) throw customer.error;
  if (
    !price.active ||
    price.type !== 'one_time' ||
    price.currency !== 'eur' ||
    price.unit_amount !== pack.cents ||
    price.billing_scheme !== 'per_unit' ||
    price.tax_behavior !== 'inclusive' ||
    price.transform_quantity
  )
    throw new Error('Credit-Preis stimmt nicht');

  const terms =
    pack.credits +
    ' KI-Credits für Flipbase. Einmalzahlung ' +
    euros(pack.cents) +
    '. Kein Abonnement. Gekaufte Credits bleiben über den Abrechnungszeitraum hinaus erhalten.';
  await record(`credit:${account}:${attempt}:${pack.credits}`, terms);
  const metadata = {
    legal_version: legalVersion,
    attempt,
    purpose: purchaseType,
    flipbase_account: account,
    credit_pack: String(pack.credits),
    price_id: price.id,
  };
  const target = appUrl + '/plans/credits';
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      custom_text: checkoutLegalText(appUrl, terms),
      line_items: [{ price: price.id, quantity: 1 }],
      ...(customer.data?.customer_id
        ? { customer: customer.data.customer_id, customer_update: { address: 'auto' } }
        : { customer_email: email }),
      automatic_tax: { enabled: true },
      billing_address_collection: 'required',
      client_reference_id: account,
      metadata,
      payment_intent_data: { metadata },
      success_url: target + '?credit_checkout={CHECKOUT_SESSION_ID}',
      cancel_url: target + '?credit_cancel=1',
    },
    { idempotencyKey: `flipbase-credit-${account}-${pack.credits}-${attempt}` },
  );
  if (!session.url) throw new Error('Checkout nicht erreichbar');
  return session.url;
}

export async function reconcileCreditPayment(
  stripe: Stripe,
  db: SupabaseClient,
  event: Stripe.Event,
) {
  if (event.type === 'charge.refunded' && event.data.object.metadata.purpose === purchaseType) {
    const charge = event.data.object;
    if (typeof charge.payment_intent !== 'string') throw new Error('Stripe-Zahlung fehlt');
    const { data, error } = await db.rpc('refund_listing_ai_credit_purchase', {
      p_payment_intent: charge.payment_intent,
      p_refunded_cents: charge.amount_refunded,
    });
    if (error || !data) throw new Error('Credit-Erstattung erneut abgleichen');
    return true;
  }
  if (
    (event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.async_payment_succeeded') ||
    event.data.object.metadata?.purpose !== purchaseType
  )
    return false;
  if (event.data.object.payment_status !== 'paid') return true;

  const session = await stripe.checkout.sessions.retrieve(event.data.object.id, {
    expand: ['line_items'],
  });
  const account = session.metadata?.flipbase_account;
  const pack = packs.find(({ credits }) => String(credits) === session.metadata?.credit_pack);
  const lines = session.line_items;
  if (
    !account ||
    !accountPattern.test(account) ||
    !pack ||
    session.client_reference_id !== account ||
    session.status !== 'complete' ||
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'eur' ||
    session.amount_total !== pack.cents ||
    typeof session.payment_intent !== 'string' ||
    !lines ||
    lines.has_more ||
    lines.data.length !== 1 ||
    lines.data[0]?.quantity !== 1 ||
    lines.data[0]?.price?.id !== session.metadata?.price_id ||
    lines.data[0]?.amount_total !== pack.cents
  )
    throw new Error('Credit-Zahlung stimmt nicht');

  if (session.metadata?.legal_version) {
    const attempt = session.metadata.attempt;
    if (!accountPattern.test(attempt)) throw new Error('Bestellnummer des Credit-Pakets fehlt');
    await confirmContract(db, `credit:${account}:${attempt}:${pack.credits}`);
  }
  const { error } = await db.from('listing_ai_credit_purchases').upsert(
    {
      account_id: account,
      stripe_session_id: session.id,
      stripe_payment_intent_id: session.payment_intent,
      credits: pack.credits,
      amount_cents: pack.cents,
    },
    { onConflict: 'stripe_session_id', ignoreDuplicates: true },
  );
  if (error) throw error;
  return true;
}
