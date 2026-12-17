import { MarketplaceAccountHeaderComponent } from '../marketplace-account-header/marketplace-account-header.component';
import {
  CdkDrag,
  CdkDragPlaceholder,
  CdkDropList,
  moveItemInArray,
  type CdkDragDrop,
} from '@angular/cdk/drag-drop';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  resource,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideRefreshCw,
  LucideClock3,
  LucideUsersRound,
  LucideCloud,
  LucideLaptop,
  LucideGripVertical,
  LucideInfo,
  LucideEllipsis,
  LucidePlus,
  LucideTrash2,
} from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { PlatformOperatorService } from '../../../../core/services/platform-operator.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import type { MarketplaceConnection } from '../../models/marketplace.models';
import {
  presentVintedCloudStatus,
  vintedAccountBanNotice,
  vintedBannedCloudPlaceNotice,
} from '../../models/marketplace-presentation';
import { marketplaceSyncWarningSources } from '../../models/marketplace-sync-results';
import { VintedAccountSyncStatusStore } from '../../services/vinted-account-sync-status.store';
import { MarketplaceApiService } from '../../services/marketplace-api.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedLocalExtensionStore } from '../../services/vinted-local-extension.store';
import { VintedLocalExtensionBridge } from '../../services/vinted-local-extension-bridge';
import { VintedLocalRuntimeStore } from '../../services/vinted-local-runtime.store';
import { presentVintedLocalReadiness } from '../../models/vinted-local-readiness';
import { MarketplaceCloudSetupStore } from '../../services/marketplace-cloud-setup.store';
import { VintedAccountPreviewsStore } from '../../services/vinted-account-previews.store';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import { MarketplaceAccountsComponent } from '../marketplace-accounts/marketplace-accounts.component';
import { MarketplaceSyncProgressComponent } from '../marketplace-sync-progress/marketplace-sync-progress.component';
import { VintedMessageSettingsComponent } from '../vinted-message-settings/vinted-message-settings.component';
import { VintedFavoriteSettingsComponent } from '../vinted-favorite-settings/vinted-favorite-settings.component';
import { VintedSetupComponent } from '../vinted-setup/vinted-setup.component';
import { LockedFeatureBadgeComponent } from '../../../../shared/components/locked-feature-badge/locked-feature-badge.component';

