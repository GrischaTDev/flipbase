import { checkoutPromotion } from './checkout-promotion.ts';
import { handleCloudAddonEvent, syncMembershipAddons } from './account-cloud-addons.ts';
import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { subscriptionCheckoutNotice as notice } from './subscription-checkout-notice.ts';
import { checkoutSettings } from './stripe-client.ts';
import {
  legalVersion,
  canResumeCheckout,
  confirmContract,
  euros,
  monthlyTerms,
  type RecordContract,
} from './contract-confirmation.ts';
import {
  accountPlanPrice,
  accountPlans,
  accountRecurringAmount,
  accountSubscriptionItems,
  configuredAccountPlans,
  validAccountPrice,
  type AccountPlanKey,
  type AccountPrices,
} from './account-subscription-plans.ts';
import {
  AccountChangeError,
  changeDatabaseReason,
  paidAccountChange,
  releaseAppliedAccountSchedule,
} from './account-subscription-change.ts';

export type { AccountPrices } from './account-subscription-plans.ts';

export const seatPrice = 999;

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
  plan_key?: AccountPlanKey;
  addon_seats?: number | null;
  period_credit_granted?: number | null;
  scheduled_plan_key?: AccountPlanKey | null;
  cancels_at?: string | null;
}

export function accountSubscriptionOwned(sub: Stripe.Subscription, row: AccountBooking): boolean {
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  return (
    sub.id === row.subscription_id &&
    customer === row.customer_id &&
    sub.metadata.attempt === row.checkout_attempt &&
    sub.metadata.flipbase_account === row.account_id
  );
}
export const accountPrices = (): AccountPrices => ({
  base: Deno.env.get('STRIPE_ACCOUNT_BETA_PRICE_ID') ?? '',
  legacyExtra: Deno.env.get('STRIPE_ACCOUNT_EXTRA_PRICE_ID') ?? '',
  standard: Deno.env.get('STRIPE_ACCOUNT_STANDARD_PRICE_ID') ?? '',
  pro: Deno.env.get('STRIPE_ACCOUNT_PRO_PRICE_ID') ?? '',
  ultra: Deno.env.get('STRIPE_ACCOUNT_ULTRA_PRICE_ID') ?? '',
  proxy: Deno.env.get('STRIPE_ACCOUNT_PROXY_PRICE_ID') ?? '',
});
export function accountSalesEnabled(prices: AccountPrices) {
  return Boolean(
    configuredAccountPlans(prices).length > 0 &&
    Deno.env.get('STRIPE_SECRET_KEY') &&
    Deno.env.get('STRIPE_CLOUD_WEBHOOK_SECRET') &&
    Deno.env.get('CLOUD_BILLING_RECONCILE_TOKEN') &&
    Deno.env.get('STRIPE_CLOUD_PORTAL_CONFIGURATION'),
  );
}

interface AccountPurchaseState {
  eligible: boolean;
  betaEligible: boolean;
  status: string | null;
  paid: boolean;
  cancelsAt: string | null;
  pendingChangeId: string | null;
  scheduledPlanKey: string | null;
  capacityBlocked: boolean;
  seats: number;
  capacity: number;
}

// Auch nach Ende der Testzeit können berechtigte Inhaber regulär buchen.
// Die Kaufberechtigung sagt nichts über den Zugang zu Geschäftsdaten aus.
export function accountPurchaseOptions(state: AccountPurchaseState, prices: AccountPrices) {
  const enabled = state.eligible === true && accountSalesEnabled(prices);
  const availablePlans = enabled
    ? configuredAccountPlans(prices).filter((key) => key !== 'beta' || state.betaEligible === true)
    : [];
  return {
    availablePlans,
    canBook:
      availablePlans.length > 0 &&
      [null, 'checkout_pending', 'available', 'canceled', 'incomplete_expired'].includes(
        state.status,
      ),
    canBuyAdditionalSeats: Boolean(
      enabled &&
      prices.proxy &&
      state.paid &&
      state.status === 'active' &&
      !state.cancelsAt &&
      !state.pendingChangeId &&
      !state.scheduledPlanKey &&
      !state.capacityBlocked &&
      state.seats < state.capacity,
    ),
  };
}

