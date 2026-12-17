import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { readAccountBooking, seatPrice, type AccountBooking } from './account-subscription.ts';
import { AccountChangeError, type AccountChange } from './account-subscription-change.ts';
import { confirmContract } from './contract-confirmation.ts';

const objectId = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : value?.id;
const terminal = (sub: Stripe.Subscription) =>
  ['canceled', 'incomplete_expired'].includes(sub.status);
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const expand = ['latest_invoice'];

function fullPrice(invoice: Stripe.Invoice, price: string, quantity: number) {
  const line = invoice.lines.data[0];
  return (
    invoice.currency === 'eur' &&
    invoice.total === quantity * seatPrice &&
    !invoice.lines.has_more &&
    invoice.lines.data.length === 1 &&
    line.quantity === quantity &&
    line.pricing?.price_details?.price === price &&
    !line.parent?.subscription_item_details?.proration
  );
}

export async function checkCloudAddonPrice(
  stripe: Stripe,
  customer: string,
  price: string,
  quantity: number,
) {
  const invoice = await stripe.invoices.createPreview({
    customer,
    automatic_tax: { enabled: true },
    subscription_details: { items: [{ price, quantity }] },
  });
  return fullPrice(invoice, price, quantity) && invoice.amount_due === quantity * seatPrice;
}

// Bei einem Verbindungsabbruch kann der Auftrag schon bei Stripe angekommen sein.
export async function findCloudAddon(stripe: Stripe, row: AccountBooking, change: AccountChange) {
  if (change.addon_subscription_id)
    return await stripe.subscriptions.retrieve(change.addon_subscription_id, { expand });
  const list = stripe.subscriptions.list({
    customer: row.customer_id!,
    status: 'all',
    created: { gte: change.details.prorationDate - 60 },
    limit: 100,
  });
  for await (const sub of list) {
    if (sub.metadata.flipbase_addon === change.id)
      return await stripe.subscriptions.retrieve(sub.id, { expand });
  }
  return null;
}

export async function purchaseCloudAddon(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  change: AccountChange,
  parent: Stripe.Subscription,
) {
  const quantity = change.details.additionalSeats!;
  if (
    change.details.amountDueCents !== quantity * seatPrice ||
    change.details.nextAmountCents !== quantity * seatPrice
  )
    throw new AccountChangeError('Bitte prüfe den Preis erneut.');
  const sub = await stripe.subscriptions.create(
    {
      customer: row.customer_id!,
      items: [{ price: change.details.targetPriceId, quantity }],
      automatic_tax: { enabled: true },
      collection_method: 'charge_automatically',
      default_payment_method: objectId(parent.default_payment_method),
      payment_behavior: 'allow_incomplete',
      metadata: {
        flipbase_account: row.account_id,
        flipbase_addon: change.id,
        parent_subscription: parent.id,
      },
      expand,
    },
    { idempotencyKey: 'flipbase-account-addon-' + change.id },
  );
  return reconcileCloudAddon(stripe, db, row, change, sub, parent);
}

// Der eigentliche Stichtag kommt vom Hauptabo. Nur eine von uns gesetzte
// Verlängerungssperre darf bei Rücknahme der Kündigung aufgehoben werden.
async function followMembership(
  stripe: Stripe,
  sub: Stripe.Subscription,
  parent: Stripe.Subscription,
) {
  if (terminal(sub)) return sub;
  if (terminal(parent))
    return await stripe.subscriptions.cancel(sub.id, {
      prorate: false,
      invoice_now: false,
      expand,
    });
  if (sub.status === 'incomplete') return sub;
  const end =
    parent.cancel_at ??
    (parent.cancel_at_period_end ? parent.items.data[0]?.current_period_end : null);
  const ownStop = sub.metadata.flipbase_parent_stop === parent.id;
  const preventRenewal = !!end && end <= sub.items.data[0].current_period_end;
  if (preventRenewal && !sub.cancel_at && !sub.cancel_at_period_end)
    return await stripe.subscriptions.update(sub.id, {
      cancel_at_period_end: true,
      proration_behavior: 'none',
      metadata: { flipbase_parent_stop: parent.id },
      expand,
    });
  if (!preventRenewal && ownStop)
    return await stripe.subscriptions.update(sub.id, {
      ...(sub.cancel_at_period_end ? { cancel_at_period_end: false } : {}),
      proration_behavior: 'none',
      metadata: { flipbase_parent_stop: '' },
      expand,
    });
  return sub;
}

export function assertCloudAddon(
  row: AccountBooking,
  change: AccountChange,
  child: Stripe.Subscription,
) {
  const { details } = change;
  const item = child.items.data[0];
  if (
    details.kind !== 'addon' ||
    change.account_id !== row.account_id ||
    change.booking_id !== row.id ||
    child.id === details.subscriptionId ||
    child.id === row.subscription_id ||
    child.metadata.flipbase_addon !== change.id ||
    child.metadata.flipbase_account !== row.account_id ||
    child.metadata.parent_subscription !== details.subscriptionId ||
    objectId(child.customer) !== row.customer_id ||
    (change.addon_subscription_id && change.addon_subscription_id !== child.id) ||
    child.items.has_more ||
    child.items.data.length !== 1 ||
    item.price.id !== details.targetPriceId ||
    item.quantity !== details.additionalSeats
  )
    throw new Error('Unbekannte Cloud-Buchung');
}

