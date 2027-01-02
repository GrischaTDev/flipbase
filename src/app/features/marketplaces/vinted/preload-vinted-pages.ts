import type { PagePreparation } from '../../../layout/page-preload.service';
import type { Injector } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { LastKnownValuesService } from '../../../core/services/last-known-values.service';
import { PlatformOperatorService } from '../../../core/services/platform-operator.service';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { VintedCategoryService } from '../../../core/services/vinted-category.service';
import { preloadImage } from '../../../core/utils/preload-image';
import { openingQueryParams } from '../../../core/utils/opening-query-params';
import { loadCroppedImage } from '../../../core/utils/cropped-image-cache';
import type { ImageCrop } from '../../../core/models/image-crop';
import type { VintedAccountListPage } from './accounts/models/vinted-account-list';
import { StoredImagePreviewService } from '../../../core/services/stored-image-preview.service';
import { VintedShippingService } from '../../fulfillment/vinted-shipping.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { MarketplaceSnapshot } from '../shared/models/marketplace-read.models';
import { vintedOverviewEntries } from './accounts/models/vinted-overview-entries';
import { loadBarChart } from '../shared/services/bar-chart-renderer';
import type { MarketplaceConnection } from '../shared/models/marketplace.models';
import {
  vintedListingDraftsContext,
  vintedProviderDraftsContext,
} from './listings/models/vinted-draft-list-context';
import { VINTED_MEDIA_BUCKET } from './photos/models/vinted-media-library';
import type { VintedListingDraft } from './listings/models/vinted-listing-draft';
import { VintedListingCopyNavigation } from './listings/models/vinted-listing-source';
import { savedVintedConnectionKey } from './accounts/services/marketplace-account-selection';
import { MarketplaceApiService } from '../shared/services/marketplace-api.service';
import { MarketplaceCloudSetupApiService } from './accounts/services/marketplace-cloud-setup-api.service';
import {
  savedVintedStatisticsPeriod,
  vintedListingStatisticsKey,
} from './listings/services/marketplace-listing-statistics.store';
import { MarketplaceFavoriteNotificationApiService } from './messages/services/marketplace-favorite-notification-api.service';
import { MarketplaceMessageNotificationApiService } from './messages/services/marketplace-message-notification-api.service';
import { MarketplaceSignedUrlCacheService } from '../shared/services/marketplace-signed-url-cache.service';
import { MarketplaceSyncScheduleApiService } from './accounts/services/marketplace-sync-schedule-api.service';
import { VintedAccountSyncStatusStore } from './accounts/services/vinted-account-sync-status.store';
import { VintedAccountViewService } from './accounts/services/vinted-account-view.service';
import {
  readVintedCategoryCatalog,
  readVintedPublicationCategories,
} from './listings/services/vinted-category-catalog';
import { readVintedEditableDraft } from './listings/services/vinted-editable-draft';
import { VintedFavoriteMessageApiService } from './messages/services/vinted-favorite-message-api.service';
import { VintedAutomaticMessagesApiService } from './messages/services/vinted-automatic-messages-api.service';
import {
  VintedListFirstPageCacheService,
  vintedAccountListVersion,
} from './accounts/services/vinted-list-first-pages';
import { VintedListingDraftService } from './listings/services/vinted-listing-draft.service';
import { VintedListingImageService } from './photos/services/vinted-listing-image.service';
import {
  VINTED_LISTING_MEDIA_BUCKET,
  VintedListingOriginalPhotoService,
} from './photos/services/vinted-listing-original-photo.service';
import { VintedMediaLibraryService } from './photos/services/vinted-media-library.service';
import { VintedNegotiationApiService } from './messages/services/vinted-negotiation-api.service';
import { vintedPreparedReadKeys } from './services/vinted-prepared-read-keys';
import { VintedShippingLabelStore } from './sales/services/vinted-shipping-label.store';
import {
  VINTED_STATISTICS_START_RANGE,
  vintedStatisticsKey,
} from './statistics/services/vinted-statistics.store';
import {
  readVintedWalletBalances,
  vintedWalletBalancesKey,
} from './accounts/services/vinted-wallet-balance.store';
import { readVintedProviderDraftPage } from './listings/services/vinted-provider-draft-page';
import { VintedWorkspaceCacheService } from './services/vinted-workspace-cache.service';

const MEDIA_TILES = 40;
/** Auch mit vielen Konten höchstens drei Vorschauen gleichzeitig lesen. */
const PARALLEL_ACCOUNTS = 3;
const VISIBLE_SALES = 12;
const VISIBLE_CONVERSATIONS = 12;
const VISIBLE_LISTING_PHOTOS = 20;

