import {
  MerchandiseSummaryComponent,
  type MerchandiseMetric,
} from '../../shared/components/merchandise-summary/merchandise-summary.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { LucideBoxes, LucideBookmark, LucideWallet } from '@lucide/angular';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { CatalogColumnId, CatalogSortField } from '../../core/config/table-defaults.config';
import { TableSortHeaderComponent } from '../../shared/components/table-sort-header/table-sort-header.component';
import {
  tableStateDiffersFromDefaults,
  TableSortState,
} from '../../core/models/table-preferences.models';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { InventoryService } from '../../core/services/inventory.service';
import { LIST_PAGE_SIZE } from '../../core/services/paged-list.store';
import type { SaleTarget, SaleTargetRouteState } from '../../core/models/sale-target.models';
import { MediaService } from '../../core/services/media.service';
import type { ArticleListRow, ArticlesListCriteria } from './models/articles-page.models';
import { ArticlesListStore } from './services/articles-list.store';
import { CatalogViewStateService } from './services/catalog-view-state.service';
import {
  LucidePlus as Plus,
  LucidePackage as Package,
  LucideTrash2 as Trash2,
  LucidePencil as Pencil,
  LucideArchive as Archive,
  LucideRotateCcw as RotateCcw,
  LucideShoppingCart as ShoppingCart,
  LucidePackageMinus as PackageMinus,
} from '@lucide/angular';
import { CatalogService } from '../../core/services/catalog.service';
import { StockService } from '../../core/services/stock.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { DataTableComponent } from '../../shared/components/data-table/data-table.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { TableActionMenuComponent } from '../../shared/components/table-action-menu/table-action-menu.component';
import { TableRowLinkDirective } from './directives/table-row-link.directive';
import { NgTemplateOutlet } from '@angular/common';
import { parseCsv } from '../../shared/utils/csv';
import { normalizeGtin } from '../../shared/utils/gtin';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { ArticleLifecycleService } from './services/article-lifecycle.service';
import {
  ArticleStockRemovalComponent,
  StockRemovalTarget,
} from './components/article-stock-removal/article-stock-removal.component';
import { ArticleMediaCleanupService } from './services/article-media-cleanup.service';
import { articleViews, parseArticleView, type ArticleView } from './models/article-view';

interface ArticleTableRow extends ArticleListRow {
  readonly key: string;
  readonly detailLink: string;
}

interface CatalogImportRow {
  readonly title: string;
  readonly ean: string | null;
  readonly brand: string | null;
  readonly error: string | null;
}

