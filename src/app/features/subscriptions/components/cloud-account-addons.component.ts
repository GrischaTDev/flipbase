import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  afterNextRender,
  Injector,
  DestroyRef,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  LucideCloud,
  LucideDynamicIcon,
  LucideLayers,
  LucideMessageCircle,
  LucidePackage,
  LucideRefreshCw,
  LucideRepeat,
  LucideStore,
} from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import {
  AccountSubscriptionService,
  type CloudAccountQuote,
} from '../account-subscription.service';
import { money, subscriptionPlan } from '../models/subscription-plans';
import { CloudSeatCountComponent } from './cloud-seat-count.component';
import { OfferHeaderComponent } from './offer-header.component';
import { PendingSubscriptionPaymentComponent } from './pending-subscription-payment.component';

import { createBookingConsent, type BookingConsent } from '../models/booking-consent';
import { BookingConsentComponent } from './booking-consent.component';
import { SubscriptionTermsComponent } from './subscription-terms.component';
import { SubscriptionOfferFooterComponent } from './subscription-offer-footer.component';

@Component({
  selector: 'app-cloud-account-addons',
  templateUrl: './cloud-account-addons.component.html',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    LucideDynamicIcon,
    ModalShellComponent,
    CloudSeatCountComponent,
    OfferHeaderComponent,
    PendingSubscriptionPaymentComponent,
    BookingConsentComponent,
    SubscriptionOfferFooterComponent,
    SubscriptionTermsComponent,
    DatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CloudAccountAddonsComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  readonly billing = inject(AccountSubscriptionService);
  readonly state = this.billing.subscription;
  readonly plan = computed(() => subscriptionPlan(this.state()?.planKey));
  readonly cloudIcon = LucideCloud;
  protected readonly capabilities = [
    {
      icon: LucideStore,
      title: 'Kleiderschrank & Inserate',
      description: 'Bearbeite aktive Artikel und veröffentliche neue Listings direkt je Konto.',
    },
    {
      icon: LucideMessageCircle,
      title: 'Postfach & Favoriten',
      description:
        'Beantworte Nachrichten zentral und nutze automatische Favoritennachrichten und Preisangebote.',
    },
    {
      icon: LucidePackage,
      title: 'Verkäufe & Versandscheine',
      description: 'Ordne Bestellungen deinem Bestand zu und lade Versandscheine direkt herunter.',
    },
    {
      icon: LucideRepeat,
      title: 'Geplante Relistings',
      description: 'Bereite Relistings vor und veröffentliche sie zum gewünschten Termin.',
    },
  ] as const;
  protected readonly includedTiers = [
    { name: 'Beta', seats: 'ab 1 Konto' },
    { name: 'Standard', seats: '1 Konto' },
    { name: 'Pro', seats: '3 Konten' },
    { name: 'Ultra', seats: '6 Konten' },
  ] as const;
  protected readonly highlights = [
    {
      icon: LucideLayers,
      title: 'Flexibel erweiterbar',
      description: 'Buche jederzeit weitere Cloud-Konten zu deinem aktiven Abo hinzu.',
    },
    {
      icon: LucideRefreshCw,
      title: 'Monatlich kündbar',
      description: 'Jede Nachbuchung läuft im eigenen Abrechnungsmonat und endet flexibel.',
    },
    {
      icon: LucideCloud,
      title: 'Ein zentrales Konto',
      description:
        'Alle verbundenen Vinted-Konten nutzen denselben Bestand und dieselbe Buchhaltung.',
    },
  ] as const;
  readonly money = money;
  readonly count = signal<number | null>(1);
  readonly quote = linkedSignal({
    source: this.state,
    computation: (): CloudAccountQuote | null => null,
  });
  readonly agreement = createBookingConsent(
    () => this.quote()?.id ?? null,
    () => true,
  );
  readonly limit = computed(() => {
    const state = this.state();
    return state ? Math.max(0, Math.min(state.capacity, 99999) - state.seats) : 0;
  });
  readonly available = computed(() => {
    const state = this.state();
    return !!(
      state?.paid &&
      state.status === 'active' &&
      state.planKey &&
      !state.cancelsAt &&
      !state.pendingChangeId &&
      !state.pendingChange &&
      state.additionalSeatPriceCents &&
      state.canBuyAdditionalSeats &&
      this.limit() > 0
    );
  });
  readonly valid = computed(() => {
    const count = this.count();
    return count !== null && Number.isSafeInteger(count) && count > 0 && count <= this.limit();
  });
  readonly status = computed(() => {
    const state = this.state();
    if (this.billing.message()) return this.billing.message();
    if (this.billing.state.error()) return 'Dein Abo konnte nicht geladen werden.';
    if (!state) return 'Abo wird geladen …';
    if (state.pendingChangeId || state.pendingChange)
      return state.pendingChangeKind === 'addon'
        ? 'Deine Buchung ist noch offen.'
        : state.pendingChange
          ? 'Ein Tarifwechsel ist vorgemerkt.'
          : 'Dein Tarifwechsel ist noch offen.';
    if (!state.paid || state.status !== 'active')
      return 'Für weitere Cloud-Konten brauchst du ein aktives Abo.';
    if (state.cancelsAt) return 'Für dein Abo ist eine Kündigung vorgemerkt.';
    if (!this.limit()) return 'Du hast bereits alle verfügbaren Cloud-Konten gebucht.';
    if (!this.available()) return 'Weitere Cloud-Konten sind gerade nicht verfügbar.';
    if (!this.valid())
      return this.limit() === 1
        ? 'Du kannst noch 1 Konto buchen.'
        : 'Gib eine ganze Zahl von 1 bis ' + this.limit() + ' ein.';
    return '';
  });

  constructor() {
    this.billing.message.set('');
    this.billing.refreshOnOpen();
  }
  setCount(count: number | null) {
    this.count.set(count);
    this.billing.message.set('');
  }
  async preview(event: MouseEvent) {
    const trigger = event.currentTarget;
    const count = this.count();
    if (!count || !this.valid() || !this.available() || this.billing.pending()) return;
    const quote = await this.billing.previewAddons(count);
    if (this.destroyRef.destroyed) return;
    // Der Ladezustand deaktiviert den Auslöser. Erst nach dem Rendern
    // kann der Dialog ihn wieder als Rücksprungziel übernehmen.
    afterNextRender(
      () => {
        if (
          !(trigger instanceof HTMLElement) ||
          !trigger.isConnected ||
          this.count() !== count ||
          !this.available()
        )
          return;
        trigger.focus({ preventScroll: true });
        if (quote) this.quote.set(quote);
      },
      { injector: this.injector },
    );
  }
  async confirm() {
    const quote = this.quote();
    const consent = this.agreement.consent();
    if (!quote || !consent || !this.available() || this.billing.pending()) return;
    if (Date.parse(quote.expiresAt) <= Date.now()) {
      this.quote.set(null);
      this.billing.message.set('Bitte prüfe den Preis erneut.');
      return;
    }
    await this.completeBooking(quote.id, consent);
  }

  async completeBooking(id: string, consent?: BookingConsent) {
    const result = await this.billing.confirmChange(id, consent, true);
    this.quote.set(null);
    if (result?.status === 'applied') this.count.set(1);
  }
}
