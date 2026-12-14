import { AccountSubscriptionService } from './account-subscription.service';
import { NgOptimizedImage } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import {
  LucideDynamicIcon,
  LucideLock,
  LucidePause,
  LucidePlay,
  LucideRefreshCw,
} from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { PremiumEffectMotionService } from '../../core/services/premium-effect-motion.service';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { PlanCardComponent } from './components/plan-card.component';
import { PendingSubscriptionPaymentComponent } from './components/pending-subscription-payment.component';
import { SubscriptionBookingComponent } from './components/subscription-booking.component';
import {
  betaTotal,
  describeFeature,
  plans,
  type SubscriptionPlan,
} from './models/subscription-plans';
@Component({
  selector: 'app-subscription-plan-selection',
  imports: [
    NgOptimizedImage,
    LucideDynamicIcon,
    ButtonComponent,
    ModalShellComponent,
    PlanCardComponent,
    PendingSubscriptionPaymentComponent,
    SubscriptionBookingComponent,
  ],
  templateUrl: './subscription-plan-selection.component.html',
  styleUrl: './subscription-plan-selection.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionPlanSelectionComponent {
  readonly accountOnly = input(false);
  readonly billing = inject(AccountSubscriptionService);
  readonly plans = plans;
  readonly auth = inject(AuthService);
  readonly seats = signal<number | null>(1);
  readonly bookingSeats = signal<number | null>(null);
  readonly bookingPlan = signal<SubscriptionPlan | null>(null);
  readonly motion = inject(PremiumEffectMotionService);
  readonly paused = this.motion.paused;
  readonly pauseIcon = LucidePause;
  readonly playIcon = LucidePlay;
  readonly describeFeature = describeFeature;
  readonly detail = signal<ReturnType<typeof describeFeature> | null>(null);
  readonly highlights = [
    { icon: LucideLock, label: 'Zahlung über Stripe' },
    { icon: LucideRefreshCw, label: 'Monatlich kündbar' },
  ];
  // Aktivierte wiederkehrende Zahlungsarten. Stripe bestimmt die konkrete Auswahl pro Checkout.
  readonly paymentMethods = [
    { label: 'Apple Pay', icon: 'apple-pay' },
    { label: 'PayPal', icon: 'paypal' },
    { label: 'Visa', icon: 'visa' },
    { label: 'Mastercard', icon: 'mastercard' },
    { label: 'Amazon Pay', icon: 'amazon-pay' },
    { label: 'Klarna', icon: 'klarna' },
  ];
  readonly legalLinks = [
    { label: 'AGB', slug: 'agb' },
    { label: 'Datenschutz', slug: 'datenschutz' },
    { label: 'Widerrufsbelehrung', slug: 'widerrufsbelehrung' },
  ];
  constructor() {
    this.billing.message.set('');
    this.billing.state.reload();
  }
  canSelect(plan: SubscriptionPlan) {
    const state = this.billing.subscription();
    return !!(
      state?.availablePlans.includes(plan.id) &&
      (state.paid || state.canBook) &&
      !(state.paid && state.cancelsAt) &&
      !state.pendingChangeId &&
      !this.billing.pending()
    );
  }
  book(plan: SubscriptionPlan) {
    if (!this.canSelect(plan)) return;
    const n = plan.id === 'beta' && !this.billing.subscription()?.paid ? this.seats() : plan.seats;
    if (n === null || betaTotal(n) === null) return;
    this.bookingSeats.set(n);
    this.bookingPlan.set(plan);
  }
}
