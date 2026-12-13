import Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  legalVersion,
  canResumeCheckout,
  confirmContract,
  type RecordContract,
} from './contract-confirmation.ts';

export interface Booking {
  workspace_id: string;
  checkout_attempt: string;
  attempt_started_at: string;
  checkout_session_id: string | null;
  customer_id: string | null;
  subscription_id: string | null;
  subscription_status: string;
  paid_until: string | null;
  first_paid_at?: string | null;
  cancels_at?: string | null;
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

export function checkoutSettings(
  appUrl: string,
  mode: 'subscription' | 'payment',
  summary: string,
  termsLink = '[AGB](https://flipbase.de/agb/)',
) {
  // Die Belehrung mit Musterformular ist bereits vor der Weiterleitung verlinkt.
  const actions = [`[Vertrag widerrufen](${appUrl}/widerrufen)`];
  if (mode === 'subscription') actions.push(`[Verträge hier kündigen](${appUrl}/kuendigen)`);
  return {
    mode,
    locale: 'de' as const,
    custom_text: {
      submit: {
        message: [
          summary,
          termsLink + ' · [Datenschutz & Impressum](https://flipbase.de/datenschutz/)',
          actions.join(' · '),
        ].join('\n\n'),
      },
    },
  };
}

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
export async function updateBooking(db: SupabaseClient, row: Booking, changes: Partial<Booking>) {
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
  record: RecordContract,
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
  const terms =
    'Flipbase Cloud Beta · 9,99 € pro Monat für 1 Cloud-Konto mit eigener Proxy-IP. Start nach Zahlung. Unbefristet, zum Ende jedes Abrechnungsmonats kündbar.';
  const settings = checkoutSettings(appUrl, 'subscription', terms);
  if (
    existing?.status === 'open' &&
    existing.url &&
    existing.metadata?.legal_version === legalVersion &&
    existing.metadata?.attempt === row.checkout_attempt &&
    existing.metadata?.workspace_id === row.workspace_id &&
    existing.locale === settings.locale &&
    existing.custom_text?.submit?.message === settings.custom_text.submit.message &&
    (await canResumeCheckout(record, row.checkout_attempt, terms))
  )
    return existing.url;
  if (
    existing?.status === 'complete' &&
    !['canceled', 'incomplete_expired'].includes(row.subscription_status)
  )
    throw new Error('Zahlung wird verarbeitet');
  if (existing?.status === 'open') existing = await stripe.checkout.sessions.expire(existing.id);
  if (
    existing?.status === 'expired' ||
    Date.parse(row.attempt_started_at) + 30 * 60000 <= Date.now() ||
    row.subscription_status === 'canceled' ||
    row.subscription_status === 'incomplete_expired'
  ) {
    // Bei alten Piloten ist nur das bezahlte Ende gespeichert. Vor dem
    // Zurücksetzen die erste Vertragslaufzeit aus Stripe übernehmen.
    let firstPaidAt = row.first_paid_at;
    if (!firstPaidAt && row.paid_until && row.subscription_id) {
      const previous = await stripe.subscriptions.retrieve(row.subscription_id);
      if (
        previous.customer !== row.customer_id ||
        previous.metadata.workspace_id !== row.workspace_id
      )
        throw new Error('Das bisherige Abo gehört nicht zu diesem Arbeitsplatz.');
      firstPaidAt = new Date(previous.start_date * 1000).toISOString();
    }
    row = await updateBooking(db, row, {
      checkout_attempt: crypto.randomUUID(),
      attempt_started_at: new Date().toISOString(),
      checkout_session_id: null,
      subscription_id: null,
      subscription_status: 'available',
      first_paid_at: firstPaidAt,
      paid_until: null,
      cancels_at: null,
    });
  }
  await record('subscription:' + row.checkout_attempt, terms);
  const metadata = {
    workspace_id: row.workspace_id,
    attempt: row.checkout_attempt,
    legal_version: legalVersion,
  };
  const session = await stripe.checkout.sessions.create(
    {
      customer,
      ...settings,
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
  let firstPaidAt = row.first_paid_at;
  if (
    invoice?.status === 'paid' &&
    invoice.currency === 'eur' &&
    invoice.amount_paid === priceCents &&
    line
  ) {
    if (!paidUntil && sub.metadata.legal_version)
      await confirmContract(db, 'subscription:' + row.checkout_attempt);
    firstPaidAt ??= new Date(line.period.start * 1000).toISOString();
    const end = new Date(line.period.end * 1000).toISOString();
    if (!paidUntil || Date.parse(end) > Date.parse(paidUntil)) paidUntil = end;
  }
  const operation = row.pilot_operation_details;
  if (operation && row.pilot_operation_id) {
    if (operation.subscriptionId !== sub.id)
      throw new Error('Pilotauftrag gehört zu einem anderen Abo');
    // Alte automatische Kündigungen nie erneut senden. Eine bereits zugesagte
    // Erstattung bleibt bis zum erfolgreichen Abgleich durch die Reservierung geschützt.
    if (operation.refund && (operation.kind === 'refund' || sub.status === 'canceled')) {
      const paidInvoice = await stripe.invoices.retrieve(operation.refund.invoiceId);
      const cutoff = operation.refund.cutoff ?? sub.canceled_at;
      if (paidInvoice.status !== 'paid' || cutoff === null)
        throw new Error('Erstattung des Pilotauftrags konnte nicht eindeutig abgeglichen werden');
      await refundUnusedPeriod(stripe, paidInvoice, operation.refund.period, cutoff);
    }
  }
  const cancelsAt = sub.cancel_at ?? (sub.cancel_at_period_end ? item.current_period_end : null);
  await updateBooking(db, row, {
    subscription_id: sub.id,
    subscription_status: sub.status,
    first_paid_at: firstPaidAt,
    paid_until: paidUntil,
    cancels_at: cancelsAt ? new Date(cancelsAt * 1000).toISOString() : null,
  });
  if (!row.pilot_operation_id) return;
  const { error: releaseError } = await db.rpc('account_subscription_pilot_mutation_release', {
    p_workspace_id: row.workspace_id,
    p_operation_id: row.pilot_operation_id,
  });
  if (releaseError) throw releaseError;
}

async function refundUnusedPeriod(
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
