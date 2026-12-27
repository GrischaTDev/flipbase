import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { MarketplaceSettingsService } from '../../core/services/marketplace-settings.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type {
  MarketplaceOverviewAccount,
  MarketplaceOverviewPage,
} from './overview/models/marketplace-overview.models';
import { preloadMarketplaceOverview } from './preload-marketplace-listing-pages';
import { MarketplaceOverviewService } from './overview/services/marketplace-overview.service';
import { MarketplaceOverviewStore } from './overview/services/marketplace-overview.store';

const account: MarketplaceOverviewAccount = {
  platform: 'vinted',
  workspaceId: 'ws-a',
  connectionId: 'account-a',
  displayName: 'Vinted A',
  status: 'connected',
  activeCount: null,
  listingCount: null,
  observedAt: null,
  completeness: 'unknown',
  supportsSearch: true,
  supportsStatus: true,
  canEdit: false,
  error: null,
};
const page: MarketplaceOverviewPage = {
  items: [],
  total: 0,
  nextCursor: null,
  completeness: 'complete',
};

describe('Vorbereitung der Marktplatzübersicht', () => {
  const access = signal({ workspaceId: 'ws-a' });
  const api = { loadAccounts: vi.fn(), loadListings: vi.fn() };
  const enabled = ['vinted', 'kleinanzeigen'] as const;

  const prepare = () => {
    const started = access();
    return preloadMarketplaceOverview(TestBed.inject(Injector), {
      withImages: false,
      isCurrent: () => access() === started,
      params: {},
    });
  };
  /** Jede geöffnete Übersicht erhält ihren eigenen Zustand. */
  const openPage = () =>
    Injector.create({
      providers: [{ provide: MarketplaceOverviewStore }],
      parent: TestBed.inject(Injector),
    }).get(MarketplaceOverviewStore);

  beforeEach(() => {
    access.set({ workspaceId: 'ws-a' });
    api.loadAccounts
      .mockReset()
      .mockImplementation(async (_workspaceId: string, platform: string) =>
        platform === 'vinted' ? [account, { ...account, connectionId: 'b', status: 'paused' }] : [],
      );
    api.loadListings.mockReset().mockResolvedValue(page);
    TestBed.configureTestingModule({
      providers: [
        { provide: MarketplaceOverviewService, useValue: api },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'ws-a' }), readContext: access },
        },
        {
          provide: MarketplaceSettingsService,
          useValue: {
            ready: signal(true),
            error: signal(null),
            settings: signal({ vinted: true, ebay: false, kleinanzeigen: true }),
          },
        },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt Konten und Inserate beim ersten Zeichnen ohne zweite Abfrage', async () => {
    await prepare();
    const store = openPage();
    void store.load('ws-a', enabled);
    expect(store.platforms().map(({ loading }) => loading)).toEqual([false, false]);
    void store.expand(account, true);

    expect(store.section(account)?.page).toBe(page);
    expect(store.section(account)?.loading).toBe(false);
    expect(api.loadAccounts).toHaveBeenCalledTimes(2);
    expect(api.loadListings).toHaveBeenCalledOnce();
  });

  it('bereitet die übrigen Marktplätze auch nach einem Teilfehler vor', async () => {
    api.loadAccounts.mockImplementation(async (_workspaceId: string, platform: string) => {
      if (platform === 'kleinanzeigen') throw new Error('nicht erreichbar');
      return [account];
    });
    await expect(prepare()).resolves.toBeUndefined();
    const store = openPage();
    void store.load('ws-a', enabled);

    expect(store.platforms()[0]).toMatchObject({ loading: false, accounts: [account] });
  });

  it('zeigt beim nächsten Öffnen den letzten Stand und erneuert ihn dahinter', async () => {
    const first = openPage();
    await first.load('ws-a', ['vinted']);
    await first.expand(account, true);
    const newer = { ...page, total: 5 };
    api.loadListings.mockResolvedValue(newer);

    const second = openPage();
    const loading = second.load('ws-a', ['vinted']);
    const expanding = second.expand(account, true);
    expect(second.platforms()[0].loading).toBe(false);
    expect(second.section(account)?.page).toBe(page);
    await Promise.all([loading, expanding]);

    expect(second.section(account)?.page).toBe(newer);
    expect(api.loadListings).toHaveBeenCalledTimes(2);
  });

  it('verwirft bekannte Inserate nach Rechtewechsel und entzogenem Zugriff', async () => {
    const first = openPage();
    await first.load('ws-a', ['vinted']);
    await first.expand(account, true);
    access.set({ workspaceId: 'ws-a' });
    const changed = openPage();
    const loading = changed.load('ws-a', ['vinted']);
    expect(changed.platforms()[0]).toMatchObject({ loading: true, accounts: [] });
    await loading;
    await changed.expand(account, true);

    api.loadAccounts.mockRejectedValue({ code: 'forbidden' });
    await openPage().load('ws-a', ['vinted']);
    const afterwards = openPage();
    void afterwards.load('ws-a', ['vinted']);
    expect(afterwards.platforms()[0].accounts).toEqual([]);
  });
});
