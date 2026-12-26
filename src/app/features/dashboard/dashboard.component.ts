import { DashboardSalesComponent } from './components/dashboard-sales/dashboard-sales.component';
import { DashboardTrendComponent } from './components/dashboard-trend/dashboard-trend.component';
import { DashboardFocusComponent } from './components/dashboard-focus/dashboard-focus.component';
import { DashboardViewState } from './services/dashboard-view-state';
import { DashboardFocusStore } from './services/dashboard-focus.store';
import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  LucidePlus,
  LucideArrowRight,
  LucideChartNoAxesCombined,
  LucideCoins,
  LucideDynamicIcon,
  LucideHouse,
  LucidePercent,
  LucideShoppingBag,
  LucideShoppingCart,
  LucideTag,
  type LucideIconInput,
} from '@lucide/angular';
import type { DashboardRange } from '../../core/models/flipbase.models';
import { dashboardRanges, dateKey } from '../../core/models/sale-period';
import { DashboardOverviewStore } from './services/dashboard-overview.store';
import { ExpenseRecurringService } from '../../core/services/expense-recurring.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { readContext } from '../../core/services/pending-read';
import { WorkspaceService } from '../../core/services/workspace.service';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { MarketplacePlatformIdentityComponent } from '../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { TablePagerComponent } from '../../shared/components/table-pager/table-pager.component';
import { clampTablePage } from '../../shared/components/table-pager/table-page';
import { BetaDiscordBannerComponent } from '../beta-discord/components/beta-discord-banner/beta-discord-banner.component';
import {
  DASHBOARD_VISIBLE_ROWS,
  type DashboardOverviewRequest,
} from './models/dashboard-overview-data';
import { createDashboardReport } from './models/dashboard-report';
import { kpiChange } from './models/kpi-change';
import { DashboardMarketplacesComponent } from './components/dashboard-marketplaces/dashboard-marketplaces.component';
import { DashboardPreferencesService } from './services/dashboard-preferences.service';

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const percent = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
export interface OverviewMetric {
  readonly key: 'revenue' | 'gross-profit' | 'sales' | 'margin';
  readonly label: string;
  readonly icon: LucideIconInput;
  readonly value: string;
  readonly help: string;
  readonly hint: string;
  readonly tone: 'neutral' | 'positive' | 'negative';
  readonly change: ReturnType<typeof kpiChange>;
}

