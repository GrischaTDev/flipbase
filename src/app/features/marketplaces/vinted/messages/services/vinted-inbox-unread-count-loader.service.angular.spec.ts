import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { LoggerService } from '../../../../../core/services/logger.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { MarketplaceMessageNotificationStore } from './marketplace-message-notification.store';
import { VintedAccountViewService } from '../../accounts/services/vinted-account-view.service';
import { VintedInboxUnreadCountLoader } from './vinted-inbox-unread-count-loader.service';
import { VintedInboxUnreadCountStore } from './vinted-inbox-unread-count.store';

let connections: ReturnType<typeof signal<{ connectionId: string; lastSyncedAt: string }[]>>;
let showAllAccounts: ReturnType<typeof signal<boolean>>;
let notifications: ReturnType<typeof signal<{ id: string }[]>>;
let readRevision: ReturnType<typeof signal<number>>;
let readVintedList: ReturnType<typeof vi.fn>;

async function settle() {
  TestBed.tick();
  for (let index = 0; index < 8; index++) await Promise.resolve();
  TestBed.tick();
}

beforeEach(() => {
  connections = signal([
    { connectionId: 'account-a', lastSyncedAt: '2026-12-11T10:00:00Z' },
    { connectionId: 'account-b', lastSyncedAt: '2026-12-11T10:00:00Z' },
  ]);
  showAllAccounts = signal(true);
  notifications = signal([{ id: 'marketplace-message:1' }]);
  readRevision = signal(0);
  readVintedList = vi.fn(async () => ({
    items: [],
    total: 0,
    nextCursor: null,
    filterCounts: { unread: 4 },
  }));
  TestBed.configureTestingModule({
    providers: [
      VintedInboxUnreadCountLoader,
      { provide: MarketplaceApiService, useValue: { readVintedList } },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: 'workspace-a' }) },
      },
      { provide: LoggerService, useValue: { warn: vi.fn() } },
      { provide: VintedAccountViewService, useValue: { showAllAccounts } },
      { provide: MarketplaceMessageNotificationStore, useValue: { notifications } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          connections,
          selectedConnection: signal({ connectionId: 'account-b' }),
          conversationReadRevision: readRevision,
          refreshInbox: vi.fn(),
        },
      },
    ],
  });
});

afterEach(() => TestBed.resetTestingModule());

describe('Zahl ungelesener Vinted-Gespräche in der Seitenleiste', () => {
  it('gibt die kontoübergreifende Zahl an die Seitenleiste und setzt sie beim Verlassen zurück', async () => {
    const sidebarCount = TestBed.inject(VintedInboxUnreadCountStore);
    TestBed.inject(VintedInboxUnreadCountLoader);
    await settle();
    expect(readVintedList).toHaveBeenCalledWith({
      workspaceId: 'workspace-a',
      kind: 'conversation',
      filter: 'unread',
      connectionId: undefined,
    });
    expect(sidebarCount.count()).toBe(4);

    TestBed.resetTestingModule();
    expect(sidebarCount.count()).toBe(0);
  });

  it('folgt der Einzelkonto-Auswahl des Postfachs', async () => {
    showAllAccounts.set(false);
    TestBed.inject(VintedInboxUnreadCountLoader);
    await settle();
    expect(readVintedList).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'account-b' }),
    );
  });

  it('lädt nach neuer Nachricht, Abgleich und Gelesen-Vermerk erneut', async () => {
    const store = TestBed.inject(VintedInboxUnreadCountLoader);
    await settle();
    expect(readVintedList).toHaveBeenCalledTimes(1);

    readVintedList.mockResolvedValueOnce({
      items: [],
      total: 0,
      nextCursor: null,
      filterCounts: { unread: 5 },
    });
    notifications.set([{ id: 'marketplace-message:2' }, { id: 'marketplace-message:1' }]);
    await settle();
    expect(store.count()).toBe(5);

    connections.update((items) =>
      items.map((item) => ({ ...item, lastSyncedAt: '2026-12-11T10:05:00Z' })),
    );
    await settle();
    readVintedList.mockResolvedValueOnce({
      items: [],
      total: 0,
      nextCursor: null,
      filterCounts: { unread: 2 },
    });
    readRevision.set(1);
    await settle();
    expect(readVintedList).toHaveBeenCalledTimes(4);
    expect(store.count()).toBe(2);
  });

  it('gleicht nach „Alle gelesen“ auch ohne neue Meldung die Liste und die Zahl ab', async () => {
    const count = TestBed.inject(VintedInboxUnreadCountStore);
    const accounts = TestBed.inject(MarketplaceAccountStore);
    TestBed.inject(VintedInboxUnreadCountLoader);
    await settle();
    expect(count.count()).toBe(4);
    readVintedList.mockResolvedValueOnce({
      items: [],
      total: 0,
      nextCursor: null,
      filterCounts: { unread: 0 },
    });
    count.refresh();
    await settle();
    expect(accounts.refreshInbox).toHaveBeenCalledOnce();
    expect(count.count()).toBe(0);
  });

  it('behält bei einem Lesefehler die letzte bekannte Zahl', async () => {
    const store = TestBed.inject(VintedInboxUnreadCountLoader);
    await settle();
    readVintedList.mockRejectedValueOnce(new Error('offline'));
    readRevision.set(1);
    await settle();
    expect(store.count()).toBe(4);
  });
});
