import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { LucideExternalLink, LucideInfo, LucideRefreshCw } from '@lucide/angular';
import { ButtonComponent } from '../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../shared/components/card/card.component';
import { LastKnownValuesService } from '../../../../../core/services/last-known-values.service';
import { PreparedReadService } from '../../../../../core/services/prepared-read.service';
import { ThemeService } from '../../../../../core/services/theme.service';
import { ebayReadKey, lastEbayReadKey } from '../../models/ebay-read-key';
import { readChartPalette } from '../../../shared/models/chart-palette';
import {
  BarChartRenderer,
  loadBarChart,
  type BarChartStatus,
} from '../../../shared/services/bar-chart-renderer';
import type { ApexOptions } from 'apexcharts';
import type {
  EbayConnection,
  EbayTrafficDays,
  EbayTrafficOverview,
  EbayAdvertisingReport,
} from '../../../../../../../supabase/functions/_shared/ebay-contracts';
import {
  EbayAccountApiService,
  isTemporaryEbayFailure,
} from '../../services/ebay-account-api.service';
import {
  calculateEbayTrafficChange,
  summarizeEbayTraffic,
  EBAY_STATISTICS_START_DAYS,
} from '../../models/ebay-traffic-summary';
import { EbayListingPerformanceComponent } from '../ebay-listing-performance/ebay-listing-performance.component';

