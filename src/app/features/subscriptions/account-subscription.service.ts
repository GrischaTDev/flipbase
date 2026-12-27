import { accountSubscriptionStatus } from './account-subscription-status';
import type { BookingConsent, SubscriptionCheckout } from './models/booking-consent';
import { Injectable, computed, effect, inject, resource, signal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { LastKnownValuesService } from '../../core/services/last-known-values.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import {
  isSubscriptionPlanKey,
  subscriptionPlan,
  type SubscriptionPlanKey,
} from './models/subscription-plans';

export interface SubscriptionTeamMember {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'member' | 'accountant';
  invitation: boolean;
}

export interface AccountSubscription {
  team?: { members: SubscriptionTeamMember[] };
  paid: boolean;
  canBook: boolean;
  eligible: boolean;
  capacity: number;
  seats: number;
  used: number;
  status: string | null;
  cancelsAt: string | null;
  paidUntil: string | null;
  hasCustomer: boolean;
  planKey: SubscriptionPlanKey | null;
  monthlyCredits: number;
  includedSeats: number;
  includedUsed: number;
  includedFree: number;
  cloudAccountBookings?: {
    gift?: boolean;
    quantity: number;
    paidUntil: string | null;
    cancelsAt: string | null;
  }[];
  addonSeats: number;
  addonUsed: number;
  availablePlans: SubscriptionPlanKey[];
  availableAddonPlans: SubscriptionPlanKey[];
  additionalSeatPriceCents: number | null;
  canBuyAdditionalSeats?: boolean;
  pendingChangeKind?: 'upgrade' | 'downgrade' | 'addon' | null;
  pendingChange: {
    planKey: SubscriptionPlanKey;
    effectiveAt: string;
    teamRemovalIds?: string[];
  } | null;
  pendingChangeId: string | null;
  pendingChangeStatus: 'processing' | 'pending_payment' | 'scheduled' | null;
  pendingPayment?: {
    amountDueCents: number;
    targetPlanKey: SubscriptionPlanKey;
    additionalSeats?: number;
  } | null;
}

export interface SubscriptionChangeQuote {
  teamRemovalIds?: string[];
  id: string;
  kind: 'upgrade' | 'downgrade';
  fromPlanKey: SubscriptionPlanKey;
  toPlanKey: SubscriptionPlanKey;
  periodStart: string;
  periodEnd: string;
  prorationDate: number;
  expiresAt: string;
  currency: string;
  creditAmountCents: number;
  chargeAmountCents: number;
  amountDueCents: number;
  nextAmountCents: number;
  nextTotalCents?: number;
  adjustmentAmountCents?: number;
  adjustmentLabel?: string;
  creditGrant: number;
  creditsAvailableBefore: number;
  creditsAvailableAfter: number;
  includedSeats: number;
  includedUsed: number;
  includedFree: number;
  addonSeats: number;
  addonUsed: number;
  canConfirm: boolean;
  reason?: string;
  lines: { description: string; amountCents: number }[];
  effectiveAt: string;
}

export interface CloudAccountQuote extends Omit<SubscriptionChangeQuote, 'kind'> {
  kind: 'addon';
  additionalSeats: number;
  nextBillingAt: string;
}

interface SubscriptionChangeResult {
  status: 'applied' | 'pending_payment' | 'scheduled';
  url?: string;
  effectiveAt: string;
}

async function changeErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (
    error &&
    typeof error === 'object' &&
    'context' in error &&
    error.context instanceof Response &&
    error.context.status === 409
  ) {
    const body: unknown = await error.context
      .clone()
      .json()
      .catch(() => null);
    if (
      body &&
      typeof body === 'object' &&
      'error' in body &&
      ['invalid_promotion', 'subscription_change_unavailable', 'subscription_exists'].includes(
        String(body.error),
      ) &&
      'message' in body &&
      typeof body.message === 'string'
    )
      return body.message;
  }
  return fallback;
}

/** So lange gilt ein vor dem Öffnen geprüfter Stand beim Erzeugen der Seite als frisch. */
const JUST_CHECKED_MS = 10_000;
const SHOWN_PLAN = 'subscription-shown-plan';

interface ShownPlan {
  readonly paid: boolean;
  readonly planKey: SubscriptionPlanKey | null;
  readonly addonPlans: readonly SubscriptionPlanKey[];
  readonly seatPriceCents: number | null;
}

