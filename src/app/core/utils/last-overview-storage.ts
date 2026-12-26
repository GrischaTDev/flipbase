import type {
  DashboardOverviewData,
  DashboardPeriodData,
} from '../../features/dashboard/models/dashboard-overview-data';
import type { DashboardRange } from '../models/flipbase.models';
import { calendarDate, dashboardRanges, windowFor } from '../models/sale-period';
import type { MarketplaceId } from '../services/marketplace-settings.service';

/** Rechte, unter denen die Werte geladen wurden. Weicht eines ab, gelten sie nicht mehr. */
export interface LastOverviewOwner {
  readonly userId: string;
  readonly workspaceId: string;
  readonly role: string;
  readonly permissions: string;
  readonly shop: boolean;
}

/** Auf diesem Gerät gespeicherte Werte der zuletzt gezeigten Übersicht. */
export interface LastOverview extends LastOverviewOwner {
  readonly savedAt: number;
  readonly range: DashboardRange;
  readonly platform: string;
  /** Kalendertag des Geräts beim Laden als YYYY-MM-DD. */
  readonly today: string;
  readonly marketplaces: readonly MarketplaceId[];
  readonly data: DashboardOverviewData;
}

const PREFIX = 'flipbase_last_overview:';
/** Erhöhen, sobald sich `LastOverview` oder `DashboardOverviewData` ändert. */
const FORMAT = 1;
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const CHECK_FIRST = 'flipbase_last_overview_check_first';

/** Bei mehreren Konten gilt die Kontoauswahl je Fenster, ohne Auswahl das Standardkonto. */
function storageKey(userId: string): string {
  return `${PREFIX}${userId}:${sessionStorage.getItem('flipbase_workspace:' + userId) ?? 'default'}`;
}

export function saveLastOverview(overview: LastOverview): void {
  try {
    clearLastOverviews((key) => !key.startsWith(`${PREFIX}${overview.userId}:`));
    localStorage.setItem(
      storageKey(overview.userId),
      JSON.stringify({ ...overview, format: FORMAT }),
    );
    sessionStorage.removeItem(CHECK_FIRST);
  } catch {
    // Ohne Gerätespeicher startet die Übersicht wie bisher erst mit der Antwort der Datenbank.
  }
}

/** Letzter Stand dieser Person. Abgelaufene und unlesbare Stände werden dabei entfernt. */
export function readLastOverview(userId: string, now = new Date()): LastOverview | null {
  try {
    const key = storageKey(userId);
    const stored = localStorage.getItem(key);
    if (!stored) return null;
    const overview = parse(stored);
    const age = overview ? now.getTime() - overview.savedAt : -1;
    if (!overview || overview.userId !== userId || age < 0 || age > MAX_AGE) {
      localStorage.removeItem(key);
      return null;
    }
    return coversSamePeriod(overview, now) ? overview : null;
  } catch {
    return null;
  }
}

export function clearLastOverviews(matches: (key: string) => boolean = () => true): void {
  try {
    // Erst sammeln, weil sich die Nummern beim Löschen verschieben.
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys)
      if (key?.startsWith(PREFIX) && matches(key)) localStorage.removeItem(key);
  } catch {
    // Ohne Gerätespeicher gibt es nichts zu löschen.
  }
}

/** Nach einer gescheiterten Prüfung zeigt dieses Fenster erst wieder bestätigte Werte. */
export function requireCheckFirst(): boolean {
  try {
    sessionStorage.setItem(CHECK_FIRST, '1');
    return true;
  } catch {
    return false;
  }
}

export function isCheckRequiredFirst(): boolean {
  try {
    return sessionStorage.getItem(CHECK_FIRST) !== null;
  } catch {
    return true;
  }
}

export function belongsTo(overview: LastOverview, owner: LastOverviewOwner): boolean {
  return (
    overview.userId === owner.userId &&
    overview.workspaceId === owner.workspaceId &&
    overview.role === owner.role &&
    overview.permissions === owner.permissions &&
    overview.shop === owner.shop
  );
}

/** „Heute“ von gestern oder der Vormonat unter „Dieser Monat“ wären falsch beschriftet. */
function coversSamePeriod({ range, today }: LastOverview, now: Date): boolean {
  const day = calendarDate(today);
  if (!day) return false;
  return (
    range === 'last_7_days' ||
    windowFor(range, day).start.getTime() === windowFor(range, now).start.getTime()
  );
}

function parse(stored: string): LastOverview | null {
  const value = JSON.parse(stored) as LastOverview & { format?: unknown };
  const { data } = value;
  return value.format === FORMAT &&
    typeof value.savedAt === 'number' &&
    typeof value.platform === 'string' &&
    dashboardRanges.some(({ value: range }) => range === value.range) &&
    Array.isArray(value.marketplaces) &&
    isPeriod(data.current) &&
    isPeriod(data.previous) &&
    Array.isArray(data.rows) &&
    Array.isArray(data.soldPlatforms)
    ? value
    : null;
}

function isPeriod(period: DashboardPeriodData): boolean {
  return (
    typeof period.sales === 'number' &&
    typeof period.revenue === 'number' &&
    (period.grossProfit === null || typeof period.grossProfit === 'number') &&
    Array.isArray(period.buckets) &&
    Array.isArray(period.platforms)
  );
}
