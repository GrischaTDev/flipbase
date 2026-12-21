import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  LucideDynamicIcon,
  LucideDownload,
  LucideArrowDownLeft,
  LucideArrowUpRight,
  LucideWallet,
  LucideReceipt,
  LucideChevronDown,
  LucideCalendarDays,
  LucideCircleCheck,
} from '@lucide/angular';
import { annualSummary, annualPdf } from '../../models/annual-report';
import { SalesService } from '../../../../core/services/sales.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import {
  MerchandiseSummaryComponent,
  type MerchandiseMetric,
} from '../../../../shared/components/merchandise-summary/merchandise-summary.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { DatePickerComponent } from '../../../../shared/components/date-picker/date-picker.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { prepareReview, restoreDecisions, type AccountSets } from '../../models/close-review';
import { CloseSourcesService } from '../../services/close-sources.service';
import { TaxEngineService } from '../../services/tax-engine.service';
import { TaxAdvisorService } from '../../services/tax-advisor.service';
import {
  buildPostings,
  closePeriod,
  kinds,
  periodContains,
  type Decision,
  type Posting,
} from '../../models/financial-close';
import {
  accountLabels,
  cashCsv,
  closingEntries,
  makePackage,
  mapAccounts,
  taxCsv,
  type Account,
  type Accounts,
} from '../../models/close-export';

