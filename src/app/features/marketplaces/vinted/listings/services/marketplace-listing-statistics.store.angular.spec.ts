import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { VintedAccountViewService } from '../../accounts/services/vinted-account-view.service';
import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { MarketplaceListingStatisticsStore } from './marketplace-listing-statistics.store';
import { parseMarketplaceSnapshot } from '../../../shared/models/marketplace-response';
import type { VintedListingStatistics } from '../models/vinted-listing-statistics';
const scope = { workspaceId: 'workspace-a', connectionId: 'account-a' };
const secondScope = { ...scope, connectionId: 'account-b' };
const allAccounts = signal(false);
const workspace = signal({ id: scope.workspaceId });
const combinedItems = signal<readonly MarketplaceEntry[]>([]);
const empty = { items: [], total: 0, nextCursor: null };
function snapshot(time = '2026-10-02T12:30:00Z') {
  return parseMarketplaceSnapshot(
    {
      ...scope,
      profile: null,
      publications: {
        ...empty,
        items: [
          {
            ...scope,
            id: 'listing-a',
            title: 'Artikel',
            metrics: { views: 22, favorites: 5, observedAt: time },
          },
        ],
        total: 1,
      },
      conversations: empty,
      sales: empty,
      activity: empty,
    },
    scope,
  );
}
const account = {
  canManage: signal(true),
  selectedConnection: signal(scope),
  snapshot: signal(snapshot()),
  connections: signal([scope, secondScope]),
};
let read: ReturnType<typeof vi.fn>;
let store: MarketplaceListingStatisticsStore;
const data = (periodMinutes = 1440, views: number | null = 2): VintedListingStatistics => ({
  ...scope,
  periodMinutes: periodMinutes as VintedListingStatistics['periodMinutes'],
  items: [
    {
      entryId: 'listing-a',
      observedAt: '2026-10-02T12:30:00Z',
      baselineAt: views === null ? null : '2026-10-02T12:25:00Z',
      views,
      favorites: views === null ? null : 1,
    },
  ],
});
async function settle() {
  TestBed.tick();
  for (let i = 0; i < 8; i++) await Promise.resolve();
}
beforeEach(() => {
  localStorage.clear();
  allAccounts.set(false);
  combinedItems.set([]);
  workspace.set({ id: scope.workspaceId });
  account.canManage.set(true);
  account.selectedConnection.set(scope);
  account.snapshot.set(snapshot());
  read = vi.fn().mockResolvedValue(data());
  TestBed.configureTestingModule({
    providers: [
      MarketplaceListingStatisticsStore,
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: VintedAccountViewService, useValue: { showAllAccounts: allAccounts } },
      { provide: MarketplaceAccountStore, useValue: account },
      { provide: MarketplaceApiService, useValue: { readListingStatistics: read } },
    ],
  });
  store = TestBed.inject(MarketplaceListingStatisticsStore);
  store.connect(() => (allAccounts() ? combinedItems() : account.snapshot().publications.items));
});
afterEach(() => TestBed.resetTestingModule());
it('zeigt gespeicherte Änderungen auch beim ersten Öffnen und entfernt sie bei einem Abruf ohne Zuwachs', async () => {
  await settle();
  expect(store.change(account.snapshot().publications.items[0])?.views).toBe(2);
  const next = {
    ...data(),
    items: [{ ...data().items[0], observedAt: '2026-10-02T12:35:00Z', views: 0, favorites: 0 }],
  };
  read.mockResolvedValue(next);
  account.snapshot.set(snapshot('2026-10-02T12:35:00Z'));
  expect(store.change(account.snapshot().publications.items[0])).toBeNull();
  await settle();
  expect(store.change(account.snapshot().publications.items[0])).toBeNull();
});
it('verwirft die verspätete Antwort eines früher gewählten Zeitraums', async () => {
  let resolve!: (data: VintedListingStatistics) => void;
  read.mockReturnValueOnce(
    new Promise<VintedListingStatistics>((done) => {
      resolve = done;
    }),
  );
  await settle();
  store.selectPeriod(60);
  read.mockResolvedValue(data(60, 9));
  await settle();
  resolve(data(1440, 2));
  await settle();
  expect(store.change(account.snapshot().publications.items[0])?.views).toBe(9);
});
it('verbirgt private Vergleiche sofort bei einem Kontowechsel oder Rechteentzug', async () => {
  await settle();
  account.selectedConnection.set({ ...scope, connectionId: 'account-b' });
  expect(store.change(account.snapshot().publications.items[0])).toBeNull();
  account.selectedConnection.set(scope);
  account.canManage.set(false);
  expect(store.change(account.snapshot().publications.items[0])).toBeNull();
});
it('meldet fehlende Historie statt einen Zuwachs zu erfinden', async () => {
  read.mockResolvedValue(data(1440, null));
  await settle();
  expect(store.change(account.snapshot().publications.items[0])).toBeNull();
});
it('zeigt beim letzten Abruf keine alte Pluszahl eines inzwischen ausgelassenen Inserats', async () => {
  store.selectPeriod(5);
  read.mockResolvedValue({
    ...data(5),
    items: [
      ...data(5).items,
      {
        ...data(5).items[0],
        entryId: 'listing-b',
        observedAt: '2026-10-02T12:35:00Z',
        views: 0,
        favorites: 0,
      },
    ],
  });
  await settle();
  expect(store.change(account.snapshot().publications.items[0])).toBeNull();
  store.selectPeriod(60);
  read.mockResolvedValue(data(60, 9));
  await settle();
  expect(store.change(account.snapshot().publications.items[0])?.views).toBe(9);
});

