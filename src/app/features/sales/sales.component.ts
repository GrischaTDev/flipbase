import { EbaySaleDraftsComponent } from './components/ebay-sale-drafts/ebay-sale-drafts.component';
import { SaleDraftListComponent } from './components/sale-draft-list/sale-draft-list.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { SummaryMetricComponent } from '../../shared/components/summary-metric/summary-metric.component';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SALES_LABELS, SALES_HELP } from '../../core/config/sales-table.config';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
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
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { PageLayoutService } from '../../core/services/page-layout.service';
import {
  LucideTrendingUp as TrendingUp,
  LucideDollarSign as DollarSign,
  LucideCalendar as Calendar,
  LucidePlus as Plus,
  LucideClock as Clock,
  LucideArrowUpRight as ArrowUpRight,
  LucideSparkles as Sparkles,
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
import { ReturnService } from '../../core/services/return.service';
import { InvoiceModalComponent } from '../../shared/components/invoice-modal/invoice-modal.component';
import { CatalogProductSaleMedia, Sale, SaleLine } from '../../core/models/flipbase.models';
import { Invoice } from '../../core/models/invoice.models';
import { CompanyDocumentError } from '../../core/models/company-document.models';
import { RestockAction, ReturnReason, ReturnRecord } from '../../core/models/return.models';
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
import { NumberInputComponent } from '../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../shared/components/text-field/text-field.component';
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

import { SegmentedChoiceComponent } from '../../shared/components/segmented-choice/segmented-choice.component';
const SALE_TARGET_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function validatedSaleTargetId(value: string | null): string | null {
  if (!value || !SALE_TARGET_ID_PATTERN.test(value)) return null;
  return value;
}

@Component({
  selector: 'app-sales',
  imports: [
    SegmentedChoiceComponent,
    SaleDraftListComponent,
    ProductThumbnailComponent,
    EbaySaleDraftsComponent,
    CardComponent,
    SummaryMetricComponent,
    RouterLink,
    ReactiveFormsModule,
    CurrencyPipe,
    DecimalPipe,
    DatePipe,
    TranslatePipe,
    InvoiceModalComponent,
    CustomSelectComponent,
    ModalShellComponent,
    NumberInputComponent,
    TextFieldComponent,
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
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesComponent {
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
  /**
   * Vorgaben fuer das eigene Auswahlfeld.
   *
   * Ein natives Auswahlfeld klappt eine Liste auf, die das Betriebssystem
   * zeichnet - hell, mit fremder Schrift. Deshalb uebernimmt
   * `app-custom-select`, und die Eintraege stehen hier.
   */
  readonly retourengrundOptionen: SelectOption<string>[] = [
    { value: 'buyer_remorse', label: 'Widerruf / Nichtgefallen (14 Tage Gesetz)' },
    { value: 'defective', label: 'Transportschaden / Defekt' },
    { value: 'not_as_described', label: 'Zustand weicht von Beschreibung ab' },
    { value: 'wrong_item', label: 'Falscher Artikel geliefert' },
    { value: 'lost_in_transit', label: 'Sendungsverlust bei Versanddienstleister' },
    { value: 'other', label: 'Sonstiges / Kulanz' },
  ];

  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly workspaceService = inject(WorkspaceService);
  readonly salesService = inject(SalesService);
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
  readonly sparklesIcon = Sparkles;
  readonly fileIcon = FileText;
  readonly returnIcon = RotateCcw;
  readonly receiptIcon = Receipt;
  readonly closeIcon = X;
  readonly checkIcon = CheckCircle2;
  readonly historyIcon = History;

  readonly selectedPlatform = signal<string>('all');
  readonly searchQuery = signal<string>('');
  readonly activeInvoice = signal<Invoice | null>(null);
  readonly isCreatingInvoice = signal(false);
  readonly companySettingsRequired = signal(false);
  readonly companySettingsMessage = signal<string | null>(null);

  invoiceActionLabel(sale: Sale): string {
    return this.invoiceService
      .invoices()
      .some((invoice) => invoice.sourceType === 'sale' && invoice.sourceId === sale.id)
      ? 'Rechnung anzeigen'
      : 'Rechnung erstellen';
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
  readonly highlightedSaleId = computed(() => {
    const saleId = this.requestedSaleId();
    const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
    if (
      !saleId ||
      !workspaceId ||
      this.salesService.loadError() ||
      this.salesService.loadedWorkspaceId() !== workspaceId
    ) {
      return null;
    }
    return this.salesService
      .sales()
      .some((sale) => sale.id === saleId && sale.workspace_id === workspaceId)
      ? saleId
      : null;
  });

  // Return modal state
  readonly isReturnModalOpen = signal<boolean>(false);
  readonly selectedSaleForReturn = signal<Sale | null>(null);
  readonly selectedSaleForHistory = signal<Sale | null>(null);
  readonly isProcessingReturn = signal<boolean>(false);

  readonly returnForm = new FormGroup({
    reason: new FormControl<ReturnReason>('buyer_remorse', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    refundAmount: new FormControl<number>(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0.01)],
    }),
    isFullRefund: new FormControl<boolean>(true, { nonNullable: true }),
    restockAction: new FormControl<RestockAction>('restock_ready', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    notes: new FormControl<string>(''),
  });

  readonly filteredSales = computed(() => {
    const list = this.salesService.sales();
    const plat = this.selectedPlatform();
    let result: Sale[];

    if (plat === 'all') {
      result = [...list];
    } else if (plat === 'returned') {
      const returnSaleIds = new Set(this.returnService.returns().map((r) => r.sale_id));
      result = list.filter(
        (sale) =>
          (sale.returned_at !== null && sale.returned_at !== undefined) ||
          returnSaleIds.has(sale.id),
      );
    } else {
      result = list.filter((s) => s.platform === plat);
    }

    const query = this.searchQuery().trim().toLowerCase();
    if (query) {
      result = result.filter((s) => {
        const title = this.saleTitle(s).toLowerCase();
        const platform = s.platform.toLowerCase();
        const recordNumber = s.record_number?.toLowerCase() ?? '';
        const externalOrderId = s.external_order_id?.toLowerCase() ?? '';
        return (
          title.includes(query) ||
          platform.includes(query) ||
          recordNumber.includes(query) ||
          externalOrderId.includes(query)
        );
      });
    }

    const sort = this.tablePrefs().sort;
    return result.sort((a, b) => {
      let cmp = 0;
      switch (sort.field) {
        case 'sale_date':
          cmp = new Date(a.sale_date).getTime() - new Date(b.sale_date).getTime();
          break;
        case 'revenue':
          cmp = this.saleMetrics(a).revenue - this.saleMetrics(b).revenue;
          break;
        case 'profit':
          cmp =
            (this.saleMetrics(a).resultAfterDirectCosts ?? 0) -
            (this.saleMetrics(b).resultAfterDirectCosts ?? 0);
          break;
        case 'margin':
          cmp = (this.saleMetrics(a).marginPercent ?? 0) - (this.saleMetrics(b).marginPercent ?? 0);
          break;
        case 'title':
          cmp = this.saleTitle(a).localeCompare(this.saleTitle(b), 'de');
          break;
        case 'holding_days':
          cmp = (a.holding_duration_days || 0) - (b.holding_duration_days || 0);
          break;
      }
      return sort.direction === 'asc' ? cmp : -cmp;
    });
  });

  // KPI Calculations
  readonly totalRealizedProfit = computed(() => {
    let total = 0;
    for (const sale of this.filteredSales()) {
      const result = this.saleMetrics(sale).resultAfterDirectCosts;
      if (result === null) return null;
      total += result;
    }
    return total;
  });

  readonly totalRevenue = computed(() => {
    return this.filteredSales().reduce((sum, sale) => sum + this.saleMetrics(sale).revenue, 0);
  });

  readonly averageMargin = computed(() => {
    const margins = this.filteredSales()
      .map((sale) => this.saleMetrics(sale).marginPercent)
      .filter((margin): margin is number => margin !== null);
    if (margins.length === 0) return null;
    return Number((margins.reduce((sum, margin) => sum + margin, 0) / margins.length).toFixed(1));
  });

  readonly averageHoldingDays = computed(() => {
    const list = this.filteredSales();
    if (list.length === 0) return 0;
    const totalDays = list.reduce((sum, s) => sum + (s.holding_duration_days || 0), 0);
    return Math.round(totalDays / list.length);
  });

  readonly salePlatforms = inject(SalePlatformsService);
  readonly platformFilterOptions = computed<SelectOption<string>[]>(() => [
    { value: 'all', label: 'Alle' },
    { value: 'returned', label: 'Retouren' },
    ...this.salePlatforms.options(),
  ]);

  readonly activeDetailSale = computed<Sale | null>(() => {
    const sales = this.filteredSales();
    const selectedId = this.selectedSaleId() ?? this.highlightedSaleId();
    if (selectedId) {
      const found = sales.find((sale) => sale.id === selectedId);
      if (found) return found;
    }
    return sales[0] ?? null;
  });

  constructor() {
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
        const saleId = this.highlightedSaleId();
        if (!saleId) {
          this.lastFocusedSaleId = null;
          return;
        }
        if (this.lastFocusedSaleId === saleId) return;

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

  async openInvoiceForSale(sale: Sale): Promise<void> {
    if (this.isCreatingInvoice()) return;
    this.isCreatingInvoice.set(true);
    try {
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
      if (result.created) this.toast.success('Rechnung wurde erstellt.');
    } catch (ursache: unknown) {
      const error = ursache instanceof Error ? ursache : new Error('Unbekannter Fehler');
      if (!this.syncStatus.istZentralGemeldet(error)) {
        this.toast.error('Rechnung konnte nicht erstellt werden.', error.message);
      }
    } finally {
      this.isCreatingInvoice.set(false);
    }
  }

  creditNotesForSale(saleId: string): ReturnRecord[] {
    return this.returnService.returns().filter((entry) => entry.sale_id === saleId);
  }

  openCreditNoteForSale(sale: Sale, returnId?: string): void {
    const ret = this.creditNotesForSale(sale.id).find(
      (entry) => !returnId || entry.id === returnId,
    );
    if (ret && ret.creditNoteInvoice) {
      this.activeInvoice.set(ret.creditNoteInvoice);
    } else if (ret) {
      const generated = this.returnService.generateCreditNoteInvoice(ret, sale, null);
      if (!generated) {
        this.toast.error(
          'Gutschrift nicht verfügbar.',
          'Für diese Retoure sind keine Unternehmensdaten gespeichert. Die Erstattung bleibt gebucht.',
        );
        return;
      }
      this.activeInvoice.set(generated);
    }
  }

  getReturnForSale(saleId: string): ReturnRecord | undefined {
    return this.returnService.returns().find((r) => r.sale_id === saleId);
  }

  saleQuantity(sale: Sale): number {
    return sale.lines?.reduce((sum, line) => sum + line.quantity, 0) ?? 1;
  }

  saleMetrics(sale: Sale): SaleMetrics {
    return this.salesService.metricsForSale(sale);
  }

  saleImagePath(sale: Sale, line: SaleLine | undefined): string | null {
    const item =
      line?.inventory_item ??
      (!line || line.inventory_item_id === sale.inventory_item_id
        ? sale.inventory_item
        : undefined);
    const images = (item?.media ?? []).filter(
      (media) => !media.mime_type || media.mime_type.startsWith('image/'),
    );
    return (
      images.find((media) => media.is_primary)?.storage_path ??
      images.sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0))[0]
        ?.storage_path ??
      this.catalogSaleImagePath(line?.catalog_product) ??
      this.catalogSaleImagePath(item?.purchase_line?.catalog_product) ??
      null
    );
  }

  private catalogSaleImagePath(product: CatalogProductSaleMedia | null | undefined): string | null {
    const media = [...(product?.catalog_product_media ?? [])].sort(
      (left, right) =>
        Number(right.is_primary) - Number(left.is_primary) ||
        left.sort_order - right.sort_order ||
        (left.created_at ?? '').localeCompare(right.created_at ?? '') ||
        left.id.localeCompare(right.id),
    );
    return media[0]?.storage_path ?? null;
  }

  firstSaleImagePath(sale: Sale): string | null {
    for (const line of sale.lines ?? []) {
      const path = this.saleImagePath(sale, line);
      if (path) return path;
    }
    return this.saleImagePath(sale, undefined);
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

  canCorrectFreeSale(sale: Sale): boolean {
    return (
      !sale.voided_at &&
      !sale.refund_amount &&
      !!sale.lines?.length &&
      sale.lines.every((line) => line.position_kind === 'free')
    );
  }
  correctFreeSale(sale: Sale): void {
    if (!this.canCorrectFreeSale(sale)) return;
    if (this.widescreen()) {
      this.inlineCorrectionSale.set(sale);
      this.sidePanelMode.set('create');
      return;
    }
    void this.router.navigate(['/sales/new'], { state: { correctionSale: sale } });
  }
  private refundBookingKey = crypto.randomUUID();
  isFreeSale(sale: Sale | null): boolean {
    return !!sale?.lines?.length && sale.lines.every((line) => line.position_kind === 'free');
  }
  openCorrectionDocument(sale: Sale): void {
    const document = sale.correction?.document;
    if (document && typeof document === 'object') this.activeInvoice.set(document as Invoice);
  }
  openReturnModal(sale: Sale): void {
    this.refundBookingKey = crypto.randomUUID();
    this.selectedSaleForReturn.set(sale);
    this.returnForm.patchValue({
      reason: 'buyer_remorse',
      refundAmount: this.remainingRefundAmount(sale),
      isFullRefund: true,
      restockAction: this.isFreeSale(sale) ? 'keep_with_buyer' : 'restock_ready',
      notes: '',
    });
    this.isReturnModalOpen.set(true);
  }

  closeReturnModal(): void {
    this.isReturnModalOpen.set(false);
    this.selectedSaleForReturn.set(null);
  }

  remainingRefundAmount(sale: Sale | null): number {
    return Math.max(0, Number(((sale?.sale_price ?? 0) - (sale?.refund_amount ?? 0)).toFixed(2)));
  }

  openRecordHistory(sale: Sale): void {
    this.selectedSaleForHistory.set(sale);
  }

  closeRecordHistory(): void {
    this.selectedSaleForHistory.set(null);
  }

  onRefundModeChange(isFull: boolean): void {
    this.returnForm.patchValue({ isFullRefund: isFull });
    const sale = this.selectedSaleForReturn();
    if (isFull && sale) {
      this.returnForm.patchValue({ refundAmount: this.remainingRefundAmount(sale) });
    }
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
        problems: [],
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
