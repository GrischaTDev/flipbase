import { DOCUMENT, type Injector } from '@angular/core';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadImage } from '../../core/utils/preload-image';
import { waitUntil } from '../../core/utils/wait-until';
import type { PagePreparation } from '../../layout/page-preload.service';
import { safeVintedImage, type FeedItem, type PersonalFeed } from './models/deal-monitor.model';
import { DealFavoritesService } from './services/deal-favorites.service';
import { DealMonitorService, FeedPlanRequiredError } from './services/deal-monitor.service';
import { feedPreparedReadKeys, readPersonalFeedAnswer } from './services/feed-prepared-reads';
import {
  buildFeedRequest,
  canShowSeveralFeeds,
  initialVisibleFeedIds,
  readStoredFeedId,
  readStoredLiveFilter,
  readStoredViewMode,
} from './utils/feed-view';

const VISIBLE_ARTICLES = 12;

/** Feedliste, die ersten Artikel der sichtbaren Feeds und die gemerkten Herzen. */
export async function preloadDealFeed(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  await Promise.allSettled([
    preloadFeeds(injector, preparation, workspaceId),
    injector
      .get(PreparedReadService)
      .prepare(
        feedPreparedReadKeys.categories(),
        () => injector.get(DealMonitorService).categories(),
        preparation.isCurrent,
      ),
    favoritesLoaded(injector),
  ]);
}

export async function preloadDealFavorites(
  injector: Injector,
  { withImages }: PagePreparation,
): Promise<void> {
  if (!injector.get(WorkspaceService).currentWorkspace()) return;
  await favoritesLoaded(injector);
  if (withImages) await preloadArticleImages(injector.get(DealFavoritesService).favorites());
}

async function preloadFeeds(
  injector: Injector,
  { withImages, isCurrent }: PagePreparation,
  workspaceId: string,
): Promise<void> {
  const api = injector.get(DealMonitorService);
  const preparedReads = injector.get(PreparedReadService);
  const feeds = await preparedReads.prepare(
    feedPreparedReadKeys.feeds(workspaceId),
    () => readPersonalFeedAnswer(api, workspaceId),
    isCurrent,
  );
  if (!isCurrent() || feeds instanceof FeedPlanRequiredError) return;
  const { defaultView } = injector.get(DOCUMENT);
  await Promise.allSettled(
    shownFeeds(defaultView, workspaceId, feeds).map(async (feed) => {
      const filter = readStoredLiveFilter(defaultView, workspaceId, feed);
      const request = buildFeedRequest(workspaceId, feed.id, filter);
      const { items } = await preparedReads.prepare(
        feedPreparedReadKeys.page(request),
        () => api.feed(request),
        isCurrent,
      );
      if (withImages) await preloadArticleImages(items);
    }),
  );
}

/** Dieselbe Auswahl, mit der die Seite gleich erscheint; angehaltene Feeds laden keine Artikel. */
function shownFeeds(
  view: Document['defaultView'],
  workspaceId: string,
  feeds: readonly PersonalFeed[],
): PersonalFeed[] {
  const storedId = readStoredFeedId(view, workspaceId);
  const preferredId = feeds.find(({ id }) => id === storedId)?.id ?? feeds[0]?.id ?? null;
  const sideBySide =
    feeds.length > 1 &&
    canShowSeveralFeeds(view) &&
    readStoredViewMode(view, workspaceId) === 'multi';
  const shownIds = sideBySide
    ? initialVisibleFeedIds(view, workspaceId, feeds, preferredId)
    : [preferredId];
  return feeds.filter(
    ({ id, is_active, started_at }) => is_active && started_at && shownIds.includes(id),
  );
}

function favoritesLoaded(injector: Injector): Promise<void> {
  const favorites = injector.get(DealFavoritesService);
  return waitUntil(injector, () => favorites.ready() || favorites.error() !== null);
}

async function preloadArticleImages(items: readonly FeedItem[]): Promise<void> {
  await Promise.all(
    items
      .slice(0, VISIBLE_ARTICLES)
      .map(({ image_urls }) => preloadImage(image_urls.map(safeVintedImage).find(Boolean))),
  );
}
