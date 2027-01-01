import {
  vintedAccountBanNotice,
  vintedBannedCloudPlaceNotice,
} from './accounts/models/marketplace-presentation';
import type { VintedWardrobeAccountStatus } from './accounts/models/vinted-wardrobe-header';
import {
  ChangeDetectionStrategy,
  DestroyRef,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { VintedAccountHeaderComponent } from './accounts/components/vinted-account-header/vinted-account-header.component';
import { RouteTabsComponent } from '../../../shared/components/route-tabs/route-tabs.component';
import { NgTemplateOutlet } from '@angular/common';
import {
  LucideImage,
  LucideLayoutGrid,
  LucideStar,
  LucideLogIn,
  LucideStore,
  LucideChartColumn,
  LucideMessagesSquare,
  LucideSettings,
} from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { presentVintedLocalReadiness } from './accounts/models/vinted-local-readiness';
import { NoticeBannerComponent } from '../../../shared/components/notice-banner/notice-banner.component';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header.component';
import { MarketplacePlatformIdentityComponent } from '../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { MarketplaceAccountStore } from './accounts/services/marketplace-account.store';
import { VintedInboxUnreadCountLoader } from './messages/services/vinted-inbox-unread-count-loader.service';
import { MarketplaceApiService } from '../shared/services/marketplace-api.service';
import { VintedCategoryFieldStore } from './listings/services/vinted-category-field.store';
import { vintedAccountListVersion } from './accounts/services/vinted-list-first-pages';
import { MarketplaceSyncProgressComponent } from './accounts/components/marketplace-sync-progress/marketplace-sync-progress.component';
import { marketplaceSyncWarningSources } from './accounts/models/marketplace-sync-results';
import { VintedAccountControlsComponent } from './accounts/components/vinted-account-controls/vinted-account-controls.component';
import type { VintedSyncHeaderState } from './accounts/components/vinted-sync-schedule/vinted-sync-schedule.component';
import { VintedSetupComponent } from './accounts/components/vinted-setup/vinted-setup.component';
import { VintedLocalExtensionBridge } from './accounts/services/vinted-local-extension-bridge';
import { VintedLocalExtensionStore } from './accounts/services/vinted-local-extension.store';
import { VintedMessagingStore } from './messages/services/vinted-messaging.store';
import { VintedLocalRuntimeStore } from './accounts/services/vinted-local-runtime.store';
import {
  VINTED_ALL_ACCOUNTS_OPTION,
  VintedAccountViewService,
} from './accounts/services/vinted-account-view.service';

const vintedAccountViewRoutes = new Set([
  '/marketplaces/vinted/overview',
  '/marketplaces/vinted/listings',
  '/marketplaces/vinted/messages',
  '/marketplaces/vinted/sales',
  '/marketplaces/vinted/activity',
  '/marketplaces/vinted/profile',
  '/marketplaces/vinted/statistics',
  '/marketplaces/vinted/listing-drafts',
  '/marketplaces/vinted/shipping-labels',
]);

@Component({
  selector: 'app-vinted-workspace',
  imports: [
    RouterOutlet,
    RouterLink,
    VintedAccountHeaderComponent,
    RouteTabsComponent,
    NgTemplateOutlet,
    ButtonComponent,
    VintedSetupComponent,
    NoticeBannerComponent,
    PageHeaderComponent,
    MarketplacePlatformIdentityComponent,
    MarketplaceSyncProgressComponent,
    VintedAccountControlsComponent,
  ],
  templateUrl: './vinted-workspace.component.html',
  providers: [
    MarketplaceAccountStore,
    VintedCategoryFieldStore,
    VintedLocalExtensionBridge,
    VintedLocalExtensionStore,
    VintedMessagingStore,
    VintedLocalRuntimeStore,
    VintedInboxUnreadCountLoader,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedWorkspaceComponent {
  readonly banNotice = vintedAccountBanNotice;
  readonly cloudPlaceNotice = vintedBannedCloudPlaceNotice;
  readonly store = inject(MarketplaceAccountStore);
  readonly local = inject(VintedLocalExtensionStore);
  readonly runtime = inject(VintedLocalRuntimeStore);
  // Hält die Postfach-Zahl der Seitenleiste aktuell, solange die Arbeitsfläche offen ist.
  readonly inboxUnreadCount = inject(VintedInboxUnreadCountLoader);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  readonly teamSeller = computed(() => this.workspace.currentRole?.() === 'member');
  // Lokale Konten gleicht nur der Browser ab, in dem die Erweiterung freigegeben ist.
  readonly canSync = computed(
    () =>
      this.store.canManage() &&
      !(this.teamSeller() && this.store.selectedConnection()?.executionMode === 'local'),
  );
  private readonly api = inject(MarketplaceApiService);
  private readonly extension = inject(VintedLocalExtensionBridge);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly router = inject(Router);
  private readonly currentUrl = signal(this.router.url);
  private readonly currentPath = computed(() => this.currentUrl().split(/[?#]/)[0]);
  private readonly route = inject(ActivatedRoute);
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly accountTab = computed(() => {
    switch (this.currentPath()) {
      case '/marketplaces/vinted/overview':
        return 'overview';
      case '/marketplaces/vinted/profile':
        return 'reviews';
      default:
        return null;
    }
  });
  readonly accountTabs = computed(() => [
    {
      id: 'overview',
      label: 'Übersicht',
      path: '/marketplaces/vinted/overview',
      icon: LucideLayoutGrid,
    },
    {
      id: 'reviews',
      label: 'Bewertungen',
      path: '/marketplaces/vinted/profile',
      icon: LucideStar,
      count: this.viewingAllAccounts()
        ? undefined
        : (this.store.snapshot()?.profile?.feedbackCount ??
          this.store.snapshot()?.profile?.feedbacks?.length),
    },
  ]);
  readonly showingAccounts = computed(() =>
    ['/marketplaces/vinted', '/marketplaces/vinted/accounts'].includes(
      this.currentUrl().split(/[?#]/)[0],
    ),
  );
  readonly showingSetup = computed(
    () => this.currentUrl().split(/[?#]/)[0] === '/marketplaces/vinted/setup',
  );
  readonly showingMessages = computed(
    () => this.currentUrl().split(/[?#]/)[0] === '/marketplaces/vinted/messages',
  );
  readonly showingListings = computed(
    () => this.currentUrl().split(/[?#]/)[0] === '/marketplaces/vinted/listings',
  );
  readonly showingStatistics = computed(
    () => this.currentUrl().split(/[?#]/)[0] === '/marketplaces/vinted/statistics',
  );
  readonly showingShippingLabels = computed(
    () => this.currentUrl().split(/[?#]/)[0] === '/marketplaces/vinted/shipping-labels',
  );
  readonly showingPurchases = computed(
    () => this.currentPath() === '/marketplaces/vinted/purchases',
  );
  readonly showingAutomations = computed(() =>
    [
      '/marketplaces/vinted/automatic-negotiation',
      '/marketplaces/vinted/favorite-messages',
      '/marketplaces/vinted/automatic-messages',
    ].includes(this.currentPath()),
  );
  readonly showingSettings = computed(() => this.currentPath() === '/marketplaces/vinted/settings');
  readonly showingMedia = computed(() => this.currentPath() === '/marketplaces/vinted/media');
  readonly showingDraftList = computed(
    () => this.currentPath() === '/marketplaces/vinted/listing-drafts',
  );
  readonly allowsAllAccounts = computed(() => vintedAccountViewRoutes.has(this.currentPath()));
  readonly viewingAllAccounts = computed(
    () => this.allowsAllAccounts() && this.store.canManage() && this.accountView.showAllAccounts(),
  );
  readonly pageTitle = computed(() => {
    if (this.showingSettings()) return 'Vinted-Einstellungen';
    if (this.showingMedia()) return 'Vinted-Mediathek';
    if (this.showingShippingLabels()) return 'Versandscheine';
    if (this.showingPurchases()) return 'Käufe';
    if (this.showingMessages()) return 'Nachrichten';
    if (this.showingListings()) return 'Kleiderschrank';
    if (this.showingStatistics()) return 'Statistik';
    return 'Vinted';
  });
  readonly showingDraftWorkspace = computed(() => {
    const path = this.currentUrl().split(/[?#]/)[0];
    return (
      path === '/marketplaces/vinted/listings/new' ||
      path === '/marketplaces/vinted/listing-drafts' ||
      path.startsWith('/marketplaces/vinted/listing-drafts/')
    );
  });
  readonly showingLocalConnection = computed(() =>
    this.currentUrl().split(/[?#]/)[0].startsWith('/marketplaces/vinted/local-connect/'),
  );
  readonly showingCloudConnection = computed(() =>
    this.currentUrl().split(/[?#]/)[0].startsWith('/marketplaces/vinted/connect/'),
  );
  readonly accountIndependentPage = computed(
    () =>
      this.showingAccounts() ||
      this.showingSettings() ||
      this.showingMedia() ||
      this.showingAutomations() ||
      this.showingSetup() ||
      this.showingLocalConnection() ||
      this.showingCloudConnection() ||
      this.showingDraftWorkspace() ||
      this.showingShippingLabels(),
  );
  readonly pageIcon = computed(() =>
    this.showingSettings()
      ? LucideSettings
      : this.showingMedia()
        ? LucideImage
        : this.showingMessages()
          ? LucideMessagesSquare
          : this.showingStatistics()
            ? LucideChartColumn
            : LucideStore,
  );
  readonly loginIcon = LucideLogIn;
  readonly syncModalOpen = signal(false);
  readonly cloudHeaderState = signal<VintedSyncHeaderState | null>(null);
  readonly currentCloudHeaderState = computed(() => {
    const state = this.cloudHeaderState();
    const account = this.store.selectedConnection();
    return account?.executionMode === 'cloud' &&
      state?.workspaceId === account.workspaceId &&
      state.connectionId === account.connectionId
      ? state
      : null;
  });
  readonly scheduleNotice = computed(() => {
    const notice = this.currentCloudHeaderState()?.notice;
    return notice &&
      notice.text !== this.store.error() &&
      notice.text !== this.store.mutationError()
      ? notice
      : null;
  });
  /** Der Kleiderschrank bringt Titel und Kontowerkzeuge selbst mit, sobald er angezeigt wird. */
  readonly wardrobeOwnsHeader = computed(
    () =>
      this.showingListings() && (this.viewingAllAccounts() || !!this.store.selectedConnection()),
  );
  readonly wardrobeAccountStatus = computed<VintedWardrobeAccountStatus | null>(() => {
    const account = this.store.selectedConnection();
    if (!account || this.viewingAllAccounts()) return null;
    const local = account.executionMode === 'local';
    const status = local ? this.runtimeStatus() : (this.currentCloudHeaderState()?.status ?? null);
    return {
      problem: status && status.tone !== 'success' ? status : null,
      intervalMinutes: local ? null : (this.currentCloudHeaderState()?.intervalMinutes ?? null),
      syncedAt: account.lastSyncedAt ?? null,
    };
  });
  readonly runtimeStatus = computed(() => {
    const account = this.store.selectedConnection();
    return account?.executionMode === 'local'
      ? presentVintedLocalReadiness(
          account,
          this.runtime.readiness(),
          this.runtime.checking(),
          this.extension.installed(),
        )
      : null;
  });
  readonly reconnectLink = computed(() => {
    const account = this.store.selectedConnection();
    return account
      ? `/marketplaces/vinted/${account.executionMode === 'local' ? 'local-connect' : 'connect'}/${account.connectionId}`
      : null;
  });
  readonly runtimeNotice = computed(() => {
    const account = this.store.selectedConnection();
    const status = this.runtimeStatus();
    if (
      !account ||
      account.status !== 'connected' ||
      !status ||
      this.runtime.checking() ||
      this.local.error() ||
      this.store.mutationError()
    )
      return null;
    if (status.tone === 'success') return null;
    switch (status.action) {
      case 'profile':
        return 'Öffne das Browserprofil mit dem passenden Vinted-Konto oder prüfe die lokale Kontoverbindung.';
      case 'renew':
        return 'Die Freigabe für dieses Browserprofil fehlt oder ist nicht mehr gültig. Verknüpfe das Konto erneut.';
      case 'login':
        return 'Bestätige Deine Vinted-Anmeldung und eine gegebenenfalls erforderliche Anbieterprüfung im verknüpften Browserprofil.';
      case 'settings':
        return 'Die lokale Automatik ist angehalten. Prüfe den Zustand und die Freigabe in der Kontenübersicht.';
      case 'check':
        return 'Die lokale Verbindung ist noch nicht bestätigt. Prüfe die Erweiterung und die Freigabe am Konto.';
    }
  });

  constructor() {
    effect(() => {
      const readiness = this.runtime.readiness();
      const selectedExplicitly = this.store.hasExplicitConnectionSelection();
      const connections = this.store.connections();
      if (selectedExplicitly || this.store.loading() || readiness?.state !== 'ready') return;
      const bound = connections.find(
        (account) =>
          account.connectionId === readiness.connectionId &&
          account.workspaceId === readiness.workspaceId &&
          account.executionMode === 'local' &&
          account.externalAccountId === readiness.externalAccountId,
      );
      if (bound) untracked(() => void this.store.suggestConnection(bound.connectionId));
    });
    let checkedContext: string | null = null;
    effect(() => {
      const connections = this.store.connections();
      const installed = this.extension.installed();
      const context = this.runtime.contextKey();
      if (!context || !installed) {
        checkedContext = null;
        return;
      }
      if (
        !installed ||
        this.store.loading() ||
        !this.store.canManage() ||
        !context ||
        !connections.some((account) => account.executionMode === 'local')
      )
        return;
      if (checkedContext === context) return;
      checkedContext = context;
      untracked(() => void this.runtime.check());
    });
    const checkOnReturn = () => {
      if (document.visibilityState === 'visible') void this.runtime.check();
    };
    document.addEventListener('visibilitychange', checkOnReturn);
    inject(DestroyRef).onDestroy(() =>
      document.removeEventListener('visibilitychange', checkOnReturn),
    );
    const bindingTimer = setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void this.runtime.check();
        if (this.showingMessages()) void this.local.refreshStatus();
      }
    }, 60000);
    inject(DestroyRef).onDestroy(() => clearInterval(bindingTimer));
    effect(() => {
      if (!this.showingLocalConnection()) {
        const account = this.store.selectedConnection();
        this.local.connection.set(account?.executionMode === 'local' ? account : null);
        if (
          account?.executionMode === 'local' ||
          (this.showingAccounts() &&
            this.store.canManage() &&
            this.store.connections().some((connection) => connection.executionMode === 'local'))
        ) {
          this.extension.checkInstallation();
        }
      }
    });
    // Hält Kleiderschrank und Postfach in „Alle Konten“ wie beim Einzelkonto vorab bereit.
    effect(() => {
      const userId = this.auth.currentUser()?.id;
      const workspaceId = this.workspace.currentWorkspace()?.id;
      const connections = this.store.connections();
      if (
        !userId ||
        !workspaceId ||
        !this.store.canManage() ||
        !connections.length ||
        !this.accountView.showAllAccounts() ||
        typeof this.api.readVintedList !== 'function'
      )
        return;
      const hasBannedAccount = connections.some(
        (account) => account.accountBanned === true && account.status !== 'disconnected',
      );
      const targets = [
        ...(this.showingListings()
          ? []
          : [
              {
                kind: 'publication' as const,
                workspaceId,
                ...(hasBannedAccount ? { includeBanned: false } : {}),
              },
            ]),
        ...(this.showingMessages() ? [] : [{ kind: 'conversation' as const, workspaceId }]),
      ];
      for (const input of targets) {
        const version = vintedAccountListVersion(userId, connections, input);
        if (this.store.vintedListFirstPages.isFresh(version)) continue;
        untracked(() => {
          void this.store.vintedListFirstPages
            .loadFirstPage(version, () => this.api.readVintedList(input))
            .catch(() => undefined);
        });
      }
    });
    // Die Übersicht verwendet einen adressierbaren Kontobereich, auch beim Zurückgehen.
    effect(() => {
      const path = this.currentPath();
      const params = this.queryParams();
      const id = params.get('connectionId');
      const connections = this.store.connections();
      const overview = path === '/marketplaces/vinted/overview';
      if (overview) {
        if (!this.store.canManage()) return;
        const selection = params.get('accountView');
        if (
          selection &&
          (selection === VINTED_ALL_ACCOUNTS_OPTION ||
            connections.some((account) => account.connectionId === selection))
        ) {
          untracked(() => void this.applyOverviewAccount(selection));
          return;
        }
        if (!id && !selection && this.viewingAllAccounts() && connections.length) {
          untracked(() => void this.navigateOverviewAccount(VINTED_ALL_ACCOUNTS_OPTION, true));
          return;
        }
      }
      if (
        !(overview || (path === '/marketplaces/vinted/profile' && !this.viewingAllAccounts())) ||
        !id ||
        !connections.some((account) => account.connectionId === id)
      )
        return;
      untracked(() => {
        if (overview) void this.applyOverviewAccount(id);
        else if (this.store.selectedConnection()?.connectionId !== id)
          void this.store.selectConnection(id);
        if (!overview && params.has('feedbackId')) return;
        const destination = this.router.parseUrl(this.currentUrl());
        delete destination.queryParams['connectionId'];
        void this.router.navigateByUrl(destination, { replaceUrl: true });
      });
    });
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.currentUrl.set(event.urlAfterRedirects);
        if (event.urlAfterRedirects.includes('/connect/')) this.syncModalOpen.set(false);
      }
    });
  }

  async selectAccount(connectionId: string | null): Promise<void> {
    if (!connectionId) return;
    const allAccounts = connectionId === VINTED_ALL_ACCOUNTS_OPTION;
    const selectedWorkspaceId = this.store.selectedConnection()?.workspaceId;
    if (
      allAccounts
        ? !this.allowsAllAccounts()
        : !this.store.connections().some((account) => account.connectionId === connectionId)
    )
      return;
    const currentUrl = this.currentUrl();
    const path = this.currentPath();
    const params = this.queryParams();
    if (path === '/marketplaces/vinted/overview') {
      if (!(await this.navigateOverviewAccount(connectionId))) return;
      if (
        this.currentPath() === path &&
        this.store.selectedConnection()?.workspaceId === selectedWorkspaceId
      )
        await this.applyOverviewAccount(connectionId);
      return;
    }
    if (
      (path === '/marketplaces/vinted/sales' && params.has('saleId')) ||
      (path === '/marketplaces/vinted/messages' &&
        (params.has('conversationId') || params.has('favoriteId'))) ||
      (path === '/marketplaces/vinted/profile' && params.has('connectionId'))
    ) {
      const destination = this.router.parseUrl(currentUrl);
      delete destination.queryParams['saleId'];
      delete destination.queryParams['feedbackId'];
      delete destination.queryParams['conversationId'];
      delete destination.queryParams['favoriteId'];
      delete destination.queryParams['connectionId'];
      delete destination.queryParams['workspaceId'];
      if (!(await this.router.navigateByUrl(destination, { replaceUrl: true }))) return;
    }
    if (
      this.currentPath() !== path ||
      this.store.selectedConnection()?.workspaceId !== selectedWorkspaceId
    )
      return;
    if (this.allowsAllAccounts()) this.accountView.selectAccountView(allAccounts);
    if (allAccounts) return;
    await this.store.selectConnection(connectionId);
  }

  private navigateOverviewAccount(connectionId: string, replaceUrl = false): Promise<boolean> {
    const destination = this.router.parseUrl(this.currentUrl());
    delete destination.queryParams['connectionId'];
    destination.queryParams['accountView'] = connectionId;
    if (this.router.serializeUrl(destination) === this.router.url) return Promise.resolve(true);
    return this.router.navigateByUrl(destination, { replaceUrl });
  }

  private applyOverviewAccount(connectionId: string): Promise<void> | void {
    const allAccounts = connectionId === VINTED_ALL_ACCOUNTS_OPTION;
    if (this.accountView.showAllAccounts() !== allAccounts)
      this.accountView.selectAccountView(allAccounts);
    if (
      !allAccounts &&
      (this.store.selectedConnection()?.connectionId !== connectionId ||
        !this.store.hasExplicitConnectionSelection())
    )
      return this.store.selectConnection(connectionId);
  }

  async sync(): Promise<void> {
    if (this.viewingAllAccounts()) return;
    const account = this.store.selectedConnection();
    if (account?.executionMode === 'local') {
      if (this.local.busy()) return;
      await this.local.loadConnection(account);
      if (
        !this.local.isCurrentConnection(account) ||
        this.store.selectedConnection()?.connectionId !== account.connectionId
      )
        return;
      if (!this.local.hasValidBinding()) {
        if (this.local.error()) return;
        this.local.showSetupNotice();
        await this.router.navigate(['/marketplaces/vinted/local-connect', account.connectionId]);
        return;
      }
      if (this.showingMessages()) await this.local.syncInbox();
      else await this.local.sync();
      return;
    }
    this.syncModalOpen.set(true);
    const succeeded = await this.store.syncSelectedConnection();
    const progress = this.store.syncProgress();
    if (
      succeeded &&
      progress?.state === 'succeeded' &&
      progress.errorCode !== 'cleanup' &&
      !marketplaceSyncWarningSources(progress.sourceResults).length
    ) {
      setTimeout(() => {
        const current = this.store.syncProgress();
        if (
          current?.id === progress.id &&
          current.state === 'succeeded' &&
          current.errorCode !== 'cleanup' &&
          !marketplaceSyncWarningSources(current.sourceResults).length
        )
          this.syncModalOpen.set(false);
      }, 1_500);
    }
  }
}
