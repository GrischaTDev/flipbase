import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  accountSubscriptionOwned,
  readAccountBooking,
  reconcileAccount,
  validSeats,
  seatPrice,
  type AccountBooking,
} from './account-subscription.ts';
import {
  accountChangedItems,
  accountPlanPrice,
  accountPlans,
  accountRecurringAmount,
  accountSubscriptionItems,
  upgradeCreditGrant,
  validAccountPrice,
  type AccountPlanKey,
  type AccountPrices,
  type AccountSubscriptionItems,
} from './account-subscription-plans.ts';
import { nextBillingDate } from './stripe-client.ts';
import { checkPaymentDeadline } from './account-payment-cancellation.ts';
import {
  legalVersion,
  monthlyTerms,
  localDate,
  euros,
  confirmContract,
  type RecordContract,
} from './contract-confirmation.ts';

import {
  findCloudAddon,
  reconcileCloudAddon,
  purchaseCloudAddon,
  checkCloudAddonPrice,
} from './account-cloud-addons.ts';

export class AccountChangeError extends Error {}

const purchaseUnavailable = 'Du kannst für dieses Konto gerade keine Buchung vornehmen.';
const teamSelectionInvalid = 'Die Teamauswahl ist nicht mehr gültig. Bitte prüfe sie erneut.';
const teamLimitReached =
  'Für diesen Tarif sind zu viele Teamplätze belegt. Offene Einladungen zählen mit.';

export function changeDatabaseReason(error: { code?: string; message?: string } | null) {
  if (error?.code === 'P0001' && error.message === 'team_limit_reached') return teamLimitReached;
  if (error?.code === 'P0001' && error.message === 'team_selection_invalid')
    return teamSelectionInvalid;
  if (error?.code === '42501' && error.message === 'Kein buchbarer Zugang')
    return purchaseUnavailable;
  // Bei älteren Konten kann der Bestand den Tarifwechsel noch blockieren.
  if (
    error?.code === 'P0002' &&
    error.message?.startsWith('Archiviere zuerst Deine weiteren Bereiche.')
  )
    return 'Bitte wende Dich an den Support, damit wir Dein Konto vor dem Tarifwechsel prüfen können.';
  if (error?.code === '55000') {
    if (error.message?.startsWith('Zu wenige freie Cloud-Plätze'))
      return 'Bitte wähle weniger Cloud-Konten.';
    if (error.message?.startsWith('Zusatzplätze erfordern')) return 'Bitte prüfe zuerst dein Abo.';
  }
  const known = ['P0002', 'P5104', 'P5105', '55000', '42501'];
  return error?.code &&
    known.includes(error.code) &&
    error.message &&
    /^(Reduziere zuerst|Eine Cloud-Einrichtung|Kein buchbarer Beta-Zugang|Dein Beta-Zugang|Das gewählte Paket|Der gewählte Tarif|Zu viele aktive|Dein bestehendes)/.test(
      error.message,
    )
    ? error.message
    : null;
}

const betaUnavailable = 'Der Beta-Tarif ist für dein Konto nicht verfügbar.';
const cancellationPending = 'Für dein Abo ist eine Kündigung vorgemerkt.';

interface AccountChangeDetails {
  kind: 'upgrade' | 'downgrade' | 'addon';
  teamRemovalIds?: string[];
  additionalSeats?: number;
  nextBillingAt?: string;
  sourcePlanKey: AccountPlanKey;
  targetPlanKey: AccountPlanKey;
  subscriptionId: string;
  baseItemId: string;
  sourcePriceId: string;
  targetPriceId: string;
  fingerprint: string;
  periodStart: string;
  periodEnd: string;
  prorationDate: number;
  expiresAt: string;
  currency: string;
  creditAmountCents: number;
  chargeAmountCents: number;
  amountDueCents: number;
  nextAmountCents: number;
  nextTotalCents: number;
  legalVersion: string;
  adjustmentAmountCents: number;
  adjustmentLabel: string;
  creditGrant: number;
  creditsAvailableBefore: number;
  creditsAvailableAfter: number;
  includedSeats: number;
  includedUsed: number;
  includedFree: number;
  bundledSeats?: number;
  addonSeats: number;
  addonUsed: number;
  canConfirm: boolean;
  reason?: string;
  lines: { description: string; amountCents: number }[];
  effectiveAt: string;
  items: Stripe.SubscriptionUpdateParams.Item[];
  scheduleItems?: Stripe.SubscriptionScheduleUpdateParams.Phase.Item[];
}

// Vom größten Tarif mit fünf Personen bleibt mindestens der Inhaber.
// Zugehörigkeit, Rolle und Anzahl prüft die Datenbank bei Vorschau und Bestätigung.
function teamSelection(value: unknown): string[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > 4 ||
    new Set(value).size !== value.length ||
    !value.every(
      (id) =>
        typeof id === 'string' &&
        (/^member:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ||
          (/^invitation:[1-9][0-9]{0,18}$/.test(id) &&
            BigInt(id.slice('invitation:'.length)) <= 9223372036854775807n)),
    )
  )
    throw new AccountChangeError(teamSelectionInvalid);
  return value;
}

export async function scheduledTeamSelection(db: SupabaseClient, actor: string, changeId: string) {
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('details')
    .eq('account_id', actor)
    .eq('id', changeId)
    .eq('status', 'scheduled')
    .maybeSingle();
  if (error) throw error;
  const ids = teamSelection(data?.details?.teamRemovalIds);
  return ids.length ? { teamRemovalIds: ids } : {};
}

