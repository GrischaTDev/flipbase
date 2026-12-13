import { BookingLegalLinksComponent } from './components/booking-legal-links.component';
import { AccountSubscriptionService } from './account-subscription.service';
import { ActivatedRoute } from '@angular/router';
import { DatePipe } from '@angular/common';
import { LucideExternalLink } from '@lucide/angular';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { CardComponent } from '../../shared/components/card/card.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CloudSubscriptionService } from '../settings/services/cloud-subscription.service';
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
    this.billing.state.reload();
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
  private readonly auth = inject(AuthService);
  private readonly spaces = inject(WorkspaceService);
  private readonly pilotBilling = inject(CloudSubscriptionService);
  readonly subscriptions = resource({
    params: () => ({
      owner: this.auth.currentUser()?.id,
      spaces: this.spaces.workspaces(),
      loading: this.spaces.isLoading(),
      error: this.spaces.loadError(),
    }),
    loader: async ({ params }) => {
      if (params.error) throw params.error;
      if (!params.owner || params.loading) return [];
      const results = await Promise.all(
        params.spaces.map(async (space) => ({
          space,
          contract: await this.pilotBilling.status(space.id),
        })),
      );
      return results.filter(({ contract }) => contract.owner);
    },
  });
  readonly contracts = computed(() =>
    this.subscriptions.hasValue()
      ? this.subscriptions.value().filter(({ contract }) => contract.hasCustomer)
      : [],
  );
  readonly pilot = computed(() =>
    this.subscriptions.hasValue()
      ? this.subscriptions
          .value()
          .find(
            ({ space, contract }) =>
              space.id === this.spaces.currentWorkspace()?.id &&
              contract.canBook &&
              !contract.hasCustomer,
          )
      : undefined,
  );
  readonly busy = signal<string | null>(null);
  readonly error = signal('');
  readonly status = computed(
    () =>
      this.error() ||
      (this.subscriptions.error()
        ? 'Abodaten konnten nicht geladen werden.'
        : this.subscriptions.isLoading() || this.spaces.isLoading()
          ? 'Abodaten werden geladen …'
          : ''),
  );
  async retry() {
    if (this.spaces.loadError()) await this.spaces.loadWorkspaces();
    this.subscriptions.reload();
  }
  async portal(id: string) {
    const owner = this.auth.currentUser()?.id;
    if (!owner || this.busy() || !this.contracts().some((row) => row.space.id === id)) return;
    this.busy.set(id);
    this.error.set('');
    try {
      const url = await this.pilotBilling.paymentPage('portal', id);
      if (owner === this.auth.currentUser()?.id) window.location.assign(url);
    } catch {
      if (owner === this.auth.currentUser()?.id)
        this.error.set('Das Kundenportal ist gerade nicht erreichbar.');
    } finally {
      this.busy.set(null);
    }
  }
}
