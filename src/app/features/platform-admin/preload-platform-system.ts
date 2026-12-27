import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import { PlatformFeatureSwitchService } from '../../core/services/platform-feature-switch.service';
import {
  PreparedReadService,
  whileOperatorConfirmed,
} from '../../core/services/prepared-read.service';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import { platformErrorAreaBySlug } from './models/platform-error-log';
import { BrowserPoolService } from './services/browser-pool.service';
import { PlatformErrorLogService } from './services/platform-error-log.service';
import {
  BROWSER_POOL_LIMIT_KEY,
  BROWSER_POOL_METRICS_KEY,
  FEED_CAPACITY_KEY,
  PLATFORM_DASHBOARD_KEY,
  PLATFORM_HEALTH_KEY,
  SNIPER_BROWSER_STATUS_KEY,
  loadPlatformDashboard,
  loadPlatformErrors,
  loadSniperBrowserStatus,
  platformErrorsKey,
} from './services/platform-page-reads';
import { PlatformSystemService } from './services/platform-system.service';
import { SniperBrowserService } from './services/sniper-browser.service';
import { VintedFeedSourcesService } from './services/vinted-feed-sources.service';

export async function preloadPlatformOverview(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  await Promise.allSettled(prepareHealth(injector, whileOperatorConfirmed(injector, isCurrent)));
}

/** Jede Messung läuft genau einmal: Die geöffnete Seite übernimmt diese Antworten. */
export async function preloadPlatformSystem(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const isCurrent = whileOperatorConfirmed(injector, preparation.isCurrent);
  const prepared = injector.get(PreparedReadService);
  const browser = injector.get(SniperBrowserService);
  const pool = injector.get(BrowserPoolService);
  const sources = injector.get(VintedFeedSourcesService);
  await Promise.allSettled([
    ...prepareHealth(injector, isCurrent),
    injector.get(PlatformFeatureSwitchService).refresh(0),
    prepared.prepare(SNIPER_BROWSER_STATUS_KEY, () => loadSniperBrowserStatus(browser), isCurrent),
    prepared.prepare(BROWSER_POOL_LIMIT_KEY, () => pool.readPoolLimit(), isCurrent),
    prepared.prepare(BROWSER_POOL_METRICS_KEY, () => pool.readMetrics(), isCurrent),
    prepared.prepare(FEED_CAPACITY_KEY, () => sources.capacity(), isCurrent),
  ]);
}

export async function preloadPlatformErrorLog(
  injector: Injector,
  { params, ...preparation }: PagePreparation,
): Promise<void> {
  const area = platformErrorAreaBySlug(params['area'] ?? null)?.area;
  if (!area) return;
  const isCurrent = whileOperatorConfirmed(injector, preparation.isCurrent);
  const log = injector.get(PlatformErrorLogService);
  const id = Number(openingQueryParams(injector).get('id'));
  const target = Number.isSafeInteger(id) && id > 0 ? id : null;
  await Promise.allSettled([
    prepareDashboard(injector, isCurrent),
    injector
      .get(PreparedReadService)
      .prepare(
        platformErrorsKey(area, target),
        () => loadPlatformErrors(log, area, [target], isCurrent),
        isCurrent,
      ),
  ]);
}

function prepareHealth(injector: Injector, isCurrent: () => boolean): Promise<unknown>[] {
  const system = injector.get(PlatformSystemService);
  return [
    prepareDashboard(injector, isCurrent),
    injector
      .get(PreparedReadService)
      .prepare(PLATFORM_HEALTH_KEY, () => system.health(), isCurrent),
  ];
}

function prepareDashboard(injector: Injector, isCurrent: () => boolean): Promise<unknown> {
  const log = injector.get(PlatformErrorLogService);
  return injector
    .get(PreparedReadService)
    .prepare(PLATFORM_DASHBOARD_KEY, () => loadPlatformDashboard(log), isCurrent);
}
