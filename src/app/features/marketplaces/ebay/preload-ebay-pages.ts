import type { Injector } from '@angular/core';
import type {
  EbayConnection,
  EbayListing,
  EbayOrder,
} from '../../../../../supabase/functions/_shared/ebay-contracts';
import { AuthService } from '../../../core/services/auth.service';
import { CatalogService } from '../../../core/services/catalog.service';
import { InventoryService } from '../../../core/services/inventory.service';
import { LastKnownValuesService } from '../../../core/services/last-known-values.service';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { openingQueryParams } from '../../../core/utils/opening-query-params';
import { preloadImage } from '../../../core/utils/preload-image';
import type { PagePreparation } from '../../../layout/page-preload.service';
import { ebayReadKey } from './models/ebay-read-key';
import { EBAY_STATISTICS_START_DAYS } from './models/ebay-traffic-summary';
import { pendingEbayListingKey, readPendingEbayListing } from './models/pending-ebay-listing';
import { loadBarChart } from '../shared/services/bar-chart-renderer';
import { EbayAccountApiService } from './services/ebay-account-api.service';
import { knownEbayInboxKey } from './services/ebay-inbox.store';
import { EbayOrderImportApiService } from './services/ebay-order-import-api.service';
import { limitParallelReads } from '../shared/services/limit-parallel-reads';

/** So viele Zeilen sind ohne Scrollen höchstens sichtbar. */
const VISIBLE_ROWS = 12;
/** Die Inserattabelle fragt Aufrufe in Blöcken dieser Größe ab. */
const TRAFFIC_BLOCK = 50;
const PARALLEL_BOOKING_READS = 3;
const VISIBLE_EDITOR_IMAGES = 8;

/** eBay-Seiten, die vor dem Anzeigen vorbereitet werden. */
export type EbayPageId =
  | 'listings'
  | 'orders'
  | 'statistics'
  | 'connection'
  | 'messages'
  | 'listing-create'
  | 'listing-editor';

type EbayStatus = Awaited<ReturnType<EbayAccountApiService['loadStatus']>>;

interface EbayPreload {
  readonly injector: Injector;
  readonly api: EbayAccountApiService;
  readonly userId: string;
  readonly status: EbayStatus;
  readonly connection: EbayConnection;
  readonly preparation: PagePreparation;
  readonly prepare: <T>(key: string, read: () => Promise<T>) => Promise<T>;
}

/** Liest vorab genau das, was die Seite beim Öffnen selbst abruft, und reicht es an sie weiter. */
export async function preloadEbayPage(
  page: EbayPageId,
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  const userId = injector.get(AuthService).currentUser()?.id;
  if (!workspace || workspace.archived_at || !userId) return;
  if (page === 'messages' && isInboxKnown(injector, workspace.id)) return;
  const api = injector.get(EbayAccountApiService);
  const reads = injector.get(PreparedReadService);
  const prepare: EbayPreload['prepare'] = (key, read) =>
    reads.prepare(key, read, preparation.isCurrent);

  const status = await prepare(ebayReadKey('status', { workspaceId: workspace.id }), () =>
    api.loadStatus(workspace.id),
  );
  const { connection } = status;
  if (!preparation.isCurrent() || !status.configured || connection?.status !== 'connected') return;
  const context = { injector, api, userId, status, connection, preparation, prepare };
  const tasks: Record<EbayPageId, readonly ((context: EbayPreload) => Promise<unknown>)[]> = {
    listings: [preloadListings, preloadArticleMappings],
    orders: [preloadOrders, preloadArticleMappings],
    statistics: [preloadTrafficOverview, preloadListingPerformance, loadBarChart],
    connection: [],
    messages: [preloadInbox],
    'listing-create': [preloadListingSettings],
    'listing-editor': [preloadListingDetails],
  };
  await Promise.allSettled(tasks[page].map((task) => task(context)));
}

async function preloadListings(context: EbayPreload): Promise<void> {
  const { api, connection, prepare, preparation, status } = context;
  const { items } = await prepare(ebayReadKey('listings', connection), () =>
    api.loadListings(connection, 1),
  );
  if (!preparation.isCurrent()) return;
  const ids = items.slice(0, TRAFFIC_BLOCK).map(({ id }) => id);
  await Promise.allSettled([
    preloadImages(context, items.slice(0, VISIBLE_ROWS).map(listingImage)),
    ...(status.listingManagementAvailable && ids.length
      ? [
          prepare(ebayReadKey('listing-traffic', connection, ...ids), () =>
            api.loadTraffic(connection, ids),
          ),
        ]
      : []),
  ]);
}