export interface AccountChange {
  addon_subscription_id?: string | null;
  addon_paid_until?: string | null;
  addon_reconciled_at?: string | null;
  id: string;
  account_id: string;
  booking_id: number;
  expected_revision: number;
  details: AccountChangeDetails;
  status: string;
  expires_at: string;
  invoice_id: string | null;
  schedule_id: string | null;
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const objectId = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : (value?.id ?? null);

export async function accountSubscriptionFingerprint(sub: Stripe.Subscription): Promise<string> {
  const state = JSON.stringify({
    id: sub.id,
    customer: objectId(sub.customer),
    status: sub.status,
    anchor: sub.billing_cycle_anchor,
    cancelAt: sub.cancel_at,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    discounts: sub.discounts.map(objectId),
    tax: sub.automatic_tax,
    defaultTaxRates: sub.default_tax_rates?.map((rate) => rate.id),
    items: sub.items.data
      .map((item) => ({
        id: item.id,
        price: item.price.id,
        quantity: item.quantity,
        start: item.current_period_start,
        end: item.current_period_end,
        discounts: item.discounts.map(objectId),
        taxRates: item.tax_rates?.map((rate) => rate.id),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function publicQuote(change: AccountChange) {
  const {
    subscriptionId: _subscription,
    bundledSeats: _bundled,
    baseItemId: _item,
    sourcePriceId: _source,
    targetPriceId: _target,
    fingerprint: _fingerprint,
    items: _items,
    scheduleItems: _scheduleItems,
    sourcePlanKey,
    targetPlanKey,
    ...visible
  } = change.details;
  return { id: change.id, fromPlanKey: sourcePlanKey, toPlanKey: targetPlanKey, ...visible };
}

async function changeUpdate(
  db: SupabaseClient,
  id: string,
  status: string,
  invoice: string | null = null,
  schedule: string | null = null,
) {
  const { data, error } = await db.rpc('account_subscription_change_update', {
    p_change_id: id,
    p_status: status,
    p_invoice_id: invoice,
    p_schedule_id: schedule,
  });
  if (error || !data) throw new Error('Paketwechsel erneut abgleichen');
  return data as AccountChange;
}

function previewParameters(
  row: AccountBooking,
  details: AccountChangeDetails,
): Stripe.InvoiceCreatePreviewParams {
  return {
    customer: row.customer_id!,
    subscription: details.subscriptionId,
    preview_mode: 'next',
    subscription_details: {
      items: details.items,
      proration_date: details.prorationDate,
      proration_behavior: 'always_invoice',
    },
  };
}

function previewAmounts(invoice: Stripe.Invoice, details: AccountChangeDetails) {
  if (invoice.currency !== 'eur' || invoice.lines.has_more || invoice.amount_due < 0)
    throw new AccountChangeError('Der Preis ist gerade nicht verfügbar.');
  // always_invoice muss die sofortige Wechselrechnung liefern. Eine Vorschau
  // mit der nächsten vollen Monatsrate darf nicht als heutiger Betrag erscheinen.
  if (
    !invoice.lines.data.length ||
    invoice.lines.data.some(
      (line) =>
        !line.parent?.subscription_item_details?.proration ||
        line.period.start !== details.prorationDate ||
        line.period.end * 1000 !== Date.parse(details.periodEnd),
    )
  )
    throw new AccountChangeError('Bitte lass zuerst deine Rechnung prüfen.');
  const lines = invoice.lines.data.map((line) => ({
    description: line.description ?? 'Paketwechsel',
    amountCents: line.amount,
  }));
  const creditAmountCents = -lines.reduce((sum, line) => sum + Math.min(0, line.amountCents), 0);
  const chargeAmountCents = lines.reduce((sum, line) => sum + Math.max(0, line.amountCents), 0);
  const adjustmentAmountCents = invoice.amount_due - (chargeAmountCents - creditAmountCents);
  const adjustmentLabel =
    adjustmentAmountCents < 0 &&
    invoice.starting_balance < 0 &&
    invoice.total === chargeAmountCents - creditAmountCents
      ? 'Verrechnung mit Geldguthaben'
      : 'Weitere Verrechnung laut Rechnung';
  if (adjustmentAmountCents !== 0)
    lines.push({ description: adjustmentLabel, amountCents: adjustmentAmountCents });
  return {
    currency: invoice.currency,
    amountDueCents: invoice.amount_due,
    creditAmountCents,
    chargeAmountCents,
    adjustmentAmountCents,
    adjustmentLabel,
    lines,
  };
}

function validCurrentPeriod(row: AccountBooking, parsed: AccountSubscriptionItems) {
  return (
    row.paid_from !== null &&
    row.paid_until !== null &&
    Date.parse(row.paid_from) <= parsed.base.current_period_start * 1000 &&
    Date.parse(row.paid_until) === parsed.base.current_period_end * 1000 &&
    Date.parse(row.paid_until) > Date.now()
  );
}

async function mutableSubscription(stripe: Stripe, row: AccountBooking, prices: AccountPrices) {
  if (!row.subscription_id || !row.customer_id)
    throw new AccountChangeError('Du brauchst ein aktives Abo.');
  const sub = await stripe.subscriptions.retrieve(row.subscription_id, {
    expand: ['latest_invoice'],
  });
  const parsed = accountSubscriptionItems(sub, prices);
  if (!accountSubscriptionOwned(sub, row) || !parsed || !validCurrentPeriod(row, parsed))
    throw new AccountChangeError('Dein Abo hat sich geändert. Bitte lade die Seite neu.');
  if (sub.cancel_at || sub.cancel_at_period_end) throw new AccountChangeError(cancellationPending);
  if (
    sub.status !== 'active' ||
    sub.collection_method !== 'charge_automatically' ||
    sub.pause_collection ||
    sub.pending_update ||
    sub.schedule
  )
    throw new AccountChangeError(
      sub.pending_update
        ? 'Deine Zahlung ist noch offen.'
        : sub.schedule
          ? 'Ein Tarifwechsel ist vorgemerkt.'
          : 'Bitte prüfe zuerst dein Abo.',
    );
  const invoices = await stripe.invoices.list({ subscription: sub.id, status: 'open', limit: 1 });
  if (invoices.data.length > 0)
    throw new AccountChangeError('Bitte bezahle zuerst die offene Aborechnung.');
  return { sub, parsed };
}

export async function accountChangePreview(
  stripe: Stripe,
  db: SupabaseClient,
  actor: string,
  request: AccountPlanKey | { additionalSeats: number },
  prices: AccountPrices,
  removals?: unknown,
) {
  const teamRemovalIds = teamSelection(removals);
  const row = await readAccountBooking(db, actor);
  if (!row) throw new AccountChangeError('Du brauchst ein aktives Abo.');
  const { sub, parsed } = await mutableSubscription(stripe, row, prices);
  const addon = typeof request !== 'string';
  const additionalSeats = addon ? request.additionalSeats : 0;
  const target = addon ? parsed.planKey : request;
  if (!addon && parsed.planKey === target)
    throw new AccountChangeError('Dieses Paket ist bereits aktiv.');
  if (
    addon &&
    (!validSeats(additionalSeats) ||
      !validSeats(row.seats + additionalSeats) ||
      row.subscription_status !== 'active' ||
      row.cancels_at ||
      row.scheduled_plan_key ||
      row.seats !== accountPlans[target].includedSeats + parsed.addonSeats ||
      (row.addon_seats != null && row.addon_seats !== parsed.addonSeats))
  )
    throw new AccountChangeError('Bitte prüfe dein Abo und die Anzahl der Cloud-Konten.');
  if (parsed.planKey !== (row.plan_key ?? 'beta'))
    throw new AccountChangeError('Dein Tarifwechsel ist noch offen.');
  const targetPriceId = addon ? prices.proxy : accountPlanPrice(prices, target);
  if (
    addon &&
    (!targetPriceId ||
      [prices.base, prices.legacyExtra, prices.standard, prices.pro, prices.ultra].includes(
        targetPriceId,
      ) ||
      parsed.base.price.id === targetPriceId)
  )
    throw new AccountChangeError('Weitere Cloud-Konten sind gerade nicht verfügbar.');
  if (!targetPriceId) throw new AccountChangeError('Dieser Tarif ist noch nicht buchbar.');
  const targetPrice = await stripe.prices.retrieve(targetPriceId);
  if (!validAccountPrice(targetPrice, addon ? seatPrice : accountPlans[target].cents))
    throw new AccountChangeError('Der Preis ist gerade nicht verfügbar.');
  const [{ data: state, error: stateError }, { data: balance, error: balanceError }] =
    await Promise.all([
      db.rpc('account_beta_status', { p_actor: actor }),
      db.rpc('account_beta_credit_balance', { p_actor: actor, p_workspace: null }),
    ]);
  if (stateError || balanceError || !state || !balance) throw new Error('Abokontingente fehlen');
  if (state.eligible !== true) throw new AccountChangeError(purchaseUnavailable);
  if (
    addon &&
    (!state.paid ||
      state.capacityBlocked ||
      state.pendingChangeId ||
      !Number.isSafeInteger(state.capacity) ||
      !validSeats(state.seats + additionalSeats) ||
      state.seats + additionalSeats > state.capacity)
  )
    throw new AccountChangeError('Bitte prüfe dein Abo und die Anzahl der Cloud-Konten.');
  const now = Math.floor(Date.now() / 1000);
  const start = Date.parse(row.paid_from!) / 1000;
  const end = Date.parse(row.paid_until!) / 1000;
  const kind = addon
    ? 'addon'
    : accountPlans[target].cents > accountPlans[parsed.planKey].cents
      ? 'upgrade'
      : 'downgrade';
  if (teamRemovalIds.length && kind !== 'downgrade')
    throw new AccountChangeError(teamSelectionInvalid);
  const includedUsed = Number(
    state.includedUsed ?? Math.min(state.used ?? 0, accountPlans[parsed.planKey].includedSeats),
  );
  const includedSeats = accountPlans[target].includedSeats;
  const reason =
    includedUsed > includedSeats
      ? 'Deine belegten Paketplätze passen noch nicht in das kleinere Paket.'
      : target === 'beta' && kind === 'downgrade' && !state.betaEligible
        ? betaUnavailable
        : null;
  const canConfirm = reason === null;
  const creditsAvailableBefore = Math.max(0, Number(balance.credits) - Number(balance.planUsed));
  const creditGrant =
    kind === 'upgrade' ? upgradeCreditGrant(parsed.planKey, target, start, end, now) : 0;
  const details: AccountChangeDetails = {
    kind,
    ...(teamRemovalIds.length ? { teamRemovalIds } : {}),
    ...(addon
      ? { additionalSeats, nextBillingAt: new Date(nextBillingDate(now, now)).toISOString() }
      : {}),
    sourcePlanKey: parsed.planKey,
    targetPlanKey: target,
    subscriptionId: sub.id,
    baseItemId: parsed.base.id,
    sourcePriceId: parsed.base.price.id,
    targetPriceId,
    fingerprint: await accountSubscriptionFingerprint(sub),
    periodStart: iso(start),
    periodEnd: iso(end),
    prorationDate: now,
    expiresAt: iso(Math.min(now + 600, end)),
    currency: 'eur',
    creditAmountCents: 0,
    chargeAmountCents: additionalSeats * seatPrice,
    amountDueCents: additionalSeats * seatPrice,
    nextAmountCents: addon ? additionalSeats * seatPrice : accountPlans[target].cents,
    nextTotalCents: addon
      ? additionalSeats * seatPrice
      : accountRecurringAmount(parsed, prices) -
        accountPlans[parsed.planKey].cents +
        accountPlans[target].cents,
    legalVersion,
    adjustmentAmountCents: 0,
    adjustmentLabel: '',
    creditGrant,
    creditsAvailableBefore,
    creditsAvailableAfter:
      kind === 'downgrade' ? accountPlans[target].credits : creditsAvailableBefore + creditGrant,
    includedSeats,
    includedUsed,
    includedFree: Math.max(0, includedSeats - includedUsed),
    addonSeats: Number(state.addonSeats ?? parsed.addonSeats) + additionalSeats,
    bundledSeats: parsed.addonSeats,
    addonUsed: Number(state.addonUsed ?? Math.max(0, (state.used ?? 0) - includedUsed)),
    canConfirm,
    ...(reason ? { reason } : {}),
    lines: [],
    effectiveAt: iso(kind === 'downgrade' ? end : now),
    items: addon ? [] : accountChangedItems(parsed, target, prices),
  };
  if (addon) {
    if (!(await checkCloudAddonPrice(stripe, row.customer_id!, targetPriceId, additionalSeats)))
      throw new AccountChangeError('Der Preis ist gerade nicht verfügbar.');
  } else if (kind === 'upgrade') {
    Object.assign(
      details,
      previewAmounts(await stripe.invoices.createPreview(previewParameters(row, details)), details),
    );
  } else details.scheduleItems = scheduledItems(sub, details);
  // Eine nicht bestätigbare Vorschau braucht keinen schreibenden Wechselauftrag.
  if (!canConfirm) return { quote: publicQuote({ id: '', details } as AccountChange) };
  const { data, error } = await db.rpc('account_subscription_change_create', {
    p_actor: actor,
    p_booking_id: row.id,
    p_expected_revision: row.revision,
    p_details: details,
  });
  if (
    kind === 'downgrade' &&
    !teamRemovalIds.length &&
    error?.code === 'P0001' &&
    error.message === 'team_limit_reached'
  ) {
    details.canConfirm = false;
    details.reason = teamLimitReached;
    return { quote: publicQuote({ id: '', details } as AccountChange) };
  }
  if (error || !data)
    throw new AccountChangeError(changeDatabaseReason(error) ?? 'Bitte lade dein Abo neu.');
  return { quote: publicQuote(data as AccountChange) };
}

export function invoiceMatchesChange(invoice: Stripe.Invoice, change: AccountChange): boolean {
  const details = change.details;
  return (
    invoice.currency === details.currency &&
    invoice.amount_due === details.amountDueCents &&
    invoice.billing_reason === 'subscription_update' &&
    !invoice.lines.has_more &&
    objectId(invoice.parent?.subscription_details?.subscription) === details.subscriptionId &&
    invoice.lines.data.some(
      (line) =>
        line.parent?.subscription_item_details?.subscription_item === details.baseItemId &&
        line.parent.subscription_item_details.proration &&
        line.pricing?.price_details?.price === details.targetPriceId &&
        line.period.start === details.prorationDate &&
        line.period.end * 1000 === Date.parse(details.periodEnd),
    )
  );
}

export async function paidAccountChange(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  sub: Stripe.Subscription,
  prices: AccountPrices,
) {
  if (row.plan_key === undefined) return null;
  const parsed = accountSubscriptionItems(sub, prices);
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('account_id', row.account_id)
    .in('status', ['processing', 'pending_payment'])
    .eq('details->>subscriptionId', sub.id)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const change = data as AccountChange | null;
  if (!change || change.details.kind !== 'upgrade') return null;
  const latest = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  let invoice = change.invoice_id
    ? latest?.id === change.invoice_id
      ? latest
      : await stripe.invoices.retrieve(change.invoice_id)
    : latest;
  if (
    !change.invoice_id &&
    (!invoice || !invoiceMatchesChange(invoice, change)) &&
    Date.parse(change.details.expiresAt) <= Date.now()
  ) {
    const history = await stripe.invoices.list({
      subscription: sub.id,
      limit: 100,
      created: {
        gte: change.details.prorationDate,
        lte: Date.parse(change.details.periodEnd) / 1000,
      },
    });
    const matching = history.data.find((item) => invoiceMatchesChange(item, change));
    if (matching) invoice = matching;
    else if (history.has_more)
      throw new Error('Die Wechselrechnung muss vollständig abgeglichen werden');
  }
  // Ein Webhook kann vor der HTTP-Antwort eintreffen. Die Rechnungsreferenz
  // sichern, solange latest_invoice noch auf diese offene Zahlung zeigt.
  if (!change.invoice_id && invoice && invoiceMatchesChange(invoice, change)) {
    await changeUpdate(db, change.id, 'pending_payment', invoice.id);
    change.invoice_id = invoice.id;
  }
  if (
    invoice &&
    invoiceMatchesChange(invoice, change) &&
    (invoice.status === 'void' || invoice.status === 'uncollectible') &&
    !sub.pending_update
  ) {
    await changeUpdate(db, change.id, 'expired', invoice.id);
    return null;
  }
  const renewal = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  if (
    invoice?.status === 'paid' &&
    invoiceMatchesChange(invoice, change) &&
    !sub.pending_update &&
    parsed?.planKey === change.details.targetPlanKey &&
    parsed.base.current_period_start * 1000 >= Date.parse(change.details.periodEnd) &&
    renewal?.status === 'paid' &&
    renewal.billing_reason === 'subscription_cycle'
  ) {
    // Nach dem Periodenende sind alte Abo-Credits bereits verfallen. Der
    // nachgeholte Renewal-Abgleich vergibt ausschließlich das neue Monatsbudget.
    if (change.details.legalVersion) await confirmContract(db, 'change:' + change.id);
    await changeUpdate(db, change.id, 'expired', invoice.id);
    return null;
  }
  if (
    !change.invoice_id &&
    !sub.pending_update &&
    parsed?.planKey === change.details.sourcePlanKey &&
    Date.parse(change.details.expiresAt) <= Date.now() &&
    (!invoice || !invoiceMatchesChange(invoice, change))
  ) {
    await changeUpdate(db, change.id, 'expired');
    return null;
  }
  if (
    !parsed ||
    parsed.planKey === row.plan_key ||
    !validCurrentPeriod(row, parsed) ||
    sub.pending_update ||
    !row.paid_from ||
    Date.parse(row.paid_from) !== Date.parse(change.details.periodStart) ||
    !row.paid_until ||
    Date.parse(row.paid_until) !== Date.parse(change.details.periodEnd) ||
    change.details.targetPlanKey !== parsed.planKey
  )
    return null;
  if (
    !invoice ||
    invoice.status !== 'paid' ||
    invoice.amount_remaining !== 0 ||
    !invoiceMatchesChange(invoice, change)
  )
    return null;
  if (parsed.addonSeats !== (change.details.bundledSeats ?? change.details.addonSeats))
    throw new Error('Zusatzplätze haben sich während des Paketwechsels geändert');
  if (change.details.legalVersion) await confirmContract(db, 'change:' + change.id);
  return {
    id: change.id,
    invoiceId: invoice.id,
    planKey: parsed.planKey,
    prorationDate: change.details.prorationDate,
  };
}

function scheduledItems(sub: Stripe.Subscription, details?: AccountChangeDetails) {
  const items = sub.items.data.map((item) => ({
    price: item.price.id,
    quantity: item.quantity!,
    id: item.id,
    ...(item.discounts.length
      ? { discounts: item.discounts.map((discount) => ({ discount: objectId(discount)! })) }
      : {}),
    ...(item.tax_rates?.length ? { tax_rates: item.tax_rates.map((rate) => rate.id) } : {}),
  }));
  for (const change of details?.items ?? []) {
    const index = change.id ? items.findIndex((item) => item.id === change.id) : -1;
    if (change.deleted && index >= 0) items.splice(index, 1);
    else if (index >= 0)
      items[index] = { ...items[index], price: change.price!, quantity: change.quantity! };
    else if (!change.deleted)
      items.push({ id: '', price: change.price!, quantity: change.quantity! });
  }
  return items.map(({ id: _id, ...item }) => item);
}

function ownSchedule(
  schedule: Stripe.SubscriptionSchedule,
  change: AccountChange,
  sub: Stripe.Subscription,
) {
  return (
    (objectId(schedule.subscription) === sub.id ||
      objectId(schedule.released_subscription) === sub.id) &&
    (!schedule.metadata?.flipbase_account ||
      schedule.metadata.flipbase_account === change.account_id) &&
    (!schedule.metadata?.flipbase_change_id || schedule.metadata.flipbase_change_id === change.id)
  );
}

function scheduledTargetMatches(schedule: Stripe.SubscriptionSchedule, change: AccountChange) {
  const phase = schedule.phases?.find(
    (item) => item.start_date * 1000 === Date.parse(change.details.periodEnd),
  );
  const normalize = (items: { price?: string | { id: string }; quantity?: number }[]) =>
    items
      .map((item) => `${objectId(item.price)}:${item.quantity}`)
      .sort()
      .join('|');
  return Boolean(
    schedule.metadata?.flipbase_change_id === change.id &&
    phase &&
    change.details.scheduleItems &&
    normalize(phase.items) === normalize(change.details.scheduleItems),
  );
}

// Sobald das kleinere Paket tatsächlich bezahlt und angewandt ist, darf sein
// alter Schedule weitere Upgrades nicht bis zum nächsten Monatsende sperren.
export async function releaseAppliedAccountSchedule(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  sub: Stripe.Subscription,
  prices: AccountPrices,
) {
  const scheduleId = objectId(sub.schedule);
  if (!scheduleId) return;
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('account_id', row.account_id)
    .eq('schedule_id', scheduleId)
    .eq('status', 'applied')
    .maybeSingle();
  if (error) throw error;
  const change = data as AccountChange | null;
  const parsed = accountSubscriptionItems(sub, prices);
  if (
    !change ||
    change.details.kind !== 'downgrade' ||
    !parsed ||
    parsed.planKey !== change.details.targetPlanKey ||
    parsed.base.current_period_start * 1000 < Date.parse(change.details.periodEnd)
  )
    return;
  const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
  if (!ownSchedule(schedule, change, sub) || schedule.metadata?.flipbase_change_id !== change.id)
    throw new Error('Angewendeter Paketwechsel hat einen abweichenden Schedule');
  if (schedule.status === 'active')
    await stripe.subscriptionSchedules.release(
      schedule.id,
      {},
      {
        idempotencyKey: `flipbase-change-finish-${change.id}`,
      },
    );
}

async function scheduleDowngrade(
  stripe: Stripe,
  db: SupabaseClient,
  change: AccountChange,
  sub: Stripe.Subscription,
) {
  const created = change.schedule_id
    ? await stripe.subscriptionSchedules.retrieve(change.schedule_id)
    : await stripe.subscriptionSchedules.create(
        { from_subscription: sub.id },
        { idempotencyKey: `flipbase-change-schedule-${change.id}` },
      );
  if (!ownSchedule(created, change, sub) || (sub.schedule && objectId(sub.schedule) !== created.id))
    throw new AccountChangeError('Der vorgemerkte Wechsel passt nicht mehr zu deinem Abo.');
  await changeUpdate(db, change.id, 'processing', null, created.id);
  if (created.status === 'released' || created.status === 'canceled') {
    await changeUpdate(db, change.id, 'canceled', null, created.id);
    throw new AccountChangeError('Der vorgemerkte Wechsel wurde bereits aufgehoben.');
  }
  // Ein verlorener HTTP-Abschluss ändert nichts am bereits autorisierten
  // Stripe-Auftrag. Auch nach Ablauf der Preisvorschau dessen Stand nachziehen.
  if (scheduledTargetMatches(created, change)) {
    if (change.details.legalVersion) await confirmContract(db, 'change:' + change.id);
    await changeUpdate(db, change.id, 'scheduled', null, created.id);
    return { status: 'scheduled', effectiveAt: change.details.effectiveAt };
  }
  if (
    Date.parse(change.details.expiresAt) <= Date.now() ||
    change.details.fingerprint !== (await accountSubscriptionFingerprint(sub))
  ) {
    await stripe.subscriptionSchedules.release(
      created.id,
      {},
      {
        idempotencyKey: `flipbase-change-abandon-${change.id}`,
      },
    );
    await changeUpdate(db, change.id, 'expired', null, created.id);
    throw new AccountChangeError('Die Vorschau ist abgelaufen. Bitte prüfe den Wechsel erneut.');
  }
  const end = Date.parse(change.details.periodEnd) / 1000;
  const start = created.current_phase?.start_date ?? Date.parse(change.details.periodStart) / 1000;
  const settings = {
    automatic_tax: { enabled: sub.automatic_tax.enabled },
    ...(sub.discounts.length
      ? { discounts: sub.discounts.map((discount) => ({ discount: objectId(discount)! })) }
      : {}),
    ...(sub.default_tax_rates?.length
      ? { default_tax_rates: sub.default_tax_rates.map((rate) => rate.id) }
      : {}),
  };
  await stripe.subscriptionSchedules.update(
    created.id,
    {
      end_behavior: 'release',
      proration_behavior: 'none',
      metadata: { flipbase_account: change.account_id, flipbase_change_id: change.id },
      phases: [
        {
          ...settings,
          start_date: start,
          end_date: end,
          proration_behavior: 'none',
          items: scheduledItems(sub),
        },
        {
          start_date: end,
          end_date: Math.floor(nextBillingDate(end, sub.billing_cycle_anchor) / 1000),
          ...settings,
          proration_behavior: 'none',
          items: change.details.scheduleItems ?? scheduledItems(sub, change.details),
        },
      ],
    },
    { idempotencyKey: `flipbase-change-schedule-phases-${change.id}` },
  );
  if (change.details.legalVersion) await confirmContract(db, 'change:' + change.id);
  await changeUpdate(db, change.id, 'scheduled', null, created.id);
  return { status: 'scheduled', effectiveAt: change.details.effectiveAt };
}

async function changeResult(
  stripe: Stripe,
  db: SupabaseClient,
  change: AccountChange,
  sub: Stripe.Subscription,
  prices: AccountPrices,
) {
  const latest = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  const invoice =
    change.invoice_id && latest?.id !== change.invoice_id
      ? await stripe.invoices.retrieve(change.invoice_id)
      : latest;
  if (!invoice || !invoiceMatchesChange(invoice, change))
    throw new AccountChangeError('Deine Buchung wird noch geprüft.');
  if ((invoice.status === 'void' || invoice.status === 'uncollectible') && !sub.pending_update) {
    await changeUpdate(db, change.id, 'expired', invoice.id);
    throw new AccountChangeError('Die Zahlung ist fehlgeschlagen. Bitte versuche es erneut.');
  }
  await changeUpdate(db, change.id, 'pending_payment', invoice.id);
  const row = await readAccountBooking(db, change.account_id);
  if (!row) throw new Error('Abostand fehlt');
  await reconcileAccount(stripe, db, row, sub.id, prices);
  const current = await readAccountBooking(db, change.account_id);
  if (
    current?.plan_key === change.details.targetPlanKey &&
    invoice.status === 'paid' &&
    !sub.pending_update
  )
    return { status: 'applied', effectiveAt: change.details.effectiveAt };
  return {
    status: 'pending_payment',
    effectiveAt: change.details.effectiveAt,
    ...(invoice.status === 'open' && invoice.hosted_invoice_url
      ? { url: invoice.hosted_invoice_url }
      : {}),
  };
}

function changeTerms(details: AccountChangeDetails) {
  if (details.kind === 'addon') {
    return [
      'Nachbuchung: ' +
        details.additionalSeats +
        (details.additionalSeats === 1
          ? ' zusätzlicher Cloud-Platz'
          : ' zusätzliche Cloud-Plätze') +
        ' mit je eigener Proxy-IP.',
      'Jetzt zu bezahlen: ' + euros(details.amountDueCents) + '.',
      'Danach ' +
        euros(details.nextAmountCents) +
        ' pro Monat mit eigenem Abrechnungstermin. Nächste Zahlung voraussichtlich am ' +
        localDate(details.nextBillingAt!) +
        '.',
      'Unbefristet, jederzeit zum Ende des laufenden Abrechnungsmonats kündbar. Die Nachbuchung setzt ein aktives Hauptabo voraus.',
    ].join('\n');
  }
  return [
    'Paketwechsel ab ' + localDate(details.effectiveAt) + '.',
    ...(details.teamRemovalIds?.length
      ? ['Die ausgewählten Teamzugänge und Einladungen enden erst mit dem bezahlten Tarifwechsel.']
      : []),
    'Jetzt zu bezahlen: ' + euros(details.amountDueCents) + '.',
    ...(details.kind === 'upgrade'
      ? [
          'Restlaufzeit: ' +
            euros(details.chargeAmountCents) +
            ', Gutschrift: ' +
            euros(details.creditAmountCents) +
            ', weitere Verrechnung: ' +
            euros(details.adjustmentAmountCents) +
            '.',
          'Zusätzliche KI-Credits für die Restlaufzeit: ' + details.creditGrant + '.',
        ]
      : []),
    'Nächste monatliche Abrechnung am ' + localDate(details.periodEnd) + '.',
    monthlyTerms(
      details.targetPlanKey,
      details.bundledSeats ?? details.addonSeats,
      details.nextTotalCents,
    ),
    ...(details.addonSeats > (details.bundledSeats ?? details.addonSeats)
      ? ['Getrennt abgerechnete Nachbuchungen bleiben unverändert.']
      : []),
  ].join('\n');
}

export async function accountChangeConfirm(
  stripe: Stripe,
  db: SupabaseClient,
  actor: string,
  quoteId: string,
  prices: AccountPrices,
  record: (immediate: boolean) => RecordContract,
) {
  // Erst nach der Zustimmung darf der atomare Claim die Vorschau auf „processing“
  // setzen. Bereits beauftragte Zahlungen müssen ohne erneuten Klick abgleichbar sein.
  const { data: preview, error: previewError } = await db
    .from('account_subscription_changes')
    .select('id,status,details')
    .eq('id', quoteId)
    .eq('account_id', actor)
    .maybeSingle();
  if (previewError || !preview) throw new AccountChangeError('Bitte prüfe den Wechsel erneut.');
  // Ein bereits reservierter Auftrag kann nach einer Unterbrechung fortgesetzt
  // werden. Die Reservierung allein belegt keine aktuelle Kaufberechtigung.
  if (['quoted', 'processing', 'pending_payment'].includes(preview.status)) {
    const { data: eligible, error } = await db.rpc('account_subscription_checkout_eligible', {
      p_actor: actor,
      p_plan_key: 'standard',
    });
    if (error) throw error;
    if (eligible !== true) throw new AccountChangeError(purchaseUnavailable);
  }
  if (preview.status === 'quoted') {
    const details = preview.details as AccountChangeDetails;
    if (details.legalVersion !== legalVersion || Date.parse(details.expiresAt) <= Date.now())
      throw new AccountChangeError(
        'Die Vorschau ist nicht mehr aktuell. Bitte prüfe den Wechsel erneut.',
      );
    await record(details.kind !== 'downgrade')('change:' + preview.id, changeTerms(details));
  }
  const { data, error } = await db.rpc('account_subscription_change_claim', {
    p_actor: actor,
    p_change_id: preview.id,
  });
  if (error || !data)
    throw new AccountChangeError(changeDatabaseReason(error) ?? 'Bitte prüfe den Preis erneut.');
  const change = data as AccountChange;
  if (change.status === 'applied' || change.status === 'scheduled')
    return { status: change.status, effectiveAt: change.details.effectiveAt };
  const result = await confirmClaimedChange(stripe, db, actor, change, prices);
  if (result.status !== 'pending_payment') return result;
  // Auch zwischen Fristende und dem nächsten Minutenlauf keinen
  // abgelaufenen Zahlungslink mehr anbieten.
  const status = await checkPaymentDeadline(stripe, db, change, prices);
  if (status === 'cancelled')
    throw new AccountChangeError('Die Zahlungsfrist ist abgelaufen. Bitte prüfe den Preis erneut.');
  return status === 'applied' ? { status, effectiveAt: change.details.effectiveAt } : result;
}

async function confirmClaimedChange(
  stripe: Stripe,
  db: SupabaseClient,
  actor: string,
  change: AccountChange,
  prices: AccountPrices,
) {
  const row = await readAccountBooking(db, actor);
  if (!row?.subscription_id || row.subscription_id !== change.details.subscriptionId)
    throw new AccountChangeError('Dein Abo hat sich geändert. Bitte lade die Seite neu.');
  const sub = await stripe.subscriptions.retrieve(row.subscription_id, {
    expand: ['latest_invoice'],
  });
  if (!accountSubscriptionOwned(sub, row))
    throw new AccountChangeError('Diese Buchung gehört nicht zu deinem Konto.');
  if (change.details.kind === 'addon') {
    const existing = await findCloudAddon(stripe, row, change);
    if (existing) return reconcileCloudAddon(stripe, db, row, change, existing, sub);
  }
  if (change.details.kind === 'downgrade' && (change.schedule_id || sub.schedule))
    return scheduleDowngrade(stripe, db, change, sub);
  if (
    change.details.kind !== 'addon' &&
    (change.invoice_id || sub.metadata.flipbase_change_id === change.id)
  )
    return changeResult(stripe, db, change, sub, prices);
  const latest = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  const currentItems = accountSubscriptionItems(sub, prices);
  // Nach einem Netzwerkabbruch kann Stripe bereits bezahlt haben, bevor die
  // Rechnungs-ID gespeichert wurde. Derselbe Auftrag darf dann nicht neu abrechnen.
  if (
    change.details.kind === 'upgrade' &&
    latest &&
    invoiceMatchesChange(latest, change) &&
    (sub.pending_update ||
      (currentItems?.planKey === change.details.targetPlanKey &&
        currentItems.addonSeats === (change.details.bundledSeats ?? change.details.addonSeats)))
  )
    return changeResult(stripe, db, change, sub, prices);
  if (
    Date.parse(change.details.expiresAt) <= Date.now() ||
    change.details.fingerprint !== (await accountSubscriptionFingerprint(sub)) ||
    sub.status !== 'active' ||
    sub.pause_collection ||
    sub.collection_method !== 'charge_automatically' ||
    (change.details.kind === 'addon' &&
      (row.subscription_status !== 'active' ||
        row.cancels_at ||
        row.scheduled_plan_key ||
        !currentItems ||
        !validCurrentPeriod(row, currentItems) ||
        !validSeats(change.details.additionalSeats) ||
        prices.proxy !== change.details.targetPriceId)) ||
    sub.pending_update ||
    sub.cancel_at ||
    sub.cancel_at_period_end ||
    (sub.schedule && change.details.kind !== 'downgrade')
  ) {
    await changeUpdate(db, change.id, 'failed');
    throw new AccountChangeError(
      sub.cancel_at || sub.cancel_at_period_end
        ? cancellationPending
        : 'Bitte prüfe den Preis erneut.',
    );
  }
  const open = await stripe.invoices.list({ subscription: sub.id, status: 'open', limit: 1 });
  if (open.data.length > 0) {
    await changeUpdate(db, change.id, 'failed');
    throw new AccountChangeError('Bitte bezahle zuerst die offene Aborechnung.');
  }
  if (change.details.kind === 'downgrade') {
    if (change.details.targetPlanKey === 'beta') {
      const { data: license, error: licenseError } = await db.rpc('account_beta_license', {
        p_actor: actor,
      });
      if (licenseError || !license) throw new Error('Beta-Freigabe konnte nicht geprüft werden');
      if (!license.eligible) {
        await changeUpdate(db, change.id, 'failed');
        throw new AccountChangeError(betaUnavailable);
      }
    }
    return scheduleDowngrade(stripe, db, change, sub);
  }
  if (change.details.kind === 'addon') {
    if (
      !(await checkCloudAddonPrice(
        stripe,
        row.customer_id!,
        change.details.targetPriceId,
        change.details.additionalSeats!,
      ))
    ) {
      await changeUpdate(db, change.id, 'failed');
      throw new AccountChangeError('Der Preis hat sich geändert. Bitte prüfe ihn erneut.');
    }
    return purchaseCloudAddon(stripe, db, row, change, sub);
  }
  const repeated = previewAmounts(
    await stripe.invoices.createPreview(previewParameters(row, change.details)),
    change.details,
  );
  if (
    repeated.amountDueCents !== change.details.amountDueCents ||
    repeated.creditAmountCents !== change.details.creditAmountCents ||
    repeated.chargeAmountCents !== change.details.chargeAmountCents
  ) {
    await changeUpdate(db, change.id, 'failed');
    throw new AccountChangeError('Der Preis hat sich geändert. Bitte prüfe ihn erneut.');
  }
  const updated = await stripe.subscriptions.update(
    sub.id,
    {
      items: change.details.items,
      proration_date: change.details.prorationDate,
      proration_behavior: 'always_invoice',
      payment_behavior: 'pending_if_incomplete',
      expand: ['latest_invoice'],
    },
    { idempotencyKey: `flipbase-account-change-${change.id}` },
  );
  return changeResult(stripe, db, change, updated, prices);
}

export async function accountChangeCancel(stripe: Stripe, db: SupabaseClient, actor: string) {
  const { data, error } = await db
    .from('account_subscription_changes')
    .select('*')
    .eq('account_id', actor)
    .eq('details->>kind', 'downgrade')
    .in('status', ['scheduled', 'processing'])
    .maybeSingle();
  if (error) throw error;
  const change = data as AccountChange | null;
  if (!change?.schedule_id)
    throw new AccountChangeError('Es gibt keinen vorgemerkten Paketwechsel.');
  const row = await readAccountBooking(db, actor);
  if (!row?.subscription_id) throw new AccountChangeError('Dein Abostand hat sich geändert.');
  const [sub, schedule] = await Promise.all([
    stripe.subscriptions.retrieve(row.subscription_id),
    stripe.subscriptionSchedules.retrieve(change.schedule_id),
  ]);
  const released =
    schedule.status === 'released' && objectId(schedule.released_subscription) === sub.id;
  if (
    !accountSubscriptionOwned(sub, row) ||
    !ownSchedule(schedule, change, sub) ||
    (!released &&
      (objectId(sub.schedule) !== schedule.id ||
        Date.parse(change.details.periodEnd) <= Date.now()))
  )
    throw new AccountChangeError('Der Wechsel wurde bereits ausgeführt oder hat sich geändert.');
  if (!released)
    await stripe.subscriptionSchedules.release(
      schedule.id,
      {},
      {
        idempotencyKey: `flipbase-change-cancel-${change.id}`,
      },
    );
  await changeUpdate(db, change.id, 'canceled', null, schedule.id);
  return { status: 'cancelled' };
}
