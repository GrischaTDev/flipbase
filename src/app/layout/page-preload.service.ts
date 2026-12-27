import { DestroyRef, Injectable, Injector, effect, inject, untracked } from '@angular/core';
import { isMemberPage } from '../core/config/member-pages';
import { LastOverviewStartService } from '../core/services/last-overview-start.service';
import { LoggerService } from '../core/services/logger.service';
import { PlatformFeatureSwitchService } from '../core/services/platform-feature-switch.service';
import { WorkspaceService } from '../core/services/workspace.service';
import type { VintedPage } from '../features/marketplaces/preload-vinted-pages';

export type PreparedPage =
  'purchases' | 'sales' | 'listings' | 'shipping' | 'accounting' | 'notifications' | VintedPage;

/** Die geöffnete Seite lädt zuerst; das Vorladen nutzt die Ruhe danach. */
const START_DELAY_MS = 1_200;
const IDLE_TIMEOUT_MS = 2_000;
const BACKGROUND_VINTED_PAGES: readonly VintedPage[] = [
  'vinted-overview',
  'vinted-profile',
  'vinted-listings',
  'vinted-listing-drafts',
  'vinted-media',
  'vinted-sales',
];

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
  private preparations: { context: object; pages: Map<PreparedPage, Promise<unknown>> } | null =
    null;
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

  /**
   * Lädt, was die Seite beim Öffnen zeigt. Endet spätestens nach der Frist; dann erscheint die
   * Seite mit ihrem eigenen Ladezustand. Später geöffnete Seiten warten nicht noch einmal.
   */
  async prepare(page: PreparedPage, limit: number): Promise<void> {
    const context = untracked(this.workspace.readContext);
    if (!context) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.preparation(context, page).catch(() => undefined),
      new Promise((resolve) => (timer = setTimeout(resolve, limit))),
    ]);
    clearTimeout(timer);
  }

  /** Hintergrund und Klick teilen sich je Konto und Seite dieselbe Vorbereitung. */
  private preparation(
    context: object,
    page: PreparedPage,
    load = () => this.load(page, () => this.isCurrent(context)),
  ): Promise<unknown> {
    if (this.preparations?.context !== context)
      this.preparations = { context, pages: new Map<PreparedPage, Promise<unknown>>() };
    const { pages } = this.preparations;
    const known = pages.get(page);
    if (known) return known;
    const preparation = load();
    pages.set(page, preparation);
    // Nach einem Fehler versucht es das nächste Öffnen erneut.
    preparation.catch(() => pages.delete(page));
    return preparation;
  }

  private async load(page: PreparedPage, isCurrent: () => boolean): Promise<void> {
    const { injector } = this;
    const withImages = !savesData();
    switch (page) {
      case 'purchases': {
        const module = await import('../features/purchases/preload-purchases-page');
        return module.preloadPurchasesPage(injector, withImages);
      }
      case 'sales': {
        const module = await import('../features/sales/preload-sales-page');
        return module.preloadSalesPage(injector, withImages);
      }
      case 'listings': {
        const module = await import('../features/listings/preload-listings-page');
        return module.preloadListingsPage(injector, withImages);
      }
      case 'shipping': {
        const module = await import('../features/fulfillment/preload-shipping-page');
        return module.preloadShippingPage(injector, withImages);
      }
      case 'accounting': {
        const module = await import('../features/accounting/preload-accounting-page');
        return module.preloadAccountingPage(injector);
      }
      case 'notifications': {
        const module =
          await import('../features/settings/pages/notification-settings/preload-notification-settings');
        return module.preloadNotificationSettings(injector);
      }
      default: {
        const module = await import('../features/marketplaces/preload-vinted-pages');
        return module.preloadVintedPage(page, injector, withImages, isCurrent);
      }
    }
  }

  private async preload(context: object): Promise<void> {
    const tasks: Promise<unknown>[] = [];
    if (this.permitted('/purchases'))
      tasks.push(
        import('../features/purchases/purchases.component'),
        this.preparation(context, 'purchases'),
      );
    if (this.permitted('/sales'))
      tasks.push(import('../features/sales/sales.component'), this.preparation(context, 'sales'));
    // Beide lesen den ganzen Bestand; ihre Daten kommen deshalb erst beim Öffnen.
    if (this.permitted('/listings'))
      tasks.push(import('../features/listings/pages/listing-overview/listing-overview.component'));
    if (this.permitted('/fulfillment'))
      tasks.push(import('../features/fulfillment/shipping.component'));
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
        import('../features/marketplaces/components/vinted-account-grid/vinted-account-grid.component'),
        import('../features/marketplaces/components/vinted-account-content/vinted-account-content.component'),
        ...this.preloadVinted(context),
      );
    const results = await Promise.allSettled(tasks);
    // Die Seiten laden beim Öffnen selbst und melden dort einen bleibenden Fehler.
    if (results.some(({ status }) => status === 'rejected'))
      this.logger.warn('Einzelne Seiten konnten nicht im Hintergrund vorbereitet werden.');
  }

  /** Ein gemeinsamer Lauf liest Konten und Kontodaten nur einmal für alle Seiten. */
  private preloadVinted(context: object): readonly Promise<unknown>[] {
    const shared = import('../features/marketplaces/preload-vinted-pages').then((module) =>
      module.preloadVintedPages(this.injector, !savesData(), () => this.isCurrent(context)),
    );
    return BACKGROUND_VINTED_PAGES.map((page) => this.preparation(context, page, () => shared));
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
