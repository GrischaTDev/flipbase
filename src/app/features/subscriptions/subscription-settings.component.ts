import {
  ChangeDetectionStrategy,
  Component,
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

@Component({
  selector: 'app-subscription-settings',
  imports: [CardComponent, ButtonComponent],
  templateUrl: './subscription-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionSettingsComponent {
  private readonly auth = inject(AuthService);
  private readonly spaces = inject(WorkspaceService);
  private readonly billing = inject(CloudSubscriptionService);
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
          contract: await this.billing.status(space.id),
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
      const url = await this.billing.paymentPage('portal', id);
      if (owner === this.auth.currentUser()?.id) window.location.assign(url);
    } catch {
      if (owner === this.auth.currentUser()?.id)
        this.error.set('Das Kundenportal ist gerade nicht erreichbar.');
    } finally {
      this.busy.set(null);
    }
  }
}
