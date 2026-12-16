import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { referralCode, rememberReferral } from '../models/referral-link';
import { subscriptionCheckoutNotice } from '../../../../../supabase/functions/cloud-billing/subscription-checkout-notice';
import { legalVersion } from '../../../core/models/flipbase-legal-documents';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { createBookingConsent } from '../models/booking-consent';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  inject,
  linkedSignal,
  signal,
  output,
  resource,
} from '@angular/core';
import { LucideDynamicIcon, LucideUser } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { AccountSubscriptionService } from '../account-subscription.service';
import { SubscriptionTeamSelectionComponent } from './subscription-team-selection.component';
import {
  money,
  requiredTeamRemovals,
  subscriptionPlan,
  subscriptionTotal,
  type SubscriptionPlan,
} from '../models/subscription-plans';
import { CloudSeatCountComponent } from './cloud-seat-count.component';
import { BookingConsentComponent } from './booking-consent.component';
import { SubscriptionTermsComponent } from './subscription-terms.component';

@Component({
  selector: 'app-subscription-booking',
  imports: [
    TextFieldComponent,
    ButtonComponent,
    ModalShellComponent,
    CloudSeatCountComponent,
    CustomCheckboxComponent,
    LucideDynamicIcon,
    DatePipe,
    BookingConsentComponent,
    SubscriptionTermsComponent,
    SubscriptionTeamSelectionComponent,
  ],
  templateUrl: './subscription-booking.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionBookingComponent {
  readonly discount = signal(referralCode());
  readonly notice = subscriptionCheckoutNotice;
  readonly userIcon = LucideUser;
  readonly agreement = createBookingConsent(
    () => this.quote()?.id ?? this.plan().id + ':' + this.extras(),
    () => this.quote()?.kind !== 'downgrade',
  );
  readonly billing = inject(AccountSubscriptionService);
  readonly plan = input.required<SubscriptionPlan>();
  readonly seats = input.required<number>();
  readonly identity = input.required<string>();
  readonly closed = output<void>();
  readonly extras = linkedSignal<number | null>(() => this.seats() - this.plan().seats);
  readonly changing = computed(() => this.billing.subscription()?.paid === true);
  readonly teamMembers = computed(() => this.billing.subscription()?.team?.members ?? []);
  readonly requiredRemovals = computed(() => {
    const current = subscriptionPlan(this.billing.subscription()?.planKey);
    return this.changing() && current && current.price > this.plan().price
      ? requiredTeamRemovals(this.teamMembers(), this.plan())
      : 0;
  });
  readonly teamRemovalIds = linkedSignal({
    // Bei einer bloßen Preisaktualisierung bleibt die ausdrücklich getroffene Wahl erhalten.
    source: () => JSON.stringify([this.plan().id, this.teamMembers()]),
    computation: (): readonly string[] => [],
  });
  readonly selectionComplete = computed(() => {
    const ids = this.teamRemovalIds();
    return (
      ids.length === this.requiredRemovals() &&
      new Set(ids).size === ids.length &&
      ids.every((id) =>
        this.teamMembers().some((m) => m.id === id && (m.role === 'admin' || m.role === 'member')),
      )
    );
  });
  readonly quoteRequest = resource({
    params: () =>
      this.changing() && this.selectionComplete()
        ? { planKey: this.plan().id, removalIds: this.teamRemovalIds() }
        : undefined,
    loader: ({ params, abortSignal }) =>
      params.removalIds.length
        ? this.billing.previewChange(params.planKey, abortSignal, params.removalIds)
        : this.billing.previewChange(params.planKey, abortSignal),
  });
  readonly quote = computed(() =>
    this.quoteRequest.hasValue() ? this.quoteRequest.value() : null,
  );
  readonly extraPrice = computed(() => {
    const state = this.billing.subscription();
    return state?.availableAddonPlans.includes(this.plan().id)
      ? state.additionalSeatPriceCents
      : null;
  });
  readonly total = computed(() => subscriptionTotal(this.plan(), this.extras(), this.extraPrice()));
  readonly startRequested = linkedSignal({
    source: () =>
      this.changing() ? null : this.plan().id + ':' + this.total() + ':' + this.discount(),
    computation: () => false,
  });
  readonly availability = computed(() => {
    const state = this.billing.subscription();
    if (this.billing.message()) return this.billing.message();
    if (this.billing.state.error()) return 'Abodaten konnten nicht geladen werden.';
    if (!state) return 'Verfügbarkeit wird geprüft …';
    if (this.changing()) {
      if (this.quoteRequest.error())
        return 'Der Paketwechsel konnte nicht berechnet werden. Bitte aktualisiere die Vorschau.';
      if (this.quoteRequest.isLoading()) return 'Paketwechsel wird berechnet …';
      if (this.quote()?.canConfirm === false)
        return (
          this.quote()?.reason || 'Für das gewählte Paket sind noch zu viele Inklusivplätze belegt.'
        );
      return '';
    }
    if (!state.canBook || !state.availablePlans.includes(this.plan().id))
      return 'Dieses Paket ist derzeit nicht buchbar.';
    if (this.extras() === null || this.extras()! < 0 || !Number.isSafeInteger(this.extras()))
      return 'Gib eine gültige Anzahl ab 0 ein.';
    if (this.extras()! > 0 && this.extraPrice() === null)
      return 'Weitere Cloud-Konten sind gerade nicht verfügbar.';
    if (this.extras()! + this.plan().seats > state.capacity)
      return state.capacity === 0
        ? 'Zurzeit ist kein Cloud-Konto frei.'
        : 'Verfügbare Cloud-Konten: ' + state.capacity;
    return '';
  });
  readonly canCheckout = computed(() => {
    if (this.billing.pending()) return false;
    if (this.changing())
      return (
        this.selectionComplete() &&
        !!this.agreement.consent() &&
        !!this.quote()?.canConfirm &&
        !this.quoteRequest.isLoading() &&
        !this.quoteRequest.error()
      );
    const state = this.billing.subscription();
    return !!(
      this.startRequested() &&
      state?.canBook &&
      state.availablePlans.includes(this.plan().id) &&
      this.total() !== null &&
      (this.extras() ?? 0) + this.plan().seats <= state.capacity
    );
  });
  readonly actionLabel = computed(() => {
    const quote = this.quote();
    if (!this.changing()) return 'Weiter zur Zahlung';
    if (quote?.kind === 'downgrade' || quote?.amountDueCents === 0)
      return 'Zahlungspflichtig wechseln';
    return quote
      ? `${money(quote.amountDueCents)} bezahlen und wechseln`
      : 'Paketwechsel bestätigen';
  });
  readonly money = money;
  readonly formatCredits = new Intl.NumberFormat('de-DE').format;

  constructor() {
    this.billing.message.set('');
    this.billing.state.reload();
  }
  selectTeamRemovals(ids: readonly string[]) {
    this.billing.message.set('');
    this.teamRemovalIds.set(ids);
  }
  refreshPreview() {
    this.billing.message.set('');
    this.quoteRequest.reload();
    this.billing.state.reload();
  }
  async checkout() {
    if (!this.canCheckout()) return;
    if (!this.changing()) {
      const code = this.discount().trim().toUpperCase();
      rememberReferral(code);
      await this.billing.open(
        'account_checkout',
        this.plan().id,
        this.extras() ?? 0,
        {
          legalVersion,
          termsNotice: this.notice.version,
          immediateStart: true,
        },
        ...(code ? [code] : []),
      );
      return;
    }
    const consent = this.agreement.consent();
    const quote = this.quote();
    if (!quote || !consent) return;
    if (Date.parse(quote.expiresAt) <= Date.now()) {
      this.billing.message.set(
        'Die Vorschau ist abgelaufen. Bitte berechne den Paketwechsel erneut.',
      );
      return;
    }
    const result = await this.billing.confirmChange(quote.id, consent);
    if (result) this.closed.emit();
  }
  close() {
    if (!this.billing.pending()) this.closed.emit();
  }
}
