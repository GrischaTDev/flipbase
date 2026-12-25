import { FinancialCloseComponent } from './components/financial-close/financial-close.component';
import {
  MerchandiseSummaryComponent,
  type MerchandiseMetric,
} from '../../shared/components/merchandise-summary/merchandise-summary.component';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { TaxPeriodSummaryComponent } from './components/tax-period-summary/tax-period-summary.component';
import { BankAssignmentDialogComponent } from './components/bank-assignment-dialog/bank-assignment-dialog.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideDynamicIcon,
  LucideFileSpreadsheet as FileSpreadsheet,
  LucideDownload as Download,
  LucidePrinter as Printer,
  LucideCalendar as Calendar,
  LucideFilter as Filter,
  LucideCheckCircle2 as CheckCircle2,
  LucideAlertCircle as AlertCircle,
  LucideHelpCircle as HelpCircle,
  LucideReceipt as Receipt,
  LucideFileText as FileText,
  LucideX as X,
  LucideMail as Mail,
  LucideSend as Send,
  LucideBuilding as Building,
  LucideExternalLink as ExternalLink,
  LucideUploadCloud as UploadCloud,
  LucideCheckCheck as CheckCheck,
  LucideSearch as Search,
  LucideArrowUpRight as ArrowUpRight,
  LucideArrowDownLeft as ArrowDownLeft,
  LucideRefreshCw as RefreshCw,
  LucideLayers as Layers,
  LucideCreditCard as CreditCard,
  LucideAlertTriangle as AlertTriangle,
  LucideTrash2 as Trash2,
  LucideCheck as Check,
  LucideLink2 as Link2,
} from '@lucide/angular';
import { TaxEngineService } from './services/tax-engine.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { TaxAdvisorService } from './services/tax-advisor.service';
import { SalesService } from '../../core/services/sales.service';
import { BankReconciliationService } from './services/bank-reconciliation.service';
import { TaxCalculationResult, TaxMode } from '../../core/models/flipbase.models';
import { BankTransaction } from '../../core/models/bank-reconciliation.models';
import { SyncStatusService } from '../../core/services/sync-status.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';

import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../shared/components/text-field/text-field.component';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../shared/components/custom-select/custom-select.component';
import { TableSortHeaderComponent } from '../../shared/components/table-sort-header/table-sort-header.component';
import { DataTableComponent } from '../../shared/components/data-table/data-table.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { TableActionButtonComponent } from '../../shared/components/table-action-button/table-action-button.component';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { AccountingColumnId, AccountingSortField } from '../../core/config/table-defaults.config';
import {
  tableStateDiffersFromDefaults,
  TableSortState,
} from '../../core/models/table-preferences.models';

export type AccountingTab = 'jahr' | 'journal' | 'datev' | 'bank';
export type BankTxFilter = 'all' | 'matched' | 'pending' | 'booked' | 'ignored';

