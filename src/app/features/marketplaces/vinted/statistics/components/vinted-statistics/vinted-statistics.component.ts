import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ROUTER_OUTLET_DATA } from '@angular/router';
import {
  LucideDynamicIcon,
  LucideEye,
  LucideHeart,
  LucideShirt,
  LucideChartColumn,
} from '@lucide/angular';
import { SegmentedChoiceComponent } from '../../../../../../shared/components/segmented-choice/segmented-choice.component';
import { SegmentedTabsComponent } from '../../../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { readVintedWardrobeHeaderData } from '../../../accounts/models/vinted-wardrobe-header';
import { VintedMarketComponent } from './vinted-market.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import type { VintedReachChartPoint } from '../../models/vinted-reach-chart.config';
import {
  VINTED_STATISTICS_RANGES,
  describeBuckets,
  describeChange,
  formatCount,
  type VintedStatisticsMetric,
} from '../../models/vinted-statistics-overview';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedStatisticsStore } from '../../services/vinted-statistics.store';
import { VintedReachChartComponent } from './vinted-reach-chart.component';
import { VintedTopListingsComponent } from './vinted-top-listings.component';

const historyDateFormat = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** Aufrufe und Favoriten der Vinted-Inserate je Zeitraum, je Konto oder für alle Konten. */
@Component({
  selector: 'app-vinted-statistics',
  imports: [
    NgTemplateOutlet,
    LucideDynamicIcon,
    SegmentedChoiceComponent,
    SegmentedTabsComponent,
    VintedMarketComponent,
    ButtonComponent,
    CardComponent,
    NoticeBannerComponent,
    VintedReachChartComponent,
    VintedTopListingsComponent,
  ],
  templateUrl: './vinted-statistics.component.html',
  providers: [VintedStatisticsStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 w-full max-w-full space-y-4' },
})
export class VintedStatisticsComponent {
  readonly statistics = inject(VintedStatisticsStore);
  readonly account = inject(MarketplaceAccountStore);
  readonly ranges = VINTED_STATISTICS_RANGES;
  private readonly outletData = inject(ROUTER_OUTLET_DATA, { optional: true });
  readonly accountChips = computed(
    () => readVintedWardrobeHeaderData(this.outletData?.())?.accountChips,
  );
  readonly tabs = [
    { value: 'reach', label: 'Reichweite' },
    { value: 'sales', label: 'Verkaufsanalyse' },
  ];
  readonly tab = signal('reach');
  readonly emptyIcon = LucideChartColumn;
  readonly metrics: readonly { readonly value: VintedStatisticsMetric; readonly label: string }[] =
    [
      { value: 'views', label: 'Aufrufe' },
      { value: 'favorites', label: 'Favoriten' },
    ];
  readonly chartMetric = signal<VintedStatisticsMetric>('views');
  readonly listSortMetric = signal<VintedStatisticsMetric>('views');
  readonly chartMetricLabel = computed(
    () => this.metrics.find((metric) => metric.value === this.chartMetric())!.label,
  );
  readonly tiles = computed(() => {
    const overview = this.statistics.overview();
    if (!overview) return [];
    const range = overview.range;
    const previous = overview.previousTotals;
    return [
      {
        id: 'views',
        icon: LucideEye,
        label: 'Aufrufe',
        value: formatCount(overview.totals.views),
        note: describeChange(overview.totals.views, previous?.views ?? null, range),
      },
      {
        id: 'favorites',
        icon: LucideHeart,
        label: 'Favoriten',
        value: formatCount(overview.totals.favorites),
        note: describeChange(overview.totals.favorites, previous?.favorites ?? null, range),
      },
      {
        id: 'active',
        icon: LucideShirt,
        label: 'Aktive Inserate',
        value: formatCount(overview.activeCount),
        note: 'Aktuell im Kleiderschrank',
      },
    ];
  });
  readonly chartPoints = computed<readonly VintedReachChartPoint[]>(() => {
    const overview = this.statistics.overview();
    const metric = this.chartMetric();
    if (!overview) return [];
    const descriptions = describeBuckets(overview.buckets, overview.range);
    return overview.buckets.map((bucket, index) => ({
      ...descriptions[index],
      value: bucket[metric],
    }));
  });
  readonly historyNotice = computed(() => {
    const overview = this.statistics.overview();
    if (!overview) return null;
    return !overview.previousTotals && overview.historyStartsAt
      ? 'Messwerte seit ' + historyDateFormat.format(new Date(overview.historyStartsAt))
      : null;
  });
}
