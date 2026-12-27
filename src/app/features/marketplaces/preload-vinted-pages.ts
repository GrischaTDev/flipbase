import type { Injector } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { StoredImagePreviewService } from '../../core/services/stored-image-preview.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { MarketplaceConnection } from './models/marketplace.models';
import {
  vintedListingDraftsContext,
  vintedProviderDraftsContext,
} from './models/vinted-draft-list-context';
import { VINTED_MEDIA_BUCKET } from './models/vinted-media-library';
import { savedVintedConnectionKey } from './services/marketplace-account-selection';
import { MarketplaceApiService } from './services/marketplace-api.service';
import { MarketplaceSignedUrlCacheService } from './services/marketplace-signed-url-cache.service';
import { MarketplaceSyncScheduleApiService } from './services/marketplace-sync-schedule-api.service';
import { VintedAccountViewService } from './services/vinted-account-view.service';
import {
  VintedListFirstPageCacheService,
  vintedAccountListVersion,
} from './services/vinted-list-first-pages';
import { VintedListingDraftService } from './services/vinted-listing-draft.service';
import { VINTED_LISTING_MEDIA_BUCKET } from './services/vinted-listing-original-photo.service';
import { VintedMediaLibraryService } from './services/vinted-media-library.service';
import { readVintedProviderDraftPage } from './services/vinted-provider-draft-page';
import { VintedWorkspaceCacheService } from './services/vinted-workspace-cache.service';

const MEDIA_TILES = 40;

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

/** Lädt den Einstieg in Kleiderschrank, Entwürfe und Mediathek in deren vorhandene Zwischenspeicher. */
export async function preloadVintedPages(
  injector: Injector,
  withImages: boolean,
  isCurrent: () => boolean,
): Promise<void> {
  const workspace = injector.get(WorkspaceService);
  const cache = injector.get(VintedWorkspaceCacheService);
  const userId = injector.get(AuthService).currentUser()?.id;
  const workspaceId = workspace.currentWorkspace()?.id;
  if (!userId || !workspaceId || workspace.currentWorkspace()?.archived_at) return;
  if (cache.bindReadContext(workspace.readContext())) {
    injector.get(MarketplaceSignedUrlCacheService).clear();
    injector.get(VintedListFirstPageCacheService).pages.clear();
  }
  const contextKey = JSON.stringify([userId, workspaceId]);
  const result = await injector.get(MarketplaceApiService).listConnections(workspaceId);
  if (!isCurrent() || !result.canManage) return;
  if (!cache.getConnections(contextKey)) cache.setConnections(contextKey, result);
  const allAccounts = injector.get(VintedAccountViewService).showAllAccounts();
  const savedId = savedConnectionId(contextKey);
  const connection =
    result.connections.find((account) => account.connectionId === savedId) ?? result.connections[0];
  const context: VintedPreload = {
    injector,
    userId,
    workspaceId,
    contextKey,
    connections: result.connections,
    connection: allAccounts ? null : (connection ?? null),
    withImages,
    isCurrent,
  };
  await Promise.allSettled([
    preloadMediaLibrary(context),
    ...(connection
      ? [
          preloadWardrobe(context),
          preloadSyncSchedule(context),
          preloadDrafts(context),
          preloadProviderDrafts(context),
        ]
      : []),
  ]);
}

async function preloadWardrobe(context: VintedPreload): Promise<void> {
  const { injector, connection, connections, workspaceId, userId, contextKey } = context;
  const api = injector.get(MarketplaceApiService);
  const cache = injector.get(VintedWorkspaceCacheService);
  const firstPages = injector.get(VintedListFirstPageCacheService).pages;
  if (connection) {
    if (cache.getSnapshot(contextKey, connection.connectionId)) return;
    const snapshot = await firstPages.readWithPublicationUpdates(() =>
      api.readSnapshot({ workspaceId, connectionId: connection.connectionId }),
    );
    if (!context.isCurrent()) return;
    if (!cache.getSnapshot(contextKey, connection.connectionId))
      cache.setSnapshot(contextKey, connection.connectionId, connection.lastSyncedAt, snapshot);
    await preloadCovers(context, snapshot.publications.items);
    return;
  }
  const hasBannedAccount = connections.some(
    (account) => account.accountBanned === true && account.status !== 'disconnected',
  );
  const input = {
    kind: 'publication' as const,
    workspaceId,
    ...(hasBannedAccount ? { includeBanned: false } : {}),
  };
  const version = vintedAccountListVersion(userId, connections, input);
  const page =
    firstPages.get(version) ??
    (await firstPages.loadFirstPage(version, () => api.readVintedList(input)));
  if (context.isCurrent()) await preloadCovers(context, page.items);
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
    items.map(({ images }) => ({ originalCoverPath: images[0]?.storagePath })),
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
  rows: readonly { readonly originalCoverPath?: string }[],
): Promise<void> {
  if (!withImages) return;
  await injector.get(StoredImagePreviewService).preload(
    VINTED_LISTING_MEDIA_BUCKET,
    rows.flatMap(({ originalCoverPath }) => originalCoverPath ?? []),
    'card',
  );
}

function savedConnectionId(contextKey: string): string | null {
  try {
    return localStorage.getItem(savedVintedConnectionKey(contextKey));
  } catch {
    return null;
  }
}
