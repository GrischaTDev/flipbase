import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { WorkspaceAccessService } from '../../core/services/workspace-access.service';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { AccountSubscriptionService } from './account-subscription.service';
import { SubscriptionPlanSelectionComponent } from './subscription-plan-selection.component';
import { SubscriptionSettingsComponent } from './subscription-settings.component';

@Component({
  selector: 'app-expired-subscription',
  imports: [
    ButtonComponent,
    PageHeaderComponent,
    SubscriptionPlanSelectionComponent,
    SubscriptionSettingsComponent,
  ],
  providers: [AccountSubscriptionService],
  templateUrl: './expired-subscription.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'fb-admin block min-h-dvh bg-fb-bg text-fb-text-primary' },
})
export class ExpiredSubscriptionComponent {
  private readonly auth = inject(AuthService);
  private readonly userId = this.auth.currentUser()?.id;
  private readonly router = inject(Router);
  private readonly access = inject(WorkspaceAccessService);
  protected readonly billing = inject(AccountSubscriptionService);
  protected readonly plans = inject(ActivatedRoute).snapshot.routeConfig?.path === 'plans';
  protected readonly confirmed = computed(
    () => this.billing.subscription()?.paid === true && this.access.hasActiveAccess(),
  );

  constructor() {
    effect(() => {
      const account = this.billing.subscription();
      if (
        this.auth.currentUser()?.id !== this.userId ||
        (!this.access.expired() && !this.access.hasActiveAccess()) ||
        (account && account.eligible !== true)
      ) {
        void this.router.navigate(['/beta-ended'], { replaceUrl: true });
      }
    });
    effect(() => {
      // Der Zahlungsdienst bestätigt die Buchung. Nur der Zugangsserver gibt die App frei.
      if (this.billing.subscription()?.paid) {
        untracked(() => void this.access.refresh().catch(() => undefined));
      }
    });
  }
}
