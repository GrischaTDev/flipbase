import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import type { AccountBooking } from './account-subscription.ts';

export function receiptDetails(invoice: Stripe.Invoice) {
  if (
    invoice.status !== 'paid' ||
    invoice.currency !== 'eur' ||
    invoice.amount_remaining !== 0 ||
    invoice.amount_paid !== invoice.amount_due ||
    !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason ?? '')
  )
    return null;
  const discount = invoice.discounts?.find((d) => typeof d === 'object' && d?.promotion_code);
  const promo = typeof discount === 'object' ? discount?.promotion_code : null;
  const id = typeof promo === 'string' ? promo : promo?.id;
  return {
    invoice_id: invoice.id,
    paid_at: new Date((invoice.status_transitions.paid_at ?? invoice.created) * 1000).toISOString(),
    paid_cents: invoice.amount_paid,
    discount_cents: invoice.total_discount_amounts?.reduce((total, d) => total + d.amount, 0) ?? 0,
    stripe_code_id: id ?? null,
  };
}

// Erst nach der vorhandenen Tarif- und Rechnungsprüfung buchen. Die Rechnungs-ID
// schützt vor doppelten Webhooks, erneuten Abgleichen und paralleler Zustellung.
export async function recordReceipt(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  subscription: string,
  invoiceId: string,
) {
  const { data: grant, error } = await db
    .from('account_subscription_credit_grants')
    .select('period_start,kind')
    .eq('booking_id', row.id)
    .eq('stripe_invoice_id', invoiceId)
    .maybeSingle();
  if (error) throw error;
  if (!grant || grant.kind === 'upgrade') return;
  const existing = await db
    .from('membership_receipts')
    .select('id')
    .eq('invoice_id', invoiceId)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return;
  const invoice = await stripe.invoices.retrieve(invoiceId, { expand: ['discounts'] });
  const details = receiptDetails(invoice);
  if (
    !details ||
    invoice.customer !== row.customer_id ||
    invoice.parent?.subscription_details?.subscription !== subscription
  )
    return;
  const { data: booking, error: readError } = await db
    .from('cloud_beta_subscriptions')
    .select('first_paid_at')
    .eq('id', row.id)
    .single();
  if (readError) throw readError;
  const first =
    invoice.billing_reason === 'subscription_create' &&
    Date.parse(booking.first_paid_at) === Date.parse(grant.period_start);
  let partner = null;
  if (first && details.stripe_code_id && details.discount_cents > 0) {
    const { data, error } = await db
      .from('billing_promotions')
      .select('partner_id')
      .eq('stripe_code_id', details.stripe_code_id)
      .maybeSingle();
    if (error) throw error;
    if (data?.partner_id) {
      const result = await db
        .from('referral_partners')
        .select('id,reward_cents,hold_days,recurring')
        .eq('id', data.partner_id)
        .single();
      if (result.error) throw result.error;
      partner = result.data;
    }
  }
  const intents: string[] = [];
  for await (const payment of stripe.invoicePayments.list({
    invoice: invoiceId,
    status: 'paid',
    limit: 100,
  })) {
    const pi = payment.payment.payment_intent;
    if (pi) intents.push(typeof pi === 'string' ? pi : pi.id);
  }
  const { error: insertError } = await db.from('membership_receipts').upsert(
    {
      ...details,
      account_id: row.account_id,
      subscription_id: subscription,
      first_order: first,
      payment_intents: intents,
      partner_id: partner?.id ?? null,
      reward_cents: partner?.reward_cents ?? null,
      recurring: partner?.recurring ?? null,
      hold_days: partner?.hold_days ?? null,
    },
    { onConflict: 'invoice_id', ignoreDuplicates: true },
  );
  if (insertError) throw insertError;
}

export async function recordRefund(db: SupabaseClient, charge: Stripe.Charge) {
  const pi = charge.payment_intent;
  if (!pi || !charge.amount_refunded) return;
  const { error } = await db
    .from('membership_refunds')
    .upsert(
      { payment_intent: typeof pi === 'string' ? pi : pi.id },
      { onConflict: 'payment_intent', ignoreDuplicates: true },
    );
  if (error) throw error;
}
