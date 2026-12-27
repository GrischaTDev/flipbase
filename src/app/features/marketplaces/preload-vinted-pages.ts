import type { Injector } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { LastKnownValuesService } from '../../core/services/last-known-values.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { preloadImage } from '../../core/utils/preload-image';
import { loadCroppedImage } from '../../core/utils/cropped-image-cache';
import type { ImageCrop } from '../../core/models/image-crop';
import type { VintedAccountListPage } from './models/vinted-account-list';
import { StoredImagePreviewService } from '../../core/services/stored-image-preview.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { MarketplaceSnapshot } from './models/marketplace-read.models';
import type { MarketplaceConnection } from './models/marketplace.models';
import {
  vintedListingDraftsContext,
  vintedProviderDraftsContext,
} from './models/vinted-draft-list-context';
import { VINTED_MEDIA_BUCKET } from './models/vinted-media-library';
import { savedVintedConnectionKey } from './services/marketplace-account-selection';
import { MarketplaceApiService } from './services/marketplace-api.service';
import { MarketplaceCloudSetupApiService } from './services/marketplace-cloud-setup-api.service';
import {
  savedVintedStatisticsPeriod,
  vintedListingStatisticsKey,
} from './services/marketplace-listing-statistics.store';
import { MarketplaceSignedUrlCacheService } from './services/marketplace-signed-url-cache.service';
import { MarketplaceSyncScheduleApiService } from './services/marketplace-sync-schedule-api.service';
import { VintedAccountSyncStatusStore } from './services/vinted-account-sync-status.store';
import { VintedAccountViewService } from './services/vinted-account-view.service';
import { VintedFavoriteMessageApiService } from './services/vinted-favorite-message-api.service';
import {
  VintedListFirstPageCacheService,
  vintedAccountListVersion,
} from './services/vinted-list-first-pages';
import { VintedListingDraftService } from './services/vinted-listing-draft.service';
import { VINTED_LISTING_MEDIA_BUCKET } from './services/vinted-listing-original-photo.service';
import { VintedMediaLibraryService } from './services/vinted-media-library.service';
import { VintedShippingLabelStore } from './services/vinted-shipping-label.store';
import {
  VINTED_STATISTICS_START_RANGE,
  vintedStatisticsKey,
} from './services/vinted-statistics.store';
import {
  readVintedWalletBalances,
  vintedWalletBalancesKey,
} from './services/vinted-wallet-balance.store';
import { readVintedProviderDraftPage } from './services/vinted-provider-draft-page';
import { VintedWorkspaceCacheService } from './services/vinted-workspace-cache.service';

const MEDIA_TILES = 40;
/** Auch mit vielen Konten höchstens drei Vorschauen gleichzeitig lesen. */
const PARALLEL_ACCOUNTS = 3;
const VISIBLE_SALES = 12;

/** Vinted-Seiten, die vor dem Anzeigen vorbereitet werden. */
export type VintedPage =
  | 'vinted-overview'
  | 'vinted-profile'
  | 'vinted-accounts'
  | 'vinted-listings'
  | 'vinted-listing-drafts'
  | 'vinted-media'
  | 'vinted-sales'
  | 'vinted-shipping-labels'
  | 'vinted-statistics';

interface VintedPreload {
  readonly injector: Injector;
  readonly userId: string;
  readonly workspaceId: string;
  readonly contextKey: string;
  readonly connections: readonly MarketplaceConnection[];
  /** `null` steht für die Ansicht „Alle Konten“. */
  readonly connection: MarketplaceConnection | null;
  readonly withImages: boolean;
  readonly isCurrent: () => boolean;
}

