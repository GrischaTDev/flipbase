import { dashboardRanges } from '../../core/models/sale-period';
import {
  MerchandiseSummaryComponent,
  type MerchandiseMetric,
} from '../../shared/components/merchandise-summary/merchandise-summary.component';
import { EbaySaleDraftsComponent } from './components/ebay-sale-drafts/ebay-sale-drafts.component';
import { SaleDraftListComponent } from './components/sale-draft-list/sale-draft-list.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { SummaryMetricComponent } from '../../shared/components/summary-metric/summary-metric.component';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SALES_LABELS, SALES_HELP } from '../../core/config/sales-table.config';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  resource,
  signal,
  type Type,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  CurrencyPipe,
  DatePipe,
  DecimalPipe,
  NgComponentOutlet,
  NgTemplateOutlet,
} from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { PageLayoutService } from '../../core/services/page-layout.service';
import {
  LucideTrendingUp as TrendingUp,
  LucideDollarSign as DollarSign,
  LucideCalendar as Calendar,
  LucidePlus as Plus,
  LucideClock as Clock,
  LucideArrowUpRight as ArrowUpRight,
  LucideFileText as FileText,
  LucideRotateCcw as RotateCcw,
  LucideReceipt as Receipt,
  LucideX as X,
  LucideCheckCircle2 as CheckCircle2,
  LucideHistory as History,
  LucideChartNoAxesCombined,
  LucideShoppingCart,
} from '@lucide/angular';
import { SalesService } from '../../core/services/sales.service';
import { MediaService } from '../../core/services/media.service';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { InvoiceService } from '../../core/services/invoice.service';
import { ReturnService } from './services/return.service';
import { SALES_PAGE_SIZE, SalesListStore } from './services/sales-list.store';
import type { SalesListCriteria, SalesListRow } from './models/sales-page.models';
import { InvoiceModalComponent } from './components/invoice-modal/invoice-modal.component';
import { latestResourceValue } from '../../core/utils/latest-resource-value';
import { Sale } from '../../core/models/flipbase.models';
import { Invoice } from '../../core/models/invoice.models';
import { CompanyDocumentError } from '../../core/models/company-document.models';
import { ToastService } from '../../shared/components/toast/toast.service';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { SaleTargetRouteState } from '../../core/models/sale-target.models';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../shared/components/custom-select/custom-select.component';
import { WorkspaceService } from '../../core/services/workspace.service';
import { SaleMetrics } from '../../core/models/sale-metrics.models';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { RecordHistoryContainer } from '../audit/components/record-history/record-history.container';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { TableActionMenuComponent } from '../../shared/components/table-action-menu/table-action-menu.component';
import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { TableSortHeaderComponent } from '../../shared/components/table-sort-header/table-sort-header.component';
import { DataTableComponent } from '../../shared/components/data-table/data-table.component';
import { MarketplacePlatformIdentityComponent } from '../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { SalesColumnId, SalesSortField } from '../../core/config/table-defaults.config';
import {
  tableStateDiffersFromDefaults,
  TableSortState,
} from '../../core/models/table-preferences.models';
import { SaleReturnModalComponent } from './components/sale-return-modal/sale-return-modal.component';
import { SaleDetailSummaryComponent } from './components/sale-detail-summary/sale-detail-summary.component';
import {
  createSaleReturnForm,
  isFreeSale,
  remainingRefundAmount,
} from './components/sale-return-modal/sale-return-form';

const SALE_TARGET_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validatedSaleTargetId(value: string | null): string | null {
  if (!value || !SALE_TARGET_ID_PATTERN.test(value)) return null;
  return value;
}

