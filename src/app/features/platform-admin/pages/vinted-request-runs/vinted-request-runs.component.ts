import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideChartGantt,
  LucideChevronDown,
  LucideChevronRight,
  LucideCircleCheck,
  LucideGauge,
  LucideRefreshCw,
  LucideShieldAlert,
  LucideTimer,
  LucideUsers,
  LucideZap,
} from '@lucide/angular';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { SegmentedTabsComponent } from '../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { SummaryMetricComponent } from '../../../../shared/components/summary-metric/summary-metric.component';
import { VintedRequestAccountCardsComponent } from '../../components/vinted-request-runs/vinted-request-account-cards.component';
import { VintedRequestLegendComponent } from '../../components/vinted-request-runs/vinted-request-legend.component';
import { VintedRequestRunDetailsComponent } from '../../components/vinted-request-runs/vinted-request-run-details.component';
import { VintedRequestTimelineComponent } from '../../components/vinted-request-runs/vinted-request-timeline.component';
import { VintedRequestVolumeChartComponent } from '../../components/vinted-request-runs/vinted-request-volume-chart.component';
import { formatElapsedTime } from '../../models/elapsed-time';
import {
  isVintedRequestAccountActive,
  type VintedRequestAccount,
} from '../../models/vinted-request-accounts';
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
  REQUEST_RUNS_START_QUERY,
  loadRequestRuns,
  requestRunsKey,
  type RequestRunsSnapshot,
} from '../../services/platform-page-reads';
import {
  VintedRequestRunsService,
  type VintedRequestRunQuery,
} from '../../services/vinted-request-runs.service';

/** Ohne Hinweis vom Server gleicht die Seite ihren Stand spätestens nach dieser Zeit ab. */
const RECONCILE_INTERVAL_MS = 60_000;
const RETRY_INTERVAL_MS = 15_000;
const STALE_AFTER_MS = 90_000;
/** Mehrere Läufe kurz hintereinander lösen nur ein Nachladen aus. */
const LIVE_REFRESH_DELAY_MS = 300;
/** Direkte Abgleiche dauern nur Sekunden; solange einer ansteht, wird der Kontostand öfter gelesen. */
const ACTIVE_ACCOUNT_INTERVAL_MS = 3_000;

/** So lange gilt ein beim Öffnen gelesener Stand ohne Verbindung noch als aktuell. */
const CONNECTING_MS = 5_000;

const PERCENT = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

/** Abgerundet, damit „100 %“ nur bei ausnahmslosem Erfolg erscheint. */
function share(part: number, total: number): string {
  return total ? `${PERCENT.format(Math.floor((1000 * part) / total) / 10)} %` : '–';
}

