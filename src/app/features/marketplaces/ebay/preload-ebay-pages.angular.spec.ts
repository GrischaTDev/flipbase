import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, convertToParamMap } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EbayConnection } from '../../../../../supabase/functions/_shared/ebay-contracts';
import type { EbayConversation } from '../../../../../supabase/functions/_shared/ebay-message-contracts';
import { AuthService } from '../../../core/services/auth.service';
import { CatalogService } from '../../../core/services/catalog.service';
import { InventoryService } from '../../../core/services/inventory.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { preloadEbayPage, type EbayPageId } from './preload-ebay-pages';
import {
  EbayAccountApiService,
  EbayAccountRequestError,
} from './services/ebay-account-api.service';
import { EbayAccountStore } from './services/ebay-account.store';
import { EbayInboxStore } from './services/ebay-inbox.store';
import { EbayOrderImportApiService } from './services/ebay-order-import-api.service';

const connection: EbayConnection = {
  workspaceId: 'workspace-a',
  connectionId: 'connection-a',
  environment: 'production',
  status: 'connected',
  username: 'seller-a',
  lastReadAt: null,
  authorizationVersion: 1,
};
const conversation: EbayConversation = {
  id: 'c1',
  type: 'FROM_MEMBERS',
  title: 'Wollschal',
  unreadCount: 1,
  listingId: '123',
  latestMessage: null,
};
const status = {
  configured: true,
  connection,
  importAvailable: true,
  listingManagementAvailable: true,
  messagingAvailable: true,
};

