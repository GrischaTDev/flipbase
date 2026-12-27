import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { parseMarketplacePage } from '../../../shared/models/marketplace-response';
import { createMarketplaceFixtures } from '../../../shared/testing/marketplace-fixtures';
import {
  VintedListFirstPageCacheService,
  VintedListFirstPages,
  vintedAccountListVersion,
} from './vinted-list-first-pages';

const [accountA] = createMarketplaceFixtures().connections;

const entryA = parseMarketplacePage(
  {
    items: [{ ...accountA, id: 'item-1', externalId: '501', title: 'Mantel' }],
    total: 1,
    nextCursor: null,
  },
  accountA,
).items[0]!;

afterEach(() => TestBed.resetTestingModule());

describe('VintedListFirstPages', () => {
  it('bevorzugt einen bestätigten Zuschnitt auch gegenüber einer älteren laufenden Liste', async () => {
    const cache = new VintedListFirstPages();
    const version = vintedAccountListVersion('user-1', [accountA], {
      workspaceId: accountA.workspaceId,
      kind: 'publication',
    });
    const page = { items: [entryA], total: 1, nextCursor: null, filterCounts: {} };
    cache.remember(version, page);
    const pending = cache.loadFirstPage(version, async () => page);
    const saved = {
      ...entryA,
      imageUrl: 'https://private.example.test/latest',
      localImageIds: ['9'],
      coverCrop: { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 as const },
    };
    cache.updatePublication(saved);
    expect(cache.get(version)?.items[0]).toEqual(saved);
    expect((await pending).items[0]).toEqual(saved);
    expect(cache.get(version)?.items[0]).toEqual(saved);
  });
  it('behält die Einstiegseite auch bei neuer Synchronisierung und bündelt parallele Erstseitenabrufe', async () => {
    const cache = new VintedListFirstPages();
    const initialVersion = vintedAccountListVersion('user-1', [accountA], {
      workspaceId: accountA.workspaceId,
      kind: 'publication',
    });
    const page = { items: [entryA], total: 1, nextCursor: null, filterCounts: {} };
    let release!: (value: typeof page) => void;
    const read = vi.fn(() => new Promise<typeof page>((resolve) => (release = resolve)));

    const first = cache.loadFirstPage(initialVersion, read);
    const second = cache.loadFirstPage(initialVersion, read);
    expect(read).toHaveBeenCalledOnce();
    release(page);
    expect(await Promise.all([first, second])).toEqual([page, page]);
    expect(cache.isFresh(initialVersion)).toBe(true);

    const syncedVersion = vintedAccountListVersion(
      'user-1',
      [{ ...accountA, lastSyncedAt: '2026-12-01T10:15:00Z' }],
      { workspaceId: accountA.workspaceId, kind: 'publication' },
    );
    expect(cache.isFresh(syncedVersion)).toBe(false);
    expect(cache.get(syncedVersion)).toBe(page);

    const updated = { ...entryA, title: 'Aktualisierter Mantel' };
    cache.updateEntry(initialVersion.key, updated);
    expect(cache.get(syncedVersion)?.items[0]?.title).toBe('Aktualisierter Mantel');

    // Ein nach clear() eintreffender alter Abruf darf den geleerten Cache nicht neu befüllen.
    let releaseStale!: (value: typeof page) => void;
    const staleLoad = cache.loadFirstPage(
      syncedVersion,
      () => new Promise<typeof page>((resolve) => (releaseStale = resolve)),
    );
    cache.clear();
    releaseStale(page);
    await staleLoad;
    expect(cache.get(syncedVersion)).toBeNull();
  });

  it('leert den appweiten Cache bei Abmeldung oder Nutzerwechsel und behält ihn bei Token-Erneuerung', () => {
    let notifyAuth:
      ((event: string, session: { user?: { id?: string } } | null) => void) | undefined;
    const unsubscribe = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: {
              auth: {
                onAuthStateChange: (
                  callback: (event: string, session: { user?: { id?: string } } | null) => void,
                ) => {
                  notifyAuth = callback;
                  return { data: { subscription: { unsubscribe } } };
                },
              },
            },
          },
        },
      ],
    });
    const service = TestBed.inject(VintedListFirstPageCacheService);
    const version = vintedAccountListVersion('user-1', [accountA], {
      workspaceId: accountA.workspaceId,
      kind: 'publication',
    });
    const page = { items: [entryA], total: 1, nextCursor: null, filterCounts: {} };
    service.pages.remember(version, page);

    notifyAuth?.('INITIAL_SESSION', { user: { id: 'user-1' } });
    notifyAuth?.('TOKEN_REFRESHED', { user: { id: 'user-1' } });
    expect(service.pages.get(version)).toBe(page);

    notifyAuth?.('SIGNED_OUT', null);
    expect(service.pages.get(version)).toBeNull();

    service.pages.remember(version, page);
    notifyAuth?.('SIGNED_IN', { user: { id: 'user-2' } });
    expect(service.pages.get(version)).toBeNull();
  });
});
