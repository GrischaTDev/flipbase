import { MarketplaceListingsComponent } from '../marketplace-listings/marketplace-listings.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { LucidePlus, LucideRefreshCw, LucideSettings, LucideStore } from '@lucide/angular';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { readContext } from '../../../../../core/services/pending-read';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../../../../core/services/marketplace-settings.service';
import { PageHeaderComponent } from '../../../../../shared/components/page-header/page-header.component';
import { CardComponent } from '../../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../shared/components/modal-shell/modal-shell.component';
import { marketplacePlatformLabel } from '../../../../../shared/models/marketplace-platform';
import { MarketplacesSettingsComponent } from '../../../../settings/pages/marketplaces-settings/marketplaces-settings.component';
import { MarketplaceOverviewStore } from '../../services/marketplace-overview.store';
import { overviewAccountKey } from '../../models/marketplace-overview-normalization';
import type { MarketplaceOverviewAccount } from '../../models/marketplace-overview.models';
import { MarketplacePlatformPickerComponent } from '../../../../../shared/components/marketplace-platform-picker/marketplace-platform-picker.component';

@Component({
  selector: 'app-marketplace-overview',
  imports: [
    MarketplaceListingsComponent,
    MarketplacePlatformPickerComponent,
    PageHeaderComponent,
    CardComponent,
    ButtonComponent,
    ModalShellComponent,
    MarketplacesSettingsComponent,
  ],
  providers: [MarketplaceOverviewStore],
  templateUrl: './marketplace-overview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class MarketplaceOverviewComponent {
  readonly store = inject(MarketplaceOverviewStore);
  readonly settings = inject(MarketplaceSettingsService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly router = inject(Router);
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);
  readonly createPlatform = signal<MarketplaceId | null>(null);
  private dialogContext: string | null = null;
  readonly createAccounts = computed(
    () => this.store.platforms().find((group) => group.platform === this.createPlatform()) ?? null,
  );
  readonly createTargets = computed(
    () =>
      this.createAccounts()?.accounts.filter(
        (account) => account.status === 'connected' && !account.accountBanned,
      ) ?? [],
  );
  readonly selectedCreatePlatforms = computed(() =>
    this.createPlatform() ? [this.createPlatform()!] : [],
  );
  readonly manageOpen = signal(false);
  readonly createOpen = signal(false);
  readonly plusIcon = LucidePlus;
  readonly settingsIcon = LucideSettings;
  readonly storeIcon = LucideStore;
  readonly retryIcon = LucideRefreshCw;
  readonly accountKey = overviewAccountKey;
  readonly platformLabel = marketplacePlatformLabel;
  readonly enabledPlatforms = computed<readonly MarketplaceId[]>(() => {
    const settings = this.settings.settings();
    return (['vinted', 'ebay', 'kleinanzeigen'] as const).filter((platform) => settings[platform]);
  });
  constructor() {
    effect(() => {
      const userId = this.auth.currentUser()?.id;
      const workspace = this.workspace.currentWorkspace();
      const context =
        userId && workspace && !workspace.archived_at
          ? JSON.stringify([userId, workspace.id, readContext(this.workspace)])
          : null;
      if (context !== this.dialogContext) {
        this.dialogContext = context;
        this.createOpen.set(false);
        this.manageOpen.set(false);
        this.createPlatform.set(null);
      }
      const enabled = this.enabledPlatforms();
      if (this.createPlatform() && !enabled.includes(this.createPlatform()!))
        this.createPlatform.set(null);
    });
    effect(() => {
      const userId = this.auth.currentUser()?.id,
        workspace = this.workspace.currentWorkspace();
      readContext(this.workspace);
      const ready = this.settings.ready(),
        enabled = this.enabledPlatforms();
      if (userId && workspace && !workspace.archived_at && ready)
        untracked(() => void this.store.load(workspace.id, enabled));
    });
  }
  manageLink(platform: MarketplaceId): string {
    return platform === 'vinted'
      ? '/marketplaces/vinted/accounts'
      : platform === 'ebay'
        ? '/marketplaces/ebay/connection'
        : '/marketplaces/kleinanzeigen';
  }
  openCreate(): void {
    if (
      !this.auth.currentUser() ||
      !this.workspaceId() ||
      this.workspace.currentWorkspace()?.archived_at
    )
      return;
    this.createPlatform.set(null);
    this.createOpen.set(true);
  }
  async createForAccount(account: MarketplaceOverviewAccount): Promise<void> {
    if (
      !this.createOpen() ||
      this.workspace.currentWorkspace()?.archived_at ||
      account.platform !== this.createPlatform() ||
      account.workspaceId !== this.workspaceId() ||
      !this.auth.currentUser() ||
      !this.enabledPlatforms().includes(account.platform) ||
      !this.createTargets().some((row) => overviewAccountKey(row) === overviewAccountKey(account))
    )
      return;
    if (account.platform === 'ebay') {
      if (account.canCreate) await this.router.navigate(['/marketplaces/ebay/listings/new']);
      return;
    }
    await this.router.navigate(
      [account.platform === 'vinted' ? '/marketplaces/vinted/listings/new' : '/listings/new'],
      {
        queryParams: { connectionId: account.connectionId, workspaceId: account.workspaceId },
      },
    );
  }
  async retry(): Promise<void> {
    await this.settings.retryLoad();
  }
}
