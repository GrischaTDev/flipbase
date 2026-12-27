import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { MarketplaceSettingsService } from '../../../core/services/marketplace-settings.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { VintedShippingService } from '../../fulfillment/vinted-shipping.service';
import { EbayAccountApiService } from '../../marketplaces/ebay/services/ebay-account-api.service';
import { MarketplaceApiService } from '../../marketplaces/shared/services/marketplace-api.service';
import { MarketplaceOverviewService } from '../../marketplaces/overview/services/marketplace-overview.service';
import { VintedListingDraftService } from '../../marketplaces/vinted/listings/services/vinted-listing-draft.service';
import { VintedWorkspaceCacheService } from '../../marketplaces/vinted/services/vinted-workspace-cache.service';
import { SaleDraftService } from '../../sales/services/sale-draft.service';
import { DashboardFocusStore } from './dashboard-focus.store';
import { DashboardViewState } from './dashboard-view-state';

afterEach(() => TestBed.resetTestingModule());

describe('DashboardFocusStore', () => {
  it('bewahrt bestätigte Fokuswerte bis zur Aktualisierung und verwirft verspätete Antworten bei Rechtewechsel', async () => {
    const access = signal<{ workspaceId: string; scope: { userId: string }; role: string } | null>({
      workspaceId: 'workspace-1',
      scope: { userId: 'dashboard-test' },
      role: 'owner',
    });
    const account = { workspaceId: 'workspace-1', connectionId: 'seller', status: 'connected' };
    const accounts = vi.fn(async () => [account]);
    const readVintedList = vi
      .fn()
      .mockResolvedValue({ filterCounts: { unread: 2, negotiating: 1 } });
    const shipments = vi.fn().mockResolvedValue({ items: [] });
    const revision = signal(0);
    const connections = vi
      .fn()
      .mockReturnValue({ canManage: true, connections: [{ ...account, marketplace: 'vinted' }] });
    TestBed.overrideProvider(AuthService, {
      useValue: { currentUser: signal({ id: 'dashboard-test' }) },
    });
    TestBed.overrideProvider(WorkspaceService, {
      useValue: { currentWorkspace: signal({ id: 'workspace-1' }), readContext: access },
    });
    TestBed.overrideProvider(MarketplaceSettingsService, {
      useValue: {
        ready: signal(true),
        isMarketplaceEnabled: (platform: string) => platform === 'vinted',
      },
    });
    TestBed.overrideProvider(MarketplaceOverviewService, { useValue: { loadAccounts: accounts } });
    TestBed.overrideProvider(MarketplaceApiService, { useValue: { readVintedList } });
    TestBed.overrideProvider(VintedWorkspaceCacheService, {
      useValue: { connectionRevision: revision, getConnections: connections },
    });
    TestBed.overrideProvider(VintedShippingService, { useValue: { list: shipments } });
    const events = new Subject<NavigationEnd>();
    TestBed.overrideProvider(Router, { useValue: { events } });
    TestBed.overrideProvider(SaleDraftService, {
      useValue: { load: vi.fn(), loadError: signal(null) },
    });
    TestBed.overrideProvider(EbayAccountApiService, { useValue: { connectionKey: signal(null) } });
    TestBed.overrideProvider(VintedListingDraftService, {
      useValue: { list: async () => ({ items: [], nextCursor: null }) },
    });
    const store = TestBed.inject(DashboardFocusStore);
    const view = TestBed.inject(DashboardViewState);
    view.metric.set('sales');
    const today = new Date();
    store.refresh(today);
    await vi.waitFor(() => {
      TestBed.tick();
      expect(store.conversations.value()?.unread).toBe(2);
      expect(store.vintedParcels.value()).toEqual([]);
    });
    expect(accounts).toHaveBeenCalledWith('workspace-1', 'vinted', false);
    let finish!: (response: { filterCounts: { unread: number } }) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    readVintedList.mockReturnValueOnce(pending);
    revision.set(1);
    events.next(new NavigationEnd(1, '/catalog', '/catalog'));
    store.refresh(today);
    TestBed.tick();
    expect(accounts).toHaveBeenCalledOnce();
    expect(shipments).toHaveBeenCalledOnce();
    expect(readVintedList).toHaveBeenCalledOnce();
    events.next(
      new NavigationEnd(2, '/marketplaces/vinted/messages', '/marketplaces/vinted/messages'),
    );
    store.refresh(today);
    TestBed.tick();
    events.next(
      new NavigationEnd(3, '/marketplaces/vinted/messages', '/marketplaces/vinted/messages'),
    );
    store.refresh(today);
    TestBed.tick();
    expect(readVintedList).toHaveBeenCalledTimes(2);
    expect(store.conversations.value()?.unread).toBe(2);
    expect(store.vintedParcels.value()).toEqual([]);
    expect(store.draftCount.value()?.count).toBe(0);
    expect(view.metric()).toBe('sales');
    connections.mockReturnValue(null);
    revision.set(2);
    expect(store.conversations.hasValue()).toBe(false);
    access.set({ ...access()!, role: 'member' });
    expect(view.metric()).toBe('revenue');
    expect(store.workspaceId()).toBeUndefined();
    finish({ filterCounts: { unread: 99 } });
    await pending;
    TestBed.tick();
    expect(store.vintedParcels.hasValue()).toBe(false);
    expect(store.conversations.hasValue()).toBe(false);
    expect(store.platforms().flatMap((g) => g.accounts)).toEqual([]);
  });
});
