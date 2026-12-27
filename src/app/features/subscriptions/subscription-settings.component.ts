import { BookingLegalLinksComponent } from './components/booking-legal-links.component';
import { AccountSubscriptionService } from './account-subscription.service';
import { ActivatedRoute } from '@angular/router';
import { DatePipe } from '@angular/common';
import { LucideExternalLink } from '@lucide/angular';
import { ChangeDetectionStrategy, Component, effect, computed, inject, input } from '@angular/core';
import { CardComponent } from '../../shared/components/card/card.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { AccountCreditPurchasesComponent } from './components/account-credit-purchases.component';
import { PendingSubscriptionPaymentComponent } from './components/pending-subscription-payment.component';
import { subscriptionPlan } from './models/subscription-plans';

@Component({
  selector: 'app-subscription-settings',
  imports: [
    BookingLegalLinksComponent,
    CardComponent,
    ButtonComponent,
    DatePipe,
    AccountCreditPurchasesComponent,
    PendingSubscriptionPaymentComponent,
  ],
  templateUrl: './subscription-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionSettingsComponent {
  readonly accountOnly = input(false);
  readonly billing = inject(AccountSubscriptionService);
  readonly externalLinkIcon = LucideExternalLink;
  readonly formatCredits = new Intl.NumberFormat('de-DE').format;
  readonly planName = (key: string | null) => subscriptionPlan(key)?.name ?? 'Abonnement';
  private readonly returnParams = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly returnedFromCheckout = this.returnParams.get('checkout') === 'success';
  private readonly returnedFromCancellation = this.returnParams.get('cancellation') === 'returned';
  private attempts = 0;
  readonly awaitingPayment = computed(
    () => this.returnedFromCheckout && !this.billing.subscription()?.paid,
  );
  readonly awaitingCancellation = computed(() => {
    const plan = this.billing.subscription();
    return this.returnedFromCancellation && !plan?.cancelsAt && plan?.status !== 'canceled';
  });
  readonly cancellationConfirmed = computed(
    () => this.returnedFromCancellation && !!this.billing.subscription()?.cancelsAt,
  );
  readonly canCancel = computed(() => {
    const plan = this.billing.subscription();
    return !!(
      plan?.hasCustomer &&
      !plan.cancelsAt &&
      ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(plan.status ?? '')
    );
  });
  constructor() {
    this.billing.message.set('');
    this.billing.refreshOnOpen();
    effect((onCleanup) => {
      if (
        (!this.awaitingPayment() && !this.awaitingCancellation()) ||
        this.billing.state.isLoading() ||
        this.attempts >= 8
      )
        return;
      const timer = setTimeout(() => {
        this.attempts++;
        this.billing.state.reload();
      }, 2000);
      onCleanup(() => clearTimeout(timer));
    });
  }
  readonly status = computed(() =>
    this.billing.state.isLoading() && !this.billing.subscription()
      ? 'Abodaten werden geladen …'
      : '',
  );
}
