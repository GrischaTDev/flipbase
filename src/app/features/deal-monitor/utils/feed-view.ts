import {
  availableLiveSizes,
  type FeedRequest,
  type LiveFeedFilter,
  type PersonalFeed,
} from '../models/deal-monitor.model';

const SELECTED_FEED_STORAGE_PREFIX = 'flipbase:vinted-feed:selected:';
const VISIBLE_FEEDS_STORAGE_PREFIX = 'flipbase:vinted-feed:visible:';
const LIVE_FILTER_STORAGE_PREFIX = 'flipbase:vinted-feed:live-filters:';

const VIEW_MODE_STORAGE_PREFIX = 'flipbase:vinted-feed:view-mode:';
const CARD_STYLE_STORAGE_PREFIX = 'flipbase:vinted-feed:card-style:';

/** Ohne gespeicherte Ansicht stehen zunächst so viele Feeds nebeneinander. */
const INITIAL_COLUMNS = 3;
/** Erst ab Tablet-/Desktop-Breite ist der Nebeneinander-Modus aktiv; auf dem Handy gilt immer Fokus. */
export const MULTI_VIEW_QUERY = '(min-width: 768px)';

export type FeedViewMode = 'focus' | 'multi';
export type FeedCardStyle = 'photo' | 'list';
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

export function feedViewModeStorageKey(workspaceId: string): string {
  return VIEW_MODE_STORAGE_PREFIX + workspaceId;
}

export function feedCardStyleStorageKey(workspaceId: string): string {
  return CARD_STYLE_STORAGE_PREFIX + workspaceId;
}

/** Ob die Bildschirmbreite mehrere Feeds nebeneinander zulässt. */
export function canShowSeveralFeeds(view: BrowserView): boolean {
  if (typeof view?.matchMedia !== 'function') return true;
  return view.matchMedia(MULTI_VIEW_QUERY).matches;
}

export function readStoredViewMode(view: BrowserView, workspaceId: string): FeedViewMode {
  try {
    const stored = view?.localStorage.getItem(feedViewModeStorageKey(workspaceId));
    if (stored === 'focus' || stored === 'multi') return stored;
  } catch {
    // Standardmodus bleibt aktiv.
  }
  return 'multi';
}

export function readStoredCardStyle(view: BrowserView, workspaceId: string): FeedCardStyle {
  try {
    const stored = view?.localStorage.getItem(feedCardStyleStorageKey(workspaceId));
    if (stored === 'photo' || stored === 'list') return stored;
  } catch {
    // Standardstil bleibt aktiv.
  }
  return 'photo';
}

export function readStoredFeedId(view: BrowserView, workspaceId: string): string | null {
  try {
    return view?.localStorage.getItem(selectedFeedStorageKey(workspaceId)) ?? null;
  } catch {
    return null;
  }
}

/** Die gespeicherte Ansicht; ohne sie stehen zunächst bis zu drei Feeds nebeneinander. */
export function initialVisibleFeedIds(
  view: BrowserView,
  workspaceId: string,
  feeds: readonly PersonalFeed[],
  preferredId: string | null,
): string[] {
  const ids = feeds.map(({ id }) => id);
  const stored = readStoredVisibleIds(view, workspaceId).filter((id) => ids.includes(id));
  if (stored.length) return stored;
  const ordered = preferredId ? [preferredId, ...ids.filter((id) => id !== preferredId)] : ids;
  return ordered.slice(0, INITIAL_COLUMNS);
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
