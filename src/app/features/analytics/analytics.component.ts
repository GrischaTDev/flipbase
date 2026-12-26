import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';
import { MarketplacePlatformIdentityComponent } from '../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { calculateStoredSaleMetrics } from '../../core/utils/sale-metrics';
import {
  MerchandiseSummaryComponent,
  type MerchandiseMetric,
} from '../../shared/components/merchandise-summary/merchandise-summary.component';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../shared/components/custom-select/custom-select.component';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import {
  LucideDynamicIcon,
  LucideIconInput,
  LucideBarChart3 as BarChart3,
  LucideTrendingUp as TrendingUp,
  LucideCoins as Coins,
  LucidePercent as Percent,
  LucideClock as Clock,
  LucideStore as Store,
  LucideUsers as Users,
  LucidePackage as Package,
  LucideBoxes as Boxes,
  LucideTrophy as Trophy,
  LucideAlertTriangle as AlertTriangle,
  LucideCheckCircle2 as CheckCircle2,
  LucideSparkles as Sparkles,
  LucideArrowUpRight as ArrowUpRight,
  LucideZap as Zap,
  LucideCalendar as Calendar,
  LucideLayers as Layers,
  LucideArrowRight as ArrowRight,
  LucideTag as Tag,
  LucideSun as Sun,
  LucideSunrise as Sunrise,
  LucideMoon as Moon,
} from '@lucide/angular';
import {
  AnalyticsService,
  AnalyticsTimeRange,
  PlatformPerformance,
  HoldingDurationAnalysis,
  MonthlyCohortStats,
  DayHeatmap,
  CategoryRank,
  SourcePerformance,
} from './services/analytics.service';
import { SalesService } from '../../core/services/sales.service';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import { WorkspaceService } from '../../core/services/workspace.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { InventoryService } from '../../core/services/inventory.service';

import {
  averageKnownAmounts,
  reportedSaleProfit,
  reportedSaleRoi,
  roundKnownAmount,
  sumKnownAmounts,
} from '../../core/utils/financial-summary';

type AnalyticsSection =
  | 'overview'
  | 'cohorts'
  | 'platforms'
  | 'velocity'
  | 'heatmap'
  | 'sources'
  | 'categories'
  | 'speed';

