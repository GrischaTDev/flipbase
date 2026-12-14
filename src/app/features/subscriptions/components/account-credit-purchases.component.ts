import { createBookingConsent } from '../models/booking-consent';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { DatePipe } from '@angular/common';
import { LucidePause, LucidePlay, LucideSparkles } from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { PremiumEffectMotionService } from '../../../core/services/premium-effect-motion.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { AccountCreditPurchaseService, type CreditPack } from '../account-credit-purchase.service';
import { AccountSubscriptionService } from '../account-subscription.service';
import { money } from '../models/subscription-plans';
import { OfferHeaderComponent, type OfferHeaderTone } from './offer-header.component';

import { BookingConsentComponent } from './booking-consent.component';

@Component({
  selector: 'app-account-credit-purchases',
  imports: [
    ButtonComponent,
    CardComponent,
    ModalShellComponent,
    DatePipe,
    OfferHeaderComponent,
    BookingConsentComponent,
  ],
  templateUrl: './account-credit-purchases.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountCreditPurchasesComponent {
  protected readonly agreement = createBookingConsent(
    () => this.selectedCredits(),
    () => false,
  );
  readonly showOffers = input(false);
  private readonly auth = inject(AuthService);
  private readonly purchases = inject(AccountCreditPurchaseService);
  protected readonly billing = inject(AccountSubscriptionService);
  protected readonly motion = inject(PremiumEffectMotionService);
  private readonly route = inject(ActivatedRoute);
  private readonly returnParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly owner = computed(() => this.auth.currentUser()?.id);
  private readonly sessionId = computed(() => {
    const sessionId = this.returnParams().get('credit_checkout');
    return sessionId && /^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId) ? sessionId : null;
  });
  private readonly canceled = computed(() => this.returnParams().get('credit_cancel') === '1');
  private readonly subscriptionVersion = computed(() => {
    const plan = this.billing.subscription();
    return plan
      ? JSON.stringify([plan.paid, plan.planKey, plan.monthlyCredits, plan.paidUntil])
      : null;
  });
  private dialogOwner: string | undefined;
  private attempt = '';
  private polls = 0;
  protected readonly creditsIcon = LucideSparkles;
  protected readonly pauseIcon = LucidePause;
  protected readonly playIcon = LucidePlay;
  protected readonly packHeaderTones: Readonly<Partial<Record<number, OfferHeaderTone>>> = {
    500: 'blue',
    1200: 'green',
    3000: 'purple',
  };
  protected readonly money = money;
  protected readonly formatCredits = new Intl.NumberFormat('de-DE').format;
  protected readonly dialogOpen = signal(false);
  protected readonly selectedCredits = signal<number | null>(null);
  protected readonly pending = signal(false);
  protected readonly checkoutError = signal('');
  protected readonly status = resource({
    params: () =>
      this.owner() ? { owner: this.owner()!, sessionId: this.sessionId() } : undefined,
    loader: async ({ params, abortSignal }) => ({
      ...(await this.purchases.status(params.sessionId, abortSignal)),
      owner: params.owner,
      sessionId: params.sessionId,
    }),
  });
  protected readonly balance = computed(() => {
    const data = this.status.hasValue() ? this.status.value() : null;
    return data?.owner === this.owner() && data?.sessionId === this.sessionId() ? data : null;
  });
  protected readonly purchaseStatusText = computed(() => {
    const reason = this.balance()?.purchaseBlockedReason;
    if (reason === 'admin_live')
      return 'Für Administratorkonten sind Käufe im Livebetrieb deaktiviert.';
    if (reason === 'unavailable') return 'Credit-Käufe sind derzeit nicht verfügbar.';
    return '';
  });
  protected readonly canCheckout = computed(() => {
    const pack = this.balance()?.packs.find((item) => item.credits === this.selectedCredits());
    return (
      !!this.agreement.consent() &&
      !!pack &&
      this.canPurchase(pack) &&
      this.dialogOwner === this.owner()
    );
  });
  protected readonly receiptPending = computed(
    () => !!this.owner() && !!this.sessionId() && this.balance()?.receiptCredits == null,
  );
  protected readonly statusText = computed(() => {
    if (this.status.error()) return 'Das KI-Guthaben konnte nicht geladen werden.';
    const receipt = this.balance()?.receiptCredits;
    if (receipt === 0) return 'Zahlung erstattet.';
    if (receipt) return `${this.formatCredits(receipt)} KI-Credits gutgeschrieben.`;
    if (this.receiptPending()) return 'Zahlungsbestätigung steht aus.';
    if (this.canceled()) return 'Kauf abgebrochen.';
    return this.status.isLoading() ? 'KI-Guthaben wird geladen …' : '';
  });

  constructor() {
    let subscriptionOwner = this.owner();
    let previousVersion = this.subscriptionVersion();
    effect(() => {
      const owner = this.owner();
      const version = this.subscriptionVersion();
      if (subscriptionOwner !== owner) {
        subscriptionOwner = owner;
        previousVersion = null;
        return;
      }
      if (version === null) return;
      const changed = previousVersion !== null && previousVersion !== version;
      if (changed && this.status.isLoading()) return;
      previousVersion = version;
      if (changed) untracked(() => this.status.reload());
    });
    effect(() => {
      this.owner();
      this.sessionId();
      this.polls = 0;
      this.dialogOwner = undefined;
      this.attempt = '';
      this.dialogOpen.set(false);
      this.selectedCredits.set(null);
      this.checkoutError.set('');
      this.pending.set(false);
    });
    effect((onCleanup) => {
      if (!this.receiptPending() || this.status.isLoading() || this.polls >= 8) return;
      const timer = setTimeout(() => {
        this.polls++;
        this.status.reload();
      }, 2000);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected canPurchase(pack: CreditPack) {
    return pack.available && !this.balance()?.purchaseBlockedReason && !this.status.isLoading();
  }

  protected open(pack: CreditPack) {
    if (!this.canPurchase(pack) || !this.owner()) return;
    this.dialogOwner = this.owner();
    this.attempt = crypto.randomUUID();
    this.agreement.termsAccepted.set(false);
    this.selectedCredits.set(pack.credits);
    this.checkoutError.set('');
    this.dialogOpen.set(true);
  }

  protected close() {
    if (!this.pending()) this.dialogOpen.set(false);
  }

  protected async checkout() {
    const owner = this.owner();
    const credits = this.selectedCredits();
    const attempt = this.attempt;
    const consent = this.agreement.consent();
    if (!consent || !owner || !credits || !this.canCheckout() || this.pending()) return;
    this.pending.set(true);
    this.checkoutError.set('');
    try {
      const url = await this.purchases.checkout(credits, attempt, consent);
      if (this.owner() === owner && this.attempt === attempt) window.location.assign(url);
    } catch {
      if (this.owner() === owner && this.attempt === attempt)
        this.checkoutError.set('Die Kasse ist gerade nicht erreichbar.');
    } finally {
      if (this.owner() === owner && this.attempt === attempt) this.pending.set(false);
    }
  }
}
