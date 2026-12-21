import type { DashboardRange, Sale, SaleLine } from './flipbase.models';
export interface DateWindow {
  readonly start: Date;
  readonly end: Date;
  readonly bucket: 'day' | 'month';
}
export const dashboardRanges: readonly { value: DashboardRange; label: string }[] = [
  { value: 'today', label: 'Heute' },
  { value: 'last_7_days', label: '7 Tage' },
  { value: 'month', label: 'Dieser Monat' },
  { value: 'year', label: 'Dieses Jahr' },
];

export function salesForRange(
  sales: readonly Sale[],
  range: DashboardRange,
  now = new Date(),
): Sale[] {
  const window = windowFor(range, now);
  return sales.flatMap((stored) => {
    const row = saleInWindow(stored, window);
    return row ? [row.sale] : [];
  });
}

export function saleInWindow(stored: Sale, window: DateWindow) {
  const date = calendarDate(stored.sale_date);
  if (!date || !isInWindow(date, window)) return null;
  const sale = saleAtPeriodEnd(stored, window.end);
  return sale ? { sale, date } : null;
}

export function windowFor(range: DashboardRange, now: Date): DateWindow {
  const end = startOfDay(now);
  if (range === 'today') return { start: end, end, bucket: 'day' };
  if (range === 'last_7_days') {
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    return { start, end, bucket: 'day' };
  }
  if (range === 'month') {
    return { start: new Date(end.getFullYear(), end.getMonth(), 1), end, bucket: 'day' };
  }
  return { start: new Date(end.getFullYear(), 0, 1), end, bucket: 'month' };
}

export function isInWindow(date: Date, window: DateWindow): boolean {
  return date >= window.start && date <= window.end;
}

export function calendarDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function saleAtPeriodEnd(sale: Sale, end: Date): Sale | null {
  if (sale.voided_at) return null;
  if (sale.refunds?.length) {
    const cutoff = dateKey(end);
    let refunded = 0;
    let laterRefunds = 0;
    for (const refund of sale.refunds) {
      if (refund.return_date > cutoff) {
        laterRefunds += refund.refund_amount;
      } else {
        if (refund.is_full_refund) return null;
        refunded += refund.refund_amount;
      }
    }
    // Ältere Teilgutschriften können nur im gespeicherten Gesamtbetrag enthalten sein.
    const balance = Math.max(refunded, amount(sale.refund_amount) - laterRefunds);
    return { ...sale, refund_amount: Number(balance.toFixed(2)) };
  }

  // Bei Altverkäufen ohne Einzelgutschriften ist nur der Retourenzeitpunkt bekannt.
  const returnedAt = sale.returned_at ? calendarDate(sale.returned_at) : null;
  if (!returnedAt) return sale;
  if (returnedAt > end) return { ...sale, refund_amount: 0 };
  const refund = amount(sale.refund_amount);
  return refund > 0 && refund < saleRevenue(sale, sale.lines ?? []) ? sale : null;
}

function saleRevenue(sale: Sale, lines: readonly SaleLine[]): number {
  const persistedRevenue = lines.reduce((sum, line) => sum + amount(line.line_total), 0);
  if (persistedRevenue > 0) {
    return persistedRevenue + amount(sale.shipping_revenue);
  }
  return amount(sale.sale_price_total ?? sale.sale_price);
}

function amount(value: number | null | undefined): number {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}
