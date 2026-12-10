import Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';

export interface Booking {
  workspace_id: string;
  checkout_attempt: string;
  attempt_started_at: string;
  checkout_session_id: string | null;
  customer_id: string | null;
  subscription_id: string | null;
  subscription_status: string;
  paid_until: string | null;
  revision: number;
  account_id?: string | null;
  pilot_operation_id?: string | null;
  pilot_operation_details?: PilotOperation | null;
}

export interface PilotOperation {
  kind: 'cancel' | 'cancel_at_period_end' | 'refund';
  subscriptionId: string;
  refund?: { invoiceId: string; period: { start: number; end: number }; cutoff: number | null };
}

export const priceCents = 999;
export function checkoutEnabled(workspaceId: string, setting: string | undefined) {
  const values = (setting ?? '').split(',').map((value) => value.trim());
  return values.includes('*') || values.includes(workspaceId);
}
export function nextBillingDate(start: number, anchor: number): number {
  const result = new Date(start * 1000);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 2, 0);
  result.setUTCDate(Math.min(result.getUTCDate(), new Date(anchor * 1000).getUTCDate()));
  return result.getTime();
}
export function newStripe() {
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) throw new Error('Stripe fehlt');
  return new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 });
}

export async function readBooking(
  db: SupabaseClient,
  workspaceId: string,
): Promise<Booking | null> {
  const { data, error } = await db
    .from('cloud_beta_subscriptions')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (error) throw error;
  return data;
}
// Konkurrierende Nachrichten müssen den aktuellen Stripe-Stand erneut einlesen.
export async function updateBooking(
  db: SupabaseClient,
  row: Booking,
  changes: Partial<Booking> & { cancels_at?: string | null },
) {
  const { data, error } = await db
    .from('cloud_beta_subscriptions')
    .update({ ...changes, revision: row.revision + 1, reconciled_at: new Date().toISOString() })
    .eq('workspace_id', row.workspace_id)
    .eq('revision', row.revision)
    .select('*')
    .maybeSingle();
  if (error || !data) throw new Error('Abgleich erneut versuchen');
  return data as Booking;
}
export async function checkout(
  stripe: Stripe,
  db: SupabaseClient,
  row: Booking,
  appUrl: string,
  priceId: string,
) {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !price.active ||
    price.currency !== 'eur' ||
    price.unit_amount !== priceCents ||
    price.recurring?.interval !== 'month' ||
    price.recurring.interval_count !== 1 ||
    price.tax_behavior !== 'inclusive'
  )
    throw new Error('Preis passt nicht');
  if (!row.customer_id) {
    const customer = await stripe.customers.create(
      { metadata: { workspace_id: row.workspace_id } },
      { idempotencyKey: 'cloud-customer-' + row.workspace_id },
    );
    row = await updateBooking(db, row, { customer_id: customer.id });
  }
  const customer = row.customer_id!;
  let existing: Stripe.Checkout.Session | null = row.checkout_session_id
    ? await stripe.checkout.sessions.retrieve(row.checkout_session_id)
    : null;
  if (!existing) {
    const sessions = await stripe.checkout.sessions.list({ customer, limit: 10 });
    existing =
      sessions.data.find((session) => session.metadata?.attempt === row.checkout_attempt) ?? null;
  }
  if (existing?.status === 'open' && existing.url) return existing.url;
  if (
    existing?.status === 'complete' &&
    !['canceled', 'incomplete_expired'].includes(row.subscription_status)
  )
    throw new Error('Zahlung wird verarbeitet');
  if (
    existing?.status === 'expired' ||
    Date.parse(row.attempt_started_at) + 30 * 60000 <= Date.now() ||
    row.subscription_status === 'canceled' ||
    row.subscription_status === 'incomplete_expired'
  ) {
    row = await updateBooking(db, row, {
      checkout_attempt: crypto.randomUUID(),
      attempt_started_at: new Date().toISOString(),
      checkout_session_id: null,
      subscription_id: null,
      subscription_status: 'available',
      paid_until: null,
      cancels_at: null,
    });
  }
  const metadata = { workspace_id: row.workspace_id, attempt: row.checkout_attempt };
  const session = await stripe.checkout.sessions.create(
    {
      customer,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      // Ohne feste Liste zeigt Stripe alle im Dashboard aktiven, abofähigen Zahlungsarten.
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto' },
      billing_address_collection: 'required',
      client_reference_id: row.workspace_id,
      metadata,
      subscription_data: { metadata },
      expires_at: Math.floor(Date.parse(row.attempt_started_at) / 1000) + 3600,
      success_url: appUrl + '/settings/cloud-subscription?checkout=success',
      cancel_url: appUrl + '/settings/cloud-subscription?checkout=cancel',
    },
    { idempotencyKey: 'cloud-checkout-' + row.checkout_attempt },
  );
  await updateBooking(db, row, { checkout_session_id: session.id });
  if (!session.url) throw new Error('Checkout fehlt');
  return session.url;
}