@Component({
  selector: 'app-vinted-account-grid',
  imports: [
    LockedFeatureBadgeComponent,
    MarketplaceAccountHeaderComponent,
    NgTemplateOutlet,
    RouterLink,
    LucideClock3,
    LucideUsersRound,
    LucideCloud,
    LucideLaptop,
    LucideGripVertical,
    CdkDrag,
    CdkDragPlaceholder,
    CdkDropList,
    BadgeComponent,
    CardComponent,
    ButtonComponent,
    ModalShellComponent,
    NoticeBannerComponent,
    ProductThumbnailComponent,
    VintedSetupComponent,
    MarketplaceAccountsComponent,
    MarketplaceSyncProgressComponent,
    VintedFavoriteSettingsComponent,
    VintedMessageSettingsComponent,
  ],
  templateUrl: './vinted-account-grid.component.html',
  styleUrl: './vinted-account-grid.component.scss',
  providers: [VintedAccountPreviewsStore, MarketplaceCloudSetupStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 @container' },
})
export class VintedAccountGridComponent {
  readonly operator = inject(PlatformOperatorService).operator;
  readonly managementOnly = input(false);
  readonly managedConnectionId = input<string | null>(null);
  readonly banNotice = vintedAccountBanNotice;
  readonly cloudPlaceNotice = vintedBannedCloudPlaceNotice;
  readonly addAccount = input(false);
  private appliedManagementContext: string | null = null;
  readonly accounts = inject(MarketplaceAccountStore);
  readonly runtime = inject(VintedLocalRuntimeStore);
  readonly extension = inject(VintedLocalExtensionBridge);
  readonly local = inject(VintedLocalExtensionStore);
  private readonly disconnectSelection = signal<{
    context: string;
    account: MarketplaceConnection;
  } | null>(null);
  readonly disconnectAccount = computed(() => {
    const selection = this.disconnectSelection();
    return selection?.context === this.context() &&
      this.accounts.canManage() &&
      selection.account.workspaceId === this.workspace.currentWorkspace()?.id
      ? selection.account
      : null;
  });
  readonly cloud = inject(MarketplaceCloudSetupStore);
  private readonly syncStatus = inject(VintedAccountSyncStatusStore);
  readonly previews = inject(VintedAccountPreviewsStore);
  readonly management = viewChild(MarketplaceAccountsComponent);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workspace = inject(WorkspaceService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly context = computed(() =>
    JSON.stringify([this.auth.currentUser()?.id, this.workspace.currentWorkspace()?.id]),
  );
  private readonly settingsSelection = signal<{
    context: string;
    account: MarketplaceConnection;
  } | null>(null);
  readonly settingsAccount = computed(() => {
    const selection = this.settingsSelection();
    if (
      !selection ||
      selection.context !== this.context() ||
      (!this.accounts.canManage() && !this.accounts.loading())
    )
      return null;
    return (
      this.accounts
        .connections()
        .find((account) => account.connectionId === selection.account.connectionId) ??
      (this.accounts.loading() ? selection.account : null)
    );
  });
  private readonly localSwitchSelection = signal<{
    context: string;
    account: MarketplaceConnection;
  } | null>(null);
  readonly localSwitchAccount = computed(() => {
    const selection = this.localSwitchSelection();
    if (!selection || selection.context !== this.context() || !this.accounts.canManage())
      return null;
    return (
      this.accounts
        .connections()
        .find(
          (account) =>
            account.connectionId === selection.account.connectionId &&
            account.executionMode === 'cloud',
        ) ?? null
    );
  });
  private readonly syncModalContext = signal<string | null>(null);
  readonly syncModalOpen = computed(() => this.syncModalContext() === this.context());
  readonly syncReconnectLink = computed(() => {
    const account = this.accounts.selectedConnection();
    return account
      ? `/marketplaces/vinted/${account.executionMode === 'local' ? 'local-connect' : 'connect'}/${account.connectionId}`
      : null;
  });
  private syncCloseTimer: ReturnType<typeof setTimeout> | null = null;
  readonly orderNotice = signal<string | null>(null);
  readonly connectionIds = computed(() =>
    this.accounts.connections().map((account) => account.connectionId),
  );
  private dragOrder: readonly string[] | null = null;
  private dragContext: string | null = null;
  readonly refreshIcon = LucideRefreshCw;
  readonly dragStartDelay = { mouse: 0, touch: 250 } as const;
  readonly settingsIcon = LucideEllipsis;
  readonly infoIcon = LucideInfo;
  private readonly api = inject(MarketplaceApiService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  // Die Kontoliste wird bei jedem Abruf neu gesetzt. Nur Änderungen, die die
  // Cloud-Belegung betreffen können, sollen die Belegung neu laden.
  private readonly cloudCapacityRequest = computed(
    () => {
      const workspaceId = this.workspace.currentWorkspace()?.id;
      return workspaceId &&
        this.auth.currentUser() &&
        this.accounts.canManage() &&
        !this.managementOnly()
        ? {
            workspaceId,
            accountKey: this.accounts
              .connections()
              .map(
                (account) =>
                  `${account.connectionId}:${account.executionMode}:${account.status}:${account.accountBanned}`,
              )
              .join('|'),
          }
        : undefined;
    },
    {
      equal: (previous, next) =>
        previous?.workspaceId === next?.workspaceId && previous?.accountKey === next?.accountKey,
    },
  );
  readonly cloudCapacity = resource({
    params: () => this.cloudCapacityRequest(),
    loader: ({ params }) => this.api.readCloudAccountCapacity(params.workspaceId),
  });
  // Beim Seitenwechsel und Neuladen bleibt die letzte bekannte Belegung desselben
  // Arbeitsplatzes stehen, statt kurz auf „–“ und „Wird geladen …“ zu springen.
  readonly visibleCloudCapacity = linkedSignal<
    {
      workspaceId: string | null;
      capacity: { used: number; free: number } | null;
      cached: { used: number; free: number } | null;
      loading: boolean;
    },
    { used: number; free: number } | null
  >({
    source: () => {
      const workspaceId = this.cloudCapacityRequest()?.workspaceId ?? null;
      const userId = this.auth.currentUser()?.id ?? null;
      return {
        workspaceId,
        capacity: this.cloudCapacity.hasValue() ? this.cloudCapacity.value() : null,
        cached:
          userId && workspaceId ? this.workspaceCache.getCloudCapacity(userId, workspaceId) : null,
        loading: this.cloudCapacity.isLoading(),
      };
    },
    computation: (current, previous) => {
      if (current.capacity) return current.capacity;
      if (
        current.loading &&
        previous?.source.workspaceId === current.workspaceId &&
        previous.value
      ) {
        return previous.value;
      }
      if (current.loading && current.cached) {
        return current.cached;
      }
      return null;
    },
  });
  readonly slotSegments = Array.from({ length: this.accounts.accountLimit }, (_, index) => index);
  readonly cloudSegments = computed(() => {
    const capacity = this.visibleCloudCapacity();
    return capacity ? this.slotSegments.slice(0, capacity.used + capacity.free) : [];
  });
  readonly showCloudHintFor = signal<string | null>(null);
  readonly cloudHintAccount = computed(() =>
    this.accounts
      .connections()
      .find(
        (account) =>
          account.connectionId === this.showCloudHintFor() &&
          account.accountBanned &&
          account.workspaceId === this.workspace.currentWorkspace()?.id &&
          account.executionMode === 'cloud' &&
          account.status !== 'disconnected',
      ),
  );
  initials(name: string): string {
    return (
      name
        .trim()
        .split(/\s+/u)
        .slice(0, 2)
        .map((part) => Array.from(part)[0])
        .join('') || '?'
    ).toLocaleUpperCase('de');
  }

  readonly addIcon = LucidePlus;
  readonly deleteIcon = LucideTrash2;

  constructor() {
    this.destroyRef.onDestroy(() => this.clearSyncCloseTimer());
    effect(() => {
      const workspaceId = this.cloudCapacityRequest()?.workspaceId;
      const userId = this.auth.currentUser()?.id;
      const capacity = this.cloudCapacity.hasValue() ? this.cloudCapacity.value() : null;
      if (userId && workspaceId && capacity) {
        this.workspaceCache.setCloudCapacity(userId, workspaceId, capacity);
      }
    });
    effect(() => {
      const key = JSON.stringify([this.context(), this.managedConnectionId(), this.addAccount()]);
      const management = this.management();
      if (
        !this.managementOnly() ||
        !management ||
        this.accounts.loading() ||
        !this.accounts.canManage() ||
        key === this.appliedManagementContext
      )
        return;
      const account = this.accounts
        .connections()
        .find((item) => item.connectionId === this.managedConnectionId());
      this.appliedManagementContext = key;
      untracked(() => {
        if (account) this.openSettings(account);
        else if (this.addAccount()) management.openDialog();
      });
    });
    // Jeder Abruf aktualisiert die Kontenliste; der Abrufzustand wird dann mit erneuert.
    effect(() => {
      const accounts = this.accounts.connections();
      if (!this.accounts.canManage()) return;
      untracked(() => void this.syncStatus.refresh(accounts));
    });
    effect(() => {
      const parameters = this.queryParams();
      const settingsId = parameters.get('settings');
      const disconnectId = parameters.get('disconnect');
      const workspaceId = parameters.get('workspaceId');
      const account = this.accounts
        .connections()
        .find((candidate) => candidate.connectionId === (settingsId ?? disconnectId));
      if ((!settingsId && !disconnectId) || this.accounts.loading() || !this.accounts.canManage())
        return;
      untracked(() => {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { settings: null, disconnect: null, workspaceId: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
        if (
          !account ||
          account.workspaceId !== workspaceId ||
          account.workspaceId !== this.workspace.currentWorkspace()?.id
        )
          return;
        if (settingsId) this.openSettings(account);
        else if (account.executionMode === 'local')
          this.disconnectSelection.set({ context: this.context(), account });
      });
    });
    effect(() => {
      const selection = this.settingsSelection();
      if (selection && !this.settingsAccount()) this.settingsSelection.set(null);
    });
    effect(() => {
      const method = this.queryParams().get('add');
      const management = this.management();
      if (
        (method !== 'local' && method !== 'cloud') ||
        !management ||
        this.accounts.loading() ||
        !this.accounts.canManage()
      )
        return;
      untracked(() => {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { add: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
        management.openDialog(undefined, method);
      });
    });
  }

  runtimeStatus(account: MarketplaceConnection) {
    return presentVintedLocalReadiness(
      account,
      this.runtime.readiness(),
      this.runtime.checking(),
      this.extension.installed(),
    );
  }
  accountStatus(account: MarketplaceConnection) {
    if (
      account.executionMode === 'local' &&
      !account.externalAccountId &&
      account.status !== 'paused' &&
      account.status !== 'blocked'
    )
      return {
        label: 'Lokal noch nicht verbunden',
        tone: 'neutral' as const,
        action: 'renew' as const,
      };
    return account.executionMode === 'local'
      ? this.runtimeStatus(account)
      : {
          ...presentVintedCloudStatus(
            account.status,
            this.syncStatus.schedule(account.connectionId),
            account.accountBanned === true,
            account.accountBanUntil,
          ),
          action: 'settings' as const,
        };
  }

  formatSyncTime(lastSyncedAt: string | null): string {
    if (!lastSyncedAt) return 'Noch nie';
    const timestamp = Date.parse(lastSyncedAt);
    if (!Number.isFinite(timestamp)) return 'Unbekannt';
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    if (minutes < 1) return 'Gerade eben';
    if (minutes < 60) return `vor ${minutes} Min.`;
    if (minutes < 1440) return `vor ${Math.floor(minutes / 60)} Std.`;
    const days = Math.floor(minutes / 1440);
    return days === 1 ? 'vor 1 Tag' : `vor ${days} Tagen`;
  }

  openCloudLogin(account: MarketplaceConnection): void {
    this.closeSettings();
    void this.management()?.openLogin(account);
  }
  upgradeToCloud(account: MarketplaceConnection): void {
    this.closeSettings();
    void this.management()?.upgrade(account);
  }
  openLocalSwitch(account: MarketplaceConnection): void {
    if (
      !this.accounts.canManage() ||
      this.accounts.busy() ||
      account.executionMode !== 'cloud' ||
      account.accountBanned === true
    )
      return;
    this.closeSettings();
    this.localSwitchSelection.set({ context: this.context(), account });
  }
  closeLocalSwitch(): void {
    this.localSwitchSelection.set(null);
  }
  async confirmLocalSwitch(): Promise<void> {
    const account = this.localSwitchAccount();
    if (!account) return;
    this.localSwitchSelection.set(null);
    if (this.managementOnly()) this.management()?.openLocalLogin(account);
    else await this.router.navigate(['/marketplaces/vinted/local-connect', account.connectionId]);
  }
  async syncCloudAccount(account: MarketplaceConnection): Promise<void> {
    if (
      !this.accounts.canManage() ||
      this.accounts.busy() ||
      account.executionMode !== 'cloud' ||
      account.status !== 'connected'
    )
      return;
    const context = this.context();
    await this.accounts.selectConnection(account.connectionId);
    const selected = this.accounts.selectedConnection();
    if (
      context !== this.context() ||
      !this.accounts.canManage() ||
      this.accounts.busy() ||
      selected?.connectionId !== account.connectionId ||
      selected.workspaceId !== account.workspaceId ||
      selected.executionMode !== 'cloud' ||
      selected.status !== 'connected'
    )
      return;
    this.clearSyncCloseTimer();
    this.syncModalContext.set(context);
    const succeeded = await this.accounts.syncSelectedConnection();
    const progress = this.accounts.syncProgress();
    if (
      succeeded &&
      progress?.state === 'succeeded' &&
      progress.errorCode !== 'cleanup' &&
      !marketplaceSyncWarningSources(progress.sourceResults).length
    ) {
      this.syncCloseTimer = setTimeout(() => {
        const current = this.accounts.syncProgress();
        if (
          current?.id === progress.id &&
          current.state === 'succeeded' &&
          current.errorCode !== 'cleanup' &&
          !marketplaceSyncWarningSources(current.sourceResults).length
        )
          this.closeSyncModal();
      }, 1_500);
    }
  }
  closeSyncModal(): void {
    this.clearSyncCloseTimer();
    this.syncModalContext.set(null);
  }
  private clearSyncCloseTimer(): void {
    if (this.syncCloseTimer === null) return;
    clearTimeout(this.syncCloseTimer);
    this.syncCloseTimer = null;
  }
  async checkLocalConnection(): Promise<void> {
    this.extension.checkInstallation();
    await this.runtime.check(true);
  }
  async syncLocalAccount(account: MarketplaceConnection): Promise<void> {
    const context = this.context();
    await this.runtime.check();
    const readiness = this.runtime.readiness();
    if (
      context !== this.context() ||
      !this.accounts.canManage() ||
      readiness?.state !== 'ready' ||
      readiness.workspaceId !== account.workspaceId ||
      readiness.connectionId !== account.connectionId ||
      (account.externalAccountId && readiness.externalAccountId !== account.externalAccountId) ||
      account.status === 'paused' ||
      account.status === 'blocked'
    )
      return;
    await this.local.loadConnection(account);
    if (!this.local.isCurrentConnection(account) || !this.local.hasValidBinding()) return;
    await this.local.sync();
  }
  async disconnectLocalAccount(): Promise<void> {
    const account = this.disconnectAccount();
    if (!account || !this.accounts.canManage() || this.accounts.busy() || this.local.busy()) return;
    await this.local.loadConnection(account);
    if (!this.local.isCurrentConnection(account)) return;
    await this.local.revoke();
    if (!this.local.error()) this.disconnectSelection.set(null);
    await this.runtime.check();
  }
  closeDisconnect(): void {
    this.disconnectSelection.set(null);
  }
  openDisconnect(account: MarketplaceConnection): void {
    if (
      !this.accounts.canManage() ||
      account.workspaceId !== this.workspace.currentWorkspace()?.id ||
      account.executionMode !== 'local'
    )
      return;
    this.closeSettings();
    this.disconnectSelection.set({ context: this.context(), account });
  }

  openSettings(account: MarketplaceConnection): void {
    if (!this.accounts.canManage() || this.accounts.busy()) return;
    this.settingsSelection.set({ context: this.context(), account });
  }
  closeSettings(): void {
    this.settingsSelection.set(null);
  }
  rename(account: MarketplaceConnection): void {
    this.closeSettings();
    this.management()?.openDialog(account);
  }
  remove(account: MarketplaceConnection): void {
    this.closeSettings();
    this.management()?.openDelete(account);
  }
  async setPaused(account: MarketplaceConnection): Promise<void> {
    await this.accounts.setPaused(account.connectionId, account.status !== 'paused');
  }
  startDrag(): void {
    this.dragOrder = this.connectionIds().slice();
    this.dragContext = this.context();
    this.orderNotice.set(null);
  }
  stopActionDrag(event: Event): void {
    if (event.target instanceof Element && event.target.closest('app-button'))
      event.stopPropagation();
  }
  async drop(event: CdkDragDrop<string[]>): Promise<void> {
    const order = this.dragOrder;
    const context = this.dragContext;
    this.dragOrder = null;
    this.dragContext = null;
    if (
      !event.isPointerOverContainer ||
      !order ||
      context !== this.context() ||
      order.join() !== this.connectionIds().join()
    )
      return;
    await this.changeOrder(order, event.previousIndex, event.currentIndex);
  }
  async move(account: MarketplaceConnection, direction: -1 | 1): Promise<void> {
    const order = this.connectionIds();
    const index = order.indexOf(account.connectionId);
    if (index < 0) return;
    await this.changeOrder(order, index, index + direction);
  }
  reorderWithKeyboard(event: KeyboardEvent, account: MarketplaceConnection): void {
    if (
      !event.altKey ||
      !(event.target instanceof HTMLElement) ||
      event.target.closest('app-button')
    )
      return;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    void this.move(account, event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
  }
  private async changeOrder(
    order: readonly string[],
    previousIndex: number,
    currentIndex: number,
  ): Promise<void> {
    if (
      !this.accounts.canManage() ||
      this.accounts.busy() ||
      currentIndex < 0 ||
      currentIndex >= order.length ||
      previousIndex === currentIndex
    )
      return;
    const context = this.context();
    const reordered = order.slice();
    moveItemInArray(reordered, previousIndex, currentIndex);
    this.orderNotice.set(null);
    if (await this.accounts.reorderConnections(reordered)) {
      if (context === this.context()) this.orderNotice.set('Kontenreihenfolge gespeichert.');
    }
  }
}
