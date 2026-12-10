import type Stripe from 'npm:stripe@23.2.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { accountPaidPeriod, type AccountBooking } from './account-subscription.ts';
import { type AccountPrices, validAccountPrice } from './account-subscription-plans.ts';

interface PilotStatus {
  state: 'none' | 'adoptable' | 'blocked';
  reason?: string | null;
  bookingId?: number | null;
  workspaceId?: string | null;
}

interface PilotBooking extends AccountBooking {
  workspace_id: string;
}

export interface PilotResolution {
  state: 'none' | 'adopted' | 'blocked';
  reason: string | null;
  workspaceId: string | null;
}

const objectId = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : (value?.id ?? null);

// Die Datenbank prüft alleinige Eigentümerschaft und die übrigen Reservierungen.
// Stripe bestätigt anschließend genau den vorhandenen bezahlten Vertrag.
// Die Übernahme erstellt weder Customer noch Subscription und ändert keinen Tarif.
export async function resolveAccountPilot(
  stripeClient: () => Stripe,
  db: SupabaseClient,
  actor: string,
  prices: AccountPrices,
): Promise<PilotResolution> {
  const { data, error } = await db.rpc('account_subscription_pilot_status', { p_actor: actor });
  if (error || !data) throw new Error('Bestehendes Cloud-Abo konnte nicht geprüft werden');
  const status = data as PilotStatus;
  if (status.state === 'none') return { state: 'none', reason: null, workspaceId: null };
  const blocked = (reason?: string | null): PilotResolution => ({
    state: 'blocked',
    reason: reason || 'Dein bestehendes Cloud-Abo muss vor einer neuen Buchung zugeordnet werden.',
    workspaceId: status.workspaceId ?? null,
  });
  if (status.state !== 'adoptable' || !status.bookingId || !status.workspaceId)
    return blocked(status.reason);
  const { data: booking, error: bookingError } = await db
    .from('cloud_beta_subscriptions')
    .select('*')
    .eq('id', status.bookingId)
    .maybeSingle();
  if (bookingError) throw bookingError;
  const row = booking as PilotBooking | null;
  if (
    !row?.subscription_id ||
    !row.customer_id ||
    row.account_id ||
    row.workspace_id !== status.workspaceId
  )
    return blocked(
      'Der Stand deines bestehenden Cloud-Abos hat sich geändert. Bitte erneut laden.',
    );
  let sub: Stripe.Subscription;
  try {
    sub = await stripeClient().subscriptions.retrieve(row.subscription_id, {
      expand: ['latest_invoice'],
    });
  } catch {
    return blocked(
      'Dein bestehendes Cloud-Abo kann gerade nicht mit Stripe abgeglichen werden. Bitte erneut versuchen.',
    );
  }
  const item = sub.items.data[0];
  // Ein archivierter Preis darf in seinem bestehenden Vertrag weiterlaufen;
  // hier wird kein neuer Preis verkauft. Betrag und Monatsintervall bleiben strikt.
  if (
    sub.id !== row.subscription_id ||
    objectId(sub.customer) !== row.customer_id ||
    sub.metadata.workspace_id !== row.workspace_id ||
    sub.metadata.attempt !== row.checkout_attempt ||
    (sub.metadata.flipbase_account && sub.metadata.flipbase_account !== actor) ||
    sub.status !== 'active' ||
    sub.collection_method !== 'charge_automatically' ||
    sub.pending_update ||
    sub.schedule ||
    sub.pause_collection ||
    sub.cancel_at ||
    sub.cancel_at_period_end ||
    sub.items.has_more ||
    sub.items.data.length !== 1 ||
    item.quantity !== 1 ||
    !validAccountPrice({ ...item.price, active: true }, 999)
  )
    return blocked(
      'Dein bestehendes Cloud-Abo benötigt vor dem Paketwechsel eine Prüfung. Es wird kein zweites Abo angelegt.',
    );
  const candidate: AccountBooking = {
    ...row,
    account_id: actor,
    plan_key: 'beta',
    seats: 1,
    addon_seats: 0,
    legacy_workspace_id: row.workspace_id,
    legacy_price_id: item.price.id,
  };
  const period = accountPaidPeriod(sub, candidate, prices);
  const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
  if (
    !period ||
    !invoice ||
    objectId(invoice.customer) !== row.customer_id ||
    objectId(invoice.parent?.subscription_details?.subscription) !== sub.id ||
    Date.parse(period.paid_from) > Date.now() ||
    Date.parse(period.paid_until) <= Date.now()
  )
    return blocked(
      'Für dein bestehendes Cloud-Abo fehlt noch die bestätigte Zahlung der laufenden Periode.',
    );
  const { data: adopted, error: adoptionError } = await db.rpc('account_subscription_adopt_pilot', {
    p_actor: actor,
    p_booking_id: row.id,
    p_revision: row.revision,
    p_subscription_id: sub.id,
    p_customer_id: row.customer_id,
    p_price_id: item.price.id,
    p_paid_from: period.paid_from,
    p_paid_until: period.paid_until,
    p_invoice_id: invoice.id,
  });
  if (adoptionError || !adopted)
    return blocked('Dein bestehendes Cloud-Abo wird noch zugeordnet. Bitte erneut laden.');
  return { state: 'adopted', reason: null, workspaceId: row.workspace_id };
}
