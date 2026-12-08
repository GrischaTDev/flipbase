import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { nextBillingDate, refundUnusedPeriod } from './stripe-subscription.ts';

const seatPrice = 999;
const legacyExtraSeatPrice = 1000;

export interface AccountBooking {
  id: number;
  account_id: string;
  seats: number;
  revision: number;
  checkout_attempt: string;
  attempt_started_at: string;
  checkout_session_id: string | null;
  customer_id: string | null;
  subscription_id: string | null;
  subscription_status: string;
  paid_from: string | null;
  paid_until: string | null;
}
export interface AccountPrices {
  base: string;
  legacyExtra: string;
}
export const accountPrices = (): AccountPrices => ({
  base: Deno.env.get('STRIPE_ACCOUNT_BETA_PRICE_ID') ?? '',
  legacyExtra: Deno.env.get('STRIPE_ACCOUNT_EXTRA_PRICE_ID') ?? '',
});
export function accountSalesEnabled(prices: AccountPrices) {
  return Boolean(
    prices.base &&
    Deno.env.get('STRIPE_SECRET_KEY') &&
    Deno.env.get('STRIPE_CLOUD_WEBHOOK_SECRET') &&
    Deno.env.get('CLOUD_BILLING_RECONCILE_TOKEN') &&
    Deno.env.get('STRIPE_CLOUD_PORTAL_CONFIGURATION'),
  );
}
export const validSeats = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 99999;

