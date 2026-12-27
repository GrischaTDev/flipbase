import type { SniperBrowserStatus } from '../models/sniper-browser.model';
import type { PlatformErrorArea, PlatformErrorEvent } from '../models/platform-error-log';
import type { PlatformUser, PlatformUserRecentAction } from '../models/platform-user.model';
import {
  PLATFORM_ERROR_PAGE_SIZE,
  type PlatformErrorLogService,
} from './platform-error-log.service';
import type { PlatformUserService } from './platform-user.service';
import type { SniperBrowserService } from './sniper-browser.service';
import type {
  VintedRequestRunQuery,
  VintedRequestRunsService,
} from './vinted-request-runs.service';

// Schlüssel und Abrufe teilen sich die Adminseiten mit ihrer Vorbereitung.

export const PLATFORM_DASHBOARD_KEY = 'platform-dashboard';
export const PLATFORM_HEALTH_KEY = 'platform-health';
export const SNIPER_BROWSER_STATUS_KEY = 'platform-sniper-browser';
export const BROWSER_POOL_LIMIT_KEY = 'platform-browser-pool:limit';
export const BROWSER_POOL_METRICS_KEY = 'platform-browser-pool:metrics';
export const FEED_CAPACITY_KEY = 'platform-feed-capacity';
export const platformErrorsKey = (area: PlatformErrorArea, target: number | null) =>
  `platform-errors:${area}:${target}`;
export const LISTING_CATALOG_KEY = 'platform-listing-catalog';
export const SERVER_STORAGE_KEY = 'platform-server-storage';
export const SYSTEM_PROMPTS_KEY = 'platform-system-prompts';
export const PLATFORM_USERS_KEY = 'platform-users';
export const PARTNER_REPORT_KEY = 'platform-partner-report';
export const BETA_APPLICATIONS_KEY = 'platform-beta-applications';
export const PROXY_INVENTORY_KEY = 'platform-proxy-inventory';
export const cloudAccountsKey = (customerId: string) => `platform-cloud-accounts:${customerId}`;
export const userUsageKey = (userId: string) => `platform-user-usage:${userId}`;
export const requestRunsKey = (query: VintedRequestRunQuery) =>
  `platform-request-runs:${JSON.stringify(query)}`;

/** Auswahl, mit der sich die Seite „Vinted-Abrufe“ öffnet. */
export const REQUEST_RUNS_START_QUERY: VintedRequestRunQuery = {
  hours: 24,
  method: null,
  onlyProblems: false,
  account: '',
  page: 1,
  pageSize: 25,
};

export interface PlatformDashboardSnapshot {
  readonly summary: Awaited<ReturnType<PlatformErrorLogService['summary']>>;
  readonly recent: PlatformErrorEvent[];
}

export async function loadPlatformDashboard(
  log: PlatformErrorLogService,
): Promise<PlatformDashboardSnapshot> {
  const [summary, recent] = await Promise.all([log.summary(), log.recent()]);
  return { summary, recent };
}

/** Der Browserstatus ist ein Zusatz; ohne ihn bleibt die Seite benutzbar. */
export function loadSniperBrowserStatus(
  browser: SniperBrowserService,
): Promise<SniperBrowserStatus | null> {
  return browser.status().catch(() => null);
}

export interface PlatformErrorRows {
  readonly rows: PlatformErrorEvent[];
  readonly more: boolean;
}

/**
 * Lädt bis zum Direktlink und bis zum bisherigen Seitenende, damit nach langen Pausen keine Lücke
 * bleibt. `null`, sobald das Ergebnis nicht mehr gebraucht wird.
 */
export async function loadPlatformErrors(
  log: PlatformErrorLogService,
  area: PlatformErrorArea,
  wanted: readonly (number | null | undefined)[],
  isCurrent: () => boolean,
): Promise<PlatformErrorRows | null> {
  const rows: PlatformErrorEvent[] = [];
  const seen = new Set<number>();
  let more: boolean;
  do {
    const cursor = rows.at(-1);
    const block = cursor ? await log.list(area, cursor.id) : await log.list(area);
    if (!isCurrent()) return null;
    if (block.length && seen.has(block[block.length - 1].id))
      throw new Error('Doppelter Seitenstand');
    for (const row of block)
      if (!seen.has(row.id)) {
        seen.add(row.id);
        rows.push(row);
      }
    more = block.length >= PLATFORM_ERROR_PAGE_SIZE;
  } while (more && wanted.some((id) => id && !seen.has(id)));
  return { rows, more };
}

export async function loadRequestRuns(
  service: VintedRequestRunsService,
  query: VintedRequestRunQuery,
) {
  const [list, summary, accounts] = await Promise.all([
    service.list(query),
    service.summary(query.hours),
    service.accounts(),
  ]);
  return { list, summary, accounts };
}
export type RequestRunsSnapshot = Awaited<ReturnType<typeof loadRequestRuns>>;

export interface UserUsage {
  readonly user: PlatformUser;
  readonly actions: readonly PlatformUserRecentAction[];
}

/** `null`, wenn es den Nutzer nicht mehr gibt. */
export async function loadUserUsage(
  service: PlatformUserService,
  userId: string,
): Promise<UserUsage | null> {
  const user = (await service.list()).find((entry) => entry.userId === userId);
  return user ? { user, actions: await service.listRecentActions(userId) } : null;
}