@Component({
  selector: 'app-sales',
  imports: [
    MerchandiseSummaryComponent,
    SaleReturnModalComponent,
    SaleDetailSummaryComponent,
    SaleDraftListComponent,
    ProductThumbnailComponent,
    EbaySaleDraftsComponent,
    CardComponent,
    SummaryMetricComponent,
    RouterLink,
    CurrencyPipe,
    DecimalPipe,
    DatePipe,
    TranslatePipe,
    InvoiceModalComponent,
    CustomSelectComponent,
    ModalShellComponent,
    RecordHistoryContainer,
    PageHeaderComponent,
    ButtonComponent,
    TableActionMenuComponent,
    NgComponentOutlet,
    NgTemplateOutlet,
    BadgeComponent,
    TableSortHeaderComponent,
    DataTableComponent,
    MarketplacePlatformIdentityComponent,
  ],
  templateUrl: './sales.component.html',
  providers: [SalesListStore],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesComponent {
  readonly newDesign = inject(PageLayoutService).newDesign;
  readonly metrics = computed<MerchandiseMetric[]>(() => {
    const page = this.list.page();
    return [
      { label: 'Verkäufe', value: page?.total ?? null, icon: this.salesIcon },
      { label: 'Umsatz', value: page?.revenue ?? null, icon: this.trendingIcon, currency: true },
      {
        label: 'Verkaufsgewinn',
        value: page?.result ?? null,
        icon: this.profitIcon,
        currency: true,
        testId: 'sales-result-kpi',
        help: this.salesHelp.profit,
      },
      {
        label: 'Mit Retoure',
        value: page?.returnCount ?? null,
        icon: this.returnIcon,
        help: 'Verkäufe mit Retoure oder Teilerstattung',
      },
    ];
  });
  private readonly media = inject(MediaService);
  readonly salePlatformAppearance = marketplacePlatformAppearance;
  readonly salesLabels = SALES_LABELS;
  readonly salesHelp = SALES_HELP;
  readonly tablePreferences = inject(TablePreferencesService);
  readonly widescreen = inject(PageLayoutService).widescreen;
  readonly sidePanelMode = signal<'detail' | 'create'>('detail');
  readonly selectedSaleId = signal<string | null>(null);
  readonly inlineCorrectionSale = signal<Sale | null>(null);
  readonly createComponent = signal<Type<unknown> | null>(null);
  readonly closeSidePanelCallback = (): void => {
    this.inlineCorrectionSale.set(null);
    this.sidePanelMode.set('detail');
  };
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly salesService = inject(SalesService);
  readonly list = inject(SalesListStore);
  readonly pageSize = SALES_PAGE_SIZE;
  readonly invoiceService = inject(InvoiceService);
  readonly returnService = inject(ReturnService);

  readonly profitIcon = LucideChartNoAxesCombined;
  readonly salesIcon = LucideShoppingCart;
  readonly trendingIcon = TrendingUp;
  readonly dollarIcon = DollarSign;
  readonly calendarIcon = Calendar;
  readonly plusIcon = Plus;
  readonly clockIcon = Clock;
  readonly arrowIcon = ArrowUpRight;
  readonly fileIcon = FileText;
  readonly returnIcon = RotateCcw;
  readonly receiptIcon = Receipt;
  readonly closeIcon = X;
  readonly checkIcon = CheckCircle2;
  readonly historyIcon = History;

  readonly range = linkedSignal(() =>
    dashboardRanges.find((r) => r.value === this.queryParams().get('range')),
  );
  private readonly channels = computed(() => this.queryParams().getAll('channels'));
  readonly selectedPlatform = linkedSignal<string>(() => {
    const platform = this.queryParams().get('platform');
    if (this.channels().length) return 'dashboard-group';
    return platform && ['vinted', 'ebay', 'kleinanzeigen'].includes(platform) ? platform : 'all';
  });
  readonly searchQuery = signal<string>('');
  readonly activeInvoice = signal<Invoice | null>(null);
  readonly isCreatingInvoice = signal(false);
  readonly companySettingsRequired = signal(false);
  readonly companySettingsMessage = signal<string | null>(null);

  invoiceActionLabel(sale: SalesListRow): string {
    return sale.hasInvoice ? 'Rechnung anzeigen' : 'Rechnung erstellen';
  }

  readonly workspaceId = computed(() => this.workspaceService.currentWorkspace()?.id ?? 'default');

  readonly salesTableConfig = this.tablePreferences.getTableConfig<SalesColumnId, SalesSortField>(
    'sales',
  );
  readonly tablePrefs = computed(() =>
    this.tablePreferences.getTablePreferences<SalesColumnId, SalesSortField>(
      'sales',
      this.workspaceId(),
    )(),
  );
  readonly orderedVisibleColumns = computed(() =>
    this.tablePrefs().columns.filter((column) => column.visible),
  );
  readonly viewModified = computed(
    () =>
      !!this.range() ||
      this.selectedPlatform() !== 'all' ||
      this.searchQuery().trim() !== '' ||
      tableStateDiffersFromDefaults(this.tablePrefs(), this.salesTableConfig),
  );

  isColumnVisible(colId: SalesColumnId | string): boolean {
    const col = this.tablePrefs().columns.find((c) => c.id === colId);
    return col?.visible ?? true;
  }

  toggleColumnVisibility(colId: SalesColumnId): void {
    this.tablePreferences.toggleColumnVisibility('sales', colId, this.workspaceId());
  }

  onSortChanged(sort: TableSortState<SalesSortField>): void {
    this.tablePreferences.setSort('sales', sort, this.workspaceId());
  }

  ariaSort(field: string): 'ascending' | 'descending' | null {
    const sort = this.tablePrefs().sort;
    if (sort.field !== field) {
      return null;
    }
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  onColumnsReordered(event: { previousIndex: number; currentIndex: number }): void {
    this.tablePreferences.reorderColumns(
      'sales',
      event.previousIndex,
      event.currentIndex,
      this.workspaceId(),
    );
  }

  resetTablePreferences(): void {
    this.tablePreferences.resetToDefaults('sales', this.workspaceId());
  }

  resetView(): void {
    this.range.set(undefined);
    this.selectedPlatform.set('all');
    this.searchQuery.set('');
    this.resetTablePreferences();
  }

  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private lastFocusedSaleId: string | null = null;

  readonly requestedSaleId = computed(() =>
    validatedSaleTargetId(this.queryParams().get('saleId')),
  );
  readonly rows = computed(() => this.list.page()?.rows ?? []);
  readonly highlightedSaleId = computed(() => {
    const saleId = this.requestedSaleId();
    return this.rows().some((row) => row.id === saleId) ? saleId : null;
  });

  // Return modal state
  readonly isReturnModalOpen = signal<boolean>(false);
  readonly selectedSaleForReturn = signal<Sale | null>(null);
  readonly selectedSaleForHistory = signal<Pick<SalesListRow, 'id' | 'title'> | null>(null);
  readonly isProcessingReturn = signal<boolean>(false);

  readonly returnForm = createSaleReturnForm();

  private readonly listCriteria = computed<SalesListCriteria>(() => {
    const platform = this.selectedPlatform();
    return {
      search: this.searchQuery(),
      platform: ['all', 'returned', 'dashboard-group'].includes(platform) ? null : platform,
      platformGroup: platform === 'dashboard-group' ? this.channels() : null,
      returnedOnly: platform === 'returned',
      range: this.range()?.value ?? null,
      sort: this.tablePrefs().sort,
      saleId: this.requestedSaleId(),
    };
  });

  readonly salePlatforms = inject(SalePlatformsService);
  readonly platformFilterOptions = computed<SelectOption<string>[]>(() => [
    { value: 'all', label: this.newDesign() ? 'Alle Plattformen' : 'Alle' },
    { value: 'returned', label: 'Retouren' },
    ...(this.channels().length ? [{ value: 'dashboard-group', label: 'Weitere Verkäufe' }] : []),
    ...this.salePlatforms.options(),
  ]);

  readonly activeRow = computed<SalesListRow | null>(() => {
    const selectedId = this.selectedSaleId() ?? this.highlightedSaleId();
    return this.rows().find((row) => row.id === selectedId) ?? this.rows()[0] ?? null;
  });
  private readonly activeSaleId = computed(() =>
    this.widescreen() ? (this.activeRow()?.id ?? null) : null,
  );
  /** Alle Einzelheiten des ausgewählten Verkaufs; die Liste enthält nur ihre Spalten. */
  readonly detail = resource({
    params: () => {
      const id = this.activeSaleId();
      return id ? { id, changeCount: this.salesService.changeCount() } : undefined;
    },
    loader: ({ params }) => this.salesService.loadSale(params.id),
  });
  readonly detailSale = latestResourceValue(this.detail, () => this.activeSaleId());

  constructor() {
    this.list.connect(this.listCriteria);
    // Auf dem Handy liegt die Umsatzzeile unterhalb des ersten Bildschirms.
    if (this.range() && !this.requestedSaleId()) {
      afterNextRender(() => {
        const scroller = this.host.nativeElement.ownerDocument.scrollingElement;
        if (scroller) scroller.scrollTop = 0;
      });
    }
    const state = (this.router.getCurrentNavigation()?.extras.state ??
      globalThis.history?.state ??
      {}) as Partial<SaleTargetRouteState>;
    if (state.saleTarget) {
      void this.router.navigate(['/sales/new'], { state, replaceUrl: true });
    }

    effect(() => {
      if (!this.widescreen()) return;
      untracked(() => {
        if (!this.createComponent()) {
          void import('./pages/sale-create/sale-create.component').then((m) =>
            this.createComponent.set(m.SaleCreateComponent),
          );
        }
      });
    });

    afterRenderEffect({
      write: () => {
        if (!this.requestedSaleId()) this.lastFocusedSaleId = null;
        const saleId = this.highlightedSaleId();
        if (!saleId || this.lastFocusedSaleId === saleId) return;

        const desktop = globalThis.matchMedia?.('(min-width: 768px)').matches ?? true;
        const prefix = desktop ? 'sale-desktop-' : 'sale-mobile-';
        const target = this.host.nativeElement.querySelector<HTMLElement>(`#${prefix}${saleId}`);
        if (!target) return;

        target.focus({ preventScroll: true });
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        this.lastFocusedSaleId = saleId;
      },
    });
  }

  openCreatePage(): void {
    if (this.widescreen()) {
      this.inlineCorrectionSale.set(null);
      this.sidePanelMode.set('create');
      return;
    }
    void this.router.navigate(['/sales/new']);
  }

  selectSaleRow(event: MouseEvent, saleId: string): void {
    if (!this.widescreen()) return;
    if (
      event.target instanceof Element &&
      event.target.closest('a, button, input, select, details, [role="menu"]')
    )
      return;
    const selection = window.getSelection();
    const row = event.currentTarget;
    if (
      selection?.toString() &&
      row instanceof Node &&
      ((selection.anchorNode && row.contains(selection.anchorNode)) ||
        (selection.focusNode && row.contains(selection.focusNode)))
    )
      return;
    this.selectedSaleId.set(saleId);
    this.inlineCorrectionSale.set(null);
    this.sidePanelMode.set('detail');
  }

  /** Liest den vollständigen Verkauf; Ladefehler sind dann bereits gemeldet. */
  private async readSale(saleId: string): Promise<Sale | null> {
    const shown = this.detailSale();
    // Nach einer Buchung lädt der geöffnete Verkauf neu; sein alter Stand gilt dann nicht mehr.
    if (shown?.id === saleId && !this.detail.isLoading()) return shown;
    return this.salesService.loadSale(saleId).catch(() => null);
  }

  async openInvoiceForSale(saleId: string): Promise<void> {
    if (this.isCreatingInvoice()) return;
    this.isCreatingInvoice.set(true);
    try {
      const sale = await this.readSale(saleId);
      if (!sale) return;
      const result = await this.invoiceService.generateInvoiceForSale(sale, sale.inventory_item);
      if (result.error || !result.data) {
        const error = result.error ?? new Error('Die Rechnung konnte nicht erstellt werden.');
        this.companySettingsRequired.set(error instanceof CompanyDocumentError);
        this.companySettingsMessage.set(
          error instanceof CompanyDocumentError ? error.message : null,
        );
        if (!result.reportedBySyncStatus && !this.syncStatus.istZentralGemeldet(error)) {
          this.toast.error('Rechnung konnte nicht erstellt werden.', error.message);
        }
        return;
      }
      this.activeInvoice.set(result.data);
      this.companySettingsRequired.set(false);
      this.companySettingsMessage.set(null);
      if (result.created) {
        this.toast.success('Rechnung wurde erstellt.');
        this.list.reload();
      }
    } catch (ursache: unknown) {
      const error = ursache instanceof Error ? ursache : new Error('Unbekannter Fehler');
      if (!this.syncStatus.istZentralGemeldet(error)) {
        this.toast.error('Rechnung konnte nicht erstellt werden.', error.message);
      }
    } finally {
      this.isCreatingInvoice.set(false);
    }
  }

  async openCreditNoteForSale(saleId: string, returnId: string): Promise<void> {
    const [sale, creditNote] = await Promise.all([
      this.readSale(saleId),
      this.returnService.loadReturn(returnId),
    ]);
    if (!sale || !creditNote) return;
    const invoice = this.returnService.generateCreditNoteInvoice(creditNote, sale);
    if (!invoice) {
      this.toast.error(
        'Gutschrift nicht verfügbar.',
        'Für diese Retoure sind keine Unternehmensdaten gespeichert. Die Erstattung bleibt gebucht.',
      );
      return;
    }
    this.activeInvoice.set(invoice);
  }

  saleQuantity(sale: Sale): number {
    return sale.lines?.reduce((sum, line) => sum + line.quantity, 0) ?? 1;
  }

  saleMetrics(sale: Sale): SaleMetrics {
    return this.salesService.metricsForSale(sale);
  }

  saleThumbnail(path: string): string | null {
    return this.media.getProductThumbnailUrl(path) || null;
  }

  onSaleThumbnailFailed(path: string): void {
    this.media.reportProductThumbnailFailure(path);
  }

  saleTitle(sale: Sale): string {
    return (
      sale.lines?.map((line) => line.title_snapshot).join(', ') ||
      sale.inventory_item?.title ||
      'Artikel'
    );
  }

  async correctFreeSale(saleId: string): Promise<void> {
    const sale = await this.readSale(saleId);
    if (!sale) return;
    if (this.widescreen()) {
      this.inlineCorrectionSale.set(sale);
      this.sidePanelMode.set('create');
      return;
    }
    void this.router.navigate(['/sales/new'], { state: { correctionSale: sale } });
  }
  private refundBookingKey = crypto.randomUUID();
  async openCorrectionDocument(saleId: string): Promise<void> {
    const document = (await this.readSale(saleId))?.correction?.document;
    if (document && typeof document === 'object') this.activeInvoice.set(document as Invoice);
  }
  async openReturnModal(saleId: string): Promise<void> {
    const sale = await this.readSale(saleId);
    if (!sale) return;
    this.refundBookingKey = crypto.randomUUID();
    this.selectedSaleForReturn.set(sale);
    this.returnForm.patchValue({
      reason: 'buyer_remorse',
      refundAmount: remainingRefundAmount(sale),
      isFullRefund: true,
      restockAction: isFreeSale(sale) ? 'keep_with_buyer' : 'restock_ready',
      notes: '',
    });
    this.isReturnModalOpen.set(true);
  }

  closeReturnModal(): void {
    this.isReturnModalOpen.set(false);
    this.selectedSaleForReturn.set(null);
  }

  openRecordHistory(sale: SalesListRow): void {
    this.selectedSaleForHistory.set(sale);
  }

  closeRecordHistory(): void {
    this.selectedSaleForHistory.set(null);
  }

  async onSubmitReturn(): Promise<void> {
    if (this.isProcessingReturn()) return;
    if (this.returnForm.invalid) return;
    const sale = this.selectedSaleForReturn();
    if (!sale) return;

    this.isProcessingReturn.set(true);
    const val = this.returnForm.getRawValue();

    let ergebnis: Awaited<ReturnType<ReturnService['processReturn']>>;
    try {
      ergebnis = await this.returnService.processReturn({
        sale,
        bookingKey: this.refundBookingKey,
        item: sale.inventory_item,
        reason: val.reason,
        refundAmount: val.refundAmount,
        isFullRefund: val.isFullRefund,
        restockAction: val.restockAction,
        notes: val.notes?.trim() || undefined,
      });
    } catch (ursache: unknown) {
      ergebnis = {
        data: null,
        error:
          ursache instanceof Error
            ? ursache
            : new Error('Die Retoure konnte nicht erfasst werden.'),
        status: 'error',
      };
    } finally {
      this.isProcessingReturn.set(false);
    }

    if (ergebnis.error) {
      if (!this.syncStatus.istZentralGemeldet(ergebnis.error)) {
        this.toast.error('Retoure konnte nicht erfasst werden.', ergebnis.error.message);
      }
      return;
    }

    this.closeReturnModal();
    this.activeInvoice.set(ergebnis.data?.creditNoteInvoice ?? null);
    this.toast.success('Retoure wurde erfasst.');
    if (!ergebnis.data?.creditNoteInvoice) {
      this.toast.warning(
        'Erstattung gebucht, Gutschrift nicht verfügbar.',
        'Für diese Retoure sind keine vollständigen Unternehmensdaten gespeichert. Prüfe Einstellungen → Unternehmen vor der nächsten Belegerstellung.',
      );
    }
  }

  closeInvoice(): void {
    this.activeInvoice.set(null);
  }
}