async function update(
  db: SupabaseClient,
  row: AccountBooking,
  changes: Partial<AccountBooking> & { cancels_at?: string | null },
) {
  const { data, error } = await db
    .from('cloud_beta_subscriptions')
    .update({ ...changes, revision: row.revision + 1, reconciled_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('revision', row.revision)
    .select('*')
    .single();
  if (error || !data) throw new Error('Buchungsstand erneut abrufen');
  return data as AccountBooking;
}
async function claim(db: SupabaseClient, actor: string, seats: number) {
  const { data, error } = await db.rpc('account_beta_checkout_claim', {
    p_actor: actor,
    p_seats: seats,
  });
  if (error || !data) throw new Error('Buchung nicht verfügbar');
  return data as AccountBooking;
}
async function findSession(stripe: Stripe, row: AccountBooking) {
  if (row.checkout_session_id) return stripe.checkout.sessions.retrieve(row.checkout_session_id);
  if (!row.customer_id) return null;
  const list = await stripe.checkout.sessions.list({ customer: row.customer_id, limit: 10 });
  return list.data.find((s) => s.metadata?.attempt === row.checkout_attempt) ?? null;
}
export async function accountPortalConfiguration(stripe: Stripe) {
  const configuration = Deno.env.get('STRIPE_CLOUD_PORTAL_CONFIGURATION');
  if (!configuration) throw new Error('Stripe-Kundenportal fehlt');
  const portal = await stripe.billingPortal.configurations.retrieve(configuration);
  if (
    !portal.active ||
    !portal.features.subscription_cancel.enabled ||
    portal.features.subscription_cancel.mode !== 'at_period_end' ||
    portal.features.subscription_update.enabled
  )
    throw new Error('Konfiguration des Kundenportals prüfen');
  return portal.id;
}
export async function accountPortalSession(
  stripe: Stripe,
  customer: string,
  returnUrl: string,
  subscriptionToCancel?: string,
) {
  const session = await stripe.billingPortal.sessions.create({
    customer,
    configuration: await accountPortalConfiguration(stripe),
    return_url: returnUrl,
    ...(subscriptionToCancel && {
      flow_data: {
        type: 'subscription_cancel',
        subscription_cancel: { subscription: subscriptionToCancel },
        after_completion: {
          type: 'redirect',
          redirect: { return_url: `${returnUrl}?cancellation=returned` },
        },
      },
    }),
  });
  return session.url;
}

export async function accountCheckout(
  stripe: Stripe,
  db: SupabaseClient,
  actor: string,
  seats: number,
  prices: AccountPrices,
  appUrl: string,
) {
  if (!validSeats(seats)) throw new Error('Ungültige Menge');
  const [price] = await Promise.all([
    stripe.prices.retrieve(prices.base),
    accountPortalConfiguration(stripe),
  ]);
  if (
    !price.active ||
    price.currency !== 'eur' ||
    price.unit_amount !== seatPrice ||
    price.recurring?.interval !== 'month' ||
    price.recurring.interval_count !== 1 ||
    price.recurring.usage_type !== 'licensed' ||
    price.billing_scheme !== 'per_unit' ||
    price.tax_behavior !== 'inclusive' ||
    price.transform_quantity
  )
    throw new Error('Falscher Tarifpreis');
  let row = await claim(db, actor, seats);
  let existing = await findSession(stripe, row);
  if (
    existing?.status === 'open' &&
    row.seats === seats &&
    existing.url &&
    (seats === 1 || existing.metadata?.seat_unit_amount === String(seatPrice))
  )
    return existing.url;
  if (existing?.status === 'complete') throw new Error('Zahlung wird verarbeitet');
  if (existing?.status === 'open') existing = await stripe.checkout.sessions.expire(existing.id);
  if (
    existing?.status === 'expired' ||
    (!existing && Date.parse(row.attempt_started_at) + 29 * 60000 <= Date.now())
  ) {
    await update(db, row, { subscription_status: 'available' });
    row = await claim(db, actor, seats);
  }
  if (row.seats !== seats) throw new Error('Andere Buchung in Bearbeitung');
  if (!row.customer_id) {
    const customer = await stripe.customers.create(
      { metadata: { flipbase_account: actor } },
      { idempotencyKey: 'flipbase-account-' + actor },
    );
    row = await update(db, row, { customer_id: customer.id });
  }
  const metadata = { flipbase_account: actor, attempt: row.checkout_attempt };
  const session = await stripe.checkout.sessions.create(
    {
      customer: row.customer_id!,
      mode: 'subscription',
      line_items: [{ price: prices.base, quantity: seats }],
      allowed_payment_method_types: ['card'],
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto' },
      billing_address_collection: 'required',
      client_reference_id: actor,
      metadata: { ...metadata, seat_unit_amount: String(seatPrice) },
      subscription_data: { metadata },
      expires_at: Math.floor(Date.parse(row.attempt_started_at) / 1000) + 3600,
      success_url: appUrl + '/settings/subscription?checkout=success',
      cancel_url: appUrl + '/plans?checkout=cancel',
    },
    { idempotencyKey: 'flipbase-account-checkout-' + row.checkout_attempt },
  );
  await update(db, row, { checkout_session_id: session.id });
  if (!session.url) throw new Error('Checkout nicht erreichbar');
  return session.url;
}

// Nur reguläre, vollständig bezahlte Monatsrechnungen buchen Guthaben und Plätze.
export function accountPaidPeriod(
  sub: Stripe.Subscription,
  row: AccountBooking,
  prices: AccountPrices,
) {
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  if (
    !invoice ||
    invoice.status !== 'paid' ||
    invoice.currency !== 'eur' ||
    !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason ?? '') ||
    invoice.lines.has_more
  )
    return null;
  const items = sub.items.data;
  if (sub.items.has_more || invoice.lines.data.length !== items.length) return null;
  const base = items.find((i) => i.price.id === prices.base);
  if (!base) return null;
  const current = items.length === 1 && base.quantity === row.seats;
  const legacy =
    items.length === 2 &&
    row.seats > 1 &&
    base.quantity === 1 &&
    prices.legacyExtra !== prices.base &&
    items.some((i) => i.price.id === prices.legacyExtra && i.quantity === row.seats - 1);
  if (!current && !legacy) return null;
  const amountDue = current
    ? row.seats * seatPrice
    : seatPrice + (row.seats - 1) * legacyExtraSeatPrice;
  if (invoice.amount_paid !== amountDue) return null;
  for (const item of items) {
    const line = invoice.lines.data.find(
      (l) =>
        l.pricing?.price_details?.price === item.price.id &&
        l.quantity === item.quantity &&
        l.parent?.subscription_item_details?.subscription_item === item.id &&
        !l.parent.subscription_item_details.proration,
    );
    if (
      !line ||
      line.period.start !== base.current_period_start ||
      line.period.end !== base.current_period_end
    )
      return null;
  }
  if (base.current_period_end <= base.current_period_start) return null;
  return {
    paid_from: new Date(base.current_period_start * 1000).toISOString(),
    paid_until: new Date(base.current_period_end * 1000).toISOString(),
  };
}

export async function reconcileAccount(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  id: string,
  prices: AccountPrices,
) {
  const sub = await stripe.subscriptions.retrieve(id, { expand: ['latest_invoice'] });
  if (
    sub.customer !== row.customer_id ||
    sub.metadata.flipbase_account !== row.account_id ||
    sub.metadata.attempt !== row.checkout_attempt ||
    (row.subscription_id && row.subscription_id !== id)
  )
    return;
  const period = accountPaidPeriod(sub, row, prices);
  const grant =
    period && (!row.paid_until || Date.parse(period.paid_until) > Date.parse(row.paid_until))
      ? period
      : {};
  const item = sub.items.data[0];
  let status = sub.status;
  let cancelAt = sub.cancel_at ?? (sub.cancel_at_period_end ? item?.current_period_end : null);
  const { data: license, error } = await db.rpc('account_beta_license', {
    p_actor: row.account_id,
  });
  if (error || !license) throw new Error('Beta-Laufzeit fehlt');
  let endedAt = sub.canceled_at;
  if (!['canceled', 'incomplete_expired'].includes(status)) {
    if (!license.access) {
      const ended = await stripe.subscriptions.cancel(
        id,
        { invoice_now: false, prorate: false },
        { idempotencyKey: 'flipbase-account-end-' + id },
      );
      status = ended.status;
      cancelAt = ended.canceled_at;
      endedAt = ended.canceled_at;
    } else if (
      item &&
      !cancelAt &&
      license.endsAt &&
      nextBillingDate(item.current_period_end, sub.billing_cycle_anchor) >
        Date.parse(license.endsAt)
    ) {
      await stripe.subscriptions.update(
        id,
        { cancel_at_period_end: true },
        { idempotencyKey: 'flipbase-account-end-' + id + '-' + item.current_period_end },
      );
      cancelAt = item.current_period_end;
    }
  }
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  if (!license.access && status === 'canceled' && period && invoice && endedAt) {
    await refundUnusedPeriod(
      stripe,
      invoice,
      { start: Date.parse(period.paid_from) / 1000, end: Date.parse(period.paid_until) / 1000 },
      endedAt,
    );
  }
  await update(db, row, {
    ...grant,
    subscription_id: id,
    subscription_status: status,
    cancels_at: cancelAt ? new Date(cancelAt * 1000).toISOString() : null,
  });
}
export async function refreshAccount(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  prices: AccountPrices,
) {
  const session = row.subscription_id ? null : await findSession(stripe, row);
  const id =
    row.subscription_id ??
    (typeof session?.subscription === 'string' ? session.subscription : session?.subscription?.id);
  if (id) return reconcileAccount(stripe, db, row, id, prices);
  const expired =
    session?.status === 'expired' ||
    (!session && Date.parse(row.attempt_started_at) + 3600000 <= Date.now());
  await update(db, row, expired ? { subscription_status: 'available' } : {});
}