@Component({
  selector: 'app-ebay-traffic-overview',
  imports: [
    ButtonComponent,
    CardComponent,
    DatePipe,
    DecimalPipe,
    PercentPipe,
    EbayListingPerformanceComponent,
  ],
  templateUrl: './ebay-traffic-overview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class EbayTrafficOverviewComponent {
  readonly connection = input.required<EbayConnection>();
  readonly periods = [7, 30, 90] as const;
  readonly selectedDays = signal<EbayTrafficDays>(EBAY_STATISTICS_START_DAYS);
  readonly report = signal<EbayTrafficOverview | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly summary = computed(() => summarizeEbayTraffic(this.report()?.days ?? []));
  readonly previousSummary = computed(() =>
    summarizeEbayTraffic(this.report()?.previousPeriod?.days ?? []),
  );
  readonly changes = computed(() => {
    const current = this.summary(),
      previous = this.previousSummary();
    return {
      impressions: calculateEbayTrafficChange(current.impressions, previous.impressions),
      views: calculateEbayTrafficChange(current.views, previous.views),
      transactions: calculateEbayTrafficChange(current.transactions, previous.transactions),
      clickThroughRate: calculateEbayTrafficChange(
        current.clickThroughRate,
        previous.clickThroughRate,
      ),
      conversionRate: calculateEbayTrafficChange(current.conversionRate, previous.conversionRate),
    };
  });
  readonly dailyValues = computed(() => {
    const advertisingDays = new Map(this.advertising()?.days.map((day) => [day.date, day]));
    return (this.report()?.days ?? []).map((day) => ({
      ...day,
      ...summarizeEbayTraffic([day]),
      advertisingImpressions: advertisingDays.get(day.date)?.impressions ?? null,
      clicks: advertisingDays.get(day.date)?.clicks ?? null,
    }));
  });
  readonly advertising = signal<EbayAdvertisingReport | null>(null);
  readonly selectedMetric = signal<'impressions' | 'views' | 'transactions' | 'clicks'>('views');
  readonly chartMetrics = computed(
    () =>
      [
        { key: 'impressions', label: 'Impressionen' },
        { key: 'views', label: 'Aufrufe' },
        { key: 'transactions', label: 'Käufe' },
        ...(this.advertising()?.status === 'ready'
          ? [{ key: 'clicks', label: 'Werbeklicks' } as const]
          : []),
      ] as const,
  );
  readonly metricLabel = computed(
    () =>
      this.chartMetrics().find((metric) => metric.key === this.selectedMetric())?.label ??
      'Aufrufe',
  );
  readonly chartStatus = signal<BarChartStatus>('loading');
  readonly showDailyValues = signal(false);
  readonly showInfo = signal(false);
  readonly infoIcon = LucideInfo;
  readonly refreshIcon = LucideRefreshCw;
  readonly externalIcon = LucideExternalLink;
  private readonly chartElement = viewChild<ElementRef<HTMLDivElement>>('chart');
  private readonly rendered = signal(false);
  private readonly api = inject(EbayAccountApiService);
  private readonly lastKnown = inject(LastKnownValuesService);
  private readonly prepared = inject(PreparedReadService);
  private readonly theme = inject(ThemeService);
  private readonly palette = computed(() => readChartPalette(this.theme.currentTheme()));
  protected readonly impressionChartColors = computed(
    () => [this.palette().brand, this.palette().advertising] as const,
  );
  private renderer?: BarChartRenderer;
  private revision = 0;

  constructor() {
    // Ein erneut bestätigter Status derselben Freigabe ruft eBay nicht noch einmal ab.
    const readKey = computed(() =>
      ebayReadKey('traffic-overview', this.connection(), this.selectedDays()),
    );
    effect(() => {
      readKey();
      untracked(() => void this.load(this.connection(), this.selectedDays()));
    });
    afterNextRender(() => this.rendered.set(true));
    effect(() => {
      const element = this.chartElement()?.nativeElement;
      const report = this.report();
      const options = this.chartOptions();
      if (!this.rendered()) return;
      if (!element || !report) {
        this.renderer?.destroy();
        this.renderer = undefined;
        return;
      }
      this.renderer ??= new BarChartRenderer(element, loadBarChart, (status) =>
        this.chartStatus.set(status),
      );
      void this.renderer.update(options);
    });
    inject(DestroyRef).onDestroy(() => {
      this.revision++;
      this.renderer?.destroy();
    });
  }
  refresh(): void {
    // Ohne angezeigten Stand entsteht auch die Artikelauswertung neu und liest mit.
    void this.load(this.connection(), this.selectedDays(), false);
  }
  updateAdvertising(report: EbayAdvertisingReport | null): void {
    this.advertising.set(report);
    if (report?.status !== 'ready' && this.selectedMetric() === 'clicks')
      this.selectedMetric.set('views');
  }
  private async load(
    connection: EbayConnection,
    days: EbayTrafficDays,
    showKnown = true,
  ): Promise<void> {
    const revision = ++this.revision;
    const context = this.lastKnown.currentContext();
    const knownKey = lastEbayReadKey('traffic-overview', connection, days);
    const preparedKey = ebayReadKey('traffic-overview', connection, days);
    this.report.set(showKnown ? this.lastKnown.read<EbayTrafficOverview>(knownKey) : null);
    this.updateAdvertising(null);
    this.error.set(null);
    this.loading.set(true);
    try {
      const report =
        this.prepared.take<EbayTrafficOverview>(preparedKey)?.value ??
        (await this.prepared.read(preparedKey, () =>
          this.api.loadTrafficOverview(connection, days),
        ));
      if (revision !== this.revision) return;
      this.report.set(report);
      this.lastKnown.store(knownKey, report, context);
    } catch (error) {
      if (revision !== this.revision) return;
      if (!isTemporaryEbayFailure(error)) this.lastKnown.forget(knownKey);
      this.report.set(this.lastKnown.read<EbayTrafficOverview>(knownKey));
      this.error.set(
        error instanceof Error ? error.message : 'Die Trafficdaten konnten nicht geladen werden.',
      );
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }
  retryChart(): void {
    if (this.renderer?.reloadRequired) {
      window.location.reload();
      return;
    }
    void this.renderer?.update(this.chartOptions());
  }
  private chartOptions(): ApexOptions {
    const palette = this.palette();
    const metric = this.selectedMetric();
    const advertising = this.advertising();
    const advertisingDays = new Map(advertising?.days.map((day) => [day.date, day]));
    const showAdvertising = metric === 'impressions' && advertising?.status === 'ready';
    return {
      chart: {
        type: 'bar',
        height: 280,
        width: '100%',
        background: 'transparent',
        foreColor: palette.ticks,
        toolbar: { show: false },
        animations: { enabled: false },
        zoom: { enabled: false },
      },
      series: [
        {
          name: showAdvertising ? 'Gesamtimpressionen' : this.metricLabel(),
          data: (this.report()?.days ?? []).map((day) =>
            metric === 'clicks' ? (advertisingDays.get(day.date)?.clicks ?? null) : day[metric],
          ),
        },
        ...(showAdvertising
          ? [
              {
                name: 'Werbeimpressionen',
                data: (this.report()?.days ?? []).map(
                  (day) => advertisingDays.get(day.date)?.impressions ?? null,
                ),
              },
            ]
          : []),
      ],
      colors: [...this.impressionChartColors()],
      dataLabels: { enabled: false },
      legend: { show: false },
      tooltip: {
        // Tage ohne Werbedaten liefern null und dürfen nicht als 0 erscheinen.
        y: {
          formatter: (amount) =>
            amount === null ? '–' : new Intl.NumberFormat('de-DE').format(amount),
        },
      },
      plotOptions: { bar: { borderRadius: 4, columnWidth: '64%' } },
      xaxis: {
        categories: (this.report()?.days ?? []).map(
          (day) => `${day.date.slice(8)}.${day.date.slice(5, 7)}.`,
        ),
        tickAmount: 6,
        labels: { rotate: 0, hideOverlappingLabels: true },
      },
      yaxis: {
        min: 0,
        labels: {
          formatter: (amount) =>
            new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 }).format(amount),
        },
      },
      grid: { borderColor: palette.grid },
      theme: { mode: palette.mode },
    };
  }
}