interface AccountTeamMember {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'member' | 'accountant';
  invitation: boolean;
}

export async function accountSubscriptionTeam(db: SupabaseClient, actor: string) {
  const { data, error } = await db.rpc('account_subscription_team', { p_actor: actor });
  if (error || !Array.isArray(data?.members))
    throw new Error('Das Team konnte nicht geladen werden.');
  const members: AccountTeamMember[] = data.members;
  return {
    members: members.map(({ id, name, email, role, invitation }) => ({
      id,
      name,
      email,
      role,
      invitation,
    })),
  };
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
export async function readAccountBooking(db: SupabaseClient, actor: string) {
  const { data, error } = await db
    .from('cloud_beta_subscriptions')
    .select('*')
    .eq('account_id', actor)
    .maybeSingle();
  if (error) throw error;
  return data as AccountBooking | null;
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

// Stripe zeigt die Einzelpositionen. Der Vertragsnachweis behält die vollständige Aufschlüsselung.
export function subscriptionCheckoutSummary(plan: AccountPlanKey, addons: number) {
  const { includedSeats, credits, cents } = accountPlans[plan];
  const seats = includedSeats + addons;
  const name = plan[0].toUpperCase() + plan.slice(1);
  const accounts =
    seats === 1
      ? '1 Cloud-Konto mit eigener Proxy-IP'
      : `${seats} Cloud-Konten mit je eigener Proxy-IP`;
  return [
    `Flipbase ${name} · regulär ${euros(cents + seatPrice * addons)} pro Monat für ${accounts} und ${credits} KI-Credits (ohne Übertrag).`,
    'Start nach Zahlung. Unbefristet, zum Ende jedes Abrechnungsmonats kündbar.',
  ].join(' ');
}

export async function accountCheckout(
  stripe: Stripe,
  db: SupabaseClient,
  actor: string,
  selected: number | AccountPlanKey,
  prices: AccountPrices,
  appUrl: string,
  record: RecordContract,
  additionalSeats = 0,
  discountCode = '',
) {
  const legacy = typeof selected === 'number';
  const planKey: AccountPlanKey = legacy ? 'beta' : selected;
  const seats = legacy ? selected : accountPlans[planKey].includedSeats + additionalSeats;
  if (!validSeats(seats)) throw new Error('Ungültige Menge');
  if (!Number.isSafeInteger(additionalSeats) || additionalSeats < 0)
    throw new Error('Ungültige Zusatzplätze');
  const priceId = accountPlanPrice(prices, planKey);
  if (!priceId) throw new Error('Tarif noch nicht für die Zahlung eingerichtet');
  const addonSeats = seats - accountPlans[planKey].includedSeats;
  const bundledBeta = planKey === 'beta' && !prices.proxy;
  if (addonSeats > 0 && !prices.proxy && !bundledBeta)
    throw new Error('Zusätzliche Cloud-Konten sind noch nicht für die Zahlung eingerichtet');
  const [price, , proxy] = await Promise.all([
    stripe.prices.retrieve(priceId),
    accountPortalConfiguration(stripe),
    addonSeats > 0 && !bundledBeta ? stripe.prices.retrieve(prices.proxy!) : null,
  ]);
  if (
    !validAccountPrice(price, accountPlans[planKey].cents) ||
    (proxy && !validAccountPrice(proxy, seatPrice))
  )
    throw new Error('Falscher Tarifpreis');
  const promotion = await checkoutPromotion(
    db,
    stripe,
    discountCode,
    planKey,
    price.product,
    proxy,
    bundledBeta && addonSeats > 0,
  );
  const claimSelected = async () => {
    const { data, error } = legacy
      ? await db.rpc('account_beta_checkout_claim', { p_actor: actor, p_seats: seats })
      : await db.rpc('account_subscription_checkout_claim', {
          p_actor: actor,
          p_plan_key: planKey,
          p_addon_seats: addonSeats,
        });
    const reason = changeDatabaseReason(error);
    if (reason) throw new AccountChangeError(reason);
    if (error || !data) throw new Error('Buchung nicht verfügbar');
    return data as AccountBooking;
  };
  let row = await claimSelected();
  let existing = await findSession(stripe, row);
  const terms =
    monthlyTerms(planKey, addonSeats, accountPlans[planKey].cents + seatPrice * addonSeats) +
    ' Start nach Zahlung.';
  const settings = checkoutSettings(
    appUrl,
    'subscription',
    subscriptionCheckoutSummary(planKey, addonSeats),
    notice.terms + ' [' + notice.termsLabel + '](' + notice.termsUrl + ').',
  );
  if (
    existing?.status === 'open' &&
    row.seats === seats &&
    (row.plan_key ?? 'beta') === planKey &&
    existing.url &&
    existing.locale === settings.locale &&
    existing.custom_text?.submit?.message === settings.custom_text.submit.message &&
    (existing.metadata?.promotion ?? '') === (promotion ?? '') &&
    existing.metadata?.legal_version === legalVersion &&
    existing.metadata?.plan_key === planKey &&
    existing.metadata?.addon_seats === String(addonSeats) &&
    existing.metadata?.attempt === row.checkout_attempt &&
    existing.metadata?.flipbase_account === actor &&
    (await canResumeCheckout(record, row.checkout_attempt, terms))
  )
    return existing.url;
  if (existing?.status === 'complete') throw new Error('Zahlung wird verarbeitet');
  if (existing?.status === 'open') existing = await stripe.checkout.sessions.expire(existing.id);
  if (
    existing?.status === 'expired' ||
    (!existing && Date.parse(row.attempt_started_at) + 29 * 60000 <= Date.now())
  ) {
    await update(db, row, { subscription_status: 'available' });
    row = await claimSelected();
  }
  if (row.seats !== seats || (row.plan_key ?? 'beta') !== planKey)
    throw new Error('Andere Buchung in Bearbeitung');
  if (!row.customer_id) {
    const customer = await stripe.customers.create(
      { metadata: { flipbase_account: actor } },
      { idempotencyKey: 'flipbase-account-' + actor },
    );
    row = await update(db, row, { customer_id: customer.id });
  }
  await record('subscription:' + row.checkout_attempt, terms);
  const metadata = {
    flipbase_account: actor,
    attempt: row.checkout_attempt,
    plan_key: planKey,
    legal_version: legalVersion,
  };
  const session = await stripe.checkout.sessions.create(
    {
      customer: row.customer_id!,
      ...settings,
      ...(promotion
        ? { discounts: [{ promotion_code: promotion }] }
        : addonSeats === 0
          ? { allow_promotion_codes: true }
          : {}),
      line_items: [
        { price: priceId, quantity: bundledBeta ? seats : 1 },
        ...(proxy ? [{ price: proxy.id, quantity: addonSeats }] : []),
      ],
      // Ohne feste Liste zeigt Stripe alle im Dashboard aktiven, abofähigen Zahlungsarten.
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto' },
      billing_address_collection: 'required',
      client_reference_id: actor,
      metadata: {
        ...metadata,
        ...(promotion ? { promotion } : {}),
        seat_unit_amount: String(seatPrice),
        addon_seats: String(addonSeats),
      },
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
    sub.pending_update ||
    invoice.status !== 'paid' ||
    invoice.currency !== 'eur' ||
    !['subscription_create', 'subscription_cycle'].includes(invoice.billing_reason ?? '') ||
    invoice.lines.has_more
  )
    return null;
  const parsed = accountSubscriptionItems(sub, prices);
  if (!parsed) return null;
  const items = sub.items.data;
  if (sub.items.has_more || invoice.lines.data.length !== items.length) return null;
  const { base } = parsed;
  const expectedAddons =
    row.addon_seats ?? Math.max(0, row.seats - accountPlans[row.plan_key ?? 'beta'].includedSeats);
  if (parsed.addonSeats !== expectedAddons) return null;
  // Stripe berücksichtigt Rabatte, Steuern und vorhandenes Geldguthaben. Die
  // bezahlte Rechnung muss vollständig ausgeglichen sein, nicht zwingend per Karte.
  if (typeof invoice.amount_due === 'number') {
    if (invoice.amount_paid !== invoice.amount_due || invoice.amount_remaining !== 0) return null;
  } else if (invoice.amount_paid !== accountRecurringAmount(parsed, prices)) return null;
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
    plan_key: parsed.planKey,
    addon_seats: parsed.addonSeats,
  };
}

export async function firstSubscriptionInvoice(
  stripe: Stripe,
  subscription: string,
  latest: Stripe.Invoice,
) {
  let first = latest;
  // Nach verspäteter Zustellung kann bereits die nächste Monatsrechnung vorliegen.
  if (latest.billing_reason === 'subscription_cycle') {
    const history = stripe.invoices.list({ subscription, status: 'paid', limit: 100 });
    for await (const invoice of history) {
      if (invoice.billing_reason === 'subscription_create' && invoice.currency === 'eur') {
        first = invoice;
        break;
      }
    }
  }
  if (first.billing_reason !== 'subscription_create') return undefined;
  if (!first.total_discount_amounts?.some((item) => item.amount > 0)) return first;
  try {
    return await stripe.invoices.retrieve(first.id, {
      expand: ['discounts.promotion_code', 'discounts.source.coupon'],
    });
  } catch {
    // Code und Laufzeit sind Zusatzangaben. Die geprüften Beträge liegen schon vor.
    console.error('Rabattdetails nicht verfügbar. Bestätigung enthält nur die Rechnungsbeträge.');
    return first;
  }
}

export async function reconcileAccount(
  stripe: Stripe,
  db: SupabaseClient,
  row: AccountBooking,
  id: string,
  prices: AccountPrices,
) {
  const sub = await stripe.subscriptions.retrieve(id, { expand: ['latest_invoice'] });
  if (sub.metadata.flipbase_addon) return handleCloudAddonEvent(stripe, db, row, sub);
  if (!accountSubscriptionOwned(sub, { ...row, subscription_id: row.subscription_id ?? id }))
    return;
  const period = accountPaidPeriod(sub, row, prices);
  const renewed = Boolean(
    period && (!row.paid_until || Date.parse(period.paid_until) > Date.parse(row.paid_until)),
  );
  const change = await paidAccountChange(stripe, db, row, sub, prices);
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  if (renewed && !row.paid_until && sub.metadata.legal_version && invoice)
    await confirmContract(db, 'subscription:' + row.checkout_attempt, {
      invoice: await firstSubscriptionInvoice(stripe, id, invoice),
    });
  const parsed = accountSubscriptionItems(sub, prices);
  // Die Beta-Freigabe betrifft die Buchung. Über das Vertragsende entscheidet Stripe.
  const status = sub.status;
  const cancelAt =
    sub.cancel_at ?? (sub.cancel_at_period_end ? parsed?.base.current_period_end : null);
  const cancelsAt = cancelAt ? new Date(cancelAt * 1000).toISOString() : null;
  // Alte Test-/Pilotdatensätze ohne Tarifspalten bleiben bis zur Migration lesbar.
  if (row.plan_key === undefined) {
    await update(db, row, {
      ...(renewed && period ? { paid_from: period.paid_from, paid_until: period.paid_until } : {}),
      subscription_id: id,
      subscription_status: status,
      cancels_at: cancelsAt,
    });
    return;
  }
  const paidInvoice = change?.invoiceId ?? (renewed && invoice ? invoice.id : null);
  const appliedPlan = change?.planKey ?? (renewed ? period!.plan_key : row.plan_key);
  const { error: applyError } = await db.rpc('account_subscription_apply', {
    p_actor: row.account_id,
    p_revision: row.revision,
    p_subscription_id: id,
    p_status: status,
    p_cancels_at: cancelsAt,
    p_plan_key: appliedPlan,
    p_paid_from: renewed ? period!.paid_from : row.paid_from,
    p_paid_until: renewed ? period!.paid_until : row.paid_until,
    p_invoice_id: paidInvoice,
    p_change_id: change?.id ?? null,
    p_proration_at: change ? new Date(change.prorationDate * 1000).toISOString() : null,
    p_addon_seats: parsed?.addonSeats ?? row.addon_seats ?? 0,
  });
  if (applyError) throw applyError;
  if (cancelsAt || row.cancels_at || ['canceled', 'incomplete_expired'].includes(status))
    await syncMembershipAddons(stripe, db, row, sub);
  await releaseAppliedAccountSchedule(stripe, db, row, sub, prices);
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
