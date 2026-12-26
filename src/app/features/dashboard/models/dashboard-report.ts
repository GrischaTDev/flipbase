import { type DateWindow, dateKey, windowFor } from '../../../core/models/sale-period';
import type {
  DashboardComparison,
  DashboardRange,
  DashboardReport,
  DashboardTrendPoint,
} from '../../../core/models/flipbase.models';
import {
  type DashboardOverviewData,
  type DashboardOverviewRequest,
  type DashboardPeriodData,
  previousWindowFor,
} from './dashboard-overview-data';

const noSales: DashboardPeriodData = {
  sales: 0,
  salesWithoutCost: 0,
  revenue: 0,
  grossProfit: 0,
  buckets: [],
  platforms: [],
};
const noData: DashboardOverviewData = {
  current: noSales,
  previous: noSales,
  rows: [],
  hasSales: false,
  soldPlatforms: [],
  purchaseDrafts: 0,
  openPackages: [],
};

/**
 * Ordnet die Summen der Datenbank Zeitachse, Vergleich und Beschriftungen zu. Umsatz, Kosten
 * und Gewinn je Verkauf stehen in supabase/schemas/795_sales_list.sql.
 */
export function createDashboardReport(
  { range, today }: DashboardOverviewRequest,
  data: DashboardOverviewData = noData,
): DashboardReport {
  const window = windowFor(range, today);
  const previousWindow = previousWindowFor(range, window);
  const { current, previous } = data;
  return {
    revenue: current.revenue,
    grossProfit: current.grossProfit,
    averageMarginPercent: margin(current),
    salesCount: current.sales,
    salesWithoutCostCount: current.salesWithoutCost,
    comparison: comparison(range, previousWindow, previous),
    trend: {
      current: trendPoints(window, current),
      previous: trendPoints(previousWindow, previous),
    },
    platforms: current.platforms,
  };
}

/** Marge auf Umsatz. Bei offenen Kosten oder ohne Umsatz unbekannt. */
function margin({ grossProfit, revenue }: DashboardPeriodData): number | null {
  return grossProfit === null || !revenue ? null : money((grossProfit / revenue) * 100);
}

function comparison(
  range: DashboardRange,
  window: DateWindow,
  period: DashboardPeriodData,
): DashboardComparison {
  return {
    label: windowLabel(range, window),
    grossProfit: period.grossProfit,
    revenue: period.revenue,
    averageMarginPercent: margin(period),
  };
}

function trendPoints(window: DateWindow, period: DashboardPeriodData): DashboardTrendPoint[] {
  const weekday = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
  const buckets = new Map(period.buckets.map((bucket) => [bucket.date, bucket]));
  return axisDays(window).map((day) => {
    const bucket = buckets.get(dateKey(day));
    const revenue = bucket?.revenue ?? 0;
    const grossProfit = bucket ? bucket.result : 0;
    return {
      weekday: window.bucket === 'month' ? '' : weekday.format(day).replace('.', ''),
      label: axisLabel(day, window),
      revenue,
      'gross-profit': grossProfit,
      margin: grossProfit === null || !revenue ? null : money((grossProfit / revenue) * 100),
      sales: bucket?.sales ?? 0,
    };
  });
}

function axisDays(window: DateWindow): Date[] {
  const days: Date[] = [];
  const cursor = new Date(window.start);
  while (cursor <= window.end) {
    days.push(new Date(cursor));
    if (window.bucket === 'month') cursor.setMonth(cursor.getMonth() + 1, 1);
    else cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function axisLabel(day: Date, window: DateWindow): string {
  return new Intl.DateTimeFormat(
    'de-DE',
    window.bucket === 'month' ? { month: 'short' } : { day: '2-digit', month: '2-digit' },
  ).format(day);
}

function windowLabel(range: DashboardRange, window: DateWindow): string {
  if (range === 'today') return 'gestern';
  const day = (date: Date) => String(date.getDate()).padStart(2, '0');
  const dayMonth = (date: Date) => `${day(date)}.${String(date.getMonth() + 1).padStart(2, '0')}.`;
  if (range === 'year')
    return `${dayMonth(window.start)}–${dayMonth(window.end)}${window.end.getFullYear()}`;
  if (window.start.getTime() === window.end.getTime()) return dayMonth(window.end);
  const sameMonth =
    window.start.getFullYear() === window.end.getFullYear() &&
    window.start.getMonth() === window.end.getMonth();
  return `${sameMonth ? `${day(window.start)}.` : dayMonth(window.start)}–${dayMonth(window.end)}`;
}

function money(value: number): number {
  return Number(value.toFixed(2));
}