it('verwendet Tag als Vorgabe und speichert die Auswahl je Nutzer und Arbeitsbereich', () => {
  expect(store.period()).toBe(1440);
  store.selectPeriod(10080);
  expect(store.period()).toBe(10080);
  workspace.set({ id: 'workspace-b' });
  expect(store.period()).toBe(1440);
  store.selectPeriod(60);
  workspace.set({ id: scope.workspaceId });
  expect(store.period()).toBe(10080);
});

it('behält beim Wechsel zu Alle Konten die Änderungen des ersten Kontos und lädt das zweite separat', async () => {
  const first = account.snapshot().publications.items[0];
  const second = {
    ...first,
    ...secondScope,
    metrics: { ...first.metrics, observedAt: '2026-10-02T12:40:00Z' },
  };
  const last = data(5, 2);
  read.mockImplementation((selected: typeof scope) =>
    Promise.resolve(
      selected.connectionId === secondScope.connectionId
        ? {
            ...last,
            ...secondScope,
            items: [{ ...last.items[0], observedAt: second.metrics.observedAt, views: 6 }],
          }
        : last,
    ),
  );
  store.selectPeriod(5);
  await settle();
  expect(store.change(first)?.views).toBe(2);

  combinedItems.set([first, second]);
  allAccounts.set(true);
  await settle();
  expect(store.change(first)?.views).toBe(2);
  expect(store.change(second)?.views).toBe(6);
  expect(read.mock.calls).toEqual([
    [scope, 5],
    [secondScope, 5],
  ]);
});

it('behält das Ergebnis des anderen Kontos bei einem fehlgeschlagenen Abruf', async () => {
  const first = account.snapshot().publications.items[0];
  const second = { ...first, ...secondScope };
  read.mockImplementation((selected: typeof scope) =>
    selected.connectionId === secondScope.connectionId
      ? Promise.reject(new Error('Netzwerkfehler'))
      : Promise.resolve(data()),
  );
  combinedItems.set([first, second]);
  allAccounts.set(true);
  await settle();
  expect(store.change(first)?.views).toBe(2);
  expect(store.change(second)).toBeNull();
  expect(store.error()).toContain('nicht vollständig');
});
it('zeigt beim erneuten Öffnen sofort die letzten Änderungen, bis der neue Stand da ist', async () => {
  await settle();
  const listing = account.snapshot().publications.items[0];
  account.snapshot.set(snapshot('2026-10-02T12:35:00Z'));
  let finish!: (data: VintedListingStatistics) => void;
  read.mockReturnValue(new Promise<VintedListingStatistics>((done) => (finish = done)));
  const reopened = TestBed.runInInjectionContext(() => new MarketplaceListingStatisticsStore());
  reopened.connect(() => account.snapshot().publications.items);
  await settle();
  expect(reopened.change(listing)?.views).toBe(2);
  finish({
    ...data(),
    items: [{ ...data().items[0], observedAt: '2026-10-02T12:35:00Z', views: 0, favorites: 0 }],
  });
  await settle();
  expect(reopened.change(account.snapshot().publications.items[0])).toBeNull();
});