async function preloadOrders(context: EbayPreload): Promise<void> {
  const { api, connection, prepare, preparation, status } = context;
  const { items } = await prepare(ebayReadKey('orders', connection), () =>
    api.loadOrders(connection, 1),
  );
  if (!preparation.isCurrent()) return;
  const visible = items.slice(0, VISIBLE_ROWS);
  const limited = limitParallelReads(PARALLEL_BOOKING_READS);
  await Promise.allSettled([
    preloadImages(context, visible.flatMap(orderImages)),
    ...(status.importAvailable
      ? visible.map(({ id }) =>
          prepare(ebayReadKey('order-status', connection, id), () =>
            limited(() => api.loadOrderStatus(connection, id)),
          ),
        )
      : []),
  ]);
}

/** Die Spalte „Bestand“ nennt den Artikeltitel; ohne Zuordnung braucht sie keinen Bestand. */
async function preloadArticleMappings({
  injector,
  connection,
  status,
  prepare,
  preparation,
}: EbayPreload): Promise<void> {
  if (!status.importAvailable) return;
  const mappings = await prepare(ebayReadKey('article-mappings', connection), () =>
    injector.get(EbayOrderImportApiService).loadMappings(connection),
  );
  if (!preparation.isCurrent()) return;
  const inventory = injector.get(InventoryService);
  const catalog = injector.get(CatalogService);
  const { workspaceId } = connection;
  const missing = [
    {
      target: 'inventoryItemId',
      source: inventory,
      load: () => inventory.loadInventory(workspaceId),
    },
    { target: 'catalogProductId', source: catalog, load: () => catalog.loadProducts(workspaceId) },
  ].filter(
    ({ target, source }) =>
      source.loadedWorkspaceId() !== workspaceId &&
      mappings.some((mapping) => target in mapping.target),
  );
  await Promise.allSettled(missing.map(({ load }) => load()));
}

async function preloadTrafficOverview({
  api,
  connection,
  status,
  prepare,
}: EbayPreload): Promise<void> {
  if (!status.listingManagementAvailable) return;
  await prepare(ebayReadKey('traffic-overview', connection, EBAY_STATISTICS_START_DAYS), () =>
    api.loadTrafficOverview(connection, EBAY_STATISTICS_START_DAYS),
  );
}

async function preloadListingPerformance({
  api,
  connection,
  status,
  prepare,
}: EbayPreload): Promise<void> {
  if (!status.listingManagementAvailable) return;
  await prepare(ebayReadKey('listing-performance', connection, EBAY_STATISTICS_START_DAYS), () =>
    api.loadListingPerformance(connection, EBAY_STATISTICS_START_DAYS),
  );
}

async function preloadInbox({
  injector,
  api,
  connection,
  status,
  prepare,
}: EbayPreload): Promise<void> {
  if (status.messagingAvailable !== true) return;
  const unreadOnly = opensUnread(injector);
  await prepare(ebayReadKey('inbox', connection, 'FROM_MEMBERS', unreadOnly, 0), () =>
    api.loadInbox(connection, 'FROM_MEMBERS', unreadOnly, 0),
  );
}

async function preloadListingSettings({
  api,
  userId,
  connection,
  status,
  prepare,
}: EbayPreload): Promise<void> {
  if (status.listingCreationAvailable !== true) return;
  // Eine ungeklärte Veröffentlichung zeigt statt des Formulars nur ihren Prüfstand.
  if (readPendingEbayListing(pendingEbayListingKey(userId, connection))) return;
  await prepare(ebayReadKey('listing-settings', connection), () =>
    api.loadListingSettings(connection),
  );
}

async function preloadListingDetails(context: EbayPreload): Promise<void> {
  const { api, injector, connection, status, prepare, preparation } = context;
  const listingId = preparation.params['listingId'];
  if (
    !listingId ||
    !status.listingManagementAvailable ||
    openingQueryParams(injector).get('connection') !== connection.connectionId
  )
    return;
  const { imageUrls } = await prepare(ebayReadKey('listing-details', connection, listingId), () =>
    api.loadListingDetails(connection, listingId),
  );
  await preloadImages(context, imageUrls.slice(0, VISIBLE_EDITOR_IMAGES));
}

async function preloadImages(
  { preparation }: EbayPreload,
  urls: readonly (string | null | undefined)[],
): Promise<void> {
  if (preparation.withImages && preparation.isCurrent()) await Promise.all(urls.map(preloadImage));
}

function listingImage({ imageUrl }: EbayListing): string | null | undefined {
  return imageUrl;
}

function orderImages({ items, importSource }: EbayOrder): readonly (string | null | undefined)[] {
  return items.map((item, index) => item.imageUrl ?? importSource?.lines[index]?.imageUrl);
}

function isInboxKnown(injector: Injector, workspaceId: string): boolean {
  const key = knownEbayInboxKey(workspaceId, opensUnread(injector));
  return injector.get(LastKnownValuesService).read(key) !== null;
}

function opensUnread(injector: Injector): boolean {
  return openingQueryParams(injector).get('filter') === 'unread';
}