/** Lädt den Einstieg in häufig geöffnete Vinted-Seiten in deren vorhandene Zwischenspeicher. */
export async function preloadVintedPages(
  injector: Injector,
  withImages: boolean,
  isCurrent: () => boolean,
): Promise<void> {
  const context = await vintedPreload(injector, withImages, isCurrent);
  if (!context) return;
  await Promise.allSettled([
    preloadMediaLibrary(context),
    ...(context.connections.length
      ? [
          preloadAccountHeader(context),
          preloadWardrobe(context),
          preloadDrafts(context),
          preloadProviderDrafts(context),
          preloadSales(context),
        ]
      : []),
  ]);
}

/** Lädt nur, was eine einzelne Seite beim Öffnen zeigt. */
export async function preloadVintedPage(
  page: VintedPage,
  injector: Injector,
  withImages: boolean,
  isCurrent: () => boolean,
): Promise<void> {
  const context = await vintedPreload(injector, withImages, isCurrent);
  if (!context) return;
  const tasks: Record<VintedPage, readonly ((context: VintedPreload) => Promise<void>)[]> = {
    'vinted-overview': [preloadWardrobe],
    'vinted-profile': [preloadWardrobe],
    'vinted-accounts': [preloadAccountCards],
    'vinted-listings': [preloadWardrobe],
    'vinted-listing-drafts': [preloadDrafts, preloadProviderDrafts],
    'vinted-media': [preloadMediaLibrary],
    'vinted-sales': [preloadSales],
    'vinted-shipping-labels': [preloadShippingLabels],
    'vinted-statistics': [preloadStatistics],
  };
  await Promise.allSettled(
    [...tasks[page], ...(context.connections.length ? [preloadAccountHeader] : [])].map((task) =>
      task(context),
    ),
  );
}

async function vintedPreload(
  injector: Injector,
  withImages: boolean,
  isCurrent: () => boolean,
): Promise<VintedPreload | null> {
  const workspace = injector.get(WorkspaceService);
  const cache = injector.get(VintedWorkspaceCacheService);
  const userId = injector.get(AuthService).currentUser()?.id;
  const workspaceId = workspace.currentWorkspace()?.id;
  if (!userId || !workspaceId || workspace.currentWorkspace()?.archived_at) return null;
  if (cache.bindReadContext(workspace.readContext())) {
    injector.get(MarketplaceSignedUrlCacheService).clear();
    injector.get(VintedListFirstPageCacheService).pages.clear();
  }
  const contextKey = JSON.stringify([userId, workspaceId]);
  const result =
    cache.getConnections(contextKey) ??
    (await injector.get(MarketplaceApiService).listConnections(workspaceId));
  if (!isCurrent() || !result.canManage) return null;
  if (!cache.getConnections(contextKey)) cache.setConnections(contextKey, result);
  const allAccounts = injector.get(VintedAccountViewService).showAllAccounts();
  const savedId = savedConnectionId(contextKey);
  const connection =
    result.connections.find((account) => account.connectionId === savedId) ?? result.connections[0];
  return {
    injector,
    userId,
    workspaceId,
    contextKey,
    connections: result.connections,
    connection: allAccounts ? null : (connection ?? null),
    withImages,
    isCurrent,
  };
}

/** Kontokopf, Kontodaten und Guthaben stehen über mehreren Vinted-Seiten. */
async function preloadAccountHeader(context: VintedPreload): Promise<void> {
  await Promise.allSettled([
    context.connection ? readSnapshot(context, context.connection) : null,
    preloadSyncSchedule(context),
    preloadWalletBalances(context),
  ]);
}

async function preloadWalletBalances({ injector, connections }: VintedPreload): Promise<void> {
  const lastKnown = injector.get(LastKnownValuesService);
  const key = vintedWalletBalancesKey(connections);
  if (lastKnown.read(key)) return;
  const context = lastKnown.currentContext();
  const balances = await readVintedWalletBalances(
    injector.get(SupabaseService).client,
    connections,
  );
  if (balances) lastKnown.store(key, balances, context);
}

