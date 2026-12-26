import type { DashboardSaleRow, Purchase, Sale } from '../../../core/models/flipbase.models';
import type { ShippingOrder } from '../../../core/models/fulfillment.models';
import {
  type DateWindow,
  dateKey,
  saleInWindow,
  windowFor,
} from '../../../core/models/sale-period';
import { firstSaleImagePath } from '../../../core/utils/sale-image';
import { calculateStoredSaleMetrics } from '../../../core/utils/sale-metrics';
import {
  DASHBOARD_ROW_CHUNK,
  type DashboardOverviewData,
  type DashboardOverviewRequest,
  type DashboardPeriodData,
  previousWindowFor,
} from '../models/dashboard-overview-data';

export interface DashboardRecords {
  readonly purchases?: readonly Purchase[];
  readonly sales?: readonly Sale[];
  readonly shippingOrders?: readonly ShippingOrder[];
}

interface CountedSale {
  readonly bucket: string;
  readonly row: DashboardSaleRow;
}

/**
 * Nur für Tests: berechnet dieselbe Antwort wie `read_dashboard_overview` aus vollständigen
 * Datensätzen und den Kostenregeln, die Verkaufsliste und Auswertung weiter verwenden.
 */
export function dashboardOverviewFromRecords(
  request: DashboardOverviewRequest,
  records: DashboardRecords,
  rowLimit = DASHBOARD_ROW_CHUNK,
): DashboardOverviewData {
  const window = windowFor(request.range, request.today);
  const current = countedSales(window, request.platform, records);
  const sales = records.sales ?? [];
  return {
    current: period(current),
    previous: period(
      countedSales(previousWindowFor(request.range, window), request.platform, records),
    ),
    rows: current
      .map(({ row }) => row)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, rowLimit),
    hasSales: sales.length > 0,
    soldPlatforms: [
      ...new Set(sales.filter((sale) => !sale.voided_at).map((sale) => sale.platform)),
    ].sort(),
    purchaseDrafts: (records.purchases ?? []).filter(
      (purchase) => purchase.entry_status === 'draft' && purchase.receiving_status !== 'archived',
    ).length,
    openPackages: (records.shippingOrders ?? [])
      .filter((order) => order.status === 'ready_to_pack' || order.status === 'label_printed')
      .map(({ id, platform, order_number, item_title }) => ({
        id,
        platform,
        order_number,
        item_title,
      })),
  };
}

function countedSales(
  window: DateWindow,
  platform: string,
  records: DashboardRecords,
): CountedSale[] {
  return (records.sales ?? []).flatMap((stored) => {
    if (platform !== 'all' && stored.platform !== platform) return [];
    const match = saleInWindow(stored, window);
    if (!match) return [];
    const { sale, date } = match;
    const lines = sale.lines?.filter((line) => line.quantity > 0) ?? [];
    const metrics = calculateStoredSaleMetrics({ ...sale, lines }, records);
    const orders = (records.shippingOrders ?? []).filter((order) => order.sale_id === sale.id);
    return [
      {
        bucket: bucketKey(date, window),
        row: {
          saleId: sale.id,
          date: sale.sale_date,
          articles:
            lines.length > 0
              ? lines.map((line) => line.title_snapshot).join(', ')
              : (sale.inventory_item?.title ?? 'Artikel'),
          platform: sale.platform,
          revenue: metrics.revenue,
          resultAfterDirectCosts: metrics.resultAfterDirectCosts,
          imagePath: firstSaleImagePath(sale),
          shippingStatus:
            orders.length && orders.every((order) => order.status === orders[0].status)
              ? orders[0].status
              : null,
        },
      },
    ];
  });
}

function period(sales: readonly CountedSale[]): DashboardPeriodData {
  const groups = groupBy(sales, (sale) => sale.bucket);
  const platforms = groupBy(sales, (sale) => sale.row.platform);
  return {
    sales: sales.length,
    salesWithoutCost: sales.filter((sale) => sale.row.resultAfterDirectCosts === null).length,
    revenue: sum(sales.map((sale) => sale.row.revenue)),
    grossProfit: sumKnown(sales.map((sale) => sale.row.resultAfterDirectCosts)),
    buckets: groups.map(([date, entries]) => ({
      date,
      sales: entries.length,
      revenue: sum(entries.map((sale) => sale.row.revenue)),
      result: sumKnown(entries.map((sale) => sale.row.resultAfterDirectCosts)),
    })),
    platforms: platforms.map(([platform, entries]) => ({
      platform,
      sales: entries.length,
      revenue: sum(entries.map((sale) => sale.row.revenue)),
    })),
  };
}

function bucketKey(date: Date, window: DateWindow): string {
  return window.bucket === 'month'
    ? dateKey(new Date(date.getFullYear(), date.getMonth(), 1))
    : dateKey(date);
}

function groupBy<T>(entries: readonly T[], key: (entry: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const group = groups.get(key(entry));
    if (group) group.push(entry);
    else groups.set(key(entry), [entry]);
  }
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1));
}

function sum(values: readonly number[]): number {
  return Number(values.reduce((total, value) => total + value, 0).toFixed(2));
}

function sumKnown(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length === values.length ? sum(known) : null;
}
