import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { DealFeedSearchComponent } from './components/deal-feed-search/deal-feed-search.component';
import type { FeedItem, PersonalFeed } from './models/deal-monitor.model';
import { preloadDealFavorites, preloadDealFeed } from './preload-deal-feed';
import { DealFavoritesService } from './services/deal-favorites.service';
import { DealFeedUpdatesService } from './services/deal-feed-updates.service';
import { DealMonitorService } from './services/deal-monitor.service';
import { FeedClockService } from './services/feed-clock.service';
import {
  feedViewModeStorageKey,
  liveFilterStorageKey,
  selectedFeedStorageKey,
  visibleFeedsStorageKey,
} from './utils/feed-view';

const openedAt = new Date('2026-12-27T10:00:00Z');
const feed = (id: string, change: Partial<PersonalFeed> = {}): PersonalFeed => ({
  id,
  workspace_id: 'workspace-1',
  title: id,
  catalog_id: null,
  brand: null,
  brand_id: 88,
  search_text: null,
  price_from: null,
  price_to: null,
  condition: null,
  audience: null,
  sizes: [],
  is_active: true,
  started_at: openedAt.toISOString(),
  ...change,
});
const item: FeedItem = {
  id: 'item-1',
  title: 'Polo',
  url: 'https://www.vinted.de/items/100',
  image_urls: [],
  item_price: 10,
  total_price: 12,
  currency: 'EUR',
  brand: null,
  size: null,
  condition: null,
  is_hidden: false,
  first_seen_at: openedAt.toISOString(),
  catalog_id: null,
  category_path: null,
};

describe('Vinted-Feed vorbereiten', () => {
  const api = { personalFeeds: vi.fn(), categories: vi.fn(), feed: vi.fn() };
  const favorites = {
    ready: signal(true),
    error: signal<string | null>(null),
    favorites: signal<FeedItem[]>([]),
  };
  let current: boolean;

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    current = true;
    favorites.ready.set(true);
    favorites.error.set(null);
    api.personalFeeds.mockResolvedValue([feed('a')]);
    api.categories.mockResolvedValue([]);
    api.feed.mockResolvedValue({ items: [item], covered: true, reported_at: null });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'workspace-1' }) },
        },
        { provide: DealMonitorService, useValue: api },
        { provide: DealFavoritesService, useValue: favorites },
        { provide: DealFeedUpdatesService, useValue: { watch: () => () => undefined } },
        { provide: FeedClockService, useValue: { now: signal(openedAt) } },
        { provide: PageLayoutService, useValue: { widescreen: signal(false) } },
      ],
    });
    TestBed.overrideComponent(DealFeedSearchComponent, { set: { template: '', imports: [] } });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  const preparation = () => ({ withImages: true, isCurrent: () => current, params: {} });
  const prepare = () => preloadDealFeed(TestBed.inject(Injector), preparation());
  const open = (shown: PersonalFeed) => {
    const fixture = TestBed.createComponent(DealFeedSearchComponent);
    Object.assign(fixture.componentInstance, {
      workspaceId: signal(shown.workspace_id),
      feed: signal(shown),
    });
    fixture.detectChanges();
    return fixture.componentInstance;
  };

  it('zeigt die ersten Artikel mit dem gespeicherten Filter ohne zweiten Abruf', async () => {
    localStorage.setItem(
      liveFilterStorageKey('workspace-1', 'a'),
      JSON.stringify({ query: ' Polo ', sizes: [], minPrice: 5, maxPrice: null }),
    );
    await prepare();
    const page = open(feed('a'));
    expect(page.state.loaded()).toBe(true);
    expect(page.feedItems()).toEqual([item]);
    expect(api.feed).toHaveBeenCalledExactlyOnceWith({
      workspace: 'workspace-1',
      watchlist: 'a',
      titleQuery: 'Polo',
      minPrice: 5,
    });
  });

  it('liest nebeneinander nur sichtbare laufende Feeds', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    api.personalFeeds.mockResolvedValue([
      feed('a'),
      feed('b'),
      feed('c', { is_active: false, started_at: null }),
    ]);
    localStorage.setItem(visibleFeedsStorageKey('workspace-1'), JSON.stringify(['b', 'c']));
    await prepare();
    expect(api.feed.mock.calls.map(([request]) => request.watchlist)).toEqual(['b']);
  });

  it('liest im Fokus nur den ausgewählten Feed', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    api.personalFeeds.mockResolvedValue([feed('a'), feed('b')]);
    localStorage.setItem(feedViewModeStorageKey('workspace-1'), 'focus');
    localStorage.setItem(selectedFeedStorageKey('workspace-1'), 'b');
    await prepare();
    expect(api.feed.mock.calls.map(([request]) => request.watchlist)).toEqual(['b']);
  });

  it('verwirft die Artikel nach einem Kontowechsel', async () => {
    await prepare();
    current = false;
    const page = open(feed('a'));
    expect(page.state.loaded()).toBe(false);
    expect(api.feed).toHaveBeenCalledTimes(2);
  });

  it('lässt sich von einem Fehler nicht aufhalten', async () => {
    api.personalFeeds.mockRejectedValue(new Error('offline'));
    await expect(prepare()).resolves.toBeUndefined();
    expect(api.categories).toHaveBeenCalledOnce();
  });

  it('wartet auf der Favoritenseite, bis die Favoriten gelesen oder gescheitert sind', async () => {
    favorites.ready.set(false);
    let done = false;
    const waiting = preloadDealFavorites(TestBed.inject(Injector), preparation()).then(
      () => (done = true),
    );
    TestBed.tick();
    await Promise.resolve();
    expect(done).toBe(false);
    favorites.error.set('offline');
    TestBed.tick();
    await waiting;
    expect(done).toBe(true);
  });
});