export function matchesCloudAddonInvoice(
  row: AccountBooking,
  change: AccountChange,
  sub: Stripe.Subscription,
  invoice: Stripe.Invoice,
) {
  const { details } = change;
  const item = sub.items.data[0];
  const line = invoice.lines.data[0];
  return (
    line &&
    objectId(invoice.customer) === row.customer_id &&
    objectId(invoice.parent?.subscription_details?.subscription) === sub.id &&
    ['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason ?? '') &&
    fullPrice(invoice, details.targetPriceId, details.additionalSeats!) &&
    line.parent?.subscription_item_details?.subscription_item === item.id &&
    line.period.start === item.current_period_start &&
    line.period.end === item.current_period_end &&
    line.period.end > line.period.start
  );
}

export async function reconcileCloudAddon(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  change: AccountChange,
  child: Stripe.Subscription,
  knownParent?: Stripe.Subscription,
) {
  assertCloudAddon(row, change, child);
  const { details } = change;
  const item = child.items.data[0];
  const parent = knownParent ?? (await stripe.subscriptions.retrieve(details.subscriptionId));
  if (parent.id !== details.subscriptionId || objectId(parent.customer) !== row.customer_id)
    throw new Error('Hauptabo stimmt nicht überein');
  const sub = await followMembership(stripe, child, parent);
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  const matches = invoice && matchesCloudAddonInvoice(row, change, sub, invoice);
  const paid =
    matches &&
    invoice.status === 'paid' &&
    invoice.amount_remaining === 0 &&
    invoice.amount_paid === invoice.amount_due &&
    !sub.pending_update;
  const cancelAt = sub.cancel_at ?? (sub.cancel_at_period_end ? item.current_period_end : null);
  if (paid && details.legalVersion && !change.addon_paid_until)
    await confirmContract(db, 'change:' + change.id);
  const { data: status, error } = await db.rpc('account_cloud_addon_apply', {
    p_actor: row.account_id,
    p_change_id: change.id,
    p_parent_id: parent.id,
    p_subscription_id: sub.id,
    p_invoice_id: matches ? invoice.id : null,
    p_status: sub.status,
    p_paid_until: paid ? iso(item.current_period_end) : null,
    p_cancels_at: cancelAt ? iso(cancelAt) : null,
    p_expected_update: change.addon_reconciled_at ?? null,
  });
  if (error) {
    if (error.code === '40001') {
      const { data } = await db
        .from('account_subscription_changes')
        .select('status,addon_subscription_id')
        .eq('id', change.id)
        .maybeSingle();
      if (data?.status === 'applied' && data.addon_subscription_id === sub.id && paid)
        return { status: 'applied', effectiveAt: details.effectiveAt };
    }
    throw error;
  }
  const url = matches && invoice.status === 'open' && invoice.hosted_invoice_url;
  return {
    status,
    effectiveAt: details.effectiveAt,
    ...(url && url.startsWith('https://invoice.stripe.com/') && status === 'pending_payment'
      ? { url }
      : {}),
  };
}

export async function handleCloudAddonEvent(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  sub: Stripe.Subscription,
) {
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('account_id', row.account_id)
    .eq('id', sub.metadata.flipbase_addon)
    .maybeSingle();
  if (error) throw error;
  if (data)
    await reconcileCloudAddon(
      stripe,
      db,
      row,
      data,
      await stripe.subscriptions.retrieve(sub.id, { expand }),
    );
}

export async function syncMembershipAddons(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  parent: Stripe.Subscription,
) {
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('booking_id', row.id)
    .eq('details->>subscriptionId', parent.id)
    .eq('details->>kind', 'addon')
    .or(
      'addon_status.not.in.(canceled,incomplete_expired),and(addon_subscription_id.is.null,status.in.(processing,canceled))',
    );
  if (error) throw error;
  for (const change of data ?? []) {
    const sub = await findCloudAddon(stripe, row, change);
    if (sub) await reconcileCloudAddon(stripe, db, row, change, sub, parent);
  }
}

// Auch bei fehlenden Webhooks und nach dem Ende eines Hauptabos weiter abgleichen.
export async function refreshCloudAddons(stripe: Stripe, db: SupabaseClient) {
  const cutoff = new Date(Date.now() - 10 * 60000).toISOString();
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('details->>kind', 'addon')
    .or(
      'and(addon_status.not.in.(canceled,incomplete_expired),addon_reconciled_at.lt.' +
        cutoff +
        '),and(addon_subscription_id.is.null,status.eq.processing,expires_at.lt.' +
        cutoff +
        ')',
    )
    .order('addon_reconciled_at', { nullsFirst: true })
    .limit(10);
  if (error) throw error;
  for (const change of data ?? []) {
    try {
      const row = await readAccountBooking(db, change.account_id);
      if (!row?.customer_id) continue;
      const sub = await findCloudAddon(stripe, row, change);
      if (sub) await reconcileCloudAddon(stripe, db, row, change, sub);
      else {
        const { error } = await db.rpc('account_subscription_change_update', {
          p_change_id: change.id,
          p_status: 'expired',
        });
        if (error) throw error;
      }
    } catch {
      // Ein einzelner fehlerhafter Vertrag darf den restlichen Abgleich nicht blockieren.
      console.error('Cloud-Nachbuchung wird erneut abgeglichen.', change.id);
    }
  }
}
