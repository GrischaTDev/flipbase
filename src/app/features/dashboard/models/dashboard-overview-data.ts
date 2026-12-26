import type { DashboardRange, DashboardSaleRow } from '../../../core/models/flipbase.models';
import { type DateWindow, dateKey, windowFor } from '../../../core/models/sale-period';

/** Auswahl, zu der eine Antwort gehört. `today` ist der Kalendertag des Geräts. */
export interface DashboardOverviewRequest {
  readonly range: DashboardRange;
  readonly platform: string;
  readonly today: Date;
}

export interface DashboardBucketData {
  /** Tag oder Monatserster als YYYY-MM-DD. */
  readonly date: string;
  readonly sales: number;
  readonly revenue: number;
  /** `null`, sobald ein Verkauf offene Einkaufskosten hat. */
  readonly result: number | null;
}

export interface DashboardPlatformData {
  readonly platform: string;
  readonly sales: number;
  readonly revenue: number;
}

export interface DashboardPeriodData {
  readonly sales: number;
  readonly salesWithoutCost: number;
  readonly revenue: number;
  readonly grossProfit: number | null;
  readonly buckets: readonly DashboardBucketData[];
  readonly platforms: readonly DashboardPlatformData[];
}

export interface DashboardOpenPackage {
  readonly id: string;
  readonly platform: string;
  readonly order_number: string;
  readonly item_title: string;
}

/**
 * Antwort der Datenbankfunktion `read_dashboard_overview`. Bei Änderungen auch `FORMAT` in
 * core/utils/last-overview-storage.ts erhöhen, sonst liest die App einen Stand im alten Aufbau.
 */
export interface DashboardOverviewData {
  readonly current: DashboardPeriodData;
  readonly previous: DashboardPeriodData;
  readonly rows: readonly DashboardSaleRow[];
  readonly hasSales: boolean;
  readonly soldPlatforms: readonly string[];
  readonly purchaseDrafts: number;
  readonly openPackages: readonly DashboardOpenPackage[];
}

/** Sichtbare Verkäufe je Seite der Übersicht. */
export const DASHBOARD_VISIBLE_ROWS = 4;

/** Zeilen je Abruf. Vielfaches der sichtbaren Seitengröße, damit keine Seite geteilt wird. */
export const DASHBOARD_ROW_CHUNK = 20;

export function dashboardSelectionArguments(
  workspaceId: string,
  request: DashboardOverviewRequest,
) {
  const window = windowFor(request.range, request.today);
  return {
    p_workspace_id: workspaceId,
    // Der generierte Typ kennt nur string. null steht in der Datenbank für alle Plattformen.
    p_platform: (request.platform === 'all' ? null : request.platform) as string,
    p_from: dateKey(window.start),
    p_to: dateKey(window.end),
  };
}

export function dashboardOverviewArguments(workspaceId: string, request: DashboardOverviewRequest) {
  const window = windowFor(request.range, request.today);
  const previous = previousWindowFor(request.range, window);
  return {
    ...dashboardSelectionArguments(workspaceId, request),
    p_previous_from: dateKey(previous.start),
    p_previous_to: dateKey(previous.end),
    p_monthly: window.bucket === 'month',
    p_row_limit: DASHBOARD_ROW_CHUNK,
  };
}

/**
 * Gleich langer Zeitraum davor: Heute → gestern, 7 Tage → 7 Tage davor,
 * Monat und Jahr → vom Anfang bis zum gleichen Kalendertag, höchstens bis
 * zum Monatsende (31.03. → 28.02., 29.02. → 28.02. des Vorjahres).
 */
export function previousWindowFor(range: DashboardRange, window: DateWindow): DateWindow {
  const { start, end, bucket } = window;
  if (range === 'today' || range === 'last_7_days') {
    const days = range === 'today' ? 1 : 7;
    return {
      start: new Date(start.getFullYear(), start.getMonth(), start.getDate() - days),
      end: new Date(end.getFullYear(), end.getMonth(), end.getDate() - days),
      bucket,
    };
  }
  const year = range === 'year' ? end.getFullYear() - 1 : end.getFullYear();
  const month = range === 'year' ? end.getMonth() : end.getMonth() - 1;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return {
    start: range === 'year' ? new Date(year, 0, 1) : new Date(year, month, 1),
    end: new Date(year, month, Math.min(end.getDate(), lastDay)),
    bucket,
  };
}