/** Kontokarten mit Profilbild, Abrufzustand und Cloud-Belegung. */
async function preloadAccountCards(context: VintedPreload): Promise<void> {
  const { injector, connections, userId, workspaceId } = context;
  const cache = injector.get(VintedWorkspaceCacheService);
  await Promise.allSettled([
    injector.get(VintedAccountSyncStatusStore).refresh(connections),
    injector.get(PlatformOperatorService).isOperator(),
    preloadCloudSetupAvailability(context),
    ...(cache.getCloudCapacity(userId, workspaceId)
      ? []
      : [
          injector
            .get(MarketplaceApiService)
            .readCloudAccountCapacity(workspaceId)
            .then((capacity) => {
              if (context.isCurrent()) cache.setCloudCapacity(userId, workspaceId, capacity);
            }),
        ]),
    preloadAccountPreviews(context),
  ]);
}

async function preloadCloudSetupAvailability(context: VintedPreload): Promise<void> {
  const { injector, contextKey, workspaceId } = context;
  const cache = injector.get(VintedWorkspaceCacheService);
  const token = injector.get(AuthService).session()?.access_token;
  if (!token || cache.getCloudSetupAvailability(contextKey) !== null) return;
  const allowed = await injector.get(MarketplaceCloudSetupApiService).available(workspaceId, token);
  if (context.isCurrent()) cache.setCloudSetupAvailability(contextKey, allowed);
}

async function preloadAccountPreviews(context: VintedPreload): Promise<void> {
  const { injector, userId, withImages } = context;
  const api = injector.get(MarketplaceApiService);
  const cache = injector.get(VintedWorkspaceCacheService);
  const missing = context.connections.filter(
    (account) => !cache.getAccountPreview(userId, account.workspaceId, account.connectionId),
  );
  for (let offset = 0; offset < missing.length; offset += PARALLEL_ACCOUNTS) {
    if (!context.isCurrent()) return;
    await Promise.allSettled(
      missing.slice(offset, offset + PARALLEL_ACCOUNTS).map(async (account) => {
        const preview = await api.readAccountPreview(account);
        if (!context.isCurrent()) return;
        const { workspaceId, connectionId, lastSyncedAt } = account;
        cache.setAccountPreview(userId, workspaceId, connectionId, lastSyncedAt, preview);
        if (withImages) await preloadImage(preview.profile?.imageUrl);
      }),
    );
  }
}

async function preloadWardrobe(context: VintedPreload): Promise<void> {
  // Fehlende Zahlen oder Rabatte dürfen die Fotos nicht aufhalten.
  await Promise.allSettled([
    readEntries(context, 'publication').then((entries) =>
      context.isCurrent() ? preloadCovers(context, entries) : undefined,
    ),
    preloadListingStatistics(context),
    preloadDiscountSettings(context),
  ]);
}

/** Gespeicherte Daten des gewählten Kontos; mehrere Bereiche teilen sich einen Abruf. */
async function readSnapshot(
  context: VintedPreload,
  { connectionId, lastSyncedAt }: MarketplaceConnection,
): Promise<MarketplaceSnapshot> {
  const { injector, contextKey, workspaceId } = context;
  const cache = injector.get(VintedWorkspaceCacheService);
  const known = cache.getSnapshot(contextKey, connectionId)?.snapshot;
  if (known) return known;
  const { pages } = injector.get(VintedListFirstPageCacheService);
  const snapshot = await cache.readOnce(['preloadSnapshot', workspaceId, connectionId], () =>
    pages.readWithPublicationUpdates(() =>
      injector.get(MarketplaceApiService).readSnapshot({ workspaceId, connectionId }),
    ),
  );
  if (context.isCurrent()) {
    if (!cache.getSnapshot(contextKey, connectionId))
      cache.setSnapshot(contextKey, connectionId, lastSyncedAt, snapshot);
    if (context.withImages) await preloadImage(snapshot.profile?.imageUrl);
  }
  return snapshot;
}

