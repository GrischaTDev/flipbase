import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { assertCloudAddon, matchesCloudAddonInvoice } from './account-cloud-addons.ts';
import {
  accountSubscriptionOwned,
  readAccountBooking,
  reconcileAccount,
} from './account-subscription.ts';
import {
  AccountChangeError,
  invoiceMatchesChange,
  type AccountChange,
} from './account-subscription-change.ts';
import { isAccountPlan, type AccountPrices } from './account-subscription-plans.ts';

const changed = 'Der Zahlungsstand hat sich geändert. Bitte prüfe dein Abo erneut.';
const objectId = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : value?.id;

async function readChange(db: SupabaseClient, actor: string, quoteId: string) {
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('account_id', actor)
    .eq('id', quoteId)
    .maybeSingle();
  if (error) throw error;
  return data as AccountChange | null;
}

function paymentDetails(change: AccountChange) {
  const { kind, targetPlanKey, additionalSeats, amountDueCents, currency } = change.details;
  if (
    change.status !== 'pending_payment' ||
    !change.invoice_id ||
    !isAccountPlan(targetPlanKey) ||
    currency !== 'eur' ||
    !Number.isSafeInteger(amountDueCents) ||
    amountDueCents <= 0
  )
    return null;
  if (kind === 'upgrade') return { targetPlanKey, amountDueCents };
  if (
    kind === 'addon' &&
    change.addon_subscription_id &&
    !change.addon_paid_until &&
    Number.isSafeInteger(additionalSeats) &&
    (additionalSeats ?? 0) > 0
  )
    return { targetPlanKey, amountDueCents, additionalSeats };
  return null;
}

export async function pendingPaymentDetails(db: SupabaseClient, actor: string, quoteId: string) {
  const change = await readChange(db, actor, quoteId);
  return change && paymentDetails(change);
}

// Auch eine offene Rechnung kann bereits eine laufende oder autorisierte Zahlung haben.
function awaitingCustomer(invoice: Stripe.Invoice) {
  const payments = invoice.payments;
  if (!payments || payments.has_more || payments.data.length !== 1) return false;
  const payment = payments.data[0];
  const intent = payment.payment.payment_intent;
  return (
    invoice.amount_paid === 0 &&
    invoice.amount_remaining === invoice.amount_due &&
    payment.status === 'open' &&
    payment.amount_requested === invoice.amount_due &&
    intent &&
    typeof intent !== 'string' &&
    objectId(intent.customer) === objectId(invoice.customer) &&
    intent.currency === invoice.currency &&
    intent.amount === invoice.amount_due &&
    intent.amount_received === 0 &&
    intent.amount_capturable === 0 &&
    ['requires_action', 'requires_payment_method', 'requires_confirmation'].includes(intent.status)
  );
}

function pendingUpgrade(sub: Stripe.Subscription, invoice: Stripe.Invoice, change: AccountChange) {
  const { baseItemId, sourcePriceId, targetPriceId, prorationDate, periodEnd } = change.details;
  return (
    sub.status === 'active' &&
    sub.items.data.some((item) => item.id === baseItemId && item.price.id === sourcePriceId) &&
    sub.pending_update?.subscription_items?.some(
      (item) => item.id === baseItemId && item.price.id === targetPriceId,
    ) &&
    invoice.lines.data.every(
      (line) =>
        line.parent?.subscription_item_details?.proration &&
        line.period.start === prorationDate &&
        line.period.end * 1000 === Date.parse(periodEnd) &&
        [sourcePriceId, targetPriceId].includes(objectId(line.pricing?.price_details?.price) ?? ''),
    )
  );
}

export async function cancelAccountPayment(
  stripe: Stripe,
  db: SupabaseClient,
  actor: string,
  quoteId: string,
  prices: AccountPrices,
) {
  const change = await readChange(db, actor, quoteId);
  if (!change?.invoice_id || !paymentDetails(change)) throw new AccountChangeError(changed);
  const row = await readAccountBooking(db, actor);
  if (
    !row?.customer_id ||
    row.account_id !== actor ||
    row.id !== change.booking_id ||
    row.subscription_id !== change.details.subscriptionId
  )
    throw new AccountChangeError(changed);
  const addon = change.details.kind === 'addon';
  const [parent, child, invoice] = await Promise.all([
    stripe.subscriptions.retrieve(row.subscription_id),
    addon ? stripe.subscriptions.retrieve(change.addon_subscription_id!) : null,
    stripe.invoices.retrieve(change.invoice_id, {
      expand: ['payments.data.payment.payment_intent'],
    }),
  ]);
  if (!accountSubscriptionOwned(parent, row)) throw new AccountChangeError(changed);
  if (child) assertCloudAddon(row, change, child);
  const sub = child ?? parent;
  if (
    invoice.id !== change.invoice_id ||
    objectId(invoice.customer) !== row.customer_id ||
    objectId(invoice.parent?.subscription_details?.subscription) !== sub.id ||
    invoice.amount_due !== change.details.amountDueCents ||
    invoice.currency !== 'eur' ||
    (child
      ? invoice.billing_reason !== 'subscription_create' ||
        !matchesCloudAddonInvoice(row, change, child, invoice)
      : !invoiceMatchesChange(invoice, change))
  )
    throw new AccountChangeError(changed);

  let finalInvoice = invoice;
  if (invoice.status === 'open') {
    if (
      objectId(sub.latest_invoice) !== invoice.id ||
      (child ? child.status !== 'incomplete' : !pendingUpgrade(parent, invoice, change))
    )
      throw new AccountChangeError(changed);
    if (!awaitingCustomer(invoice))
      throw new AccountChangeError(
        'Die Zahlung lässt sich gerade nicht abbrechen. Bitte prüfe den Zahlungsstand bei Stripe.',
      );
    try {
      finalInvoice = await stripe.invoices.voidInvoice(
        invoice.id,
        {},
        {
          idempotencyKey: 'flipbase-void-payment-' + change.id,
        },
      );
    } catch (error) {
      // Zahlung, Ablauf oder ein zweiter Abbruch können dem Aufruf zuvorkommen.
      finalInvoice = await stripe.invoices.retrieve(invoice.id);
      if (finalInvoice.status !== 'void' && finalInvoice.status !== 'paid') throw error;
    }
  }
  // Erst der bestätigte Stripe-Endzustand hebt die Sperre auf. Derselbe
  // Abgleich funktioniert auch nach einer verlorenen Antwort oder einem Webhook.
  try {
    await reconcileAccount(stripe, db, row, sub.id, prices);
  } catch (error) {
    if ((error as { code?: string })?.code !== '40001') throw error;
  }
  const result = await readChange(db, actor, change.id);
  if (
    finalInvoice.id !== invoice.id ||
    finalInvoice.status !== 'void' ||
    result?.invoice_id !== invoice.id ||
    !['expired', 'canceled'].includes(result.status)
  )
    throw new AccountChangeError(changed);
  return { status: 'cancelled' };
}
