import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  LucideChevronDown,
  LucideChevronRight,
  LucideGauge,
  LucideRefreshCw,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import {
  VINTED_REQUEST_METHOD_LABELS,
  formatBlockDuration,
  formatMegabytes,
  formatPercent,
  formatSeconds,
  savingFactor,
  vintedRequestResult,
  type VintedRequestRun,
  type VintedRequestSummary,
} from '../../models/vinted-request-runs';
import {
  VintedRequestRunsService,
  type VintedRequestRunQuery,
} from '../../services/vinted-request-runs.service';

/** Messprotokoll: direkter Vinted-Abruf im Vergleich zum Abgleich mit Chrome. */
@Component({
  selector: 'app-vinted-request-runs',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CustomSelectComponent,
    DataTableComponent,
    DatePipe,
    NgTemplateOutlet,
    PageHeaderComponent,
  ],
  templateUrl: './vinted-request-runs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedRequestRunsComponent {
  private readonly service = inject(VintedRequestRunsService);
  private revision = 0;

  readonly icons = {
    page: LucideGauge,
    refresh: LucideRefreshCw,
    open: LucideChevronDown,
    closed: LucideChevronRight,
  };
  readonly methodLabels = VINTED_REQUEST_METHOD_LABELS;
  readonly result = vintedRequestResult;
  readonly seconds = formatSeconds;
  readonly percent = formatPercent;
  readonly megabytes = formatMegabytes;
  readonly blockDuration = formatBlockDuration;

  readonly methods = [
    { value: 'all', label: 'Alle Wege' },
    { value: 'direct', label: 'Direkt' },
    { value: 'browser', label: 'Chrome' },
  ];
  readonly results = [
    { value: 'all', label: 'Alle Ergebnisse' },
    { value: 'problems', label: 'Nur Probleme' },
  ];
  readonly ranges = [
    { value: '6', label: 'Letzte 6 Std.' },
    { value: '24', label: 'Letzte 24 Std.' },
    { value: '168', label: 'Letzte 7 Tage' },
    { value: '720', label: 'Letzte 30 Tage' },
  ];

  readonly method = signal('all');
  readonly resultFilter = signal('all');
  readonly range = signal('24');
  readonly account = signal('');
  readonly page = signal(1);
  readonly pageSize = 25;
  readonly expanded = signal<number | null>(null);
  readonly runs = signal<readonly VintedRequestRun[]>([]);
  readonly total = signal(0);
  readonly summary = signal<VintedRequestSummary | null>(null);
  readonly loading = signal(false);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  private readonly query = computed(() => {
    const method = this.method();
    return {
      hours: Number(this.range()),
      method: method === 'direct' || method === 'browser' ? method : null,
      onlyProblems: this.resultFilter() === 'problems',
      account: this.account(),
      page: this.page(),
      pageSize: this.pageSize,
    } satisfies VintedRequestRunQuery;
  });

  readonly comparison = computed(() => {
    const summary = this.summary();
    if (!summary) return [];
    const { direct, browser } = summary;
    const success = (entry: typeof direct) =>
      entry.runs ? `${entry.succeeded} von ${entry.runs}` : '–';
    return [
      {
        label: 'Erfolgreiche Läufe',
        direct: success(direct),
        browser: success(browser),
        saving: '',
      },
      {
        label: 'Dauer je Lauf',
        direct: formatSeconds(direct.durationMs),
        browser: formatSeconds(browser.durationMs),
        saving: savingFactor(direct.durationMs, browser.durationMs),
      },
      {
        label: 'CPU-Zeit je Lauf',
        direct: formatSeconds(direct.cpuMs),
        browser: formatSeconds(browser.cpuMs),
        saving: savingFactor(direct.cpuMs, browser.cpuMs),
      },
      {
        label: 'Serverlast während des Laufs',
        direct: formatPercent(direct.serverLoadPercent),
        browser: formatPercent(browser.serverLoadPercent),
        saving: savingFactor(direct.serverLoadPercent, browser.serverLoadPercent),
      },
      {
        label: 'Höchster Speicherbedarf',
        direct: formatMegabytes(direct.memoryBytes),
        browser: formatMegabytes(browser.memoryBytes),
        saving: savingFactor(direct.memoryBytes, browser.memoryBytes),
      },
    ];
  });

  constructor() {
    effect(() => void this.load(this.query()));
  }

  toggle(id: number): void {
    this.expanded.update((current) => (current === id ? null : id));
  }

  refresh(): void {
    void this.load(this.query());
  }

  private async load(query: VintedRequestRunQuery): Promise<void> {
    const revision = ++this.revision;
    this.loading.set(true);
    try {
      const [list, summary] = await Promise.all([
        this.service.list(query),
        this.service.summary(query.hours),
      ]);
      if (revision !== this.revision) return;
      this.runs.set(list.runs);
      this.total.set(list.total);
      this.summary.set(summary);
      this.loaded.set(true);
      this.error.set(null);
    } catch {
      if (revision === this.revision)
        this.error.set('Die Vinted-Abrufe konnten nicht geladen werden.');
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }
}
