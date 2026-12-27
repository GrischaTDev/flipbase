import {
  availableLiveSizes,
  type FeedRequest,
  type LiveFeedFilter,
  type PersonalFeed,
} from '../models/deal-monitor.model';

const SELECTED_FEED_STORAGE_PREFIX = 'flipbase:vinted-feed:selected:';
const VISIBLE_FEEDS_STORAGE_PREFIX = 'flipbase:vinted-feed:visible:';
const LIVE_FILTER_STORAGE_PREFIX = 'flipbase:vinted-feed:live-filters:';

/** Höchstens so viele Feeds stehen nebeneinander; weitere werden getauscht. */
export const MAX_VISIBLE_FEEDS = 3;
/** Ab diesen Breiten passen zwei bzw. drei Feeds nebeneinander, darunter einer. */
export const TWO_FEEDS_QUERY = '(min-width: 768px)';
export const THREE_FEEDS_QUERY = '(min-width: 1200px)';

type BrowserView = Document['defaultView'];

export function selectedFeedStorageKey(workspaceId: string): string {
  return SELECTED_FEED_STORAGE_PREFIX + workspaceId;
}

export function visibleFeedsStorageKey(workspaceId: string): string {
  return VISIBLE_FEEDS_STORAGE_PREFIX + workspaceId;
}

export function liveFilterStorageKey(workspaceId: string, feedId: string): string {
  return `${LIVE_FILTER_STORAGE_PREFIX}${workspaceId}:${feedId}`;
}

/** Wie viele Feeds die aktuelle Bildschirmbreite nebeneinander erlaubt (1–3). */
export function measureFeedSlots(view: BrowserView): number {
  if (typeof view?.matchMedia !== 'function') return MAX_VISIBLE_FEEDS;
  if (view.matchMedia(THREE_FEEDS_QUERY).matches) return 3;
  return view.matchMedia(TWO_FEEDS_QUERY).matches ? 2 : 1;
}

export function readStoredFeedId(view: BrowserView, workspaceId: string): string | null {
  try {
    return view?.localStorage.getItem(selectedFeedStorageKey(workspaceId)) ?? null;
  } catch {
    return null;
  }
}

/** Die gespeicherte Ansicht; ohne sie stehen die ersten Feeds nebeneinander. */
export function initialVisibleFeedIds(
  view: BrowserView,
  workspaceId: string,
  feeds: readonly PersonalFeed[],
  preferredId: string | null,
): string[] {
  const ids = feeds.map(({ id }) => id);
  const stored = readStoredVisibleIds(view, workspaceId).filter((id) => ids.includes(id));
  if (stored.length) return stored.slice(0, MAX_VISIBLE_FEEDS);
  const ordered = preferredId ? [preferredId, ...ids.filter((id) => id !== preferredId)] : ids;
  return ordered.slice(0, MAX_VISIBLE_FEEDS);
}

function readStoredVisibleIds(view: BrowserView, workspaceId: string): string[] {
  try {
    const raw = view?.localStorage.getItem(visibleFeedsStorageKey(workspaceId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function normalizeFeedPrice(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Zuletzt benutzte Live-Filter; nicht mehr passende Größen entfallen. */
export function readStoredLiveFilter(
  view: BrowserView,
  workspaceId: string,
  feed: PersonalFeed,
): LiveFeedFilter {
  const empty: LiveFeedFilter = { query: '', sizes: [], minPrice: null, maxPrice: null };
  try {
    const raw = view?.localStorage.getItem(liveFilterStorageKey(workspaceId, feed.id));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    const { query, sizes, minPrice, maxPrice } = parsed as Record<string, unknown>;
    const allowedSizes = new Set(availableLiveSizes(feed).map((option) => option.value));
    return {
      query: typeof query === 'string' ? query : '',
      sizes: Array.isArray(sizes)
        ? [...new Set(sizes)].filter(
            (size): size is string => typeof size === 'string' && allowedSizes.has(size),
          )
        : [],
      minPrice: normalizeFeedPrice(minPrice),
      maxPrice: normalizeFeedPrice(maxPrice),
    };
  } catch {
    return empty;
  }
}

export function buildFeedRequest(
  workspace: string,
  watchlist: string,
  { query, sizes, minPrice, maxPrice }: LiveFeedFilter,
): FeedRequest {
  const titleQuery = query.trim();
  const validPriceRange = minPrice === null || maxPrice === null || minPrice <= maxPrice;
  const request: FeedRequest = { workspace, watchlist };
  if (titleQuery) request.titleQuery = titleQuery;
  if (sizes.length > 0) request.sizes = [...sizes];
  if (validPriceRange && minPrice !== null) request.minPrice = minPrice;
  if (validPriceRange && maxPrice !== null) request.maxPrice = maxPrice;
  return request;
}