/** Einträge des gewählten Kontos oder der ersten Seite von „Alle Konten“. */
async function readEntries(
  context: VintedPreload,
  kind: 'publication' | 'sale',
): Promise<VintedAccountListPage['items']> {
  const { injector, connection, connections, workspaceId, userId } = context;
  const api = injector.get(MarketplaceApiService);
  const firstPages = injector.get(VintedListFirstPageCacheService).pages;
  if (connection) {
    const snapshot = await readSnapshot(context, connection);
    return (kind === 'sale' ? snapshot.sales : snapshot.publications).items;
  }
  const hasBannedAccount = connections.some(
    (account) => account.accountBanned === true && account.status !== 'disconnected',
  );
  const input = {
    kind,
    workspaceId,
    ...(kind === 'publication' && hasBannedAccount ? { includeBanned: false } : {}),
  };
  const version = vintedAccountListVersion(userId, connections, input);
  const page =
    firstPages.get(version) ??
    (await firstPages.loadFirstPage(version, () => api.readVintedList(input)));
  return page.items;
}

/** Zusätzliche Aufrufe und Favoriten auf den Inseratskarten. */
async function preloadListingStatistics(context: VintedPreload): Promise<void> {
  const { injector, connection, connections, userId, workspaceId } = context;
  const api = injector.get(MarketplaceApiService);
  const lastKnown = injector.get(LastKnownValuesService);
  const period = savedVintedStatisticsPeriod(userId, workspaceId);
  const readContext = lastKnown.currentContext();
  await Promise.allSettled(
    (connection ? [connection] : connections).map(async ({ connectionId }) => {
      const key = vintedListingStatisticsKey(connectionId, period);
      if (lastKnown.read(key)) return;
      const statistics = await api.readListingStatistics({ workspaceId, connectionId }, period);
      lastKnown.store(key, statistics, readContext);
    }),
  );
}

async function preloadDiscountSettings(context: VintedPreload): Promise<void> {
  const { injector, contextKey, workspaceId } = context;
  const { discountSettings } = injector.get(VintedWorkspaceCacheService);
  if (discountSettings.has(contextKey)) return;
  const { enabled, legacy, legacyEnabledConnectionIds } = await injector
    .get(VintedFavoriteMessageApiService)
    .read(workspaceId, false);
  if (context.isCurrent())
    discountSettings.set(contextKey, { workspaceId, enabled, legacy, legacyEnabledConnectionIds });
}

async function preloadSales(context: VintedPreload): Promise<void> {
  const [sales] = await Promise.all([
    readEntries(context, 'sale'),
    preloadShippingLabels(context, context.connection?.connectionId),
  ]);
  if (context.withImages)
    await Promise.all(sales.slice(0, VISIBLE_SALES).map(({ imageUrl }) => preloadImage(imageUrl)));
}

async function preloadShippingLabels(
  { injector, workspaceId }: VintedPreload,
  connectionId?: string,
): Promise<void> {
  await injector
    .get(VintedShippingLabelStore)
    .preload({ workspaceId, ...(connectionId ? { connectionId } : {}) });
}

async function preloadStatistics({
  injector,
  connection,
  connections,
  workspaceId,
}: VintedPreload): Promise<void> {
  const lastKnown = injector.get(LastKnownValuesService);
  const connectionId =
    connections.length > 1 ? connection?.connectionId : connections[0]?.connectionId;
  const scope = { workspaceId, connectionId: connectionId ?? null };
  const key = vintedStatisticsKey(scope, VINTED_STATISTICS_START_RANGE);
  if (!connections.length || lastKnown.read(key)) return;
  const context = lastKnown.currentContext();
  const overview = await injector
    .get(MarketplaceApiService)
    .readStatisticsOverview(scope, VINTED_STATISTICS_START_RANGE);
  lastKnown.store(key, overview, context);
}

/** Der Kontostatus steht im Kopf aller Vinted-Seiten. */
async function preloadSyncSchedule({
  injector,
  connection,
  isCurrent,
}: VintedPreload): Promise<void> {
  const cache = injector.get(VintedWorkspaceCacheService);
  if (!connection || cache.getSyncSchedule(connection)) return;
  const schedule = await injector.get(MarketplaceSyncScheduleApiService).read(connection);
  if (isCurrent()) cache.setSyncSchedule(connection, schedule);
}

