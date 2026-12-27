import {
  DestroyRef,
  Injectable,
  Injector,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { isMemberPage } from '../core/config/member-pages';
import { AuthService } from '../core/services/auth.service';
import { LastOverviewStartService } from '../core/services/last-overview-start.service';
import { LoggerService } from '../core/services/logger.service';
import { PlatformFeatureSwitchService } from '../core/services/platform-feature-switch.service';
import { PreparedReadService } from '../core/services/prepared-read.service';
import { WorkspaceService } from '../core/services/workspace.service';

export interface PagePreparation {
  /** Bei eingeschaltetem Datensparmodus `false`. */
  readonly withImages: boolean;
  /** `false`, sobald Konto, Rolle oder Rechte gewechselt haben; Ergebnisse dann verwerfen. */
  readonly isCurrent: () => boolean;
  /** Platzhalter der Route, etwa die Nummer eines Einkaufs. */
  readonly params: Readonly<Record<string, string>>;
}

/** Lädt, was eine Seite beim Öffnen zeigt, dorthin, wo sie es sofort findet. */
export type PreparePage = (injector: Injector, preparation: PagePreparation) => Promise<void>;

interface PageToPrepare {
  /** Die Adresse ohne Parameter; sie ist je Seite eindeutig. */
  readonly path: string;
  readonly params?: Readonly<Record<string, string>>;
  readonly load: () => Promise<PreparePage>;
  readonly everyTime?: boolean;
}

/** Die geöffnete Seite lädt zuerst; das Vorladen nutzt die Ruhe danach. */
const START_DELAY_MS = 1_200;
const IDLE_TIMEOUT_MS = 2_000;
const BACKGROUND_VINTED_PAGES = [
  '/marketplaces/vinted/overview',
  '/marketplaces/vinted/profile',
  '/marketplaces/vinted/listings',
  '/marketplaces/vinted/listing-drafts',
  '/marketplaces/vinted/media',
  '/marketplaces/vinted/sales',
];

/**
 * Bereitet häufig geöffnete Seiten nach dem Start im Hintergrund vor, damit schon der erste
 * Klick ohne Ladezustand auskommt.
 */
@Injectable({ providedIn: 'root' })
export class PagePreloadService {
  private readonly injector = inject(Injector);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly start = inject(LastOverviewStartService);
  private readonly features = inject(PlatformFeatureSwitchService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly logger = inject(LoggerService);
  private readonly userId = computed(() => this.auth.currentUser()?.id);
  /** Team- und Supportseiten gibt es auch ohne Arbeitsbereich; dann zählt das angemeldete Konto. */
  private readonly context = computed<object | null>(() => {
    const userId = this.userId();
    return this.workspace.readContext() ?? (userId ? { userId } : null);
  });
  private readonly preloadedContexts = new WeakSet<object>();
  private preparations: { context: object; pages: Map<string, Promise<unknown>> } | null = null;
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
  async prepare(page: PageToPrepare, limit: number): Promise<void> {
    const context = untracked(this.context);
    if (!context) return;
    const endOpening = this.preparedReads.beginOpening();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.preparation(context, page).catch(() => undefined),
      new Promise((resolve) => (timer = setTimeout(resolve, limit))),
    ]);
    clearTimeout(timer);
    endOpening();
  }

  /** Hintergrund und Klick teilen sich je Konto und Seite dieselbe Vorbereitung. */
  private preparation(
    context: object,
    { path, params = {}, load, everyTime = false }: PageToPrepare,
  ): Promise<unknown> {
    if (this.preparations?.context !== context)
      this.preparations = { context, pages: new Map<string, Promise<unknown>>() };
    const { pages } = this.preparations;
    const known = pages.get(path);
    if (known) return known;
    const preparation = load().then((prepare) =>
      prepare(this.injector, {
        withImages: !savesData(),
        isCurrent: () => this.isCurrent(context),
        params,
      }),
    );
    pages.set(path, preparation);
    const forget = () => pages.delete(path);
    // Nach einem Fehler versucht es das nächste Öffnen erneut.
    preparation.then(everyTime ? forget : undefined, forget);
    return preparation;
  }

  private async preload(context: object): Promise<void> {
    const tasks: Promise<unknown>[] = [];
    if (this.permitted('/purchases'))
      tasks.push(
        import('../features/purchases/purchases.component'),
        this.preparation(context, {
          path: '/purchases',
          load: () =>
            import('../features/purchases/preload-purchases-page').then(
              (module) => module.preloadPurchasesPage,
            ),
        }),
      );
    if (this.permitted('/sales'))
      tasks.push(
        import('../features/sales/sales.component'),
        this.preparation(context, {
          path: '/sales',
          load: () =>
            import('../features/sales/preload-sales-page').then(
              (module) => module.preloadSalesPage,
            ),
        }),
      );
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
        import('../features/marketplaces/vinted/vinted-workspace.component'),
        import('../features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component'),
        import('../features/marketplaces/vinted/listings/components/vinted-listing-drafts/vinted-listing-drafts.component'),
        import('../features/marketplaces/vinted/photos/components/vinted-media-library/vinted-media-library.component'),
        import('../features/marketplaces/vinted/accounts/components/vinted-account-grid/vinted-account-grid.component'),
        import('../features/marketplaces/vinted/accounts/components/vinted-account-content/vinted-account-content.component'),
        ...this.preloadVinted(context),
      );
    const results = await Promise.allSettled(tasks);
    // Die Seiten laden beim Öffnen selbst und melden dort einen bleibenden Fehler.
    if (results.some(({ status }) => status === 'rejected'))
      this.logger.warn('Einzelne Seiten konnten nicht im Hintergrund vorbereitet werden.');
  }

  /** Ein gemeinsamer Lauf liest Konten und Kontodaten nur einmal für alle Seiten. */
  private preloadVinted(context: object): readonly Promise<unknown>[] {
    let shared: Promise<void> | undefined;
    const load = async (): Promise<PreparePage> => {
      const { preloadVintedPages } =
        await import('../features/marketplaces/vinted/preload-vinted-pages');
      return (injector, preparation) => (shared ??= preloadVintedPages(injector, preparation));
    };
    return BACKGROUND_VINTED_PAGES.map((path) => this.preparation(context, { path, load }));
  }

  private permitted(path: string): boolean {
    const role = this.workspace.currentRole();
    if (role === 'owner' || role === 'admin') return true;
    return role === 'member' && isMemberPage(path, this.workspace.permissions());
  }

  private isCurrent(context: object): boolean {
    return !this.destroyed && untracked(this.context) === context;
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