@Component({
  selector: 'app-analytics',
  imports: [
    MarketplacePlatformIdentityComponent,
    MerchandiseSummaryComponent,
    CurrencyPipe,
    CustomSelectComponent,
    LucideDynamicIcon,
    ButtonComponent,
    CardComponent,
    BadgeComponent,
    PageHeaderComponent,
  ],
  templateUrl: './analytics.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnalyticsComponent {
  readonly rangeOptions: readonly { value: AnalyticsTimeRange; label: string }[] = [
    { value: '7d', label: '7 Tage' },
    { value: '30d', label: '30 Tage' },
    { value: '1y', label: '1 Jahr' },
    { value: 'all', label: 'Gesamt' },
  ];
  readonly sections: readonly { value: AnalyticsSection; label: string; icon: LucideIconInput }[] =
    [
      { value: 'overview', label: 'Übersicht', icon: TrendingUp },
      { value: 'platforms', label: 'Plattformen', icon: BarChart3 },
      { value: 'velocity', label: 'Bestand & Kapital', icon: Zap },
      { value: 'cohorts', label: 'Einkaufsgruppen', icon: Boxes },
      { value: 'heatmap', label: 'Wochentage', icon: Clock },
      { value: 'categories', label: 'Kategorien', icon: Tag },
    ];
  readonly sectionOptions: readonly SelectOption<AnalyticsSection>[] = this.sections.map(
    ({ value, label }) => ({ value, label }),
  );
  readonly analyticsService = inject(AnalyticsService);
  readonly salesService = inject(SalesService);
  private readonly workspace = inject(WorkspaceService);
  readonly purchaseService = inject(PurchaseService);
  readonly inventoryService = inject(InventoryService);

  readonly barIcon = BarChart3;
  readonly trendingIcon = TrendingUp;
  readonly coinsIcon = Coins;
  readonly percentIcon = Percent;
  readonly clockIcon = Clock;
  readonly storeIcon = Store;
  readonly usersIcon = Users;
  readonly packageIcon = Package;
  readonly boxesIcon = Boxes;
  readonly trophyIcon = Trophy;
  readonly alertIcon = AlertTriangle;
  readonly checkIcon = CheckCircle2;
  readonly sparklesIcon = Sparkles;
  readonly arrowIcon = ArrowUpRight;
  readonly zapIcon = Zap;
  readonly calendarIcon = Calendar;
  readonly layersIcon = Layers;
  readonly nextIcon = ArrowRight;
  readonly tagIcon = Tag;
  readonly sunIcon = Sun;
  readonly sunriseIcon = Sunrise;
  readonly moonIcon = Moon;

  readonly timeRange = signal<AnalyticsTimeRange>('30d');
  readonly activeSection = signal<AnalyticsSection>('overview');

  readonly platformAppearance = marketplacePlatformAppearance;
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);
  readonly failedList = computed(() => {
    if (this.salesService.loadError()) return 'Verkäufe';
    if (this.purchaseService.loadError()) return 'Einkäufe';
    return this.inventoryService.loadError() ? 'Artikel' : null;
  });
  /** Ausgewertet wird erst, wenn Verkäufe, Einkäufe und Artikel vollständig vorliegen. */
  readonly isReady = computed(() => {
    const workspaceId = this.workspaceId();
    return (
      !!workspaceId &&
      !this.failedList() &&
      this.salesService.loadedWorkspaceId() === workspaceId &&
      this.purchaseService.loadedWorkspaceId() === workspaceId &&
      (!isWorkspaceShopActive(this.workspace.currentWorkspace()) ||
        this.inventoryService.loadedWorkspaceId() === workspaceId)
    );
  });
  readonly completedSales = computed(() =>
    this.salesService
      .sales()
      .filter((s) => !s.returned_at && !s.voided_at)
      .map((s) =>
        s.refund_amount ? { ...s, sale_price: calculateStoredSaleMetrics(s).revenue } : s,
      ),
  );
  readonly currentSales = computed(() =>
    this.analyticsService.filterSalesByTimeRange(this.completedSales(), this.timeRange()),
  );
  readonly topSales = computed(() =>
    [...this.currentSales()]
      .sort((a, b) => (reportedSaleProfit(b) ?? -Infinity) - (reportedSaleProfit(a) ?? -Infinity))
      .slice(0, 5),
  );
  readonly metrics = computed<MerchandiseMetric[]>(() => [
    { label: 'Bruttoumsatz', value: this.totalRevenue(), currency: true, icon: this.trendingIcon },
    {
      label: 'Verkaufsgewinn',
      value: this.totalNetProfit(),
      currency: true,
      icon: this.coinsIcon,
      help: 'Vor allgemeinen Betriebsausgaben und Steuern',
    },
    { label: 'Ø Rendite', value: this.avgRoi(), suffix: ' %', icon: this.percentIcon },
    {
      label: 'Ø Haltedauer',
      value: this.avgHoldingDays(),
      suffix: this.avgHoldingDays() === 1 ? ' Tag' : ' Tage',
      icon: this.clockIcon,
    },
  ]);

  // KPI Computations
  readonly totalSalesVolume = computed<number>(() => {
    return this.currentSales().reduce((acc, s) => acc + (s.sale_price || 0), 0);
  });

  readonly totalRevenue = computed<number>(() => {
    return this.totalSalesVolume();
  });

  readonly saleProfit = reportedSaleProfit;
  readonly saleRoi = reportedSaleRoi;

  readonly totalNetProfit = computed(() =>
    roundKnownAmount(sumKnownAmounts(this.currentSales().map(reportedSaleProfit))),
  );
  readonly averageRoi = computed(() =>
    averageKnownAmounts(this.currentSales().map(reportedSaleRoi)),
  );
  readonly avgRoi = computed(() => this.averageRoi());

  readonly averageHoldingDays = computed(() => this.holdingDurationAnalysis().avgOverallDays);
  readonly avgHoldingDays = this.averageHoldingDays;
  formatDays(days: number | null | undefined): string {
    return days == null ? '–' : days.toLocaleString('de-DE') + (days === 1 ? ' Tag' : ' Tage');
  }

  // 1. Platform Performance
  readonly platformPerformance = computed<PlatformPerformance[]>(() =>
    this.analyticsService.computePlatformPerformance(this.currentSales()),
  );

  // 2. Holding Duration & Speed Buckets
  readonly holdingDurationAnalysis = computed<HoldingDurationAnalysis>(() =>
    this.analyticsService.computeHoldingDurationAnalysis(this.currentSales()),
  );

  // 3. Monthly Cohorts
  readonly monthlyCohorts = computed<MonthlyCohortStats[]>(() =>
    this.analyticsService.computeMonthlyCohorts(
      this.purchaseService
        .purchases()
        .filter((p) => !p.entry_status || p.entry_status === 'finalized'),
      this.completedSales(),
    ),
  );

  // 4. Sales Heatmap
  readonly salesHeatmap = computed<DayHeatmap[]>(() =>
    this.analyticsService.computeSalesHeatmap(this.currentSales()),
  );

  // 5. Category Rankings
  readonly categoryRankings = computed<CategoryRank[]>(() =>
    this.analyticsService.computeCategoryRankings(
      this.inventoryService.items(),
      this.currentSales(),
    ),
  );

  // 6. Source Performance
  readonly sourcePerformance = computed<SourcePerformance[]>(() =>
    this.analyticsService.computeSourcePerformance(
      this.purchaseService
        .purchases()
        .filter((p) => !p.entry_status || p.entry_status === 'finalized'),
      this.currentSales(),
    ),
  );

  constructor() {
    this.salesService.keepAllLoaded();
    this.purchaseService.keepAllLoaded();
    this.inventoryService.keepAllLoaded();
  }

  reload(): void {
    const workspaceId = this.workspaceId();
    if (!workspaceId) return;
    void this.salesService.loadSales(workspaceId);
    void this.purchaseService.loadPurchases(workspaceId);
    void this.inventoryService.loadInventory(workspaceId);
  }

  setTimeRange(range: AnalyticsTimeRange): void {
    this.timeRange.set(range);
  }

  setSection(section: AnalyticsSection): void {
    this.activeSection.set(section);
  }
}