export async function reconcile(
  stripe: Stripe,
  db: SupabaseClient,
  row: Booking,
  subscriptionId: string,
  priceId: string,
) {
  const current = await readBooking(db, row.workspace_id);
  if (!current || current.account_id || current.checkout_attempt !== row.checkout_attempt) return;
  row = current;
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
  if (
    sub.customer !== row.customer_id ||
    sub.metadata.workspace_id !== row.workspace_id ||
    sub.metadata.attempt !== row.checkout_attempt ||
    (row.subscription_id && row.subscription_id !== sub.id)
  )
    return;
  const item = sub.items.data[0];
  if (sub.items.data.length !== 1 || item.price.id !== priceId || item.quantity !== 1)
    throw new Error('Unbekannter Tarif');
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  const line = invoice?.lines.data.find(
    (entry) =>
      entry.pricing?.price_details?.price === priceId &&
      entry.quantity === 1 &&
      entry.parent?.subscription_item_details?.subscription_item === item.id,
  );
  let paidUntil = row.paid_until;
  if (
    invoice?.status === 'paid' &&
    invoice.currency === 'eur' &&
    invoice.amount_paid === priceCents &&
    line
  ) {
    const end = new Date(line.period.end * 1000).toISOString();
    if (!paidUntil || Date.parse(end) > Date.parse(paidUntil)) paidUntil = end;
  }
  if (row.pilot_operation_id && row.pilot_operation_details) {
    await runPilotOperation(stripe, db, row, sub, paidUntil, row.pilot_operation_details);
    return;
  }
  const { data: license, error } = await db
    .from('workspace_licenses')
    .select('ends_at,ended_at,status,beta_applications(revoked_at)')
    .eq('workspace_id', row.workspace_id)
    .single();
  if (error || !license) throw new Error('Beta-Laufzeit fehlt');
  const application = Array.isArray(license.beta_applications)
    ? license.beta_applications[0]
    : license.beta_applications;
  const endedAt = [license.ended_at, application?.revoked_at, license.ends_at]
    .filter(
      (value): value is string => typeof value === 'string' && Date.parse(value) <= Date.now(),
    )
    .map((value) => Date.parse(value) / 1000)
    .sort((a, b) => a - b)[0];
  const status: string = sub.status;
  const cancelsAt = sub.cancel_at ?? (sub.cancel_at_period_end ? item.current_period_end : null);
  let operation: PilotOperation | null = null;
  if (!['canceled', 'incomplete_expired'].includes(status)) {
    const { data: access, error: accessError } = await db.rpc('workspace_access_is_valid', {
      p_workspace_id: row.workspace_id,
    });
    if (accessError) throw accessError;
    if (!access || license.ended_at || license.status !== 'active') {
      operation = { kind: 'cancel', subscriptionId: sub.id };
    } else if (
      license.ends_at &&
      !cancelsAt &&
      nextBillingDate(item.current_period_end, sub.billing_cycle_anchor) >
        Date.parse(license.ends_at)
    ) {
      operation = { kind: 'cancel_at_period_end', subscriptionId: sub.id };
    }
  }
  if (
    (status === 'canceled' || operation?.kind === 'cancel') &&
    invoice?.status === 'paid' &&
    invoice.amount_paid === priceCents &&
    line &&
    (endedAt !== undefined || license.status !== 'active')
  ) {
    operation ??= { kind: 'refund', subscriptionId: sub.id };
    operation.refund = {
      invoiceId: invoice.id,
      period: line.period,
      cutoff: endedAt ?? sub.canceled_at,
    };
  }
  if (operation) {
    await runPilotOperation(stripe, db, row, sub, paidUntil, operation);
    return;
  }
  await updateBooking(db, row, {
    subscription_id: sub.id,
    subscription_status: status,
    paid_until: paidUntil,
    cancels_at: cancelsAt ? new Date(cancelsAt * 1000).toISOString() : null,
  });
}

