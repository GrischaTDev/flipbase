import type { Sale } from '../app/core/models/flipbase.models';
import { calculateStoredSaleMetrics } from '../app/core/utils/sale-metrics';
import { firstSaleImagePath, saleImagePath } from '../app/core/utils/sale-image';
import type { SalesListRow, SalesPage } from '../app/features/sales/models/sales-page.models';

/** Zeile, wie `read_sales_page` sie für einen Verkauf liefert. */
export function salesListRow(sale: Sale): SalesListRow {
  const metrics = calculateStoredSaleMetrics(sale);
  const lines = sale.lines ?? [];
  return {
    id: sale.id,
    recordNumber: sale.record_number ?? null,
    saleDate: sale.sale_date,
    platform: sale.platform,
    title: lines.map((line) => line.title_snapshot).join(', ') || 'Artikel',
    quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
    lines: lines.map((line) => ({
      id: line.id,
      title: line.title_snapshot,
      imagePath: saleImagePath(sale, line),
    })),
    imagePath: firstSaleImagePath(sale),
    revenue: metrics.revenue,
    costOfGoodsSold: metrics.costOfGoodsSold,
    sellingCosts: metrics.sellingCosts,
    result: metrics.resultAfterDirectCosts,
    marginPercent: metrics.marginPercent,
    holdingDays: sale.holding_duration_days ?? null,
    voided: !!sale.voided_at,
    returned: !!sale.returned_at,
    hasReturn: !!sale.returned_at || !!sale.refunds?.length,
    correctable:
      !sale.voided_at &&
      !sale.refund_amount &&
      lines.length > 0 &&
      lines.every((line) => line.position_kind === 'free'),
    hasCorrectionDocument: !!sale.correction?.document,
    hasInvoice: false,
    creditNotes: [],
  };
}

/** Antwort von `read_sales_page` für wenige Verkäufe ohne Blättern. */
export function salesPage(sales: readonly Sale[], search = ''): SalesPage {
  const rows = sales
    .map(salesListRow)
    .filter((row) => row.title.toLowerCase().includes(search.toLowerCase()));
  const open = rows.some((row) => row.result === null);
  return {
    page: 1,
    pageSize: 50,
    total: rows.length,
    revenue: rows.reduce((sum, row) => sum + row.revenue, 0),
    result: open ? null : rows.reduce((sum, row) => sum + (row.result ?? 0), 0),
    returnCount: rows.filter((row) => row.hasReturn).length,
    rows,
  };
}
