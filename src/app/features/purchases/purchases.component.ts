import {
  MerchandiseSummaryComponent,
  type MerchandiseMetric,
} from '../../shared/components/merchandise-summary/merchandise-summary.component';
import { LucidePackage, LucideFilePenLine, LucideWallet } from '@lucide/angular';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  linkedSignal,
  signal,
  type Type,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CurrencyPipe, DatePipe, NgComponentOutlet } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideShoppingBag as ShoppingBag, LucidePlus as Plus } from '@lucide/angular';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { LIST_PAGE_SIZE } from '../../core/services/paged-list.store';
import { PurchaseService } from '../../core/services/purchase.service';
import { LegacyPurchaseRecoveryService } from './services/legacy-purchase-recovery.service';
import type { Purchase } from '../../core/models/flipbase.models';
import { ToastService } from '../../shared/components/toast/toast.service';
import { InventoryService } from '../../core/services/inventory.service';
import { StockService } from '../../core/services/stock.service';
import { PurchaseProfitabilityService } from './services/purchase-profitability.service';
import {
  summarizePurchaseProfitability,
  type PurchaseProfitability,
} from './utils/purchase-profitability';
import { WorkspaceService } from '../../core/services/workspace.service';
import { AuthService } from '../../core/services/auth.service';
import { CostStateComponent } from '../../shared/components/cost-state/cost-state.component';
import { mapPurchaseListRow, mapPurchasePageRow } from './utils/purchase-presentation';
import type { PurchaseListEntry, PurchaseListRow } from './models/purchase-presentation.models';
import type { PurchasesListCriteria, PurchaseStatusFilter } from './models/purchases-page.models';
import { PurchasesListStore } from './services/purchases-list.store';
import { PurchasesColumnId, PurchasesSortField } from '../../core/config/table-defaults.config';
import {
  tableStateDiffersFromDefaults,
  TableSortState,
} from '../../core/models/table-preferences.models';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { TableSortHeaderComponent } from '../../shared/components/table-sort-header/table-sort-header.component';

import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../shared/components/custom-select/custom-select.component';
import { PurchaseReceiptPreviewComponent } from './components/purchase-receipt-preview/purchase-receipt-preview.component';
import { DataTableComponent } from '../../shared/components/data-table/data-table.component';
import { PurchaseReceiptPreviewStateService } from './services/purchase-receipt-preview-state.service';

type PurchaseTableRow = PurchaseListEntry &
  Pick<PurchaseListRow, 'soldUnits' | 'quantityState'> & {
    readonly profitability: PurchaseProfitability | null;
  };