@Component({
  selector: 'app-accounting',
  imports: [
    FinancialCloseComponent,
    MerchandiseSummaryComponent,
    BankAssignmentDialogComponent,
    TaxPeriodSummaryComponent,
    PageHeaderComponent,
    CardComponent,
    ModalShellComponent,
    TextFieldComponent,
    ReactiveFormsModule,
    CurrencyPipe,
    DatePipe,
    LucideDynamicIcon,
    CustomSelectComponent,
    TableSortHeaderComponent,
    DataTableComponent,
    ButtonComponent,
    TableActionButtonComponent,
    BadgeComponent,
  ],
  templateUrl: './accounting.component.html',
  styleUrl: './accounting.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountingComponent {
  readonly newDesign = inject(PageLayoutService).newDesign;
  private readonly tablePreferencesService = inject(TablePreferencesService);
  /**
   * Vorgaben fuer die eigenen Auswahlfelder.
   *
   * Ein natives Auswahlfeld klappt eine Liste auf, die das Betriebssystem
   * zeichnet - hell, mit fremder Schrift. Deshalb uebernimmt
   * `app-custom-select`, und die Eintraege stehen hier.
   */
  private readonly today = new Date();
  readonly jahresOptionen = computed<SelectOption<number>[]>(() => {
    const year = this.today.getFullYear();
    const years = new Set([year, year - 1, year - 2]);
    for (const row of this.taxEngine.allTaxCalculations()) {
      if (/^20\d{2}-/.test(row.sale_date)) years.add(Number(row.sale_date.slice(0, 4)));
    }
    return [...years].sort((a, b) => b - a).map((value) => ({ value, label: String(value) }));
  });

  readonly zeitraumOptionen: SelectOption<string>[] = [
    { value: 'all', label: 'Ganzes Jahr' },
    { value: 'Q1', label: '1. Quartal (Q1)' },
    { value: 'Q2', label: '2. Quartal (Q2)' },
    { value: 'Q3', label: '3. Quartal (Q3)' },
    { value: 'Q4', label: '4. Quartal (Q4)' },
    { value: '01', label: 'Januar (01)' },
    { value: '02', label: 'Februar (02)' },
    { value: '03', label: 'März (03)' },
    { value: '04', label: 'April (04)' },
    { value: '05', label: 'Mai (05)' },
    { value: '06', label: 'Juni (06)' },
    { value: '07', label: 'Juli (07)' },
    { value: '08', label: 'August (08)' },
    { value: '09', label: 'September (09)' },
    { value: '10', label: 'Oktober (10)' },
    { value: '11', label: 'November (11)' },
    { value: '12', label: 'Dezember (12)' },
  ];

  readonly kontenrahmenOptionen: SelectOption<string>[] = [
    { value: 'SKR03', label: 'SKR03' },
    { value: 'SKR04', label: 'SKR04' },
  ];

  readonly taxEngine = inject(TaxEngineService);
  readonly workspaceService = inject(WorkspaceService);
  readonly taxAdvisorService = inject(TaxAdvisorService);

  readonly salesService = inject(SalesService);
  readonly bankService = inject(BankReconciliationService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  /** Steuerberater lesen nur; Import, Buchen und Versand bleiben ihnen verborgen. */
  readonly canEdit = computed(() => this.workspaceService.currentRole() !== 'accountant');

  // Icons
  readonly spreadsheetIcon = FileSpreadsheet;
  readonly downloadIcon = Download;
  readonly printIcon = Printer;
  readonly calendarIcon = Calendar;
  readonly filterIcon = Filter;
  readonly checkIcon = CheckCircle2;
  readonly checkCheckIcon = CheckCheck;
  readonly checkSingleIcon = Check;
  readonly assignIcon = Link2;
  readonly alertIcon = AlertCircle;
  readonly helpIcon = HelpCircle;
  readonly receiptIcon = Receipt;
  readonly fileIcon = FileText;
  readonly closeIcon = X;
  readonly mailIcon = Mail;
  readonly sendIcon = Send;
  readonly buildingIcon = Building;
  readonly linkIcon = ExternalLink;
  readonly uploadIcon = UploadCloud;
  readonly searchIcon = Search;
  readonly incomeIcon = ArrowDownLeft;
  readonly expenseIcon = ArrowUpRight;
  readonly refreshIcon = RefreshCw;
  readonly layersIcon = Layers;
  readonly cardIcon = CreditCard;
  readonly alertTriangleIcon = AlertTriangle;
  readonly trashIcon = Trash2;

  // Tax Journal State
  readonly smallBusiness = computed(
    () => this.workspaceService.currentWorkspace()?.tax_mode === 'kleinunternehmer_19',
  );
  readonly hasBank = computed(() => this.canEdit() || this.bankService.transactions().length > 0);
  readonly activeTab = computed<AccountingTab>(() => {
    const section = this.params().get('bereich');
    if (section === 'bank' && this.hasBank()) return 'bank';
    if (section === 'datev' || section === 'journal') return section;
    return this.smallBusiness() ? 'jahr' : 'journal';
  });
  readonly annual = computed(() => this.activeTab() === 'jahr');
  readonly selectedYear = linkedSignal(
    () => this.today.getFullYear() - (this.smallBusiness() && this.today.getMonth() === 0 ? 1 : 0),
  );
  readonly selectedPeriod = linkedSignal(() =>
    this.smallBusiness() ? 'all' : String(this.today.getMonth() + 1).padStart(2, '0'),
  );

  constructor() {
    // Steuer, Finanzabschluss und Bankabgleich rechnen immer mit allen Verkäufen.
    this.salesService.keepAllLoaded();
  }

  selectSection(bereich: AccountingTab) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { bereich },
      queryParamsHandling: 'merge',
    });
  }

  readonly selectedTaxMode = computed<TaxMode>(
    () => this.workspaceService.currentWorkspace()?.tax_mode ?? 'diff_25a',
  );

  readonly saleNumbers = computed(
    () => new Map(this.salesService.sales().map((s) => [s.id, s.record_number])),
  );
  readonly isTaxAdvisorModalOpen = signal<boolean>(false);

  // Bank Reconciliation State
  readonly bankTxFilter = signal<BankTxFilter>('all');
  readonly bankMetrics = computed<MerchandiseMetric[]>(() => {
    const sum = this.bankService.summary();
    return [
      {
        label: 'Kontoumsätze',
        value: sum.totalCount,
        icon: this.cardIcon,
        help: sum.bookedCount + ' gebucht · ' + sum.openCount + ' offen',
      },
      { label: 'Gutschriften', value: sum.totalIncome, currency: true, icon: this.incomeIcon },
      {
        label: 'Lastschriften',
        value: -sum.totalExpense || 0,
        currency: true,
        icon: this.expenseIcon,
      },
      {
        label: 'Automatisch zugeordnet',
        value: sum.autoMatchRate,
        icon: this.assignIcon,
        suffix: ' %',
        help: sum.matchedCount + ' bereit zum Buchen',
      },
    ];
  });
  readonly bankStatusOptions = computed(() => {
    const summary = this.bankService.summary();
    return [
      { value: 'all', label: 'Alle (' + summary.totalCount + ')' },
      {
        value: 'matched',
        label: 'Bereit zum Buchen (' + summary.matchedCount + ')',
        icon: this.checkIcon,
      },
      { value: 'pending', label: 'Offen / Ungeklärt (' + summary.openCount + ')' },
      { value: 'booked', label: 'Bereits gebucht (' + summary.bookedCount + ')' },
    ] as const;
  });
  readonly bankSearchQuery = signal<string>('');
  readonly isDraggingFile = signal<boolean>(false);
  readonly manualAssignTx = signal<BankTransaction | null>(null);

  readonly savingAdvisor = signal(false);
  readonly advisorForm = new FormGroup({
    firmName: new FormControl(this.taxAdvisorService.advisorConfig().firmName, {
      nonNullable: true,
    }),
    advisorEmail: new FormControl(this.taxAdvisorService.advisorConfig().advisorEmail, {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    clientNumber: new FormControl(this.taxAdvisorService.advisorConfig().clientNumber, {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^\d{1,5}$/), Validators.min(1)],
    }),
    consultantNumber: new FormControl(this.taxAdvisorService.advisorConfig().consultantNumber, {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^\d{4,7}$/), Validators.min(1001)],
    }),
    skrStandard: new FormControl<'SKR03' | 'SKR04'>(
      this.taxAdvisorService.advisorConfig().skrStandard,
      { nonNullable: true },
    ),
  });

  // Filtered Tax Results
  readonly filteredTaxResults = computed<TaxCalculationResult[]>(() => {
    const results = this.taxEngine.allTaxCalculations();
    const year = this.selectedYear();
    const period = this.selectedPeriod();

    return results.filter((r) => {
      if (!r.sale_date) return true;
      const date = new Date(r.sale_date.slice(0, 10) + 'T00:00:00');
      if (date.getFullYear() !== year) return false;

      const month = date.getMonth() + 1;
      if (period === 'all') return true;
      if (period === 'Q1') return month >= 1 && month <= 3;
      if (period === 'Q2') return month >= 4 && month <= 6;
      if (period === 'Q3') return month >= 7 && month <= 9;
      if (period === 'Q4') return month >= 10 && month <= 12;

      return month === parseInt(period, 10);
    });
  });

  readonly salesPending = computed(
    () =>
      !!this.salesService.loadError() ||
      this.salesService.loadedWorkspaceId() !== this.workspaceId() ||
      this.salesService.isLoading(),
  );
  readonly reviewCount = computed(
    () =>
      this.filteredTaxResults().filter((result) => result.calculation_status !== 'complete').length,
  );
  readonly showDiffJournal = computed(
    () =>
      this.selectedTaxMode() === 'diff_25a' ||
      this.filteredTaxResults().some((row) => row.tax_mode === 'diff_25a'),
  );
  readonly reviewOnly = signal(false);
  readonly journalRows = computed(() =>
    this.reviewOnly() && this.reviewCount()
      ? this.filteredTaxResults().filter((r) => r.calculation_status !== 'complete')
      : this.filteredTaxResults(),
  );
  readonly salesCount = computed(
    () => new Set(this.filteredTaxResults().map((result) => result.sale_id)).size,
  );

  readonly periodSummary = computed(() => {
    const results = this.filteredTaxResults();
    let label = `${this.selectedYear()}`;
    if (this.selectedPeriod() !== 'all') {
      label += ` (${this.selectedPeriod()})`;
    }
    return this.taxEngine.summarizePeriod(results, label, this.selectedTaxMode());
  });

  readonly taxMetrics = computed<MerchandiseMetric[]>(() => {
    const sum = this.periodSummary();
    const open = this.reviewCount() > 0;
    return [
      { label: 'Bruttoumsatz', value: sum.gross_revenue, currency: true, icon: this.incomeIcon },
      {
        label: 'Wareneinsatz',
        value: open ? null : sum.total_cost_of_goods_sold,
        currency: true,
        icon: this.layersIcon,
      },
      {
        label: 'Rohertrag',
        value: open ? null : sum.total_gross_margin,
        currency: true,
        icon: this.cardIcon,
      },
      {
        label: 'Umsatzsteuer',
        value: open ? null : sum.total_vat_due,
        currency: true,
        icon: this.receiptIcon,
      },
    ];
  });

  readonly workspaceId = computed(() => this.workspaceService.currentWorkspace()?.id ?? 'default');
  readonly accountingTableConfig = this.tablePreferencesService.getTableConfig<
    AccountingColumnId,
    AccountingSortField
  >('accounting');
  readonly tablePrefs = computed(() =>
    this.tablePreferencesService.getTablePreferences<AccountingColumnId, AccountingSortField>(
      'accounting',
      this.workspaceId(),
    )(),
  );
  readonly orderedVisibleColumns = computed(() =>
    this.tablePrefs().columns.filter((column) => column.visible),
  );
  readonly viewModified = computed(
    () =>
      this.bankTxFilter() !== 'all' ||
      this.bankSearchQuery().trim() !== '' ||
      tableStateDiffersFromDefaults(this.tablePrefs(), this.accountingTableConfig),
  );

  isColumnVisible(colId: AccountingColumnId): boolean {
    const col = this.tablePrefs().columns.find((c) => c.id === colId);
    return col?.visible ?? true;
  }

  toggleColumnVisibility(colId: AccountingColumnId): void {
    this.tablePreferencesService.toggleColumnVisibility('accounting', colId, this.workspaceId());
  }

  onSortChanged(sort: TableSortState<AccountingSortField>): void {
    this.tablePreferencesService.setSort('accounting', sort, this.workspaceId());
  }

  ariaSort(field: string): 'ascending' | 'descending' | null {
    const sort = this.tablePrefs().sort;
    if (sort.field !== field) {
      return null;
    }
    return sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  onColumnsReordered(event: { previousIndex: number; currentIndex: number }): void {
    this.tablePreferencesService.reorderColumns(
      'accounting',
      event.previousIndex,
      event.currentIndex,
      this.workspaceId(),
    );
  }

  resetTablePreferences(): void {
    this.tablePreferencesService.resetToDefaults('accounting', this.workspaceId());
  }

  resetView(): void {
    this.bankTxFilter.set('all');
    this.bankSearchQuery.set('');
    this.resetTablePreferences();
  }

  // Filtered Bank Transactions
  readonly filteredBankTransactions = computed<BankTransaction[]>(() => {
    const all = this.bankService.transactions();
    const filter = this.bankTxFilter();
    const q = this.bankSearchQuery().toLowerCase().trim();

    const filtered = all.filter((tx) => {
      // Status filter
      if (filter === 'matched' && tx.status !== 'matched') return false;
      if (filter === 'pending' && tx.status !== 'pending') return false;
      if (filter === 'booked' && tx.status !== 'booked') return false;
      if (filter === 'ignored' && tx.status !== 'ignored') return false;

      // Text search
      if (q) {
        const text =
          `${tx.counterpartyName} ${tx.purpose} ${tx.amount} ${tx.match?.targetReference || ''}`.toLowerCase();
        if (!text.includes(q)) return false;
      }

      return true;
    });

    const sort = this.tablePrefs().sort;
    return filtered.sort((a, b) => {
      let cmp = 0;
      switch (sort.field) {
        case 'booking_date':
          cmp = new Date(a.bookingDate).getTime() - new Date(b.bookingDate).getTime();
          break;
        case 'amount':
          cmp = a.amount - b.amount;
          break;
        case 'counterparty':
          cmp = a.counterpartyName.localeCompare(b.counterpartyName, 'de');
          break;
      }
      return sort.direction === 'asc' ? cmp : -cmp;
    });
  });

  // --- Bank Reconciliation Methods ---

  async onFileUpload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    await this.processBankFile(file);
    input.value = '';
  }

  onFileDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDraggingFile.set(false);
    if (!this.canEdit()) return;
    if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
      const file = event.dataTransfer.files[0];
      this.processBankFile(file);
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.canEdit()) return;
    this.isDraggingFile.set(true);
  }

  onDragLeave(): void {
    this.isDraggingFile.set(false);
  }

  private async processBankFile(file: File): Promise<void> {
    try {
      const res = await this.bankService.importBankStatementFile(file);
      if (res.success) {
        this.toast.success('Kontoauszug wurde importiert.');
      } else if (!res.problem?.reportedBySyncStatus) {
        this.toast.error('Kontoauszug konnte nicht importiert werden.', res.message);
      }
    } catch (error: unknown) {
      this.meldeLokalenFehler('Kontoauszug konnte nicht importiert werden.', error);
    }
  }

  async onBookTransaction(txId: string): Promise<void> {
    try {
      const res = await this.bankService.bookTransaction(txId);
      if (res.success) {
        this.toast.success('Transaktion wurde gebucht.');
      } else if (!res.problem.reportedBySyncStatus) {
        this.toast.error('Transaktion konnte nicht gebucht werden.', res.message);
      }
    } catch (error: unknown) {
      this.meldeLokalenFehler('Transaktion konnte nicht gebucht werden.', error);
    }
  }

  async onBookAllExactMatches(): Promise<void> {
    try {
      const result = await this.bankService.bookAllExactMatches();
      switch (result.status) {
        case 'success':
          this.toast.success('Passende Transaktionen wurden gebucht.');
          break;
        case 'empty':
          this.toast.info('Keine passenden Transaktionen gefunden.');
          break;
        case 'partial':
          this.toast.warning('Einige Transaktionen konnten nicht gebucht werden.', result.message);
          break;
        case 'failed':
          if (result.problems.some(({ reportedBySyncStatus }) => !reportedBySyncStatus)) {
            this.toast.error(
              'Passende Transaktionen konnten nicht gebucht werden.',
              result.message,
            );
          }
          break;
      }
    } catch (error: unknown) {
      this.meldeLokalenFehler('Passende Transaktionen konnten nicht gebucht werden.', error);
    }
  }

  async onIgnoreTransaction(txId: string): Promise<void> {
    try {
      const result = await this.bankService.ignoreTransaction(txId);
      if (result.status === 'success') {
        this.toast.success('Transaktion wurde ignoriert.');
      } else if (!result.problem.reportedBySyncStatus) {
        this.toast.error('Transaktion konnte nicht ignoriert werden.', result.message);
      }
    } catch (error: unknown) {
      this.meldeLokalenFehler('Transaktion konnte nicht ignoriert werden.', error);
    }
  }

  async onResetBankStatement(): Promise<void> {
    try {
      const result = await this.bankService.resetStatement();
      if (result.status === 'success') {
        this.toast.success('Kontoauszug wurde zurückgesetzt.');
      } else if (!result.problem.reportedBySyncStatus) {
        this.toast.error('Kontoauszug konnte nicht zurückgesetzt werden.', result.message);
      }
    } catch (error: unknown) {
      this.meldeLokalenFehler('Kontoauszug konnte nicht zurückgesetzt werden.', error);
    }
  }

  openManualAssign(tx: BankTransaction): void {
    this.manualAssignTx.set(tx);
  }

  closeManualAssign(): void {
    this.manualAssignTx.set(null);
  }

  // --- Tax Advisor / Export Methods ---

  onDownloadDiffTaxJournal(): void {
    try {
      const csv = this.taxAdvisorService.generateDiffTaxJournalCsv(this.filteredTaxResults());
      this.downloadFile(
        csv,
        `DiffBesteuerung_25a_Journal_${this.selectedYear()}_${this.selectedPeriod()}.csv`,
        'text/csv;charset=utf-8;',
      );
      this.toast.success('§-25a-Journal wurde exportiert.');
    } catch (error: unknown) {
      this.meldeLokalenFehler('§-25a-Journal konnte nicht exportiert werden.', error);
    }
  }

  advisorChanged(): boolean {
    const before = this.taxAdvisorService.advisorConfig();
    const values = this.advisorForm.getRawValue();
    return (Object.keys(values) as (keyof typeof values)[]).some((k) => values[k] !== before[k]);
  }

  async onPrepareReportForAdvisor(): Promise<void> {
    if (
      this.savingAdvisor() ||
      this.advisorForm.invalid ||
      !this.advisorChanged() ||
      this.reviewCount() ||
      this.taxAdvisorService.isPreparingReport()
    )
      return;
    try {
      this.savingAdvisor.set(true);
      const val = this.advisorForm.getRawValue();
      await this.taxAdvisorService.updateAdvisorConfig(val);
      this.isTaxAdvisorModalOpen.set(false);
      this.toast.info(
        'Kanzleidaten gespeichert.',
        'Prüfe die Kontierung und lade das Kanzleipaket im Abschluss herunter.',
      );
    } catch (error: unknown) {
      this.meldeLokalenFehler('Kanzleidaten konnten nicht gespeichert werden.', error);
    } finally {
      this.savingAdvisor.set(false);
    }
  }

  private meldeLokalenFehler(title: string, error: unknown): void {
    if (this.syncStatus.istZentralGemeldet(error)) return;
    this.toast.error(title, error instanceof Error ? error.message : String(error));
  }

  private downloadFile(content: string, filename: string, mimeType: string): void {
    // Byte Order Mark voranstellen: Ohne sie zeigen DATEV und Excel Umlaute in
    // Artikelbezeichnungen und Buchungstexten verstuemmelt an.
    const blob = new Blob(['\uFEFF' + content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  openTaxAdvisorModal(): void {
    this.advisorForm.reset(this.taxAdvisorService.advisorConfig());
    this.isTaxAdvisorModalOpen.set(true);
  }

  closeTaxAdvisorModal(): void {
    this.isTaxAdvisorModalOpen.set(false);
  }

  printInvoice(): void {
    if (this.reviewCount() > 0) {
      this.toast.error(
        'Bericht kann noch nicht gedruckt werden.',
        'Bitte zuerst die markierten Einkaufspreise und Kosten prüfen.',
      );
      return;
    }
    window.print();
  }
}
