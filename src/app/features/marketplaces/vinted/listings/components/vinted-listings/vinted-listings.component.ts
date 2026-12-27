import { vintedAccountBanBadge } from '../../../accounts/models/marketplace-presentation';
import {
  VintedRelistingPlanStore,
  type VintedRelistingPlan,
} from '../../services/vinted-relisting-plan.store';
import {
  canDiscardFailedRelisting,
  isVintedListingConfirmationPending,
  vintedRelistingJobLabel,
  vintedRelistingWaitMs,
  type VintedListingJob,
} from '../../models/vinted-listing-job';
import { CurrencyPipe, NgTemplateOutlet } from '@angular/common';
import {
  VintedListingsTableComponent,
  type VintedWardrobeTableRow,
} from './vinted-listings-table.component';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideBan,
  LucideStore,
  LucideTrendingUp,
  LucideLayoutGrid,
  LucideList,
  LucideBadgeEuro,
  LucideBadgePercent,
  LucideCopy,
  LucideRotateCcw,
  LucideEllipsis,
  LucideExternalLink,
  LucidePencil,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { TableActionMenuComponent } from '../../../../../../shared/components/table-action-menu/table-action-menu.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import {
  VintedListingRelistPlanNavigation,
  VintedListingCopyNavigation,
} from '../../models/vinted-listing-source';
import { AuthService } from '../../../../../../core/services/auth.service';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ROUTER_OUTLET_DATA, Router, RouterLink } from '@angular/router';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { MarketplaceListingStatisticsStore } from '../../services/marketplace-listing-statistics.store';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedListingMetricsComponent } from './vinted-listing-metrics.component';
import { VintedListingAgeComponent } from '../vinted-listing-age/vinted-listing-age.component';
import { createVintedListingMetricDisplay } from './vinted-listing-metric-display';
import { vintedPublicationBadge } from '../../models/vinted-publication-state';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import type { AccountScope } from '../../../../shared/models/marketplace.models';
import { vintedAccountEntryKey } from '../../../accounts/models/vinted-account-list';
import { createVintedAccountList } from '../../../accounts/services/vinted-addressed-list';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import { createVintedListingPriceEditor } from '../../services/vinted-listing-price-editor';
import { VintedListingPriceDialogComponent } from '../vinted-listing-price-dialog/vinted-listing-price-dialog.component';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { VintedPhotoStatusComponent } from '../../../photos/components/vinted-photo-status/vinted-photo-status.component';
import { VintedCardPhotoOverlaysComponent } from '../../../photos/components/vinted-card-photo-overlays/vinted-card-photo-overlays.component';
import { vintedAccountColorIndex } from '../../../accounts/models/vinted-account-labels';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import {
  VintedWorkspaceCacheService,
  type CachedDiscountSettings,
} from '../../../services/vinted-workspace-cache.service';
import { VintedFavoriteMessageApiService } from '../../../messages/services/vinted-favorite-message-api.service';
import { VintedAccountViewService } from '../../../accounts/services/vinted-account-view.service';
import { VintedListingFavoriteDiscountDialogComponent } from './vinted-listing-favorite-discount-dialog.component';
import { PageHeaderComponent } from '../../../../../../shared/components/page-header/page-header.component';
import { VintedListingClockService } from '../../services/vinted-listing-clock.service';
import { withVintedCoverUrls } from '../../../photos/services/vinted-listing-original-photo.service';
import {
  formatVintedSyncAge,
  readVintedWardrobeHeaderData,
} from '../../../accounts/models/vinted-wardrobe-header';
import { matchesRelistingPlan, plannedListingEntry } from './vinted-planned-listing';