/** Vinted-Seiten, die vor dem Anzeigen vorbereitet werden. */
export type VintedPage =
  | 'overview'
  | 'profile'
  | 'accounts'
  | 'listings'
  | 'listing-drafts'
  | 'media'
  | 'purchases'
  | 'sales'
  | 'shipping-labels'
  | 'statistics'
  | 'messages'
  | 'activity'
  | 'local-connect'
  | 'connect'
  | 'automatic-negotiation'
  | 'favorite-messages'
  | 'automatic-messages'
  | 'settings'
  | 'listing-editor'
  | 'relist-plan'
  | 'listing-detail';

/** Diese Seiten zeigen keine Kontodaten im Kopf. */
const PAGES_WITHOUT_ACCOUNT_HEADER: ReadonlySet<VintedPage> = new Set([
  'local-connect',
  'automatic-negotiation',
  'favorite-messages',
  'automatic-messages',
  'settings',
  'listing-editor',
  'relist-plan',
]);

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
  readonly params: PagePreparation['params'];
}

/** Lädt den Einstieg in häufig geöffnete Vinted-Seiten in deren vorhandene Zwischenspeicher. */
export async function preloadVintedPages(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const context = await vintedPreload(injector, preparation);
  if (!context) return;
  await Promise.allSettled([
    preloadMediaLibrary(context),
    ...(context.connections.length
      ? [
          preloadAccountHeader(context),
          preloadOverview(context),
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
  preparation: PagePreparation,
): Promise<void> {
  const context = await vintedPreload(injector, preparation);
  if (!context) return;
  const tasks: Record<VintedPage, readonly ((context: VintedPreload) => Promise<unknown>)[]> = {
    overview: [preloadOverview, preloadOverviewAccounts],
    profile: [preloadWardrobe],
    accounts: [preloadAccountCards],
    listings: [preloadWardrobe],
    'listing-drafts': [preloadDrafts, preloadProviderDrafts],
    media: [preloadMediaLibrary],
    purchases: [],
    sales: [preloadSales],
    'shipping-labels': [preloadShippingLabels],
    statistics: [preloadStatistics, loadBarChart],
    messages: [preloadConversations],
    activity: [],
    // Die Seiten brauchen nur die Kontenliste, die oben bereits gelesen ist.
    'local-connect': [],
    'relist-plan': [],
    // Hinter dem Anmeldedialog stehen die Kontokarten.
    connect: [preloadAccountCards],
    'automatic-negotiation': [preloadNegotiation],
    'favorite-messages': [preloadFavoriteMessages],
    'automatic-messages': [preloadAutomaticMessages],
    settings: [preloadSettings],
    'listing-editor': [preloadPublicationCategories, preloadListingEditor],
    'listing-detail': [preloadListingDetail],
  };
  const showsHeader = context.connections.length && !PAGES_WITHOUT_ACCOUNT_HEADER.has(page);
  await Promise.allSettled(
    [...tasks[page], ...(showsHeader ? [preloadAccountHeader] : [])].map((task) => task(context)),
  );
}

async function vintedPreload(
  injector: Injector,
  { withImages, isCurrent, params }: PagePreparation,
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
  const addressed = result.connections.find(
    (account) => account.connectionId === params['connectionId'],
  );
  const connection =
    result.connections.find((account) => account.connectionId === savedId) ?? result.connections[0];
  return {
    injector,
    userId,
    workspaceId,
    contextKey,
    connections: result.connections,
    connection: addressed ?? (allAccounts ? null : (connection ?? null)),
    withImages,
    isCurrent,
    params,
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

/** Die Kontokarten stehen nur bei „Alle Konten“; je Konto fallen mehrere Abfragen an. */
async function preloadOverviewAccounts(context: VintedPreload): Promise<void> {
  if (!context.connection) await preloadAccountPreviews(context);
}

/** Drei Vorschauen mit je drei Zeilen. */
async function preloadOverview(context: VintedPreload): Promise<void> {
  const kinds = ['publication', 'conversation', 'sale'] as const;
  await Promise.allSettled(
    kinds.map(async (kind) => {
      const entries = await readEntries(context, kind, true);
      if (!context.withImages || !context.isCurrent()) return;
      await Promise.all(
        vintedOverviewEntries(entries, !context.connection || kind === 'publication').map(
          ({ imageUrl, coverCrop }) =>
            imageUrl && coverCrop ? loadCroppedImage(imageUrl, coverCrop) : preloadImage(imageUrl),
        ),
      );
    }),
  );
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
  kind: 'publication' | 'sale' | 'conversation',
  includeBanned = false,
): Promise<VintedAccountListPage['items']> {
  const { injector, connection, connections, workspaceId, userId } = context;
  const api = injector.get(MarketplaceApiService);
  const firstPages = injector.get(VintedListFirstPageCacheService).pages;
  if (connection) {
    const snapshot = await readSnapshot(context, connection);
    const pages = {
      publication: snapshot.publications,
      sale: snapshot.sales,
      conversation: snapshot.conversations,
    };
    return pages[kind].items;
  }
  const hasBannedAccount = connections.some(
    (account) => account.accountBanned === true && account.status !== 'disconnected',
  );
  const input = {
    kind,
    workspaceId,
    ...(kind === 'publication' && hasBannedAccount && !includeBanned
      ? { includeBanned: false }
      : {}),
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

/** Liest nur die Liste; als gelesen gilt ein Gespräch erst, wenn der Nutzer es öffnet. */
async function preloadConversations(context: VintedPreload): Promise<void> {
  if (!context.connections.length) return;
  const conversations = await readEntries(context, 'conversation');
  if (context.withImages)
    await Promise.all(
      conversations
        .slice(0, VISIBLE_CONVERSATIONS)
        .map(({ itemImageUrl, imageUrl }) => preloadImage(itemImageUrl ?? imageUrl)),
    );
}

/** Übergibt den Abruf an die geöffnete Seite, damit sie ihn nicht wiederholt. */
function prepareRead<T>(
  { injector, isCurrent }: VintedPreload,
  key: string,
  read: () => Promise<T>,
): Promise<T> {
  return injector.get(PreparedReadService).prepare(key, read, isCurrent);
}

async function preloadNegotiation(context: VintedPreload): Promise<void> {
  const { injector, workspaceId } = context;
  await prepareRead(context, vintedPreparedReadKeys.negotiation(workspaceId), () =>
    injector.get(VintedNegotiationApiService).read(workspaceId),
  );
}

async function preloadFavoriteMessages(context: VintedPreload): Promise<void> {
  const { injector, workspaceId } = context;
  await prepareRead(context, vintedPreparedReadKeys.favoriteMessages(workspaceId), () =>
    injector.get(VintedFavoriteMessageApiService).read(workspaceId),
  );
}

async function preloadAutomaticMessages(context: VintedPreload): Promise<void> {
  const { injector, workspaceId } = context;
  await prepareRead(context, vintedPreparedReadKeys.automaticMessages(workspaceId), () =>
    injector.get(VintedAutomaticMessagesApiService).read(workspaceId),
  );
}

async function preloadSettings(context: VintedPreload): Promise<void> {
  const { injector, workspaceId } = context;
  await Promise.allSettled([
    prepareRead(context, vintedPreparedReadKeys.shippingSettings(workspaceId), () =>
      injector.get(VintedShippingService).settings(workspaceId),
    ),
    prepareRead(context, vintedPreparedReadKeys.favoriteNotifications(workspaceId), () =>
      injector.get(MarketplaceFavoriteNotificationApiService).readSettings({ workspaceId }),
    ),
    prepareRead(context, vintedPreparedReadKeys.messageNotifications(workspaceId), () =>
      injector.get(MarketplaceMessageNotificationApiService).readSettings({ workspaceId }),
    ),
  ]);
}

async function preloadPublicationCategories(context: VintedPreload): Promise<void> {
  const { injector } = context;
  await prepareRead(context, vintedPreparedReadKeys.publicationCategories(), () =>
    readVintedPublicationCategories(injector.get(VintedCategoryService)),
  );
}

/** Entwurf, Vorlage oder leere Maske; gelesen wird nur, was die Maske selbst gleich braucht. */
async function preloadListingEditor(context: VintedPreload): Promise<void> {
  const { injector, connections, params } = context;
  const { draftId } = params;
  if (draftId) return preloadEditableDraft(context, draftId);
  const query = openingQueryParams(injector);
  const connectionId = query.get('connectionId');
  const entryId = query.get('templateListingId');
  if (connectionId && entryId)
    return preloadListingTemplate(context, connectionId, entryId, query.get('mode') === 'relist');
  await preloadListingDiscount(context, connectionId ?? onlyConnectionId(connections));
}

/** Nur ein einziges Konto wählt die Maske selbst aus. */
function onlyConnectionId(connections: readonly MarketplaceConnection[]): string | undefined {
  return connections.length === 1 ? connections[0]?.connectionId : undefined;
}

async function preloadListingDiscount(
  context: VintedPreload,
  connectionId: string | null | undefined,
  itemId?: string,
): Promise<void> {
  if (!connectionId || !context.isCurrent()) return;
  const { injector, workspaceId } = context;
  await prepareRead(context, vintedPreparedReadKeys.listingDiscount(connectionId, itemId), () =>
    injector
      .get(VintedFavoriteMessageApiService)
      .readListingDiscount({ workspaceId, connectionId }, itemId),
  );
}

/** Ein bestehendes Inserat als Vorlage; aus der Liste geöffnet kommt es schon mit dem Klick. */
async function preloadListingTemplate(
  context: VintedPreload,
  connectionId: string,
  entryId: string,
  relisting: boolean,
): Promise<void> {
  const { injector, workspaceId, withImages } = context;
  const scope = { workspaceId, connectionId };
  const navigation = injector.get(Router).currentNavigation()?.extras.info;
  const clicked = navigation instanceof VintedListingCopyNavigation ? navigation.entry : null;
  const entry =
    clicked ??
    (await prepareRead(context, vintedPreparedReadKeys.publication(connectionId, entryId), () =>
      injector.get(MarketplaceApiService).readPublication(scope, entryId),
    ));
  if (!entry || !context.isCurrent()) return;
  const { externalId, listingContent, listingPhotosEdited } = entry;
  const preloadPhotos = async (): Promise<void> => {
    if (!externalId || !(clicked || listingPhotosEdited))
      return preloadCategoryCatalog(context, listingContent?.categoryId);
    const source = await prepareRead(
      context,
      vintedPreparedReadKeys.listingPhotoSource(connectionId, externalId),
      () => injector.get(VintedListingOriginalPhotoService).readSource(scope, externalId, true),
    );
    await Promise.allSettled([
      preloadCategoryCatalog(context, listingContent?.categoryId ?? source?.content.categoryId),
      source && preloadDraftPhotos(injector, source, withImages),
    ]);
  };
  await Promise.allSettled([
    preloadPhotos(),
    preloadListingDiscount(
      context,
      connectionId,
      relisting ? (externalId ?? undefined) : undefined,
    ),
  ]);
}

/** Die Fotoadressen bleiben im Zwischenspeicher; die Maske fragt sie danach nicht erneut ab. */
async function preloadDraftPhotos(
  injector: Injector,
  draft: VintedListingDraft,
  withImages: boolean,
): Promise<void> {
  const photos = await injector.get(VintedListingImageService).previews(draft);
  if (withImages) await Promise.all(photos.map(({ previewUrl }) => preloadImage(previewUrl)));
}

async function preloadEditableDraft(context: VintedPreload, draftId: string): Promise<void> {
  const { injector, workspaceId, connections } = context;
  const { draft, images } = await prepareRead(
    context,
    vintedPreparedReadKeys.listingDraft(workspaceId, draftId),
    () =>
      readVintedEditableDraft(
        injector.get(VintedListingDraftService),
        injector.get(VintedListingImageService),
        workspaceId,
        draftId,
      ),
  );
  await Promise.allSettled([
    preloadCategoryCatalog(context, draft.content.categoryId),
    preloadListingDiscount(
      context,
      draft.connectionId ?? onlyConnectionId(connections),
      draft.relistExternalId ?? undefined,
    ),
    ...(context.withImages ? images.map(({ previewUrl }) => preloadImage(previewUrl)) : []),
  ]);
}

/** Auswahlwerte der Kategorie; ohne sie blieben Felder und Knöpfe der Maske zuerst gesperrt. */
async function preloadCategoryCatalog(
  context: VintedPreload,
  categoryId: number | null | undefined,
): Promise<void> {
  if (!categoryId || !context.isCurrent()) return;
  await prepareRead(context, vintedPreparedReadKeys.categoryCatalog(categoryId), () =>
    readVintedCategoryCatalog(context.injector.get(SupabaseService).client, categoryId),
  );
}

async function preloadListingDetail(context: VintedPreload): Promise<void> {
  const { injector, connection, workspaceId, params } = context;
  const { connectionId, entryId } = params;
  if (!entryId || !connection || connection.connectionId !== connectionId) return;
  const { publications } = await readSnapshot(context, connection);
  if (!context.isCurrent()) return;
  const scope = { workspaceId, connectionId };
  const entry =
    publications.items.find(({ id }) => id === entryId) ??
    (await prepareRead(context, vintedPreparedReadKeys.publication(connectionId, entryId), () =>
      injector.get(MarketplaceApiService).readPublication(scope, entryId),
    ));
  if (!entry || !context.isCurrent()) return;
  const { externalId, publicationState, listingContent, imageUrls, imageUrl } = entry;
  const photos = imageUrls?.length ? imageUrls : [imageUrl];
  await Promise.allSettled([
    preloadCategoryCatalog(context, listingContent?.categoryId),
    externalId && publicationState !== 'draft'
      ? preloadListingDiscount(context, connectionId, externalId)
      : null,
    ...(context.withImages
      ? photos.slice(0, VISIBLE_LISTING_PHOTOS).map((url) => preloadImage(url))
      : []),
  ]);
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
