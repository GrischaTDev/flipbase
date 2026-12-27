import type { Injector } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import {
  MarketplaceSettingsService,
  type MarketplaceId,
} from '../../core/services/marketplace-settings.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadImage } from '../../core/utils/preload-image';
import { waitUntil } from '../../core/utils/wait-until';
import type { PagePreparation } from '../../layout/page-preload.service';
import {
  DEFAULT_LISTING_QUERY,
  type MarketplaceOverviewAccount,
  type MarketplaceOverviewPage,
} from './overview/models/marketplace-overview.models';
import {
  kleinanzeigenAccountsReadKey,
  overviewAccountsReadKey,
  overviewListingsReadKey,
} from './overview/models/marketplace-overview-read-key';
import { KleinanzeigenAccountService } from './kleinanzeigen/services/kleinanzeigen-account.service';
import { readOverviewListings } from './overview/services/marketplace-overview-listing-pages';
import { MarketplaceOverviewService } from './overview/services/marketplace-overview.service';

const VISIBLE_LISTINGS = 20;

/** „Alle Inserate“: Konten der eingeschalteten Marktplätze und ihr vollständiger Bestand. */
export async function preloadMarketplaceOverview(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const workspaceId = openWorkspaceId(injector);
  if (!workspaceId) return;
  const settings = injector.get(MarketplaceSettingsService);
  await waitUntil(injector, () => settings.ready() || !!settings.error());
  if (!preparation.isCurrent() || !settings.ready()) return;
  const enabled = settings.settings();
  const platforms = (['vinted', 'ebay', 'kleinanzeigen'] as const).filter(
    (platform) => enabled[platform],
  );
  const pages = await Promise.all(
    platforms.map((platform) =>
      preloadPlatform(injector, preparation, {
        workspaceId,
        platform,
        allPages: true,
        isShown: (account) => account.status === 'connected' && !account.accountBanned,
      }),
    ),
  );
  await preloadListingImages(preparation, pages.flat());
}

/** Kleinanzeigen-Inserate: jedes Konto mit seiner ersten Seite. */
export async function preloadKleinanzeigenListings(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const workspaceId = openWorkspaceId(injector);
  if (!workspaceId) return;
  const pages = await preloadPlatform(injector, preparation, {
    workspaceId,
    platform: 'kleinanzeigen',
    allPages: false,
    isShown: () => true,
  });
  await preloadListingImages(preparation, pages);
}

export async function preloadKleinanzeigenAccounts(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = openWorkspaceId(injector);
  if (!workspaceId) return;
  await injector
    .get(PreparedReadService)
    .prepare(
      kleinanzeigenAccountsReadKey(workspaceId),
      () => injector.get(KleinanzeigenAccountService).readAccounts(workspaceId),
      isCurrent,
    );
}

interface PlatformPreload {
  readonly workspaceId: string;
  readonly platform: MarketplaceId;
  readonly allPages: boolean;
  readonly isShown: (account: MarketplaceOverviewAccount) => boolean;
}

/** Ein Fehler bleibt hier still; die Seite liest dann selbst und meldet ihn dort. */
async function preloadPlatform(
  injector: Injector,
  { isCurrent }: PagePreparation,
  { workspaceId, platform, allPages, isShown }: PlatformPreload,
): Promise<readonly MarketplaceOverviewPage[]> {
  const api = injector.get(MarketplaceOverviewService);
  const reads = injector.get(PreparedReadService);
  const [accounts] = await Promise.allSettled([
    reads.prepare(
      overviewAccountsReadKey(workspaceId, platform),
      // Die Übersicht zeigt keine Inseratzahlen je Konto.
      () => api.loadAccounts(workspaceId, platform, false),
      isCurrent,
    ),
  ]);
  if (accounts.status === 'rejected' || !isCurrent()) return [];
  const pages = await Promise.allSettled(
    accounts.value.filter(isShown).map((account) =>
      reads.prepare(
        overviewListingsReadKey(account, allPages),
        async () => {
          const page = await readOverviewListings(api, {
            account,
            query: DEFAULT_LISTING_QUERY,
            allPages,
            isCurrent,
          });
          if (!page) throw new Error('Das Konto wurde während der Vorbereitung gewechselt.');
          return page;
        },
        isCurrent,
      ),
    ),
  );
  return pages.flatMap((page) => (page.status === 'fulfilled' ? [page.value] : []));
}

/** Die Seite mischt die Konten nach Rang; genau diese ersten Zeilen sind sofort sichtbar. */
async function preloadListingImages(
  { withImages, isCurrent }: PagePreparation,
  pages: readonly MarketplaceOverviewPage[],
): Promise<void> {
  if (!withImages || !isCurrent()) return;
  const visible = pages
    .flatMap(({ items }) => items.map(({ imageUrl }, rank) => ({ imageUrl, rank })))
    .sort((left, right) => left.rank - right.rank)
    .slice(0, VISIBLE_LISTINGS);
  await Promise.all(visible.map(({ imageUrl }) => preloadImage(imageUrl)));
}

function openWorkspaceId(injector: Injector): string | null {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  const signedIn = !!injector.get(AuthService).currentUser();
  return signedIn && workspace && !workspace.archived_at ? workspace.id : null;
}