@Injectable({ providedIn: 'root' })
export class AccountSubscriptionService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly lastKnown = inject(LastKnownValuesService);
  private paymentErrorId: number | null = null;
  private checkedAt = 0;
  readonly pending = signal(false);
  readonly message = signal('');
  readonly state = resource({
    params: () => this.auth.currentUser()?.id,
    loader: async () => {
      const data = await accountSubscriptionStatus(this.client);
      this.checkedAt = Date.now();
      const planKey = isSubscriptionPlanKey(data.planKey) ? data.planKey : null;
      return {
        ...data,
        planKey,
        monthlyCredits: data.monthlyCredits ?? subscriptionPlan(planKey)?.credits ?? 0,
        includedSeats: data.includedSeats ?? 0,
        includedUsed: data.includedUsed ?? 0,
        includedFree: data.includedFree ?? 0,
        addonSeats: data.addonSeats ?? 0,
        addonUsed: data.addonUsed ?? 0,
        availablePlans: Array.isArray(data.availablePlans)
          ? data.availablePlans.filter(isSubscriptionPlanKey)
          : [],
        availableAddonPlans: Array.isArray(data.availableAddonPlans)
          ? data.availableAddonPlans.filter(isSubscriptionPlanKey)
          : [],
        additionalSeatPriceCents:
          Number.isSafeInteger(data.additionalSeatPriceCents) &&
          (data.additionalSeatPriceCents ?? 0) > 0
            ? data.additionalSeatPriceCents
            : null,
        pendingChange: data.pendingChange ?? null,
        pendingChangeId: typeof data.pendingChangeId === 'string' ? data.pendingChangeId : null,
        pendingChangeStatus: data.pendingChangeStatus ?? null,
      };
    },
  });
  readonly subscription = computed(() => (this.state.hasValue() ? this.state.value() : null));
  /**
   * Nur zur Anzeige der Tarife, beim Neuladen zuerst vom Gerät. Buchungen verwenden immer den
   * geprüften Stand aus `subscription`.
   */
  readonly shownPlan = computed<ShownPlan | null>(() => {
    const current = this.subscription();
    return current
      ? {
          paid: current.paid === true,
          planKey: current.planKey,
          addonPlans: current.availableAddonPlans,
          seatPriceCents: current.additionalSeatPriceCents,
        }
      : this.lastKnown.readFromDevice<ShownPlan>(SHOWN_PLAN);
  });
  readonly plannedTeamRemovals = computed(() => {
    const account = this.subscription();
    const ids = account?.pendingChange?.teamRemovalIds ?? [];
    return (
      account?.team?.members
        .filter((member) => ids.includes(member.id))
        .map((member) =>
          member.invitation ? 'Einladung an ' + member.email : member.name || member.email,
        ) ?? []
    );
  });
  readonly resumableChangeId = computed(() => {
    const state = this.subscription();
    return state && ['processing', 'pending_payment'].includes(state.pendingChangeStatus ?? '')
      ? state.pendingChangeId
      : null;
  });
  readonly pendingPayment = computed(() => {
    const state = this.subscription();
    const payment = state?.pendingPayment;
    if (
      state?.pendingChangeStatus !== 'pending_payment' ||
      !state.pendingChangeId ||
      !payment ||
      !Number.isSafeInteger(payment.amountDueCents) ||
      payment.amountDueCents <= 0 ||
      !isSubscriptionPlanKey(payment.targetPlanKey)
    )
      return null;
    const kind = state.pendingChangeKind;
    if (kind !== 'upgrade' && kind !== 'addon') return null;
    if (
      kind === 'addon' &&
      (!Number.isSafeInteger(payment.additionalSeats) || (payment.additionalSeats ?? 0) < 1)
    )
      return null;
    return { ...payment, quoteId: state.pendingChangeId, kind };
  });

  constructor() {
    effect(() => {
      if (this.subscription()) this.lastKnown.storeOnDevice(SHOWN_PLAN, this.shownPlan());
    });
  }

  /** Beim Öffnen einer Seite; den gerade dafür vorbereiteten Stand liest sie nicht noch einmal. */
  refreshOnOpen(): void {
    if (!this.subscription() || Date.now() - this.checkedAt > JUST_CHECKED_MS) this.state.reload();
  }

  async open(
    action: 'account_checkout' | 'account_portal' | 'account_cancel',
    planKey?: SubscriptionPlanKey,
    additionalSeats = 0,
    consent?: BookingConsent | SubscriptionCheckout,
    discountCode?: string,
  ) {
    if (this.pending()) return;
    const owner = this.auth.currentUser()?.id;
    if (!owner) return;
    this.pending.set(true);
    this.message.set('');
    try {
      const { data, error } = await this.client.functions.invoke<{ url: string }>('cloud-billing', {
        body: {
          action,
          ...consent,
          ...(action === 'account_checkout' && discountCode ? { discountCode } : {}),
          ...(planKey === undefined ? {} : { planKey, additionalSeats }),
        },
      });
      if (error) throw error;
      if (!data?.url) throw new Error();
      const url = new URL(data.url);
      if (
        url.protocol !== 'https:' ||
        url.host !==
          (action === 'account_checkout' ? 'checkout.stripe.com' : 'billing.stripe.com') ||
        url.username ||
        url.password
      )
        throw new Error();
      if (this.auth.currentUser()?.id === owner) window.location.assign(url.href);
    } catch (error) {
      if (this.auth.currentUser()?.id === owner) {
        const message = await changeErrorMessage(
          error,
          action === 'account_checkout'
            ? 'Die Buchung konnte nicht gestartet werden. Bitte prüfe die Verfügbarkeit und versuche es erneut.'
            : 'Das Kundenportal ist gerade nicht erreichbar.',
        );
        if (this.auth.currentUser()?.id === owner) {
          this.message.set(message);
          this.state.reload();
        }
      }
    } finally {
      this.pending.set(false);
    }
  }

  async previewChange(
    planKey: SubscriptionPlanKey,
    signal: AbortSignal,
    teamRemovalIds: readonly string[] = [],
  ) {
    const owner = this.auth.currentUser()?.id;
    const { data, error } = await this.client.functions.invoke<{
      quote: SubscriptionChangeQuote;
    }>('cloud-billing', {
      body: {
        action: 'account_change_preview',
        planKey,
        ...(teamRemovalIds.length ? { teamRemovalIds } : {}),
      },
      signal,
    });
    if (!signal.aborted && error && owner && this.auth.currentUser()?.id === owner) {
      const message = await changeErrorMessage(
        error,
        'Der Paketwechsel konnte nicht berechnet werden. Bitte aktualisiere die Vorschau.',
      );
      if (!signal.aborted && this.auth.currentUser()?.id === owner) this.message.set(message);
    }
    if (
      signal.aborted ||
      error ||
      !owner ||
      this.auth.currentUser()?.id !== owner ||
      typeof data?.quote?.id !== 'string' ||
      (data.quote.canConfirm && !data.quote.id) ||
      data.quote.toPlanKey !== planKey ||
      (data.quote.teamRemovalIds !== undefined && !Array.isArray(data.quote.teamRemovalIds)) ||
      (data.quote.teamRemovalIds?.length ?? 0) !== teamRemovalIds.length ||
      teamRemovalIds.some((id) => !data.quote.teamRemovalIds?.includes(id)) ||
      (teamRemovalIds.length > 0 && data.quote.kind !== 'downgrade') ||
      !['upgrade', 'downgrade'].includes(data.quote.kind) ||
      typeof data.quote.canConfirm !== 'boolean'
    )
      throw new Error(
        'Der Paketwechsel konnte nicht berechnet werden. Bitte aktualisiere die Vorschau.',
      );
    return data.quote;
  }

  async previewAddons(additionalSeats: number): Promise<CloudAccountQuote | null> {
    const owner = this.auth.currentUser()?.id;
    const state = this.subscription();
    if (
      !owner ||
      this.pending() ||
      !state?.canBuyAdditionalSeats ||
      !state.paid ||
      state.status !== 'active' ||
      !Number.isSafeInteger(additionalSeats) ||
      additionalSeats < 1 ||
      additionalSeats + state.seats > state.capacity
    )
      return null;
    this.pending.set(true);
    this.message.set('');
    try {
      const { data, error } = await this.client.functions.invoke<{ quote: CloudAccountQuote }>(
        'cloud-billing',
        {
          body: { action: 'account_addon_preview', additionalSeats },
        },
      );
      if (error) throw error;
      const quote = data?.quote;
      if (
        !quote ||
        quote.kind !== 'addon' ||
        !quote.id ||
        !quote.canConfirm ||
        quote.fromPlanKey !== state.planKey ||
        quote.toPlanKey !== state.planKey ||
        quote.additionalSeats !== additionalSeats ||
        quote.addonSeats !== state.addonSeats + additionalSeats ||
        quote.currency !== 'eur' ||
        !Number.isSafeInteger(quote.amountDueCents) ||
        quote.amountDueCents !== additionalSeats * (state.additionalSeatPriceCents ?? 0) ||
        quote.amountDueCents <= 0 ||
        quote.nextAmountCents !== quote.amountDueCents ||
        !Number.isFinite(Date.parse(quote.nextBillingAt)) ||
        !Number.isFinite(Date.parse(quote.expiresAt))
      )
        throw new Error();
      return this.auth.currentUser()?.id === owner && this.subscription() === state ? quote : null;
    } catch (error) {
      const message = await changeErrorMessage(
        error,
        'Preis gerade nicht verfügbar. Bitte versuche es erneut.',
      );
      if (this.auth.currentUser()?.id === owner) this.message.set(message);
      return null;
    } finally {
      this.pending.set(false);
    }
  }

  async confirmChange(
    quoteId: string,
    consent?: BookingConsent,
    addon = this.subscription()?.pendingChangeKind === 'addon',
  ): Promise<SubscriptionChangeResult | null> {
    if (this.pending()) return null;
    const owner = this.auth.currentUser()?.id;
    if (!owner) return null;
    this.pending.set(true);
    this.dismissPaymentError();
    this.message.set('');
    let failureMessage = addon
      ? 'Buchung nicht bestätigt. Bitte prüfe dein Abo.'
      : 'Der Paketwechsel konnte nicht bestätigt werden. Bitte aktualisiere die Vorschau.';
    try {
      const { data, error } = await this.client.functions.invoke<SubscriptionChangeResult>(
        'cloud-billing',
        { body: { action: 'account_change_confirm', quoteId, ...consent } },
      );
      if (error) failureMessage = await changeErrorMessage(error, failureMessage);
      if (error || !data || !['applied', 'pending_payment', 'scheduled'].includes(data.status))
        throw new Error();
      if (owner !== this.auth.currentUser()?.id) return null;
      if (data.url) {
        const url = new URL(data.url);
        if (
          url.protocol !== 'https:' ||
          url.host !== 'invoice.stripe.com' ||
          url.username ||
          url.password
        )
          throw new Error();
        window.location.assign(url.href);
      }
      if (data.status !== 'pending_payment')
        this.message.set(
          addon
            ? 'Buchung bestätigt.'
            : data.status === 'scheduled'
              ? 'Paketwechsel zum nächsten Abrechnungszeitraum vorgemerkt.'
              : 'Paketwechsel bestätigt.',
        );
      this.state.reload();
      return data;
    } catch {
      if (owner === this.auth.currentUser()?.id) {
        this.message.set(failureMessage);
        this.state.reload();
      }
      return null;
    } finally {
      this.pending.set(false);
    }
  }

  private dismissPaymentError() {
    if (this.paymentErrorId !== null) this.toast.dismiss(this.paymentErrorId);
    this.paymentErrorId = null;
  }

  async cancelPayment(quoteId: string) {
    const owner = this.auth.currentUser()?.id;
    const payment = this.pendingPayment();
    if (!owner || this.pending() || this.state.isLoading() || payment?.quoteId !== quoteId) return;
    this.pending.set(true);
    this.dismissPaymentError();
    this.message.set('');
    try {
      const { data, error } = await this.client.functions.invoke<{ status: string }>(
        'cloud-billing',
        { body: { action: 'account_payment_cancel', quoteId } },
      );
      if (error || data?.status !== 'cancelled') throw error ?? new Error();
      if (owner === this.auth.currentUser()?.id)
        this.toast.success(
          payment.kind === 'addon' ? 'Nachbuchung abgebrochen.' : 'Wechsel abgebrochen.',
        );
    } catch (error) {
      const message = await changeErrorMessage(
        error,
        'Abbruch nicht bestätigt. Bitte prüfe dein Abo.',
      );
      if (owner === this.auth.currentUser()?.id) this.paymentErrorId = this.toast.error(message);
    } finally {
      if (owner === this.auth.currentUser()?.id) this.state.reload();
      this.pending.set(false);
    }
  }

  async cancelPlannedChange() {
    if (this.pending()) return;
    const owner = this.auth.currentUser()?.id;
    if (!owner) return;
    this.pending.set(true);
    this.message.set('');
    try {
      const { data, error } = await this.client.functions.invoke<{ status: string }>(
        'cloud-billing',
        { body: { action: 'account_change_cancel' } },
      );
      if (error || data?.status !== 'cancelled') throw new Error();
      if (owner === this.auth.currentUser()?.id) {
        this.message.set('Geplanter Paketwechsel aufgehoben. Dein aktuelles Paket läuft weiter.');
        this.state.reload();
      }
    } catch {
      if (owner === this.auth.currentUser()?.id)
        this.message.set('Der geplante Paketwechsel konnte nicht aufgehoben werden.');
    } finally {
      this.pending.set(false);
    }
  }
}