@Component({
  selector: 'app-vinted-listings',
  imports: [
    CurrencyPipe,
    NgTemplateOutlet,
    VintedListingsTableComponent,
    RouterLink,
    ButtonComponent,
    BadgeComponent,
    CardComponent,
    CustomSelectComponent,
    ProductThumbnailComponent,
    VintedListingMetricsComponent,
    VintedListingAgeComponent,
    VintedListingPriceDialogComponent,
    VintedListingFavoriteDiscountDialogComponent,
    ModalShellComponent,
    VintedPhotoStatusComponent,
    VintedCardPhotoOverlaysComponent,
    NoticeBannerComponent,
    TableActionMenuComponent,
    PageHeaderComponent,
  ],
  templateUrl: './vinted-listings.component.html',
  providers: [MarketplaceListingStatisticsStore, VintedRelistingPlanStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block min-w-0 w-full max-w-full overflow-hidden' },
})
export class VintedListingsComponent {
  /** Gesperrte Konten bleiben in „Alle Konten“ ausgeblendet, bis sie eingeblendet werden. */
  readonly showBannedAccounts = signal(false);
  readonly hasBannedAccount = computed(() =>
    this.store
      .connections()
      .some((account) => account.accountBanned === true && account.status !== 'disconnected'),
  );
  readonly bannedAccountCount = computed(
    () =>
      this.store
        .connections()
        .filter((account) => account.accountBanned === true && account.status !== 'disconnected')
        .length,
  );
  /** Kontochips und Kontostatus liefert die Vinted-Seite; ohne sie bleibt die Chipreihe ohne Konto. */
  private readonly outletData = inject(ROUTER_OUTLET_DATA, { optional: true });
  readonly headerData = computed(() => readVintedWardrobeHeaderData(this.outletData?.()));
  private readonly clock = inject(VintedListingClockService);
  readonly syncAge = computed(() => {
    const syncedAt = this.headerData()?.accountStatus?.syncedAt;
    return syncedAt ? formatVintedSyncAge(syncedAt, this.clock.now()) : null;
  });
  readonly accountList = createVintedAccountList(() => ({
    kind: 'publication',
    ...(this.hasBannedAccount() && !this.showBannedAccounts() ? { includeBanned: false } : {}),
  }));
  private readonly accountView = inject(VintedAccountViewService);
  readonly entryKey = vintedAccountEntryKey;
  readonly viewMode = this.accountView.listingsViewMode;
  setViewMode(mode: 'grid' | 'list'): void {
    this.accountView.selectListingsViewMode(mode);
  }
  readonly pageIcon = LucideStore;
  readonly bannedIcon = LucideBan;
  readonly changesIcon = LucideTrendingUp;
  readonly gridIcon = LucideLayoutGrid;
  readonly listIcon = LucideList;
  readonly priceIcon = LucideBadgeEuro;
  readonly favoriteDiscountIcon = LucideBadgePercent;
  readonly relistIcon = LucideRotateCcw;
  readonly draftFromListingIcon = LucideCopy;
  readonly editIcon = LucidePencil;
  readonly deleteIcon = LucideTrash2;
  readonly discardIcon = LucideX;
  readonly actionsIcon = LucideEllipsis;
  readonly vintedIcon = LucideExternalLink;
  /** Auf dem Handy gesammelte Aktionen einer Kachel im Auswahlfenster. */
  readonly mobileActions = signal<{
    readonly entry: MarketplaceEntry;
    readonly plan: VintedRelistingPlan | undefined;
  } | null>(null);
  private mobileActionsTrigger: HTMLElement | null = null;
  readonly canDiscardFailedRelisting = canDiscardFailedRelisting;
  readonly discardingFailedPlan = signal<string | null>(null);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmDialogService);
  readonly plans = inject(VintedRelistingPlanStore);
  private readonly relistingNow = signal<number | null>(null);
  private readonly hasRelistingCountdown = computed(
    () =>
      this.viewMode() === 'grid' &&
      this.plans.plans().some(({ job }) => vintedRelistingWaitMs(job, Date.now()) > 0),
  );
  readonly entries = computed(() => {
    const plans = this.plans.plans();
    return (this.page()?.items ?? []).filter(
      (entry) => !plans.some(({ job }) => matchesRelistingPlan(job, entry)),
    );
  });
  isAccountBanned(connectionId: string): boolean {
    const account = this.store
      .connections()
      .find((candidate) => candidate.connectionId === connectionId);
    return account?.accountBanned === true && account.status !== 'disconnected';
  }
  accountColorIndex(connectionId: string): number {
    return vintedAccountColorIndex(connectionId, this.store.connections());
  }
  cardMeta(entry: MarketplaceEntry): string {
    return [entry.brand, entry.size, entry.status].filter(Boolean).join(' · ');
  }
  canRunListingAction(entry: MarketplaceEntry): boolean {
    return this.actionsVisible(entry) && !this.actionsBlocked(entry);
  }
  actionsVisible(entry: MarketplaceEntry): boolean {
    return this.canManageEntry(entry) && !!entry.externalId;
  }
  private canReuseBannedEntry(entry: MarketplaceEntry): boolean {
    const account = this.accountList.showAllAccounts()
      ? this.store.connections().find((candidate) => candidate.connectionId === entry.connectionId)
      : this.store.selectedConnection();
    return (
      this.store.canManage() &&
      entry.connectionId === account?.connectionId &&
      entry.workspaceId === account.workspaceId &&
      account.status !== 'disconnected' &&
      account.accountBanned === true
    );
  }
  relistActionVisible(entry: MarketplaceEntry, plan?: VintedRelistingPlan): boolean {
    return this.actionsVisible(entry) && (!!plan || entry.publicationState === 'active');
  }
  draftCopyActionVisible(entry: MarketplaceEntry): boolean {
    return this.actionsVisible(entry) || (!!entry.externalId && this.canReuseBannedEntry(entry));
  }
  private canManageEntry(entry: MarketplaceEntry): boolean {
    const account = this.accountList.showAllAccounts()
      ? this.store.connections().find((candidate) => candidate.connectionId === entry.connectionId)
      : this.store.selectedConnection();
    return (
      this.store.canManage() &&
      entry.connectionId === account?.connectionId &&
      entry.workspaceId === account.workspaceId &&
      account.status === 'connected' &&
      !account.accountBanned &&
      account.executionMode === 'cloud'
    );
  }
  priceActionVisible(entry: MarketplaceEntry): boolean {
    return (
      this.canManageEntry(entry) &&
      entry.publicationState !== 'draft' &&
      entry.publicationState !== 'processing'
    );
  }
  favoriteDiscountSlot(entry: MarketplaceEntry): boolean {
    const account = this.accountList.showAllAccounts()
      ? this.store.connections().find((candidate) => candidate.connectionId === entry.connectionId)
      : this.store.selectedConnection();
    return (
      entry.workspaceId === this.favoriteDiscountWorkspace() &&
      entry.connectionId === account?.connectionId &&
      entry.workspaceId === account.workspaceId &&
      !account.accountBanned &&
      !!account.externalAccountId &&
      !!entry.externalId &&
      entry.publicationState !== 'draft' &&
      entry.publicationState !== 'processing'
    );
  }
  favoriteDiscountActionVisible(entry: MarketplaceEntry): boolean {
    const settings = this.favoriteDiscountSettings();
    return (
      !!settings &&
      this.favoriteDiscountSlot(entry) &&
      settings.workspaceId === entry.workspaceId &&
      (settings.legacy
        ? settings.legacyEnabledConnectionIds.includes(entry.connectionId)
        : settings.enabled)
    );
  }
  actionsBlocked(entry: MarketplaceEntry): boolean {
    return (
      entry.publicationState === 'processing' ||
      this.operations.isRunning(entry) ||
      this.operations
        .acceptedRelistings()
        .some((pending) => matchesRelistingPlan(pending.record.job, entry)) ||
      this.plans
        .plans()
        .some(
          (plan) =>
            plan.job.workspaceId === entry.workspaceId &&
            plan.job.connectionId === entry.connectionId &&
            matchesRelistingPlan(plan.job, entry),
        )
    );
  }
  relistingCardStatus(job: VintedListingJob): { label: string; countdownSeconds?: number } {
    const now = this.relistingNow() ?? Date.now();
    const waitMs = vintedRelistingWaitMs(job, now);
    return {
      label: vintedRelistingJobLabel(job, now),
      countdownSeconds: waitMs > 0 && waitMs < 60_000 ? Math.ceil(waitMs / 1000) : undefined,
    };
  }
  /** Ersetzt das bisherige Inserat: Der Auftrag löscht es und veröffentlicht es neu. */
  openRelisting(entry: MarketplaceEntry): void {
    if (this.relistActionVisible(entry)) this.openListingCopy(entry, true);
  }
  /** Legt aus dem Inserat einen unabhängigen Entwurf an; das bisherige Inserat bleibt online. */
  createDraftFromListing(entry: MarketplaceEntry): void {
    if (this.draftCopyActionVisible(entry)) this.openListingCopy(entry, false);
  }
  private openListingCopy(entry: MarketplaceEntry, relist: boolean): void {
    const userId = this.auth.currentUser()?.id;
    if (!userId || this.actionsBlocked(entry)) return;
    // Die Karte zeigt nur eine Vorschau; als Vorlage dient immer das Foto in voller Größe.
    const stored = this.page()?.items.find((item) => this.entryKey(item) === this.entryKey(entry));
    const source = entry.originalCoverPath
      ? { ...entry, imageUrl: stored?.imageUrl ?? null }
      : entry;
    void this.router.navigate(['/marketplaces/vinted/listings/new'], {
      queryParams: {
        workspaceId: entry.workspaceId,
        connectionId: entry.connectionId,
        templateListingId: entry.id,
        ...(relist ? { mode: 'relist' } : {}),
      },
      info: new VintedListingCopyNavigation(source, userId),
    });
  }
  editPlan(entry: MarketplaceEntry, plan: VintedRelistingPlan): void {
    const userId = this.auth.currentUser()?.id;
    if (!userId || !this.canManageEntry(entry) || this.operations.isRunning(entry)) return;
    const current = this.plans
      .plans()
      .find(
        (candidate) =>
          candidate.job.id === plan.job.id &&
          candidate.job.workspaceId === entry.workspaceId &&
          candidate.job.connectionId === entry.connectionId &&
          matchesRelistingPlan(candidate.job, entry),
      );
    // Ein bereits gestarteter Auftrag darf auch über einen alten Klickstand nicht geöffnet werden.
    if (current && this.plans.canEdit(current.job)) {
      void this.router.navigate(['/marketplaces/vinted/listings/relist-plan', current.job.id], {
        info: new VintedListingRelistPlanNavigation(current.job, userId),
      });
    }
  }
  readonly store = inject(MarketplaceAccountStore);
  readonly operations = inject(VintedListingOperationStore);
  readonly statistics = inject(MarketplaceListingStatisticsStore);
  private readonly favoriteMessages = inject(VintedFavoriteMessageApiService);
  private readonly workspace = inject(WorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private handledConnectionId: string | null = null;
  readonly page = computed(() =>
    this.accountList.showAllAccounts()
      ? this.accountList.page()
      : (this.store.snapshot()?.publications ?? null),
  );
  private readonly publications = withVintedCoverUrls(() => this.page()?.items ?? []);
  readonly loadMore = () =>
    this.accountList.showAllAccounts()
      ? this.accountList.loadMore()
      : this.store.loadMore('publication');
  listingAccountSuffix(connectionId: string | null | undefined): string {
    const label =
      this.accountList.showAllAccounts() && connectionId
        ? this.accountList.labels().get(connectionId)
        : undefined;
    return label ? ' · ' + label : '';
  }
  readonly publicationBadge = vintedPublicationBadge;
  private readonly displayedEntries = signal<readonly MarketplaceEntry[]>([]);
  private displayedScope: string | null = null;
  private readonly refreshedListingEdits = new Set<string>();
  readonly tableRows = computed<readonly VintedWardrobeTableRow[]>(() => {
    const account = this.store.selectedConnection();
    const allAccounts = this.accountList.showAllAccounts();
    const plans = this.plans
      .displayedPlans()
      .filter(
        (plan) =>
          allAccounts ||
          (plan.job.workspaceId === account?.workspaceId &&
            plan.job.connectionId === account.connectionId),
      );
    const remaining = new Set(plans.filter(({ job }) => job.relistExternalId));
    const visible = new Set(this.entries().map(this.entryKey));
    const sources = this.displayedEntries().filter(
      (source) =>
        allAccounts ||
        (source.workspaceId === account?.workspaceId &&
          source.connectionId === account.connectionId),
    );
    const rows = sources.flatMap((source) => {
      const plan = plans.find(
        (candidate) =>
          candidate.job.relistExternalId && matchesRelistingPlan(candidate.job, source),
      );
      if (plan) {
        const matchingSources = sources.filter((entry) => matchesRelistingPlan(plan.job, entry));
        const boundSource =
          matchingSources.find((entry) => entry.id === plan.job.relistEntryId) ??
          matchingSources.find((entry) => entry.externalId === plan.job.relistExternalId) ??
          matchingSources[0];
        if (source !== boundSource || !remaining.has(plan)) return [];
      }
      if (plan) remaining.delete(plan);
      return plan
        ? [this.listingRow(plannedListingEntry(plan, this.publications(), source), plan)]
        : visible.has(this.entryKey(source))
          ? [this.listingRow(source)]
          : [];
    });
    const planRow = (plan: VintedRelistingPlan) =>
      this.listingRow(plannedListingEntry(plan, this.publications()), plan);
    return [
      ...plans.filter(({ job }) => !job.relistExternalId).map(planRow),
      ...rows,
      ...[...remaining].map(planRow),
    ];
  });

  private listingRow(entry: MarketplaceEntry, plan?: VintedRelistingPlan): VintedWardrobeTableRow {
    const accountBanned = this.isAccountBanned(entry.connectionId);
    const operationRunning =
      this.operations.isRunning(entry) ||
      (plan?.job.state === 'queued' && !plan.job.relistExternalId) ||
      plan?.job.state === 'claimed' ||
      plan?.job.state === 'writing' ||
      (!!plan && isVintedListingConfirmationPending(plan.job));
    const reviewing =
      !accountBanned && !operationRunning && !plan && entry.publicationState === 'processing';
    const running = operationRunning || reviewing;
    return {
      entry,
      plan,
      accountLabel: this.accountList.showAllAccounts()
        ? this.accountList.labels().get(entry.connectionId)
        : undefined,
      accountBanned,
      accountBanLabel: accountBanned
        ? vintedAccountBanBadge(
            this.store.connections().find((account) => account.connectionId === entry.connectionId)
              ?.accountBanUntil,
          )
        : undefined,
      change: this.statistics.change(entry),
      comparisonLabel: this.statistics.comparisonLabel(entry),
      highlighted: this.metricDisplay.highlighted().has(entry.id),
      running,
      runningLabel:
        plan?.label ??
        (operationRunning
          ? this.operations.runningLabel(entry)
          : reviewing
            ? 'Vinted prüft noch'
            : undefined),
      pendingPrice: this.operations.pendingPrice(entry),
    };
  }

  readonly priceEntry = signal<MarketplaceEntry | null>(null);
  readonly savingPrice = signal(false);
  private readonly openedFavoriteDiscount = signal<MarketplaceEntry | null>(null);
  private readonly discountCache = inject(VintedWorkspaceCacheService).discountSettings;
  private readonly favoriteDiscountSettings = signal<CachedDiscountSettings | null>(null);
  readonly discountConfirmed = signal(false);
  private readonly favoriteDiscountWorkspace = computed(() => {
    const workspace = this.workspace.currentWorkspace();
    return this.store.canManage() && workspace && !workspace.archived_at ? workspace.id : null;
  });
  readonly favoriteDiscountEntry = computed(() => {
    const entry = this.openedFavoriteDiscount();
    return entry && this.discountConfirmed() && this.favoriteDiscountActionVisible(entry)
      ? entry
      : null;
  });
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  private readonly priceContext = computed(() => {
    const connection = this.store.selectedConnection();
    return JSON.stringify([
      this.store.selectionVersion(),
      this.store.canManage(),
      connection?.workspaceId,
      connection?.connectionId,
      connection?.status,
      connection?.executionMode,
    ]);
  });
  private priceTrigger: HTMLElement | null = null;
  readonly priceEditor = createVintedListingPriceEditor({
    store: this.store,
    entry: () => this.priceEntry(),
    busy: this.savingPrice,
    priceRead: (price) => this.priceEntry.update((entry) => (entry ? { ...entry, price } : entry)),
    closed: () => {
      afterNextRender(
        () => {
          if (this.priceTrigger?.isConnected) this.priceTrigger.focus();
          else this.element?.nativeElement.querySelector<HTMLButtonElement>('button')?.focus();
        },
        { injector: this.injector },
      );
    },
  });
  readonly metricDisplay = createVintedListingMetricDisplay(
    this.store,
    () => this.page()?.items ?? [],
  );

  constructor() {
    this.statistics.connect(() => this.page()?.items ?? []);
    effect((onCleanup) => {
      const error = this.statistics.error();
      if (!error) return;
      const notice = untracked(() => this.toast.error(error));
      onCleanup(() => this.toast.dismiss(notice));
    });
    effect(() => {
      if (this.accountList.showAllAccounts() && this.plans.combinedPublicationRevision())
        untracked(() => void this.accountList.refresh());
    });
    effect(() => {
      // Ein sofort gespeichertes neues Inserat erscheint auch in der kontoübergreifenden Liste.
      if (this.accountList.showAllAccounts() && this.store.listingConfirmations())
        untracked(() => void this.accountList.refresh());
    });
    effect(() => {
      const confirmed = this.operations.confirmedListingEdits();
      const entries = this.page()?.items;
      const account = this.store.selectedConnection();
      const allAccounts = this.accountList.showAllAccounts();
      if (!confirmed.length || !entries?.length || (allAccounts && this.accountList.loading()))
        return;
      const changed = entries.filter((entry) => {
        const edits = confirmed.filter(
          (action) =>
            action.workspaceId === entry.workspaceId &&
            action.connectionId === entry.connectionId &&
            action.entryId === entry.id &&
            !this.refreshedListingEdits.has(`${action.id}:${action.version}`),
        );
        for (const action of edits)
          this.refreshedListingEdits.add(`${action.id}:${action.version}`);
        return edits.length > 0;
      });
      if (!changed.length) return;
      untracked(() => {
        for (const entry of changed) {
          if (allAccounts) void this.accountList.refreshPublication(entry);
          else if (
            entry.connectionId === account?.connectionId &&
            entry.workspaceId === account.workspaceId
          )
            void this.store.refreshStoredPublication(entry, entry.id);
        }
      });
    });
    effect((onCleanup) => {
      if (!this.hasRelistingCountdown()) {
        this.relistingNow.set(null);
        return;
      }
      const updateCountdown = () => this.relistingNow.set(Date.now());
      updateCountdown();
      const timer = setInterval(updateCountdown, 1000);
      onCleanup(() => clearInterval(timer));
    });
    effect((onCleanup) => {
      const workspaceId = this.favoriteDiscountWorkspace();
      const userId = this.auth.currentUser()?.id;
      untracked(() => {
        this.closeFavoriteDiscount();
        const key = JSON.stringify([userId, workspaceId]);
        const known = this.discountCache.get(key) ?? null;
        this.favoriteDiscountSettings.set(known);
        // Der Server prüft beim Speichern erneut; bis zur Antwort gilt der letzte bestätigte Stand.
        this.discountConfirmed.set(!!known);
        if (!workspaceId || !userId) return;
        let current = true;
        const active = () =>
          current &&
          this.favoriteDiscountWorkspace() === workspaceId &&
          this.auth.currentUser()?.id === userId;
        onCleanup(() => (current = false));
        void this.favoriteMessages
          .read(workspaceId, false)
          .then((settings) => {
            if (!active() || settings.workspaceId !== workspaceId) return;
            const { enabled, legacy, legacyEnabledConnectionIds } = settings;
            const visibility = { workspaceId, enabled, legacy, legacyEnabledConnectionIds };
            this.discountCache.set(key, visibility);
            this.favoriteDiscountSettings.set(visibility);
            this.discountConfirmed.set(true);
          })
          .catch((error: unknown) => {
            if (
              active() &&
              error instanceof Error &&
              'code' in error &&
              error.code === 'forbidden'
            ) {
              this.discountCache.delete(key);
              this.favoriteDiscountSettings.set(null);
              this.discountConfirmed.set(false);
            }
          });
      });
    });
    effect(() => {
      const account = this.store.selectedConnection();
      const allAccounts = this.accountList.showAllAccounts();
      const scope = allAccounts
        ? JSON.stringify(
            this.store
              .connections()
              .map((item) => [item.workspaceId, item.connectionId, item.externalAccountId]),
          )
        : account
          ? JSON.stringify([account.workspaceId, account.connectionId, account.externalAccountId])
          : null;
      const entries = this.publications().filter(
        (entry) =>
          allAccounts ||
          (entry.workspaceId === account?.workspaceId &&
            entry.connectionId === account.connectionId),
      );
      const plans = this.plans.plans();
      untracked(() => {
        const previous = scope === this.displayedScope ? this.displayedEntries() : [];
        const next = [...entries];
        // Beim Entfernen des alten Vinted-Inserats bleiben Karte und Aktionsleiste stehen.
        previous.forEach((entry, index) => {
          if (
            plans.some(({ job }) => matchesRelistingPlan(job, entry)) &&
            !next.some(
              (current) =>
                current.workspaceId === entry.workspaceId &&
                current.connectionId === entry.connectionId &&
                (current.id === entry.id || current.externalId === entry.externalId),
            )
          )
            next.splice(Math.min(index, next.length), 0, entry);
        });
        this.displayedScope = scope;
        const current = this.displayedEntries();
        if (next.length !== current.length || next.some((entry, index) => entry !== current[index]))
          this.displayedEntries.set(next);
      });
    });
    effect(() => {
      this.priceContext();
      untracked(() => {
        this.priceEditor.reset();
        this.priceEntry.set(null);
        this.savingPrice.set(false);
      });
    });
    effect(() => {
      const entry = this.priceEntry();
      if (entry && this.actionsBlocked(entry) && !this.savingPrice()) {
        untracked(() => {
          this.priceEditor.reset();
          this.priceEntry.set(null);
        });
      }
    });
    effect(() => {
      const connectionId = this.queryParams().get('connectionId');
      const connections = this.store.connections();
      const loading = this.store.loading();
      const workspaceId = this.workspace.currentWorkspace()?.id;
      untracked(() => {
        if (!connectionId) {
          this.handledConnectionId = null;
          return;
        }
        if (this.handledConnectionId === connectionId || loading || !workspaceId) return;
        this.handledConnectionId = connectionId;
        const account = connections.find(
          (item) => item.connectionId === connectionId && item.workspaceId === workspaceId,
        );
        if (account) void this.selectLinkedConnection(connectionId, workspaceId);
      });
    });
  }

  async discardFailedRelisting(entry: MarketplaceEntry, plan: VintedRelistingPlan): Promise<void> {
    if (
      !this.canManageEntry(entry) ||
      this.operations.isRunning(entry) ||
      this.discardingFailedPlan() ||
      !canDiscardFailedRelisting(plan.job)
    )
      return;
    const confirmed = await this.confirm.frage({
      titel: 'Fehlgeschlagenes Relisting verwerfen?',
      text: 'Der fehlgeschlagene Auftrag wird beendet. Die ursprüngliche Anzeige bleibt erhalten und wird zur Bearbeitung freigegeben.',
      bestaetigenText: 'Relisting verwerfen',
    });
    if (!confirmed) return;
    const current = this.plans.plans().find((candidate) => candidate.job.id === plan.job.id);
    if (
      !current ||
      !matchesRelistingPlan(current.job, entry) ||
      current.job.version !== plan.job.version ||
      !canDiscardFailedRelisting(current.job) ||
      !this.canManageEntry(entry) ||
      this.operations.isRunning(entry) ||
      this.discardingFailedPlan()
    )
      return;

    this.discardingFailedPlan.set(plan.job.id);
    try {
      await this.plans.discardFailed(current.job);
    } catch {
      if (this.canManageEntry(entry))
        this.toast.error(
          'Relisting konnte nicht verworfen werden',
          'Der Auftrag wurde nicht freigegeben. Lade den Status neu und versuche es erneut.',
        );
    } finally {
      this.discardingFailedPlan.set(null);
    }
  }

  async deleteListing(entry: MarketplaceEntry): Promise<void> {
    if (!this.canRunListingAction(entry)) return;
    const confirmed = await this.confirm.frage({
      titel: 'Inserat löschen?',
      text: this.accountList.showAllAccounts()
        ? `${entry.title} · ${this.accountList.labels().get(entry.connectionId) ?? 'Vinted-Konto'}`
        : entry.title,
      bestaetigenText: 'Löschen',
      gefahr: true,
    });
    if (!confirmed || !this.canRunListingAction(entry)) return;
    if (this.needsEntryAccount(entry) && !(await this.useEntryAccount(entry))) return;
    // Fehler bleiben in „Laufende Aktionen“ sichtbar, auch nach dem Schließen des Dialogs.
    await this.operations
      .deleteListing(entry, () => this.store.deleteListing(entry.connectionId, entry.id))
      .catch(() => undefined);
    void this.accountList.refresh();
  }

  /** Öffentliche Vinted-Seite eines bestehenden Inserats; Entwürfe, Planungen und gesperrte Konten haben keine. */
  vintedItemUrl(entry: MarketplaceEntry, plan?: VintedRelistingPlan): string | null {
    return entry.externalId &&
      !plan &&
      entry.publicationState !== 'draft' &&
      !this.isAccountBanned(entry.connectionId)
      ? 'https://www.vinted.de/items/' + encodeURIComponent(entry.externalId)
      : null;
  }
  hasListingActions(entry: MarketplaceEntry, plan?: VintedRelistingPlan): boolean {
    return (
      !!this.vintedItemUrl(entry, plan) ||
      this.priceActionVisible(entry) ||
      this.favoriteDiscountActionVisible(entry) ||
      this.actionsVisible(entry) ||
      this.relistActionVisible(entry, plan) ||
      this.draftCopyActionVisible(entry)
    );
  }
  openMobileActions(
    entry: MarketplaceEntry,
    plan: VintedRelistingPlan | undefined,
    event: MouseEvent,
  ): void {
    this.mobileActionsTrigger =
      event.target instanceof Element ? event.target.closest('button') : null;
    this.mobileActions.set({ entry, plan });
  }
  /** Schließt das Auswahlfenster; der Dialog gibt den Fokus an den Aktionen-Knopf zurück. */
  closeMobileActions(): void {
    this.mobileActions.set(null);
  }
  /** Der Preisdialog kehrt nach dem Schließen zum Aktionen-Knopf der Kachel zurück. */
  changePriceFromSheet(entry: MarketplaceEntry): void {
    const trigger = this.mobileActionsTrigger;
    this.closeMobileActions();
    this.openPrice(entry, trigger);
  }
  /** Aus dem Drei-Punkte-Menü kehrt der Preisdialog zum Menüknopf der Zeile zurück. */
  changePriceFromMenu(entry: MarketplaceEntry, event: MouseEvent): void {
    const menu =
      event.target instanceof Element ? event.target.closest('app-table-action-menu') : null;
    this.openPrice(entry, menu?.querySelector<HTMLElement>('button') ?? null);
  }
  changePrice(entry: MarketplaceEntry, event: MouseEvent): void {
    this.openPrice(entry, event.target instanceof Element ? event.target.closest('button') : null);
  }
  private openPrice(entry: MarketplaceEntry, target: HTMLElement | null): void {
    if (this.needsEntryAccount(entry) && this.canChangePrice(entry)) {
      void this.useEntryAccount(entry).then((current) => {
        if (current) this.showPrice(entry, target);
      });
      return;
    }
    this.showPrice(entry, target);
  }

  canChangePrice(entry: MarketplaceEntry): boolean {
    return this.needsEntryAccount(entry)
      ? this.priceActionVisible(entry) && entry.price !== null && entry.currency === 'EUR'
      : this.priceEditor.available(entry);
  }

  private showPrice(entry: MarketplaceEntry, target: HTMLElement | null): void {
    if (this.actionsBlocked(entry) || this.priceEditor.open() || !this.priceEditor.available(entry))
      return;
    this.priceTrigger = target;
    this.priceEntry.set(entry);
    this.priceEditor.show();
  }
  async savePrice(): Promise<void> {
    const entry = this.priceEntry();
    if (entry && !this.actionsBlocked(entry)) {
      await this.priceEditor.save();
      void this.accountList.refresh();
    }
  }

  openFavoriteDiscount(entry: MarketplaceEntry): void {
    if (this.discountConfirmed() && this.favoriteDiscountActionVisible(entry))
      this.openedFavoriteDiscount.set(entry);
  }

  closeFavoriteDiscount(): void {
    this.openedFavoriteDiscount.set(null);
  }

  private needsEntryAccount(entry: AccountScope): boolean {
    return (
      this.accountList.showAllAccounts() &&
      this.store.selectedConnection()?.connectionId !== entry.connectionId
    );
  }

  private async useEntryAccount(entry: MarketplaceEntry): Promise<boolean> {
    if (!this.canManageEntry(entry)) return false;
    const selection = this.store.selectionVersion();
    await this.store.selectConnection(entry.connectionId, false);
    return (
      this.store.selectionVersion() === selection + 1 &&
      this.store.selectedConnection()?.connectionId === entry.connectionId &&
      this.canManageEntry(entry)
    );
  }

  private async selectLinkedConnection(connectionId: string, workspaceId: string): Promise<void> {
    const selection = this.store.selectionVersion();
    const navigated = await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { connectionId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    if (
      !navigated ||
      this.workspace.currentWorkspace()?.id !== workspaceId ||
      selection !== this.store.selectionVersion()
    )
      return;
    if (this.store.selectedConnection()?.connectionId !== connectionId)
      await this.store.selectConnection(connectionId);
  }
}