@Component({
  selector: 'app-financial-close',
  imports: [
    NgTemplateOutlet,
    LucideDynamicIcon,
    CurrencyPipe,
    DatePipe,
    DataTableComponent,
    MerchandiseSummaryComponent,
    ButtonComponent,
    TextFieldComponent,
    CustomCheckboxComponent,
    DatePickerComponent,
  ],
  templateUrl: './financial-close.component.html',
  styles: ['.review-actions { top: calc(4rem + var(--fb-safe-top, 0px)); }'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class FinancialCloseComponent {
  readonly annual = input(false);
  readonly downloadIcon = LucideDownload;
  readonly metrics = computed<MerchandiseMetric[]>(() => {
    const current = this.close();
    const report = !this.annual() && current?.issues.length ? null : current;
    const metrics: MerchandiseMetric[] = [
      {
        label: 'Einnahmen',
        value: report ? report.income / 100 : null,
        icon: LucideArrowDownLeft,
        currency: true,
      },
      {
        label: 'Ausgaben',
        value: report ? report.spending / 100 : null,
        icon: LucideArrowUpRight,
        currency: true,
      },
      {
        label: report && report.result < 0 ? 'Fehlbetrag' : 'Überschuss',
        value: report ? report.result / 100 : null,
        icon: LucideWallet,
        currency: true,
      },
    ];
    if (!this.annual()) {
      metrics.push({
        label: 'USt abzüglich Vorsteuer',
        value: report ? (report.output - report.input) / 100 : null,
        icon: LucideReceipt,
        currency: true,
      });
    }
    return metrics;
  });
  readonly expandIcon = LucideChevronDown;
  readonly calendarIcon = LucideCalendarDays;
  readonly checkedIcon = LucideCircleCheck;
  readonly months = computed(() => {
    const report = this.close();
    return report && this.annual() ? annualSummary(report) : [];
  });
  readonly scale = computed(() =>
    Math.max(1, ...this.months().flatMap((m) => [m.income, m.spending])),
  );
  readonly editAdvisor = output<void>();
  readonly canEdit = input.required<boolean>();
  readonly year = input.required<number>();
  readonly period = input.required<string>();
  readonly label = computed(() => this.year() + '-' + this.period());
  private readonly sources = inject(CloseSourcesService);
  private readonly sales = inject(SalesService);
  private readonly purchases = inject(PurchaseService);
  private readonly workspace = inject(WorkspaceService);
  private readonly engine = inject(TaxEngineService);
  readonly advisor = inject(TaxAdvisorService);
  private readonly toast = inject(ToastService);
  private readonly data = signal<Awaited<ReturnType<CloseSourcesService['load']>> | null>(null);
  readonly error = signal(false);
  readonly busy = signal(false);
  readonly reload = signal(0);
  readonly names = kinds;
  readonly accountLabels = accountLabels;
  readonly openOnly = signal(false);
  onReviewToggle(event: Event) {
    if (this.annual() && (event.target as HTMLDetailsElement).open) {
      this.openOnly.set(!!this.close()?.missing.length || !!this.close()?.issues.length);
      this.limit.set(30);
      this.query.set('');
    }
  }
  readonly allDates = signal(false);
  readonly query = signal('');
  readonly limit = signal(30);
  constructor() {
    effect((onCleanup) => {
      this.reload();
      const ws = this.workspace.currentWorkspace()?.id;
      this.data.set(null);
      this.error.set(false);
      if (!ws) return;
      let current = true;
      onCleanup(() => (current = false));
      this.sources
        .load(ws)
        .then((value) => {
          if (current) this.data.set(value);
        })
        .catch(() => {
          if (current) this.error.set(true);
        });
    });
  }
  readonly snapshot = computed(() => {
    const ws = this.workspace.currentWorkspace()?.id,
      data = this.data();
    if (this.error() || this.sales.loadError() || this.purchases.loadError())
      return { error: 'Finanzdaten konnten nicht vollständig geladen werden.' };
    if (
      !ws ||
      !data ||
      data.workspace !== ws ||
      this.sales.isLoading() ||
      this.purchases.isLoading() ||
      this.sales.loadedWorkspaceId() !== ws ||
      this.purchases.loadedWorkspaceId() !== ws
    )
      return null;
    const sales = this.sales.sales(),
      purchases = this.purchases.purchases();
    if (
      sales.length !== data.saleIds.size ||
      purchases.length !== data.purchaseIds.size ||
      sales.some((s) => s.workspace_id !== ws || !data.saleIds.has(s.id)) ||
      purchases.some((p) => p.workspace_id !== ws || !data.purchaseIds.has(p.id))
    )
      return { error: 'Verkäufe oder Einkäufe sind unvollständig. Bitte die Seite neu laden.' };
    try {
      return {
        rows: buildPostings({
          ...data,
          sales,
          purchases,
          taxes: this.engine.allTaxCalculations(),
          mode: this.engine.currentTaxMode(),
        }),
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Buchungen prüfen.' };
    }
  });
  readonly saved = linkedSignal(() => this.data()?.review);
  private readonly initialDecisions = computed(() => {
    const saved = this.saved();
    const rows = this.snapshot()?.rows;
    return saved && rows ? restoreDecisions(rows, saved) : new Map<string, Decision>();
  });
  readonly decisions = linkedSignal(() => this.initialDecisions());
  readonly writable = computed(() => {
    const role = this.workspace.currentRole();
    return (
      role === 'owner' ||
      role === 'admin' ||
      (role === 'member' && this.workspace.permissions().includes('finance'))
    );
  });
  readonly saving = signal(false);
  readonly locked = computed(() => !this.writable() || this.saving());
  readonly nextReview = computed(() => {
    const saved = this.saved(),
      rows = this.snapshot()?.rows;
    return saved && rows
      ? prepareReview(rows, saved, this.decisions(), this.accountSets())
      : undefined;
  });
  readonly canSave = computed(
    () =>
      !this.locked() && !this.busy() && !!this.nextReview() && this.nextReview() !== this.saved(),
  );
  readonly reviewStatus = computed(() => {
    if (!this.writable()) return 'Nur Lesen';
    if (this.saving()) return 'Speichert …';
    if (this.nextReview() === null) return 'Eingaben prüfen';
    if (!this.nextReview()) return '';
    if (this.nextReview() !== this.saved()) return 'Ungespeichert';
    return this.saved()?.revision ? 'Gespeichert' : 'Keine Änderungen';
  });
  async save() {
    const review = this.nextReview(),
      data = this.data();
    if (
      !this.canSave() ||
      !review ||
      !data ||
      data.workspace !== this.workspace.currentWorkspace()?.id
    )
      return;
    this.saving.set(true);
    try {
      await this.sources.save(data.workspace, review);
      if (this.data() === data && data.workspace === this.workspace.currentWorkspace()?.id)
        this.saved.set(review);
    } catch (e) {
      if (this.data() === data)
        this.toast.error(
          'Prüfung nicht gespeichert',
          e instanceof Error ? e.message : 'Bitte erneut versuchen.',
        );
    } finally {
      this.saving.set(false);
    }
  }
  readonly close = computed(() => {
    const rows = this.snapshot()?.rows;
    return rows ? closePeriod(rows, this.year(), this.period(), this.decisions()) : null;
  });
  readonly selected = computed(() => {
    const q = this.query().trim().toLowerCase();
    const report = this.close();
    const rows = this.allDates() ? report?.reviewed : report?.scoped;
    const openOnly = this.openOnly();
    return (
      rows?.filter(
        (r) =>
          (!openOnly ||
            this.decisions().get(r.key) !== this.initialDecisions().get(r.key) ||
            (!r.exclude && (r.issue || (!r.paid && r.gross) || (r.inputRate && !r.inputDay)))) &&
          [r.title, r.reference, kinds[r.kind], r.id].some((t) => t.toLowerCase().includes(q)),
      ) ?? []
    );
  });
  readonly accountKeys = computed(() => {
    const close = this.close();
    if (!close || close.issues.length) return [];
    return [...new Set(closingEntries(close).flatMap((e) => [e.debit, e.credit]))];
  });
  readonly accountSets = linkedSignal<AccountSets>(() => this.saved()?.accounts ?? {});
  readonly accounts = computed<Accounts>(
    () => this.accountSets()[this.advisor.advisorConfig().skrStandard] ?? {},
  );
  readonly verified = linkedSignal(() => {
    this.close();
    this.advisor.advisorConfig();
    this.accounts();
    return false;
  });
  readonly configError = computed(() => {
    try {
      this.advisor.exportOptions(this.label());
      return '';
    } catch {
      return 'Bitte zuerst Berater- und Mandantennummer unter Kanzleidaten eintragen.';
    }
  });
  readonly accountsReady = computed(
    () =>
      this.accountKeys().every((key) => /^[1-9]\d{3}$/.test(this.accounts()[key] ?? '')) &&
      new Set(this.accountKeys().map((key) => this.accounts()[key])).size ===
        this.accountKeys().length,
  );
  readonly canExport = computed(
    () =>
      !this.busy() &&
      !!this.close() &&
      !this.close()?.issues.length &&
      this.verified() &&
      this.accountsReady() &&
      (!this.accountKeys().length || !this.configError()),
  );
  includes(date: string) {
    return periodContains(date, this.year(), this.period());
  }
  setAccount(key: Account, value: string) {
    if (this.locked()) return;
    const chart = this.advisor.advisorConfig().skrStandard;
    const accounts = { ...this.accounts() };
    if (value.trim()) accounts[key] = value.trim();
    else delete accounts[key];
    this.accountSets.update((a) => ({ ...a, [chart]: accounts }));
  }
  change(row: Posting, patch: Decision) {
    if (this.locked()) return;
    this.decisions.update((m) =>
      new Map(m).set(row.key, { ...m.get(row.key), staleDates: undefined, ...patch }),
    );
  }
  reset(row: Posting) {
    if (this.locked()) return;
    this.decisions.update((previous) => {
      const next = new Map(previous);
      next.delete(row.key);
      return next;
    });
  }
  readonly annualReady = computed(() => {
    const report = this.close();
    return (
      this.annual() &&
      this.period() === 'all' &&
      !!report?.cash.length &&
      !report.issues.length &&
      !this.busy() &&
      !this.saving() &&
      this.nextReview() === this.saved()
    );
  });
  async download(kind: 'datev' | 'zip' | 'cash' | 'tax' | 'annual') {
    const close = this.close();
    if (
      !close ||
      close.issues.length ||
      (kind === 'annual' && !this.annualReady()) ||
      this.busy() ||
      ((kind === 'zip' || kind === 'datev') && !this.canExport())
    )
      return;
    this.busy.set(true);
    try {
      const label = this.label();
      let blob: Blob, name: string;
      if (kind === 'annual') {
        name = 'Flipbase_EUER_' + this.year() + '.pdf';
        blob = await annualPdf(
          close,
          this.year(),
          this.workspace.currentWorkspace()?.name ?? 'Flipbase',
        );
      } else if (kind === 'cash' || kind === 'tax') {
        blob = new Blob([kind === 'cash' ? cashCsv(close) : taxCsv(close)], {
          type: 'text/csv;charset=utf-8',
        });
        name = (kind === 'cash' ? 'EUER_Zahlungen_' : 'Steuerjournal_') + label + '.csv';
      } else {
        const entries = mapAccounts(close, this.accounts());
        const datev = entries.length
          ? this.engine.closeCsv(entries, this.advisor.exportOptions(label))
          : '';
        if (kind === 'zip') {
          const diff = this.advisor.generateDiffTaxJournalCsv(
            this.engine.allTaxCalculations().filter((r) => this.includes(r.sale_date)),
          );
          blob = await makePackage(close, label, datev, diff, this.accounts());
          name = 'Flipbase_Kanzlei_' + label + '.zip';
        } else {
          if (!datev) return;
          blob = new Blob(['\uFEFF' + datev], { type: 'text/csv;charset=utf-8' });
          name = 'EXTF_Buchungsstapel_' + label + '.csv';
        }
      }
      if (close !== this.close() || ((kind === 'zip' || kind === 'datev') && !this.verified()))
        return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      if (kind === 'zip' || kind === 'datev') this.verified.set(false);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.toast.success('Download gestartet.', name);
    } catch (e) {
      this.toast.error(
        'Export fehlgeschlagen.',
        e instanceof Error ? e.message : 'Bitte Daten prüfen.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