describe('Vorbereitung der eBay-Seiten', () => {
  const access = signal({ workspaceId: 'workspace-a' });
  const query = { filter: '' };
  const inventory = { loadedWorkspaceId: signal<string | null>(null), loadInventory: vi.fn() };
  const catalog = { loadedWorkspaceId: signal<string | null>(null), loadProducts: vi.fn() };
  let api: Record<
    | 'loadStatus'
    | 'loadListings'
    | 'loadOrders'
    | 'loadOrderStatus'
    | 'loadTraffic'
    | 'loadInbox'
    | 'loadConversation'
    | 'markConversationRead',
    ReturnType<typeof vi.fn>
  >;
  let mappings: ReturnType<typeof vi.fn>;

  const prepare = (page: EbayPageId) => {
    const started = access();
    return preloadEbayPage(page, TestBed.inject(Injector), {
      withImages: false,
      isCurrent: () => access() === started,
      params: {},
    });
  };

  beforeEach(() => {
    access.set({ workspaceId: 'workspace-a' });
    query.filter = '';
    inventory.loadInventory.mockReset().mockResolvedValue(undefined);
    catalog.loadProducts.mockReset().mockResolvedValue(undefined);
    mappings = vi.fn(async () => []);
    api = {
      loadStatus: vi.fn(async () => status),
      loadListings: vi.fn(async () => ({
        ...connection,
        items: [{ id: '123', title: 'Artikel' }],
        total: 1,
        nextPage: null,
      })),
      loadOrders: vi.fn(async () => ({
        ...connection,
        items: [{ id: 'order-a', items: [] }],
        total: 1,
        nextPage: null,
      })),
      loadOrderStatus: vi.fn(async () => ({ status: 'unrecorded', saleId: null })),
      loadTraffic: vi.fn(async () => ({
        ...connection,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        lastUpdatedDate: null,
        items: [{ listingId: '123', views: 7 }],
      })),
      loadInbox: vi.fn(async () => ({
        ...connection,
        conversations: [conversation],
        total: 1,
        nextOffset: null,
      })),
      loadConversation: vi.fn(async () => ({ messages: [], nextOffset: null })),
      markConversationRead: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: EbayAccountApiService, useValue: api },
        { provide: EbayOrderImportApiService, useValue: { loadMappings: mappings } },
        { provide: InventoryService, useValue: inventory },
        { provide: CatalogService, useValue: catalog },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'workspace-a' }), readContext: access },
        },
        {
          provide: Router,
          useValue: {
            currentNavigation: () => ({ finalUrl: { queryParamMap: convertToParamMap(query) } }),
          },
        },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('zeigt Inserate und Aufrufe beim ersten Zeichnen ohne zweite Abfrage', async () => {
    await prepare('listings');
    const store = TestBed.inject(EbayAccountStore);
    void store.initialize('workspace-a', true, 'listings');

    expect(store.checkingStatus()).toBe(false);
    expect(store.isReading()).toBe(false);
    expect(store.trafficLoading()).toBe(false);
    expect(store.listings()).toHaveLength(1);
    expect(store.traffic()['123']?.views).toBe(7);
    for (const read of [api.loadStatus, api.loadListings, api.loadTraffic])
      expect(read).toHaveBeenCalledOnce();
  });

  it('zeigt Bestellungen samt Buchungsstatus und lädt ohne Zuordnung keinen Bestand', async () => {
    await prepare('orders');
    const store = TestBed.inject(EbayAccountStore);
    void store.initialize('workspace-a', true, 'orders');

    expect(store.orders()).toHaveLength(1);
    expect(store.orderBookings()['order-a']?.status).toBe('unrecorded');
    expect(api.loadOrderStatus).toHaveBeenCalledOnce();
    expect(inventory.loadInventory).not.toHaveBeenCalled();
    expect(catalog.loadProducts).not.toHaveBeenCalled();
  });

  it('bereitet die Inserate auch vor, wenn Zuordnungen und Aufrufe scheitern', async () => {
    mappings.mockRejectedValue(new Error('nicht erreichbar'));
    api.loadTraffic.mockRejectedValueOnce(new Error('nicht erreichbar'));
    await expect(prepare('listings')).resolves.toBeUndefined();
    const store = TestBed.inject(EbayAccountStore);
    void store.initialize('workspace-a', true, 'listings');

    expect(store.listings()).toHaveLength(1);
  });

  it('gibt nach einem Rechtewechsel keinen vorbereiteten Stand heraus', async () => {
    await prepare('listings');
    access.set({ workspaceId: 'workspace-a' });
    const store = TestBed.inject(EbayAccountStore);
    const opening = store.initialize('workspace-a', true, 'listings');

    expect(store.checkingStatus()).toBe(true);
    expect(store.listings()).toEqual([]);
    await opening;
    expect(api.loadStatus).toHaveBeenCalledTimes(2);
  });

  it('lässt einen bestätigten Kontostatus beim erneuten Öffnen stehen', async () => {
    api.loadStatus.mockResolvedValue({ configured: true, connection: null });
    const store = TestBed.inject(EbayAccountStore);
    await store.initialize('workspace-a', false, 'listings');
    const reopening = store.initialize('workspace-a', false, 'listings');

    expect(store.isLoading()).toBe(true);
    expect(store.checkingStatus()).toBe(false);
    expect(store.isConfigured()).toBe(true);
    await reopening;
  });

  describe('Postfach', () => {
    it('öffnet mit den vorbereiteten Gesprächen und liest sie nicht doppelt', async () => {
      query.filter = 'unread';
      await prepare('messages');
      const store = TestBed.inject(EbayInboxStore);
      void store.activate('user-a', 'workspace-a', true);

      expect(store.loading()).toBe(false);
      expect(store.conversations()).toEqual([conversation]);
      expect(api.loadInbox).toHaveBeenCalledExactlyOnceWith(connection, 'FROM_MEMBERS', true, 0);
      expect(api.markConversationRead).not.toHaveBeenCalled();
    });

    it('zeigt den letzten Stand sofort und erneuert ihn im Hintergrund', async () => {
      const store = TestBed.inject(EbayInboxStore);
      await store.activate('user-a', 'workspace-a');
      store.clear();
      const newer = { ...conversation, id: 'c2' };
      api.loadInbox.mockResolvedValueOnce({ conversations: [newer], nextOffset: null });
      const reopening = store.activate('user-a', 'workspace-a');

      expect(store.loading()).toBe(false);
      expect(store.conversations()).toEqual([conversation]);
      await reopening;
      expect(store.conversations()).toEqual([newer]);
    });

    it('überschreibt ein inzwischen gelesenes Gespräch nicht mit der älteren Antwort', async () => {
      const store = TestBed.inject(EbayInboxStore);
      await store.activate('user-a', 'workspace-a');
      store.clear();
      let answer: (value: unknown) => void = () => undefined;
      api.loadInbox.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const reopening = store.activate('user-a', 'workspace-a');
      await store.open(conversation);
      await store.markRead();
      answer({ conversations: [conversation], nextOffset: null });
      await reopening;

      expect(store.conversations()[0]?.unreadCount).toBe(0);
    });

    it('verwirft den bekannten Stand nach neuer Freigabe oder entzogenem Zugriff', async () => {
      const store = TestBed.inject(EbayInboxStore);
      await store.activate('user-a', 'workspace-a');
      store.clear();
      api.loadStatus.mockResolvedValue({
        ...status,
        connection: { ...connection, status: 'needs_login' },
      });
      await store.activate('user-a', 'workspace-a');
      expect(store.conversations()).toEqual([]);

      api.loadStatus.mockResolvedValue(status);
      await store.activate('user-a', 'workspace-a');
      store.clear();
      api.loadStatus.mockRejectedValue(new EbayAccountRequestError('forbidden', 'Kein Zugriff'));
      await store.activate('user-a', 'workspace-a');
      expect(store.conversations()).toEqual([]);
      expect(store.connection()).toBeNull();
      expect(store.error()).toBe('Kein Zugriff');
    });

    it('zeigt keine bekannten Gespräche mehr, wenn erst ihr Abruf den Entzug meldet', async () => {
      const store = TestBed.inject(EbayInboxStore);
      await store.activate('user-a', 'workspace-a');
      store.clear();
      api.loadInbox.mockRejectedValue(new EbayAccountRequestError('forbidden', 'Kein Zugriff'));
      await store.activate('user-a', 'workspace-a');

      expect(store.conversations()).toEqual([]);
      expect(store.error()).toBe('Kein Zugriff');
    });
  });
});