// Die gespeicherte Operation sperrt gleichzeitig die Pilotübernahme. Ein
// abgebrochener Lauf wird mit demselben Stripe-Schlüssel und denselben Parametern
// fortgesetzt; ein unklarer Ausgang gibt die Reservierung nicht per Timeout frei.
export async function runPilotOperation(
  stripe: Stripe,
  db: SupabaseClient,
  row: Booking,
  sub: Stripe.Subscription,
  paidUntil: string | null,
  operation: PilotOperation,
) {
  if (operation.subscriptionId !== sub.id)
    throw new Error('Pilotauftrag gehört zu einem anderen Abo');
  const operationId = row.pilot_operation_id ?? crypto.randomUUID();
  const { data: claimed, error: claimError } = await db.rpc(
    'account_subscription_pilot_mutation_claim',
    {
      p_workspace_id: row.workspace_id,
      p_revision: row.revision,
      p_operation_id: operationId,
      p_details: operation,
    },
  );
  if (claimError) throw claimError;
  if (!claimed) return;
  let result = sub;
  const key = `flipbase-pilot-operation-${operationId}`;
  if (operation.kind === 'cancel' && sub.status !== 'canceled')
    result = await stripe.subscriptions.cancel(
      sub.id,
      { invoice_now: false, prorate: false },
      { idempotencyKey: key },
    );
  else if (operation.kind === 'cancel_at_period_end' && sub.status !== 'canceled')
    result = await stripe.subscriptions.update(
      sub.id,
      { cancel_at_period_end: true },
      { idempotencyKey: key },
    );
  if (operation.refund) {
    const invoice = await stripe.invoices.retrieve(operation.refund.invoiceId);
    const cutoff = operation.refund.cutoff ?? result.canceled_at;
    if (invoice.status !== 'paid' || cutoff === null)
      throw new Error('Erstattung des Pilotauftrags konnte nicht eindeutig abgeglichen werden');
    await refundUnusedPeriod(stripe, invoice, operation.refund.period, cutoff);
  }
  const current = await readBooking(db, row.workspace_id);
  if (
    !current ||
    current.account_id ||
    current.checkout_attempt !== row.checkout_attempt ||
    (current.pilot_operation_id && current.pilot_operation_id !== operationId)
  )
    throw new Error('Pilotauftrag hat seine Buchungszuordnung verloren');
  const end = result.items.data[0]?.current_period_end;
  const cancelsAt = result.cancel_at ?? (result.cancel_at_period_end ? end : null);
  await updateBooking(db, current, {
    subscription_id: result.id,
    subscription_status: result.status,
    paid_until: paidUntil,
    cancels_at: cancelsAt ? new Date(cancelsAt * 1000).toISOString() : null,
  });
  const { error: releaseError } = await db.rpc('account_subscription_pilot_mutation_release', {
    p_workspace_id: row.workspace_id,
    p_operation_id: operationId,
  });
  if (releaseError) throw releaseError;
}

export async function refundUnusedPeriod(
  stripe: Stripe,
  invoice: Stripe.Invoice,
  period: { start: number; end: number },
  cutoff: number,
) {
  const unused = Math.max(0, Math.min(1, (period.end - cutoff) / (period.end - period.start)));
  const amount = Math.round(invoice.amount_paid * unused);
  if (amount > 0) {
    const payments = await stripe.invoicePayments.list({
      invoice: invoice.id,
      status: 'paid',
      limit: 2,
    });
    const intent = payments.data[0]?.payment.payment_intent;
    if (payments.data.length !== 1 || typeof intent !== 'string')
      throw new Error('Zahlung zur Erstattung prüfen');
    const refunds = await stripe.refunds.list({ payment_intent: intent, limit: 100 });
    if (
      !refunds.data.some(
        (refund) =>
          refund.metadata?.cloud_beta_invoice === invoice.id &&
          refund.status !== 'failed' &&
          refund.status !== 'canceled',
      )
    ) {
      const alreadyRefunded = refunds.data
        .filter((r) => r.status !== 'failed' && r.status !== 'canceled')
        .reduce((total, refund) => total + refund.amount, 0);
      const refundable = Math.min(amount, invoice.amount_paid - alreadyRefunded);
      if (refundable > 0)
        await stripe.refunds.create(
          {
            payment_intent: intent,
            amount: refundable,
            metadata: { cloud_beta_invoice: invoice.id },
          },
          { idempotencyKey: 'cloud-beta-refund-' + invoice.id },
        );
    }
  }
}
