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
  LucideRotateCcw,
  LucideEllipsis,
  LucideExternalLink,
  LucidePencil,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { TableActionMenuComponent } from '../../../../shared/components/table-action-menu/table-action-menu.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  VintedListingRelistPlanNavigation,
  VintedListingTemplateNavigation,
} from '../../models/vinted-listing-source';
import { AuthService } from '../../../../core/services/auth.service';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ROUTER_OUTLET_DATA, Router, RouterLink } from '@angular/router';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { MarketplaceListingStatisticsStore } from '../../services/marketplace-listing-statistics.store';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedListingMetricsComponent } from './vinted-listing-metrics.component';
import { VintedListingAgeComponent } from '../vinted-listing-age/vinted-listing-age.component';
import { createVintedListingMetricDisplay } from './vinted-listing-metric-display';
import { vintedPublicationBadge } from '../../models/vinted-publication-state';
import type { MarketplaceEntry } from '../../models/marketplace-read.models';
import type { AccountScope } from '../../models/marketplace.models';
import { vintedAccountEntryKey } from '../../models/vinted-account-list';
import { createVintedAccountList } from '../../services/vinted-addressed-list';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { createVintedListingPriceEditor } from '../../services/vinted-listing-price-editor';
import { VintedListingPriceDialogComponent } from '../vinted-listing-price-dialog/vinted-listing-price-dialog.component';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { VintedPhotoStatusComponent } from '../vinted-photo-status/vinted-photo-status.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import type { FavoriteMessageSettings } from '../../models/vinted-favorite-messages';
import { VintedFavoriteMessageApiService } from '../../services/vinted-favorite-message-api.service';
import { VintedAccountViewService } from '../../services/vinted-account-view.service';
import { VintedListingFavoriteDiscountDialogComponent } from './vinted-listing-favorite-discount-dialog.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { VintedListingClockService } from '../../services/vinted-listing-clock.service';
import {
  formatVintedSyncAge,
  readVintedWardrobeHeaderData,
} from '../../models/vinted-wardrobe-header';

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
      (entry) => !plans.some(({ job }) => this.matchesPlan(job, entry)),
    );
  });
  isAccountBanned(connectionId: string): boolean {
    const account = this.store
      .connections()
      .find((candidate) => candidate.connectionId === connectionId);
    return account?.accountBanned === true && account.status !== 'disconnected';
  }
  canCreateFrom(entry: MarketplaceEntry): boolean {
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
  templateActionVisible(entry: MarketplaceEntry): boolean {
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
    return this.canManageEntry(entry) && entry.publicationState !== 'draft';
  }
  favoriteDiscountActionVisible(entry: MarketplaceEntry): boolean {
    const settings = this.favoriteDiscountSettings();
    const account = this.accountList.showAllAccounts()
      ? this.store.connections().find((candidate) => candidate.connectionId === entry.connectionId)
      : this.store.selectedConnection();
    return (
      !!settings &&
      settings.workspaceId === this.favoriteDiscountWorkspace() &&
      entry.workspaceId === settings.workspaceId &&
      entry.connectionId === account?.connectionId &&
      entry.workspaceId === account.workspaceId &&
      !account.accountBanned &&
      !!account.externalAccountId &&
      (settings.legacy
        ? settings.legacyEnabledConnectionIds.includes(entry.connectionId)
        : settings.enabled) &&
      !!entry.externalId &&
      entry.publicationState !== 'draft'
    );
  }
  actionsBlocked(entry: MarketplaceEntry): boolean {
    return (
      this.operations.isRunning(entry) ||
      this.operations
        .acceptedRelistings()
        .some((pending) => this.matchesPlan(pending.record.job, entry)) ||
      this.plans
        .plans()
        .some(
          (plan) =>
            plan.job.workspaceId === entry.workspaceId &&
            plan.job.connectionId === entry.connectionId &&
            this.matchesPlan(plan.job, entry),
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
  openTemplate(entry: MarketplaceEntry): void {
    const userId = this.auth.currentUser()?.id;
    if (!userId || !this.templateActionVisible(entry) || this.actionsBlocked(entry)) return;
    void this.router.navigate(['/marketplaces/vinted/listings/new'], {
      queryParams: {
        workspaceId: entry.workspaceId,
        connectionId: entry.connectionId,
        templateListingId: entry.id,
      },
      info: new VintedListingTemplateNavigation(entry, userId),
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
          this.matchesPlan(candidate.job, entry),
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
      .plans()
      .filter(
        (plan) =>
          allAccounts ||
          (plan.job.workspaceId === account?.workspaceId &&
            plan.job.connectionId === account.connectionId),
      );
    const remaining = new Set(plans);
    const visible = new Set(this.entries().map(this.entryKey));
    const sources = this.displayedEntries().filter(
      (source) =>
        allAccounts ||
        (source.workspaceId === account?.workspaceId &&
          source.connectionId === account.connectionId),
    );
    const rows = sources.flatMap((source) => {
      const plan = plans.find((candidate) => this.matchesPlan(candidate.job, source));
      if (plan) {
        const matchingSources = sources.filter((entry) => this.matchesPlan(plan.job, entry));
        const boundSource =
          matchingSources.find((entry) => entry.id === plan.job.relistEntryId) ??
          matchingSources.find((entry) => entry.externalId === plan.job.relistExternalId) ??
          matchingSources[0];
        if (source !== boundSource || !remaining.has(plan)) return [];
      }
      if (plan) remaining.delete(plan);
      return plan
        ? [this.listingRow(this.plannedEntry(plan, source), plan)]
        : visible.has(this.entryKey(source))
          ? [this.listingRow(source)]
          : [];
    });
    return [
      ...rows,
      ...[...remaining].map((plan) => this.listingRow(this.plannedEntry(plan), plan)),
    ];
  });
  private matchesPlan(job: VintedListingJob, entry: MarketplaceEntry): boolean {
    return (
      job.workspaceId === entry.workspaceId &&
      job.connectionId === entry.connectionId &&
      (job.relistEntryId === entry.id ||
        job.relistExternalId === entry.externalId ||
        (!!job.externalId && job.externalId === entry.externalId))
    );
  }
  private listingRow(entry: MarketplaceEntry, plan?: VintedRelistingPlan): VintedWardrobeTableRow {
    const running =
      this.operations.isRunning(entry) ||
      plan?.job.state === 'claimed' ||
      plan?.job.state === 'writing' ||
      (!!plan && isVintedListingConfirmationPending(plan.job));
    return {
      entry,
      plan,
      accountLabel: this.accountList.showAllAccounts()
        ? this.accountList.labels().get(entry.connectionId)
        : undefined,
      accountBanned: this.isAccountBanned(entry.connectionId),
      change: this.statistics.change(entry),
      comparisonLabel: this.statistics.comparisonLabel(entry),
      highlighted: this.metricDisplay.highlighted().has(entry.id),
      running,
      runningLabel: plan?.label ?? (running ? this.operations.runningLabel(entry) : undefined),
      pendingPrice: this.operations.pendingPrice(entry),
    };
  }
  private plannedEntry(plan: VintedRelistingPlan, previous?: MarketplaceEntry): MarketplaceEntry {
    const content = plan.draft.content;
    const confirmed = plan.job.state === 'confirmed';
    const imported = confirmed
      ? this.page()?.items.find(
          (entry) =>
            entry.workspaceId === plan.job.workspaceId &&
            entry.connectionId === plan.job.connectionId &&
            entry.externalId === plan.job.externalId,
        )
      : undefined;
    return {
      workspaceId: plan.job.workspaceId,
      connectionId: plan.job.connectionId!,
      text: content.description,
      occurredAt: null,
      currency: 'EUR',
      status: content.conditionLabel || null,
      conversationId: null,
      direction: 'unknown',
      promoted: null,
      unread: null,
      brand: content.brandLabel || null,
      size: content.sizeLabel || null,
      shipmentStatus: null,
      messageType: null,
      priceLabel: null,
      publicationState: 'active',
      ...previous,
      ...imported,
      id: plan.job.relistEntryId ?? previous?.id ?? `relisting-${plan.job.id}`,
      externalId: confirmed ? plan.job.externalId : plan.job.relistExternalId,
      title: imported?.title ?? content.title,
      price: imported
        ? imported.price
        : content.priceCents === null
          ? null
          : content.priceCents / 100,
      imageUrl: imported?.imageUrl ?? plan.imageUrl ?? previous?.imageUrl ?? null,
      metrics: confirmed
        ? (imported?.metrics ?? { views: null, favorites: null, observedAt: null })
        : (previous?.metrics ?? { views: null, favorites: null, observedAt: null }),
      publishedAt: confirmed ? (imported?.publishedAt ?? null) : previous?.publishedAt,
      createdAt: confirmed ? (imported?.createdAt ?? null) : previous?.createdAt,
      publicationAge: confirmed ? (imported?.publicationAge ?? null) : previous?.publicationAge,
    };
  }
  readonly priceEntry = signal<MarketplaceEntry | null>(null);
  readonly savingPrice = signal(false);
  private readonly openedFavoriteDiscount = signal<MarketplaceEntry | null>(null);
  private readonly favoriteDiscountSettings = signal<FavoriteMessageSettings | null>(null);
  private readonly favoriteDiscountWorkspace = computed(() => {
    const workspace = this.workspace.currentWorkspace();
    return this.store.canManage() && workspace && !workspace.archived_at ? workspace.id : null;
  });
  readonly favoriteDiscountEntry = computed(() => {
    const entry = this.openedFavoriteDiscount();
    return entry && this.favoriteDiscountActionVisible(entry) ? entry : null;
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
      untracked(() => {
        this.closeFavoriteDiscount();
        this.favoriteDiscountSettings.set(null);
        if (!workspaceId) return;
        let current = true;
        onCleanup(() => (current = false));
        void this.favoriteMessages
          .read(workspaceId, false)
          .then((settings) => {
            if (current && this.favoriteDiscountWorkspace() === workspaceId)
              this.favoriteDiscountSettings.set(settings);
          })
          .catch(() => undefined);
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
      const entries = (this.page()?.items ?? []).filter(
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
            plans.some(({ job }) => this.matchesPlan(job, entry)) &&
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
      !this.matchesPlan(current.job, entry) ||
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
    if (!this.canCreateFrom(entry)) return;
    const confirmed = await this.confirm.frage({
      titel: 'Inserat löschen?',
      text: this.accountList.showAllAccounts()
        ? `${entry.title} · ${this.accountList.labels().get(entry.connectionId) ?? 'Vinted-Konto'}`
        : entry.title,
      bestaetigenText: 'Löschen',
      gefahr: true,
    });
    if (!confirmed || !this.canCreateFrom(entry)) return;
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
      this.templateActionVisible(entry)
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
    if (this.favoriteDiscountActionVisible(entry)) this.openedFavoriteDiscount.set(entry);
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
