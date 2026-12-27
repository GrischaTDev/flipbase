import { DestroyRef, Injectable, Injector, effect, inject, untracked } from '@angular/core';
import { isMemberPage } from '../core/config/member-pages';
import { LastOverviewStartService } from '../core/services/last-overview-start.service';
import { LoggerService } from '../core/services/logger.service';
import { PlatformFeatureSwitchService } from '../core/services/platform-feature-switch.service';
import { WorkspaceService } from '../core/services/workspace.service';

/** Die geöffnete Seite lädt zuerst; das Vorladen nutzt die Ruhe danach. */
const START_DELAY_MS = 1_200;
const IDLE_TIMEOUT_MS = 2_000;

/**
 * Bereitet häufig geöffnete Seiten nach dem Start im Hintergrund vor, damit schon der erste
 * Klick ohne Ladezustand auskommt.
 */
@Injectable({ providedIn: 'root' })
export class PagePreloadService {
  private readonly injector = inject(Injector);
  private readonly workspace = inject(WorkspaceService);
  private readonly start = inject(LastOverviewStartService);
  private readonly features = inject(PlatformFeatureSwitchService);
  private readonly logger = inject(LoggerService);
  private readonly preloadedContexts = new WeakSet<object>();
  private destroyed = false;

  constructor() {
    effect((onCleanup) => {
      const context = this.workspace.readContext();
      if (!context || this.start.locked() || this.preloadedContexts.has(context)) return;
      const timer = setTimeout(
        () =>
          whenIdle(() => {
            if (!this.isCurrent(context) || this.preloadedContexts.has(context)) return;
            this.preloadedContexts.add(context);
            void this.preload(context);
          }),
        START_DELAY_MS,
      );
      onCleanup(() => clearTimeout(timer));
    });
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
  }

  private async preload(context: object): Promise<void> {
    const withImages = !savesData();
    const isCurrent = () => this.isCurrent(context);
    const tasks: Promise<unknown>[] = [];
    if (this.permitted('/purchases'))
      tasks.push(
        import('../features/purchases/purchases.component'),
        import('../features/purchases/preload-purchases-page').then((module) =>
          module.preloadPurchasesPage(this.injector, withImages),
        ),
      );
    if (this.permitted('/sales'))
      tasks.push(
        import('../features/sales/sales.component'),
        import('../features/sales/preload-sales-page').then((module) =>
          module.preloadSalesPage(this.injector, withImages),
        ),
      );
    if (
      this.permitted('/marketplaces/vinted/listings') &&
      (await this.features.isEnabled('vinted'))
    )
      tasks.push(
        import('../features/marketplaces/marketplaces.routes'),
        import('../features/marketplaces/vinted-workspace.component'),
        import('../features/marketplaces/components/vinted-listings/vinted-listings.component'),
        import('../features/marketplaces/components/vinted-listing-drafts/vinted-listing-drafts.component'),
        import('../features/marketplaces/components/vinted-media-library/vinted-media-library.component'),
        import('../features/marketplaces/preload-vinted-pages').then((module) =>
          module.preloadVintedPages(this.injector, withImages, isCurrent),
        ),
      );
    const results = await Promise.allSettled(tasks);
    // Die Seiten laden beim Öffnen selbst und melden dort einen bleibenden Fehler.
    if (results.some(({ status }) => status === 'rejected'))
      this.logger.warn('Einzelne Seiten konnten nicht im Hintergrund vorbereitet werden.');
  }

  private permitted(path: string): boolean {
    const role = this.workspace.currentRole();
    if (role === 'owner' || role === 'admin') return true;
    return role === 'member' && isMemberPage(path, this.workspace.permissions());
  }

  private isCurrent(context: object): boolean {
    return !this.destroyed && untracked(this.workspace.readContext) === context;
  }
}

function whenIdle(run: () => void): void {
  if (typeof requestIdleCallback === 'function')
    requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(run);
}

/** Bei eingeschaltetem Datensparmodus bleiben Bilder bis zum Öffnen der Seite ungeladen. */
function savesData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}