@Component({
  selector: 'app-purchases',
  imports: [
    MerchandiseSummaryComponent,
    RouterLink,
    DatePipe,
    CurrencyPipe,
    NgComponentOutlet,
    TranslatePipe,
    CostStateComponent,
    PageHeaderComponent,
    BadgeComponent,
    ButtonComponent,
    TableSortHeaderComponent,
    CustomSelectComponent,
    DataTableComponent,
    PurchaseReceiptPreviewComponent,
  ],
  templateUrl: './purchases.component.html',
  providers: [PurchaseReceiptPreviewStateService, PurchasesListStore],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchasesComponent {
  readonly metrics = computed<MerchandiseMetric[]>(() => {
    const page = this.list.page();
    return [
      { label: 'Einkäufe', value: page?.total ?? 0, icon: this.bagIcon },
      {
        label: 'Gesamtkosten',
        value: page?.totalCost ?? null,
        icon: LucideWallet,
        currency: true,
      },
      { label: 'Stückzahl', value: page?.totalUnits ?? 0, icon: LucidePackage },
      {
        label: 'Entwürfe',
        value: page?.draftCount ?? 0,
        icon: LucideFilePenLine,
      },
    ];
  });
  private readonly purchaseService = inject(PurchaseService);
  readonly list = inject(PurchasesListStore);
  readonly pageSize = LIST_PAGE_SIZE;
  readonly recovery = inject(LegacyPurchaseRecoveryService);
  readonly widescreen = inject(PageLayoutService).widescreen;
  readonly sidePanelMode = signal<'detail' | 'create'>('detail');
  readonly selectedPurchaseId = signal<string | null>(null);
  /** Die Liste springt auf die Seite des gerade erfassten Einkaufs. */
  private readonly createdPurchaseId = signal<string | null>(null);
  readonly detailComponent = signal<Type<unknown> | null>(null);
  readonly createComponent = signal<Type<unknown> | null>(null);
  readonly closeSidePanelCallback = (): void => {
    this.sidePanelMode.set('detail');
  };
  readonly onInlinePurchaseCreatedCallback = (purchaseId: string): void => {
    this.selectedPurchaseId.set(purchaseId);
    this.createdPurchaseId.set(purchaseId);
    this.sidePanelMode.set('detail');
  };
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly inventoryService = inject(InventoryService);
  private readonly stockService = inject(StockService);
  private readonly injector = inject(Injector);
  private readonly salesService = signal<PurchaseProfitabilityService | null>(null);
  readonly activeView = signal<'overview' | 'profitability'>('overview');
  private readonly showsProfitability = computed(() => this.activeView() === 'profitability');
  readonly tableId = computed(() =>
    this.activeView() === 'overview'
      ? ('purchases' as const)
      : ('purchases_profitability' as const),
  );
  readonly profitabilityLoadError = computed(
    () =>
      !!this.salesService()?.loadError() ||
      !!this.stockService.loadError() ||
      !!this.inventoryService.loadError(),
  );
  private readonly workspaceService = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly currentUserId = computed(() => this.auth.currentUser()?.id ?? null);
  readonly tablePreferences = inject(TablePreferencesService);

  readonly bagIcon = ShoppingBag;
  readonly plusIcon = Plus;
  private readonly draftEntry =
    inject(ActivatedRoute, { optional: true })?.snapshot?.queryParamMap?.get('status') === 'draft';
  readonly activeStatus = signal<PurchaseStatusFilter>('all');
  readonly sellerId = signal('');
  readonly statusOptions: readonly SelectOption<PurchaseStatusFilter>[] = [
    { value: 'all', label: 'Alle' },
    { value: 'draft', label: 'Entwurf' },
    { value: 'ordered', label: 'Bestellt' },
    { value: 'partially_received', label: 'Teillieferung' },
    { value: 'received', label: 'Angekommen' },
    { value: 'archived', label: 'Archiv' },
  ];
  readonly sellerOptions = computed(() =>
    (this.list.page()?.suppliers ?? [])
      .map(({ id, name }) => ({ id, name: name ?? 'Unbekannter Verkäufer' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de')),
  );
  readonly sellerSelectOptions = computed<readonly SelectOption<string>[]>(() => [
    { value: '', label: 'Nach Verkäufer filtern' },
    ...this.sellerOptions().map((seller) => ({
      value: seller.id,
      label: seller.name,
    })),
  ]);
  readonly searchQuery = signal('');
  readonly filtersActive = computed(
    () =>
      this.activeStatus() !== 'all' || this.sellerId() !== '' || this.searchQuery().trim() !== '',
  );
  readonly hasPurchases = computed(() => (this.list.page()?.purchaseCount ?? 0) > 0);
  readonly hasOnlyArchivedPurchases = computed(() => {
    const page = this.list.page();
    return !!page && page.purchaseCount > 0 && page.archivedCount === page.purchaseCount;
  });
  readonly canShowArchiveFromEmpty = computed(
    () =>
      this.hasOnlyArchivedPurchases() &&
      this.activeStatus() !== 'archived' &&
      this.sellerId() === '' &&
      this.searchQuery().trim() === '',
  );
  readonly emptyTitle = computed(() =>
    this.hasPurchases() ? 'Keine passenden Einkäufe' : 'Keine Einkäufe vorhanden',
  );
  readonly emptyText = computed(() =>
    this.hasPurchases() ? 'Ändere die Suche oder die Filter.' : 'Erstelle deinen ersten Einkauf.',
  );
  readonly workspaceId = computed(() => this.workspaceService.currentWorkspace()?.id ?? 'default');
  readonly preferencesWorkspaceId = computed(() =>
    this.activeView() === 'profitability'
      ? `${this.workspaceId()}:${this.currentUserId() ?? 'anonymous'}`
      : this.workspaceId(),
  );
  get purchasesTableConfig() {
    return this.tablePreferences.getTableConfig<PurchasesColumnId, PurchasesSortField>(
      this.tableId(),
    );
  }
  readonly tablePrefs = computed(() =>
    this.tablePreferences.getTablePreferences<PurchasesColumnId, PurchasesSortField>(
      this.tableId(),
      this.preferencesWorkspaceId(),
    )(),
  );
  readonly visibleColumns = computed(() =>
    this.tablePrefs()
      .columns.filter((column) => column.visible)
      .map((column) => column.id),
  );
  readonly orderedVisibleColumns = computed(() =>
    this.tablePrefs().columns.filter((column) => column.visible),
  );
  readonly viewModified = computed(
    () =>
      this.filtersActive() ||
      tableStateDiffersFromDefaults(this.tablePrefs(), this.purchasesTableConfig),
  );

  private readonly listCriteria = computed<PurchasesListCriteria>(() => ({
    search: this.searchQuery(),
    status: this.activeStatus(),
    supplierId: this.sellerId() || null,
    sort: this.tablePreferences.getTablePreferences<PurchasesColumnId, PurchasesSortField>(
      'purchases',
      this.workspaceId(),
    )().sort,
    linkedEntryId: this.createdPurchaseId(),
  }));

  ariaSort(field: string): 'ascending' | 'descending' | null {
    const sort = this.tablePrefs().sort;
    if (sort.field !== field) return null;
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  retryLoadPurchases(): void {
    this.list.reload();
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (workspaceId && this.showsProfitability())
      void this.purchaseService.loadPurchases(workspaceId);
  }

  setView(view: 'overview' | 'profitability'): void {
    if (view === 'profitability' && !this.salesService()) {
      this.salesService.set(this.injector.get(PurchaseProfitabilityService));
    }
    if (view === 'profitability' && this.activeView() !== view) {
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      if (workspaceId) void this.salesService()?.loadSales(workspaceId);
    }
    this.activeView.set(view);
  }

  retryProfitability(): void {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) return;
    void this.salesService()?.loadSales(workspaceId);
    void this.stockService.loadPositions(workspaceId);
    void this.inventoryService.loadInventory(workspaceId);
  }

  /** Die Rentabilität rechnet und sortiert mit allen Einkäufen, nicht mit der gezeigten Seite. */
  private readonly filteredPurchases = computed(() => {
    const status = this.activeStatus();
    return this.purchaseService.purchases().filter((purchase) => {
      const archived = purchase.receiving_status === 'archived';
      if (status === 'archived') return archived && this.matchesSeller(purchase);
      if (archived || !this.matchesSeller(purchase)) return false;
      if (status === 'all') return true;
      if (status === 'draft')
        return (
          purchase.entry_status === 'draft' ||
          (!purchase.entry_status && (purchase.receiving_status ?? 'draft') === 'draft')
        );
      if (status === 'received')
        return (
          purchase.receiving_status === 'received' ||
          (purchase.shipment_status === 'arrived' &&
            purchase.receiving_status !== 'partially_received')
        );
      if (status === 'ordered') return purchase.receiving_status === 'ordered';
      return (purchase.receiving_status ?? 'draft') === status;
    });
  });

  private matchesSeller(purchase: Purchase): boolean {
    return !this.sellerId() || (purchase.supplier_id ?? purchase.supplier?.id) === this.sellerId();
  }

  private readonly profitabilityRows = computed<readonly PurchaseTableRow[]>(() => {
    const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
    const inventoryState =
      workspaceId !== null &&
      this.inventoryService.loadedWorkspaceId() === workspaceId &&
      this.inventoryService.istGeladen()
        ? ('loaded' as const)
        : this.inventoryService.loadError()
          ? ('error' as const)
          : ('loading' as const);
    const stockState = this.stockService.loadError()
      ? ('error' as const)
      : workspaceId !== null && this.stockService.loadedWorkspaceId() === workspaceId
        ? ('loaded' as const)
        : ('loading' as const);
    const salesService = this.salesService();
    const salesState = salesService?.loadError()
      ? ('error' as const)
      : salesService?.loadedWorkspaceId() === workspaceId
        ? ('loaded' as const)
        : ('loading' as const);
    const context = {
      inventoryEnabled: isWorkspaceShopActive(this.workspaceService.currentWorkspace()),
      inventoryItems: inventoryState === 'loaded' ? this.inventoryService.items() : [],
      stockLots: this.stockService.lots(),
      stockMovements: this.stockService.movements(),
      sales: salesState === 'loaded' ? (salesService?.sales() ?? []) : [],
      inventoryState,
      stockState,
      salesState,
    };
    const rows = this.filteredPurchases().map((purchase) => {
      const row = mapPurchaseListRow(purchase, context);
      return {
        ...row,
        profitability: summarizePurchaseProfitability(
          purchase,
          context,
          row.totalCost.kind === 'known' ? row.totalCost.amount : null,
        ),
      };
    });
    const query = this.searchQuery().trim().toLocaleLowerCase('de');
    const filtered = query
      ? rows.filter((row) =>
          [row.reference, row.title, row.supplierLabel, row.sellerSearchText, row.supplierReference]
            .join(' ')
            .toLocaleLowerCase('de')
            .includes(query),
        )
      : rows;
    const sort = this.tablePrefs().sort;
    return [...filtered].sort((left, right) => {
      if (sort.field !== 'title' && sort.field !== 'purchase_date') {
        const leftValue = this.numericSortValue(left, sort.field);
        const rightValue = this.numericSortValue(right, sort.field);
        if (leftValue == null) return rightValue == null ? 0 : 1;
        if (rightValue == null) return -1;
        return (leftValue - rightValue) * (sort.direction === 'asc' ? 1 : -1);
      }
      const comparison =
        sort.field === 'title'
          ? left.title.localeCompare(right.title, 'de', { sensitivity: 'base' })
          : left.purchaseDate.localeCompare(right.purchaseDate);
      return sort.direction === 'asc' ? comparison : -comparison;
    });
  });

  private readonly profitabilityPage = linkedSignal({
    source: () => [
      this.workspaceId(),
      this.activeStatus(),
      this.sellerId(),
      this.searchQuery(),
      this.tablePrefs().sort,
    ],
    computation: () => 1,
  });
  private readonly shownProfitabilityPage = computed(() =>
    Math.max(
      1,
      Math.min(
        this.profitabilityPage(),
        Math.ceil(this.profitabilityRows().length / this.pageSize),
      ),
    ),
  );
  readonly purchaseRows = computed<readonly PurchaseTableRow[]>(() => {
    if (this.showsProfitability()) {
      const start = (this.shownProfitabilityPage() - 1) * this.pageSize;
      return this.profitabilityRows().slice(start, start + this.pageSize);
    }
    return (this.list.page()?.rows ?? []).map((row) => ({
      ...mapPurchasePageRow(row),
      soldUnits: null,
      quantityState: 'loaded' as const,
      profitability: null,
    }));
  });
  /** Zustand der gezeigten Tabelle; beide Ansichten blättern unabhängig voneinander. */
  readonly table = computed(() => {
    if (!this.showsProfitability())
      return {
        confirmed: !!this.list.page(),
        loading: this.list.isLoading(),
        error: this.list.loadError(),
        total: this.list.page()?.total ?? 0,
        page: this.list.pageNumber(),
      };
    const error = this.purchaseService.loadError();
    const confirmed = this.purchaseService.loadedWorkspaceId() === this.workspaceId();
    return {
      confirmed,
      loading: this.purchaseService.isLoading() || (!confirmed && !error),
      error,
      total: this.profitabilityRows().length,
      page: this.shownProfitabilityPage(),
    };
  });

  goToPage(page: number): void {
    if (this.showsProfitability()) this.profitabilityPage.set(page);
    else this.list.goToPage(page);
  }

  readonly activeDetailPurchaseId = computed(() => {
    const selected = this.selectedPurchaseId();
    const rows = this.purchaseRows();
    // Während die Seite eines neuen Einkaufs lädt, bleibt er bereits geöffnet.
    if (selected && (this.table().loading || rows.some((row) => row.id === selected)))
      return selected;
    return rows[0]?.id ?? selected;
  });

  toggleColumnVisibility(columnId: PurchasesColumnId): void {
    this.tablePreferences.toggleColumnVisibility(
      this.tableId(),
      columnId,
      this.preferencesWorkspaceId(),
    );
  }

  onColumnsReordered(event: { previousIndex: number; currentIndex: number }): void {
    this.tablePreferences.reorderColumns(
      this.tableId(),
      event.previousIndex,
      event.currentIndex,
      this.preferencesWorkspaceId(),
    );
  }

  onSortChanged(sort: TableSortState<PurchasesSortField>): void {
    this.tablePreferences.setSort(this.tableId(), sort, this.preferencesWorkspaceId());
  }

  resetTablePreferences(): void {
    this.tablePreferences.resetToDefaults(this.tableId(), this.preferencesWorkspaceId());
  }

  resetView(): void {
    this.clearFilters();
    this.resetTablePreferences();
  }

  clearFilters(): void {
    this.activeStatus.set('all');
    this.sellerId.set('');
    this.searchQuery.set('');
  }

  showArchive(): void {
    this.activeStatus.set('archived');
    this.sellerId.set('');
    this.searchQuery.set('');
  }

  private numericSortValue(
    row: PurchaseTableRow,
    field: Exclude<PurchasesSortField, 'title' | 'purchase_date'>,
  ): number | null {
    if (field === 'total_cost') return row.totalCost.kind === 'known' ? row.totalCost.amount : null;
    if (field === 'sold_units') return row.profitability?.state === 'review' ? null : row.soldUnits;
    if (field === 'result' && !row.profitability?.hasSales) return null;
    return row.profitability?.[field] ?? null;
  }

  constructor() {
    this.list.connect(this.listCriteria);
    this.purchaseService.keepAllLoaded(this.showsProfitability);
    this.inventoryService.keepAllLoaded(this.showsProfitability);
    effect(() => {
      const workspaceId = this.workspaceId();
      this.currentUserId();
      untracked(() => {
        this.activeView.set('overview');
        this.activeStatus.set('all');
        this.searchQuery.set('');
        this.sellerId.set('');
        if (this.draftEntry) {
          this.activeStatus.set('draft');
          return;
        }
        try {
          const stored: unknown = JSON.parse(
            localStorage.getItem(`flipbase_purchase_filters_v2_${workspaceId}`) ?? 'null',
          );
          if (stored && typeof stored === 'object') {
            const filters = stored as Record<string, unknown>;
            if (
              typeof filters['status'] === 'string' &&
              this.statusOptions.some((option) => option.value === filters['status'])
            )
              this.activeStatus.set(filters['status'] as PurchaseStatusFilter);
            if (typeof filters['query'] === 'string') this.searchQuery.set(filters['query']);
            if (typeof filters['sellerId'] === 'string') this.sellerId.set(filters['sellerId']);
          }
        } catch {
          /* Bei unlesbaren Einstellungen mit der vollständigen Ansicht starten. */
        }
      });
    });
    effect(() => {
      if (
        this.draftEntry &&
        this.activeStatus() === 'draft' &&
        !this.searchQuery() &&
        !this.sellerId()
      )
        return;
      const key = `flipbase_purchase_filters_v2_${this.workspaceId()}`;
      const value = JSON.stringify({
        status: this.activeStatus(),
        query: this.searchQuery(),
        sellerId: this.sellerId(),
      });
      try {
        localStorage.setItem(key, value);
      } catch {
        /* Die Ansicht bleibt ohne lokalen Speicher bedienbar. */
      }
    });
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      if (!workspaceId || !this.showsProfitability()) return;
      untracked(() => {
        if (this.stockService.loadedWorkspaceId() !== workspaceId)
          void this.stockService.loadPositions(workspaceId);
      });
    });
    effect(() => {
      if (!this.widescreen()) return;
      untracked(() => {
        if (!this.detailComponent()) {
          void import('./pages/purchase-detail/purchase-detail.component').then((m) =>
            this.detailComponent.set(m.PurchaseDetailComponent),
          );
        }
        if (!this.createComponent()) {
          void import('./pages/purchase-create/purchase-create.component').then((m) =>
            this.createComponent.set(m.PurchaseCreateComponent),
          );
        }
      });
    });
  }

  openCreatePurchase(event?: Event): void {
    if (this.widescreen()) {
      event?.preventDefault();
      this.sidePanelMode.set('create');
      return;
    }
    void this.router.navigate(['/purchases/new']);
  }

  openPurchase(event: MouseEvent, id: string): void {
    if (
      event.target instanceof Element &&
      event.target.closest('button, input, select, details, [data-purchase-receipt-preview]')
    )
      return;
    if (!this.widescreen() && event.target instanceof Element && event.target.closest('a')) return;
    const selection = window.getSelection();
    const row = event.currentTarget;
    if (
      selection?.toString() &&
      row instanceof Node &&
      ((selection.anchorNode && row.contains(selection.anchorNode)) ||
        (selection.focusNode && row.contains(selection.focusNode)))
    )
      return;
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    if (this.widescreen()) {
      event.preventDefault();
      this.selectedPurchaseId.set(id);
      this.sidePanelMode.set('detail');
      return;
    }
    void this.router.navigate(['/purchases', id]);
  }

  exportLegacyPurchases(): void {
    try {
      this.recovery.exportBackup();
      this.toast.success('Die Sicherungsdatei wurde zum Herunterladen bereitgestellt.');
    } catch {
      this.toast.error(
        'Die Sicherung konnte nicht erstellt werden. Die lokalen Daten bleiben erhalten.',
      );
    }
  }
}