/** Live-Ansicht der Vinted-Abrufe: Leitstand, Stand je Konto und Zeitachse. */
@Component({
  selector: 'app-vinted-request-runs',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    DataTableComponent,
    DatePipe,
    NgTemplateOutlet,
    PageHeaderComponent,
    SegmentedTabsComponent,
    SummaryMetricComponent,
    VintedRequestAccountCardsComponent,
    VintedRequestLegendComponent,
    VintedRequestRunDetailsComponent,
    VintedRequestTimelineComponent,
    VintedRequestVolumeChartComponent,
  ],
  templateUrl: './vinted-request-runs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedRequestRunsComponent {
  private readonly service = inject(VintedRequestRunsService);
  private readonly prepared = inject(PreparedReadService);
  private revision = 0;
  private accountRevision = 0;
  private lastAttemptAt = 0;
  private lastAccountAttemptAt = 0;
  private liveRefresh: ReturnType<typeof setTimeout> | undefined;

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

  readonly tabs = [
    { value: 'overview', label: 'Leitstand', icon: LucideGauge },
    { value: 'accounts', label: 'Konten', icon: LucideUsers },
    { value: 'timeline', label: 'Zeitachse', icon: LucideChartGantt },
  ];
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

  readonly tab = signal('overview');
  readonly method = signal('all');
  readonly resultFilter = signal('all');
  readonly range = signal(String(REQUEST_RUNS_START_QUERY.hours));
  readonly account = signal('');
  readonly page = signal(1);
  readonly pageSize = REQUEST_RUNS_START_QUERY.pageSize;
  readonly expanded = signal<number | null>(null);
  readonly runs = signal<readonly VintedRequestRun[]>([]);
  readonly total = signal(0);
  readonly summary = signal<VintedRequestSummary | null>(null);
  readonly accounts = signal<readonly VintedRequestAccount[]>([]);
  /** Läufe mit höherer Nummer sind gerade erst hinzugekommen und leuchten kurz auf. */
  readonly freshAfterId = signal(Number.POSITIVE_INFINITY);
  readonly loading = signal(false);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly now = signal(Date.now());
  readonly updatedAt = signal(0);
  private readonly connected = signal(false);
  private readonly connectingUntil = signal(0);
  readonly liveStatus = computed(() => {
    if (this.error() || (this.updatedAt() && this.now() - this.updatedAt() > STALE_AFTER_MS))
      return 'Veraltet';
    if (this.updatedAt() && (this.connected() || this.now() < this.connectingUntil()))
      return 'Live';
    return this.updatedAt() ? 'Pausiert' : 'Verbinde';
  });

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

  readonly metrics = computed(() => {
    const summary = this.summary();
    if (!summary) return [];
    const count = (name: 'direct' | 'browser' | 'problems') =>
      summary.buckets.reduce((sum, bucket) => sum + bucket[name], 0);
    const succeeded = count('direct') + count('browser');
    const total = succeeded + count('problems');
    const blocks = summary.blocks.length;
    return [
      {
        label: 'Erfolgreich',
        value: share(succeeded, total),
        extra: `${succeeded.toLocaleString('de-DE')} von ${total.toLocaleString('de-DE')}`,
        icon: LucideCircleCheck,
        negative: false,
      },
      {
        label: 'Direkt gelesen',
        value: share(count('direct'), succeeded),
        extra: `${count('browser').toLocaleString('de-DE')} über Chrome`,
        icon: LucideZap,
        negative: false,
      },
      {
        label: 'Dauer direkt',
        value: formatSeconds(summary.direct.durationMs),
        extra: `Chrome ${formatSeconds(summary.browser.durationMs)}`,
        icon: LucideTimer,
        negative: false,
      },
      {
        label: 'Blockaden',
        value: blocks.toLocaleString('de-DE'),
        extra: this.ranges.find((range) => range.value === this.range())?.label ?? '',
        icon: LucideShieldAlert,
        negative: blocks > 0,
      },
    ];
  });

  /** Nur Werte, die für beide Wege gemessen wurden. */
  readonly comparison = computed(() => {
    const summary = this.summary();
    if (!summary) return [];
    const { direct, browser } = summary;
    return [
      {
        label: 'Dauer',
        left: direct.durationMs,
        right: browser.durationMs,
        format: formatSeconds,
      },
      { label: 'CPU-Zeit', left: direct.cpuMs, right: browser.cpuMs, format: formatSeconds },
      {
        label: 'Serverlast',
        left: direct.serverLoadPercent,
        right: browser.serverLoadPercent,
        format: formatPercent,
      },
      {
        label: 'Speicher',
        left: direct.memoryBytes,
        right: browser.memoryBytes,
        format: formatMegabytes,
      },
    ].flatMap(({ label, left, right, format }) => {
      if (left === null || right === null) return [];
      const widest = Math.max(left, right) || 1;
      return [
        {
          label,
          saving: savingFactor(left, right),
          bars: [
            {
              name: 'Direkt',
              text: format(left),
              width: (left / widest) * 100,
              color: 'bg-fb-chart-direct-request',
            },
            {
              name: 'Chrome',
              text: format(right),
              width: (right / widest) * 100,
              color: 'bg-fb-chart-browser-request',
            },
          ],
        },
      ];
    });
  });

  constructor() {
    effect(() => {
      const query = this.query();
      untracked(() => void this.load(query));
    });
    const disconnect = this.service.connect(
      () => this.scheduleLiveRefresh(),
      (online) => {
        this.connected.set(online);
        // Während einer Unterbrechung können Hinweise verloren gegangen sein.
        if (online) this.scheduleLiveRefresh();
        else this.connectingUntil.set(0);
      },
    );
    const resume = () => {
      if (document.hidden) return;
      this.now.set(Date.now());
      this.scheduleLiveRefresh();
    };
    const clock = setInterval(() => {
      if (document.hidden) return;
      this.now.set(Date.now());
      const interval = this.error() ? RETRY_INTERVAL_MS : RECONCILE_INTERVAL_MS;
      if (Date.now() - this.lastAttemptAt >= interval) this.scheduleLiveRefresh();
      else if (
        this.tab() !== 'overview' &&
        Date.now() - this.lastAccountAttemptAt >= ACTIVE_ACCOUNT_INTERVAL_MS &&
        this.accounts().some((account) => isVintedRequestAccountActive(account, Date.now()))
      )
        void this.refreshAccounts();
    }, 1000);
    document.addEventListener('visibilitychange', resume);
    inject(DestroyRef).onDestroy(() => {
      this.revision++;
      this.accountRevision++;
      disconnect();
      clearInterval(clock);
      clearTimeout(this.liveRefresh);
      document.removeEventListener('visibilitychange', resume);
    });
  }

  elapsed(timestamp: string): string {
    return formatElapsedTime(timestamp, this.now());
  }

  openTab(tab: string): void {
    this.tab.set(tab);
    // Die Liste wird neu aufgebaut; bereits gezeigte Läufe sollen nicht erneut aufleuchten.
    this.freshAfterId.set(Number.POSITIVE_INFINITY);
  }

  toggle(id: number): void {
    this.expanded.update((current) => (current === id ? null : id));
  }

  refresh(): void {
    void this.load(this.query());
  }

  /** Lädt im Hintergrund nach, ohne Ladeanzeige und ohne verborgene Seiten zu aktualisieren. */
  private scheduleLiveRefresh(): void {
    if (this.liveRefresh || document.hidden) return;
    this.liveRefresh = setTimeout(() => {
      this.liveRefresh = undefined;
      void this.load(this.query(), { background: true });
    }, LIVE_REFRESH_DELAY_MS);
  }

  /** Zusätzlicher Blick auf den Kontostand; Fehler meldet der nächste reguläre Abgleich. */
  private async refreshAccounts(): Promise<void> {
    const revision = ++this.accountRevision;
    this.lastAccountAttemptAt = Date.now();
    try {
      const accounts = await this.service.accounts();
      if (revision === this.accountRevision) this.accounts.set(accounts);
    } catch {
      // Der letzte Stand bleibt sichtbar.
    }
  }

  private async load(
    query: VintedRequestRunQuery,
    { background = false }: { background?: boolean } = {},
  ): Promise<void> {
    const revision = ++this.revision;
    this.accountRevision++;
    this.lastAttemptAt = this.lastAccountAttemptAt = Date.now();
    const key = requestRunsKey(query);
    const opening = !this.loaded();
    const prepared = opening ? this.prepared.take<RequestRunsSnapshot>(key) : null;
    if (prepared) {
      this.connectingUntil.set(Date.now() + CONNECTING_MS);
      this.show(prepared.value, prepared.readAt, background);
      return;
    }
    if (!background) this.loading.set(true);
    try {
      const read = () => loadRequestRuns(this.service, query);
      const snapshot = await (opening ? this.prepared.read(key, read) : read());
      if (revision === this.revision) this.show(snapshot, Date.now(), background);
    } catch {
      if (revision === this.revision)
        this.error.set('Die Vinted-Abrufe konnten nicht geladen werden.');
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }

  private show(
    { list, summary, accounts }: RequestRunsSnapshot,
    readAt: number,
    background: boolean,
  ): void {
    const newest = Math.max(0, ...this.runs().map((run) => run.id));
    if (!background) this.freshAfterId.set(Number.POSITIVE_INFINITY);
    else if (newest && list.runs.some((run) => run.id > newest)) this.freshAfterId.set(newest);
    this.runs.set(list.runs);
    this.accounts.set(accounts);
    this.total.set(list.total);
    this.summary.set(summary);
    this.loaded.set(true);
    this.now.set(Date.now());
    this.updatedAt.set(readAt);
    this.error.set(null);
  }
}