@Component({
  selector: 'app-catalog',
  imports: [
    MerchandiseSummaryComponent,
    BadgeComponent,
    RouterLink,
    DataTableComponent,
    TableSortHeaderComponent,
    ReactiveFormsModule,
    ProductThumbnailComponent,
    ButtonComponent,
    TableActionMenuComponent,
    TableRowLinkDirective,
    NgTemplateOutlet,
    PageHeaderComponent,
    CustomSelectComponent,
    ArticleStockRemovalComponent,
  ],
  templateUrl: './catalog.component.html',
  providers: [ArticlesListStore],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogComponent {
  readonly metrics = computed<MerchandiseMetric[]>(() => {
    const page = this.list.page();
    return [
      { label: 'Artikel', value: page?.total ?? 0, icon: this.packageIcon },
      { label: 'Auf Lager', value: page?.onHand ?? null, icon: LucideBoxes },
      { label: 'Reserviert', value: page?.reserved ?? null, icon: LucideBookmark },
      {
        label: 'Bestandswert',
        value: page?.inventoryValue ?? null,
        icon: LucideWallet,
        currency: true,
      },
    ];
  });
  readonly list = inject(ArticlesListStore);
  readonly pageSize = LIST_PAGE_SIZE;
  readonly tablePreferences = inject(TablePreferencesService);
  private readonly catalogService = inject(CatalogService);
  private readonly inventoryService = inject(InventoryService);
  private readonly stockService = inject(StockService);
  private readonly mediaService = inject(MediaService);
  private readonly viewState = inject(CatalogViewStateService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly confirmation = inject(ConfirmDialogService);
  readonly lifecycle = inject(ArticleLifecycleService);
  readonly cleanup = inject(ArticleMediaCleanupService);
  readonly articleViews = articleViews;
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly view = computed(() => parseArticleView(this.queryParams().get('view')));
  readonly actionError = signal<string | null>(null);
  readonly actionMessage = signal<string | null>(null);
  readonly removalTarget = signal<StockRemovalTarget | null>(null);

  openStockRemoval(row: ArticleTableRow): void {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (
      !workspaceId ||
      row.onHand === null ||
      row.onHand < 1 ||
      this.lifecycle.pendingIds().has(row.key)
    )
      return;
    this.removalTarget.set({
      workspaceId,
      kind: row.kind,
      id: row.id,
      title: row.title,
      onHand: row.onHand,
    });
  }
  readonly workspaceId = computed(() => this.workspaceService.currentWorkspace()?.id ?? 'default');
  readonly catalogTableConfig = this.tablePreferences.getTableConfig<
    CatalogColumnId,
    CatalogSortField
  >('catalog');
  readonly tablePrefs = computed(() =>
    this.tablePreferences.getTablePreferences<CatalogColumnId, CatalogSortField>(
      'catalog',
      this.workspaceId(),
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

  readonly plusIcon = Plus;
  readonly packageIcon = Package;
  readonly trashIcon = Trash2;
  readonly removeStockIcon = PackageMinus;
  readonly editIcon = Pencil;
  readonly archiveIcon = Archive;
  readonly restoreIcon = RotateCcw;
  readonly sellIcon = ShoppingCart;
  readonly searchControl = new FormControl(this.viewState.searchFor(this.workspaceId()), {
    nonNullable: true,
  });
  readonly searchQuery = toSignal(this.searchControl.valueChanges, {
    initialValue: this.searchControl.value,
  });
  readonly viewModified = computed(
    () =>
      this.view() !== 'all' ||
      this.searchQuery().trim() !== '' ||
      tableStateDiffersFromDefaults(this.tablePrefs(), this.catalogTableConfig),
  );
  readonly csvRows = signal<readonly CatalogImportRow[]>([]);
  readonly csvHasErrors = computed(() => this.csvRows().some((row) => Boolean(row.error)));
  readonly csvError = signal<string | null>(null);
  readonly isImportingCsv = signal(false);
  private readonly listCriteria = computed<ArticlesListCriteria>(() => ({
    search: this.searchQuery(),
    view: this.view(),
    sort: this.tablePrefs().sort,
    linkedEntryId: null,
  }));
  readonly rows = computed<readonly ArticleTableRow[]>(() =>
    (this.list.page()?.rows ?? []).map((row) => ({
      ...row,
      key: `${row.kind}:${row.id}`,
      detailLink: row.kind === 'item' ? `/inventory/${row.id}` : `/catalog/${row.id}`,
    })),
  );

  toggleColumnVisibility(columnId: CatalogColumnId): void {
    this.tablePreferences.toggleColumnVisibility('catalog', columnId, this.workspaceId());
  }

  onColumnsReordered(event: { previousIndex: number; currentIndex: number }): void {
    this.tablePreferences.reorderColumns(
      'catalog',
      event.previousIndex,
      event.currentIndex,
      this.workspaceId(),
    );
  }

  onSortChanged(sort: TableSortState<CatalogSortField>): void {
    this.tablePreferences.setSort('catalog', sort, this.workspaceId());
  }

  resetTablePreferences(): void {
    this.tablePreferences.resetToDefaults('catalog', this.workspaceId());
  }

  resetView(): void {
    this.searchControl.setValue('');
    this.resetTablePreferences();
    void this.setView('all');
  }

  async setView(view: ArticleView): Promise<void> {
    await this.router.navigate(['/catalog'], { queryParams: view === 'all' ? {} : { view } });
  }

  statusLabel(row: ArticleTableRow): string {
    if (row.archivedAt) return 'Archiviert';
    if (row.onHand === null) return 'Zu prüfen';
    if (row.reserved && row.reserved > 0) return 'Reserviert';
    if (row.onHand === 0) return 'Ohne Bestand';
    return row.available && row.available > 0 ? 'Auf Lager' : 'Nicht verfügbar';
  }

  formatCurrency(value: number | null): string {
    return value === null
      ? 'Zu prüfen'
      : new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(value);
  }

  private saleTargetFor(row: ArticleTableRow): SaleTarget | null {
    if (row.archivedAt || row.sellableQuantity < 1) return null;
    return row.kind === 'item'
      ? { kind: 'inventory_item', inventoryItemId: row.id, title: row.title }
      : {
          kind: 'catalog_product',
          catalogProductId: row.id,
          title: row.title,
          availableQuantity: row.sellableQuantity,
        };
  }

  canSell(row: ArticleTableRow): boolean {
    return this.saleTargetFor(row) !== null;
  }

  openSale(row: ArticleTableRow): void {
    const saleTarget = this.saleTargetFor(row);
    if (!saleTarget) return;
    const state: SaleTargetRouteState = { saleTarget, returnUrl: '/catalog?view=stock' };
    void this.router.navigate(['/sales/new'], { state });
  }

  async setArchived(row: ArticleTableRow): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || this.lifecycle.pendingIds().has(row.key)) return;
    const archived = row.archivedAt === null;
    const stock = row.onHand === null ? 'ungeklärtem Bestand' : `${row.onHand} Stück Bestand`;
    const value = this.formatCurrency(row.inventoryValue);
    const confirmed = await this.confirmation.frage({
      titel: archived ? 'Artikel archivieren?' : 'Artikel wiederherstellen?',
      text: archived
        ? `„${row.title}“ hat ${stock} und einen Bestandswert von ${value}. Menge, Wert und Belege bleiben erhalten. Neue Verkäufe und Inserate sind bis zur Wiederherstellung gesperrt.`
        : `„${row.title}“ wird wieder in den aktiven Artikeln angezeigt.`,
      bestaetigenText: archived ? 'Archivieren' : 'Wiederherstellen',
    });
    if (!confirmed || this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    this.actionError.set(null);
    try {
      await this.lifecycle.setArchived(workspaceId, row.kind, row.id, archived);
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
      await this.refreshArticles(workspaceId);
      this.actionMessage.set(archived ? 'Artikel archiviert.' : 'Artikel wiederhergestellt.');
    } catch (error: unknown) {
      if (this.workspaceService.currentWorkspace()?.id === workspaceId)
        this.actionError.set(
          error instanceof Error ? error.message : 'Archivaktion fehlgeschlagen.',
        );
    }
  }

  async deleteUnused(row: ArticleTableRow): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || !row.canOfferDelete || this.lifecycle.pendingIds().has(row.key)) return;
    const confirmed = await this.confirmation.frage({
      titel: 'Unbenutzten Artikel löschen?',
      text: `„${row.title}“ wird endgültig gelöscht. Die Datenbank lässt das nur zu, wenn keine Einkäufe, Bestände, Verkäufe, Aufträge oder Inserate dazu gehören.`,
      bestaetigenText: 'Endgültig löschen',
      gefahr: true,
    });
    if (!confirmed || this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
    this.actionError.set(null);
    try {
      await this.lifecycle.deleteUnused(workspaceId, row.kind, row.id);
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
      await this.refreshArticles(workspaceId);
      this.actionMessage.set('Artikel gelöscht.');
      try {
        await this.cleanup.retry(workspaceId);
      } catch {
        // Der Artikel ist bereits gelöscht; der Bildauftrag bleibt für einen erneuten Versuch erhalten.
      }
    } catch (error: unknown) {
      if (this.workspaceService.currentWorkspace()?.id === workspaceId)
        this.actionError.set(
          error instanceof Error ? error.message : 'Artikel konnte nicht gelöscht werden.',
        );
    }
  }

  /** Liest nach einer Änderung die Seite und alle bereits geladenen Bestandsdaten neu. */
  async refreshArticles(workspaceId = this.workspaceId()): Promise<void> {
    await Promise.all([
      this.stockService.refreshPositions(workspaceId),
      this.inventoryService.refreshInventory(workspaceId),
      this.catalogService.refreshProducts(workspaceId),
    ]);
  }

  async retryCleanup(): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) return;
    try {
      await this.cleanup.retry(workspaceId, true);
    } catch {
      // Die Warteschlange bleibt erhalten und der sichtbare Hinweis bleibt stehen.
    }
  }

  ariaSort(field: string): 'ascending' | 'descending' | null {
    const sort = this.tablePrefs().sort;
    if (sort.field !== field) return null;
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  constructor() {
    this.list.connect(this.listCriteria);
    this.searchControl.valueChanges.pipe(takeUntilDestroyed()).subscribe((query) => {
      this.viewState.rememberSearch(this.workspaceId(), query);
    });
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      if (!workspaceId) return;
      untracked(() => {
        this.actionError.set(null);
        this.actionMessage.set(null);
        this.removalTarget.set(null);
        this.cleanup.status.set(null);
        this.cleanup.error.set(null);
        this.searchControl.setValue(this.viewState.searchFor(workspaceId));
        void this.cleanup.retry(workspaceId).catch(() => undefined);
      });
    });
  }

  imageUrl(product: ArticleTableRow): string | null {
    return product.imagePath ? this.mediaService.getProductThumbnailUrl(product.imagePath) : null;
  }

  imageFailed(product: ArticleTableRow): void {
    if (product.imagePath) this.mediaService.reportProductThumbnailFailure(product.imagePath);
  }

  async previewCsv(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.files?.[0]) return;
    this.csvError.set(null);
    this.csvRows.set([]);
    try {
      const file = input.files[0];
      if (file.size > 2 * 1024 * 1024) throw new Error('CSV darf höchstens 2 MB groß sein.');
      const parsed = parseCsv(await file.text());
      if (!parsed.headers.includes('title')) throw new Error('CSV benötigt die Spalte „title“.');
      const seenEans = new Set<string>();
      const existingEans = await this.catalogService.findExistingEans(
        parsed.rows.flatMap((row) => normalizeGtin(row['ean']?.trim() ?? '') ?? []),
      );
      this.csvRows.set(
        parsed.rows.map((row) => {
          const title = row['title']?.trim() ?? '';
          const eanValue = row['ean']?.trim() ?? '';
          const ean = eanValue ? normalizeGtin(eanValue) : null;
          const duplicate = Boolean(ean && (seenEans.has(ean) || existingEans.has(ean)));
          if (ean) seenEans.add(ean);
          return {
            title,
            ean,
            brand: row['brand']?.trim() || null,
            error: !title
              ? 'Titel fehlt.'
              : eanValue && !ean
                ? 'EAN/GTIN ungültig.'
                : duplicate
                  ? 'EAN ist bereits vorhanden.'
                  : null,
          };
        }),
      );
      if (!parsed.rows.length) throw new Error('CSV enthält keine Datenzeilen.');
    } catch (error: unknown) {
      this.csvError.set(
        error instanceof Error ? error.message : 'CSV konnte nicht gelesen werden.',
      );
    } finally {
      input.value = '';
    }
  }

  async importCsv(): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    const rows = this.csvRows();
    if (!workspaceId || !rows.length || rows.some((row) => row.error) || this.isImportingCsv())
      return;
    this.isImportingCsv.set(true);
    this.csvError.set(null);
    try {
      for (const row of rows) {
        const result = await this.catalogService.createProduct({
          workspaceId,
          title: row.title,
          brand: row.brand,
          ean: row.ean,
          isPublicStore: false,
        });
        if (result.error) throw result.error;
      }
      this.csvRows.set([]);
      await this.refreshArticles(workspaceId);
    } catch (error: unknown) {
      this.csvError.set(
        error instanceof Error ? error.message : 'CSV-Import konnte nicht abgeschlossen werden.',
      );
    } finally {
      this.isImportingCsv.set(false);
    }
  }
}