async function preloadDrafts(context: VintedPreload): Promise<void> {
  const { injector, connection, workspaceId } = context;
  const connectionId = connection?.connectionId;
  const { items, nextCursor } = await injector
    .get(VintedListingDraftService)
    .list(workspaceId, '', undefined, connectionId);
  if (!context.isCurrent()) return;
  const cache = injector.get(VintedWorkspaceCacheService);
  const key = vintedListingDraftsContext({ ...context, connectionId, query: '' });
  if (!cache.getListingDrafts(key))
    cache.setListingDrafts(key, { rows: items, cursor: nextCursor, pages: 1 });
  await preloadCovers(
    context,
    items.map(({ images, photoOptions }) => ({
      originalCoverPath: images[0]?.storagePath,
      coverCrop: photoOptions?.crops?.[images[0]?.id ?? ''],
    })),
  );
}

/** Getrennt von den eigenen Entwürfen, damit ein Fehler nicht beide Listen leer lässt. */
async function preloadProviderDrafts(context: VintedPreload): Promise<void> {
  const { injector, connection, workspaceId } = context;
  const connectionId = connection?.connectionId;
  const { items, nextCursor } = await readVintedProviderDraftPage(
    injector.get(MarketplaceApiService),
    workspaceId,
    connectionId ?? null,
    '',
    null,
  );
  if (!context.isCurrent()) return;
  const cache = injector.get(VintedWorkspaceCacheService);
  const key = vintedProviderDraftsContext({ ...context, connectionId, query: '' });
  if (!cache.getProviderDrafts(key))
    cache.setProviderDrafts(key, { rows: items, cursor: nextCursor, pages: 1 });
  await preloadCovers(context, items);
}

async function preloadMediaLibrary(context: VintedPreload): Promise<void> {
  const { injector, userId, workspaceId } = context;
  const cache = injector.get(VintedWorkspaceCacheService);
  const known = cache.getMediaLibrary(userId, workspaceId);
  const library = known ?? (await injector.get(VintedMediaLibraryService).load(workspaceId));
  if (!context.isCurrent()) return;
  if (!known) cache.setMediaLibrary(userId, workspaceId, library);
  if (!context.withImages) return;
  const tiles = [
    ...library.folders.flatMap((folder) =>
      library.items.filter((item) => item.folderId === folder.id).slice(0, 4),
    ),
    ...library.items.filter((item) => !item.folderId),
  ].slice(0, MEDIA_TILES);
  await injector.get(StoredImagePreviewService).preload(
    VINTED_MEDIA_BUCKET,
    tiles.map((item) => item.storagePath),
    'tile',
  );
}

async function preloadCovers(
  { injector, withImages }: VintedPreload,
  rows: readonly {
    readonly originalCoverPath?: string;
    readonly coverCrop?: ImageCrop | null;
    readonly imageUrl?: string | null;
  }[],
): Promise<void> {
  if (!withImages) return;
  const previews = injector.get(StoredImagePreviewService);
  await previews.preload(
    VINTED_LISTING_MEDIA_BUCKET,
    rows.flatMap(({ originalCoverPath }) => originalCoverPath ?? []),
    'card',
  );
  await Promise.all(
    rows.map(({ originalCoverPath, coverCrop, imageUrl }) => {
      if (!originalCoverPath) return preloadImage(imageUrl);
      const url = previews.url(VINTED_LISTING_MEDIA_BUCKET, originalCoverPath, 'card');
      return url && coverCrop ? loadCroppedImage(url, coverCrop) : null;
    }),
  );
}

function savedConnectionId(contextKey: string): string | null {
  try {
    return localStorage.getItem(savedVintedConnectionKey(contextKey));
  } catch {
    return null;
  }
}