@Component({
  selector: 'app-dashboard',
  imports: [
    DashboardTrendComponent,
    DashboardSalesComponent,
    DashboardFocusComponent,
    CurrencyPipe,
    DatePipe,
    LucideDynamicIcon,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    MarketplacePlatformIdentityComponent,
    ModalShellComponent,
    PageHeaderComponent,
    TablePagerComponent,
    BetaDiscordBannerComponent,
    DashboardMarketplacesComponent,
  ],
  templateUrl: './dashboard.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private readonly view = inject(DashboardViewState);
  protected readonly today = signal(new Date());
  private readonly overview = inject(DashboardOverviewStore);
  private readonly preferences = inject(DashboardPreferencesService);
  private readonly workspace = inject(WorkspaceService);
  private readonly recurringExpenses = inject(ExpenseRecurringService);
  readonly salePlatforms = inject(SalePlatformsService);
  readonly range = computed(
    () => this.overview.startRequest()?.range ?? this.preferences.preferences().range,
  );
  private readonly soldPlatforms = computed(() => new Set(this.overview.soldPlatforms()));
  readonly platform = computed(() => {
    const selected =
      this.overview.startRequest()?.platform ?? this.preferences.preferences().platform;
    return this.overview.soldPlatforms() && !this.soldPlatforms().has(selected) ? 'all' : selected;
  });
  readonly saveError = this.preferences.saveError;
  readonly rangeOptions = dashboardRanges;
  readonly platformSelectOptions = computed(() => {
    const options = this.salePlatforms
      .options()
      .filter((option) => this.soldPlatforms().has(option.value));
    const selected = this.platform();
    if (selected !== 'all' && !options.some((option) => option.value === selected))
      options.push({ value: selected, label: this.salePlatforms.label(selected) });
    return [{ value: 'all', label: 'Alle Plattformen' }, ...options];
  });
  private readonly request = computed<DashboardOverviewRequest>(() => ({
    range: this.range(),
    platform: this.platform(),
    today: this.today(),
  }));
  /** Auswahl der sichtbaren Werte. Folgt der Bedienung erst mit der Antwort der Datenbank. */
  protected readonly shown = computed(() => this.overview.loaded()?.request ?? this.request());
  readonly report = computed(() => {
    const loaded = this.overview.loaded();
    return createDashboardReport(loaded?.request ?? this.request(), loaded?.data);
  });
  private readonly focus = inject(DashboardFocusStore);
  protected readonly hasMarkets = computed(() => this.focus.enabled().length > 0);
  protected readonly storedAt = this.overview.storedAt;
  protected readonly createOpen = signal(false);
  protected readonly createIcon = LucidePlus;
  readonly ready = computed(() => this.overview.loaded() !== null);
  protected readonly refreshing = this.overview.loading;
  protected readonly hasSales = computed(() => !!this.overview.data()?.hasSales);
  readonly loadError = this.overview.error;
  protected readonly recentSalesPageSize = DASHBOARD_VISIBLE_ROWS;
  readonly recentSalesPage = this.view.recentSalesPage;
  readonly recentSalesPagerVisible = computed(
    () => this.report().salesCount > this.recentSalesPageSize,
  );
  private readonly recentSalesEnd = computed(() => {
    const size = this.recentSalesPageSize;
    return clampTablePage(this.recentSalesPage(), this.report().salesCount, size) * size;
  });
  readonly recentSales = computed(() => {
    const end = this.recentSalesEnd();
    return (this.overview.data()?.rows ?? []).slice(end - this.recentSalesPageSize, end);
  });
  readonly comparisonLabel = computed(
    () =>
      ({
        today: 'zu gestern',
        last_7_days: 'zur Vorwoche',
        month: 'zum Vormonat',
        year: 'zum Vorjahr',
      })[this.shown().range],
  );
  readonly metrics = computed<readonly OverviewMetric[]>(() => {
    const report = this.report();
    const loaded = this.ready();
    const missing = report.salesWithoutCostCount > 0;
    const change = (
      current: number | null,
      previous: number | null,
      format: 'percent' | 'points',
    ) =>
      current !== null && previous !== null && (format === 'points' || previous !== 0)
        ? kpiChange({
            current,
            previous,
            format,
            comparisonLabel: report.comparison.label,
            colored: true,
          })
        : null;
    const metric = (
      key: OverviewMetric['key'],
      label: string,
      icon: LucideIconInput,
      value: string,
      help: string,
      hint = '',
      comparison: ReturnType<typeof kpiChange> = null,
      tone: OverviewMetric['tone'] = 'neutral',
    ): OverviewMetric => ({
      key,
      label,
      icon,
      value: loaded ? value : '–',
      help,
      hint: loaded ? hint : this.overview.error() ? 'Nicht verfügbar' : 'Wird geladen …',
      change: loaded ? comparison : null,
      tone: loaded ? tone : 'neutral',
    });
    return [
      metric(
        'revenue',
        'Umsatz',
        LucideCoins,
        euro.format(report.revenue),
        'Artikelverkäufe und Versanderlöse abzüglich Erstattungen bis zum Ende des Zeitraums.',
        '',
        change(report.revenue, report.comparison.revenue, 'percent'),
      ),
      metric(
        'gross-profit',
        'Verkaufsgewinn',
        LucideChartNoAxesCombined,
        report.grossProfit === null ? 'Offen' : euro.format(report.grossProfit),
        'Umsatz abzüglich Wareneinsatz und direkter Verkaufskosten, vor Betriebsausgaben und Steuern.',
        missing ? 'Einkaufskosten offen' : '',
        change(report.grossProfit, report.comparison.grossProfit, 'percent'),
        report.grossProfit !== null && report.grossProfit < 0 ? 'negative' : 'neutral',
      ),
      metric(
        'margin',
        'Marge',
        LucidePercent,
        missing
          ? 'Offen'
          : report.averageMarginPercent === null
            ? '–'
            : `${percent.format(report.averageMarginPercent)} %`,
        'Gewinn aus Verkäufen geteilt durch den Umsatz. Veränderungen in Prozentpunkten.',
        '',
        change(report.averageMarginPercent, report.comparison.averageMarginPercent, 'points'),
      ),
      metric(
        'sales',
        'Verkäufe',
        LucideShoppingCart,
        String(report.salesCount),
        'Anzahl bestätigter Verkäufe, nicht die Stückzahl.',
      ),
    ];
  });
  readonly quickActions = [
    { label: 'Einkauf erfassen', link: '/purchases/new', icon: LucideShoppingBag },
    { label: 'Verkauf erfassen', link: '/sales/new', icon: LucideShoppingCart },
  ];
  readonly listingDialogOpen = signal(false);
  readonly listingPlatforms = ['vinted', 'ebay', 'kleinanzeigen'] as const;
  readonly overviewIcon = LucideHouse;
  readonly listingIcon = LucideTag;
  readonly viewAllIcon = LucideArrowRight;

  constructor() {
    effect((cleanup) => {
      const now = this.today();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const timeout = setTimeout(() => this.today.set(new Date()), midnight.getTime() - Date.now());
      cleanup(() => clearTimeout(timeout));
    });
    effect(() => {
      const request = this.request();
      if (readContext(this.workspace) && this.overview.accessConfirmed())
        untracked(() => void this.overview.load(request));
    });
    // Eine Seite voraus, damit beim Blättern keine Lücke entsteht.
    effect(() => {
      const needed = this.recentSalesEnd() + this.recentSalesPageSize;
      if (this.overview.loaded()) untracked(() => void this.overview.ensureRows(needed));
    });
    // Neue Buchungen entstehen offen und ändern keinen Wert der Übersicht.
    effect(() => {
      const today = dateKey(this.today());
      if (readContext(this.workspace) && this.overview.accessConfirmed())
        untracked(() => void this.recurringExpenses.bookDueOnce(today));
    });
  }
  setRange(range: DashboardRange): void {
    this.recentSalesPage.set(1);
    this.preferences.setRange(range);
  }
  setPlatform(platform: string | null): void {
    this.recentSalesPage.set(1);
    this.preferences.setPlatform(platform ?? 'all');
  }
  reload(): void {
    void this.overview.load(this.request());
    void this.salePlatforms.reload();
  }
}
