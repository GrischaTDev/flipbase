import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EbaySaleActivityStore } from './ebay-sale-activity.store';
import { EbayOrderImportApiService } from '../../marketplaces/services/ebay-order-import-api.service';
import { EbayAccountApiService } from '../../marketplaces/services/ebay-account-api.service';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { InventoryService } from '../../../core/services/inventory.service';
import { StockService } from '../../../core/services/stock.service';
import { WebhookService } from '../../../core/services/webhook.service';
import { EbaySaleDraftsComponent } from '../components/ebay-sale-drafts/ebay-sale-drafts.component';
const scope = { workspaceId: 'workspace-a', connectionId: 'connection-a' };
const connection = {
  ...scope,
  status: 'connected',
  authorizationVersion: 1,
  environment: 'production',
  username: 'seller',
  lastReadAt: null,
};
const notification = {
  ...scope,
  eventId: 1,
  eventKey: 'ebay-sale:1',
  orderId: 'order-1',
  draftId: null,
  state: 'needs_mapping',
  createdAt: '2026-10-23T12:00:00Z',
  readAt: null,
};
describe('Persönliche eBay-Aktivität', () => {
  let store: EbaySaleActivityStore;
  const workspace = signal({ id: scope.workspaceId });
  const role = signal('owner');
  const permissions = signal<string[]>([]);
  const user = signal({ id: 'user-a' });
  let api: {
    loadDrafts: ReturnType<typeof vi.fn>;
    loadNotifications: ReturnType<typeof vi.fn>;
    loadReservations: ReturnType<typeof vi.fn>;
    updateNotification: ReturnType<typeof vi.fn>;
    resolveReservation: ReturnType<typeof vi.fn>;
  };
  let status: ReturnType<typeof vi.fn>;
  let stockReload: ReturnType<typeof vi.fn>;
  let playSound: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    workspace.set({ id: scope.workspaceId });
    role.set('owner');
    permissions.set([]);
    user.set({ id: 'user-a' });
    status = vi.fn(async () => ({ configured: true, importAvailable: true, connection }));
    stockReload = vi.fn(async () => undefined);
    playSound = vi.fn();
    api = {
      loadDrafts: vi.fn(async () => []),
      loadNotifications: vi.fn(async () => [notification]),
      loadReservations: vi.fn(async () => []),
      updateNotification: vi.fn(async () => undefined),
      resolveReservation: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        EbaySaleActivityStore,
        { provide: EbayOrderImportApiService, useValue: api },
        { provide: EbayAccountApiService, useValue: { loadStatus: status } },
        { provide: AuthService, useValue: { currentUser: user } },
        {
          provide: WorkspaceService,
          useValue: {
            currentWorkspace: workspace,
            currentRole: role,
            permissions,
            canManageMarketplaceAccounts: () => role() === 'owner',
          },
        },
        { provide: WebhookService, useValue: { playNotificationSound: playSound } },
        {
          provide: StockService,
          useValue: { loadedWorkspaceId: signal(scope.workspaceId), loadPositions: stockReload },
        },
        {
          provide: InventoryService,
          useValue: { loadedWorkspaceId: signal(scope.workspaceId), loadInventory: vi.fn() },
        },
      ],
    });
    store = TestBed.inject(EbaySaleActivityStore);
    TestBed.tick();
    await store.reload();
    expect(playSound).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });
  afterEach(() => TestBed.resetTestingModule());
  it('beachtet getrennte Freigaben für eBay und Warenwirtschaft beim Kontowechsel', async () => {
    role.set('member');
    permissions.set(['vinted']);
    TestBed.tick();
    await store.reload();
    expect(status).not.toHaveBeenCalled();
    expect(api.loadReservations).not.toHaveBeenCalled();
    expect(store.connection()).toBeNull();
    permissions.set(['inventory', 'ebay']);
    TestBed.tick();
    await store.reload();
    expect(api.loadReservations).toHaveBeenCalledWith(scope.workspaceId);
    expect(status).not.toHaveBeenCalled();
    expect(api.loadDrafts).not.toHaveBeenCalled();
    api.loadReservations.mockClear();
    permissions.set(['ebay']);
    TestBed.tick();
    await store.reload();
    expect(status).not.toHaveBeenCalled();
    expect(api.loadReservations).not.toHaveBeenCalled();
    expect(store.reservations()).toEqual([]);
  });
  const held = ['first', 'second'].map((draftId, index) => ({
    id: index + 1,
    draftId,
    inventoryItemId: 'item',
    stockLotId: null,
    quantity: 1,
    createdAt: '2026-10-23T12:00:00Z',
  }));
  it('meldet neue Verkäufe und Quellenprobleme einmal pro Batch ohne gelesene oder ältere Historie', async () => {
    api.loadNotifications.mockResolvedValue([
      notification,
      { ...notification, eventId: 2, eventKey: 'ebay-sale:2', createdAt: '2026-10-23T12:01:00Z' },
      {
        ...notification,
        eventId: 3,
        eventKey: 'ebay-sale:3',
        createdAt: '2026-10-23T12:01:00Z',
        sourceIssues: ['canceled'],
      },
      {
        ...notification,
        eventId: 4,
        eventKey: 'ebay-sale:4',
        createdAt: '2026-10-23T12:01:00Z',
        readAt: '2026-10-23T12:02:00Z',
      },
      { ...notification, eventId: 5, eventKey: 'ebay-sale:5', createdAt: '2026-10-22T12:00:00Z' },
    ]);
    await store.reload();
    expect(playSound).toHaveBeenCalledExactlyOnceWith(['sale', 'alert']);
    await store.reload();
    expect(playSound).toHaveBeenCalledOnce();
  });
  it('nimmt nach geänderter Kontofreigabe einen stummen Bestand auf und meldet erst spätere Zugänge', async () => {
    status.mockResolvedValue({
      configured: true,
      importAvailable: true,
      connection: { ...connection, authorizationVersion: 2 },
    });
    const baseline = {
      ...notification,
      eventId: 2,
      eventKey: 'ebay-sale:2',
      createdAt: '2026-10-23T12:01:00Z',
    };
    api.loadNotifications.mockResolvedValue([baseline]);
    await store.reload();
    expect(playSound).not.toHaveBeenCalled();
    api.loadNotifications.mockResolvedValue([
      baseline,
      { ...notification, eventId: 3, eventKey: 'ebay-sale:3', createdAt: '2026-10-23T12:02:00Z' },
    ]);
    await store.reload();
    expect(playSound).toHaveBeenCalledExactlyOnceWith(['sale']);
  });
  it.each(['booked', 'linked_existing'])(
    'zeigt konkrete spätere Erstattung für %s in der Glocke',
    async (state) => {
      api.loadNotifications.mockResolvedValue([
        {
          ...scope,
          eventId: 1,
          eventKey: 'ebay-sale:1',
          orderId: 'order-1',
          draftId: null,
          state,
          sourceIssues: ['refund_or_unknown'],
          createdAt: '2026-10-23T12:00:00Z',
          readAt: null,
        },
      ]);
      await store.reload();
      expect(store.notifications()[0].message).toContain('Erstattung');
      expect(store.notifications()[0].type).toBe('alert');
      expect(store.notifications()[0].link).toContain('/sales/ebay/connection-a/order-1');
      expect(store.notifications()).toHaveLength(1);
      expect(playSound).not.toHaveBeenCalled();
    },
  );
  it('schließt interne Freigaben trotz dauerhaft verweigertem Privatstatus ab und erlaubt die nächste Klärung', async () => {
    status.mockRejectedValue(new Error('Privater Zugriff verweigert'));
    api.loadReservations.mockResolvedValue(held);
    await store.reload();
    api.loadReservations.mockResolvedValue([held[1]]);
    const component = TestBed.runInInjectionContext(() => new EbaySaleDraftsComponent());
    component.openResolution('first');
    component.resolution.setValue({ reason: 'Bestand geprüft', confirmed: true });
    await component.resolve();
    expect(component.selectedReservation()).toBeNull();
    expect(store.resolving()).toBe(false);
    expect(store.reservations().map((row) => row.draftId)).toEqual(['second']);
    expect(store.error()).toContain('Interne Reservierungen bleiben klärbar');
    api.loadReservations.mockResolvedValue([]);
    expect(await store.resolveReservation('second', 'Zweiten Bestand geprüft')).toBe(true);
    expect(store.resolving()).toBe(false);
    expect(store.reservations()).toEqual([]);
  });
  it('beendet die interne Freigabe nach einem konkurrierenden Poll mit geänderter Kontofassung', async () => {
    api.loadReservations.mockResolvedValue(held);
    await store.reload();
    let finish!: () => void;
    api.resolveReservation.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const resolution = store.resolveReservation('first', 'Bestand geprüft');
    expect(store.resolving()).toBe(true);
    status.mockResolvedValue({
      configured: true,
      importAvailable: true,
      connection: { ...connection, connectionId: 'connection-b', authorizationVersion: 2 },
    });
    await store.reload();
    api.loadReservations.mockResolvedValue([held[1]]);
    finish();
    expect(await resolution).toBe(true);
    expect(store.resolving()).toBe(false);
    expect(await store.resolveReservation('second', 'Zweiten Bestand geprüft')).toBe(true);
    expect(store.resolving()).toBe(false);
  });
  it('meldet die bestätigte Freigabe auch bei fehlgeschlagenem anschließendem Bestandsabruf als gespeichert', async () => {
    api.loadReservations.mockResolvedValue(held);
    await store.reload();
    stockReload.mockRejectedValueOnce(new Error('Bestandsabruf fehlgeschlagen'));
    expect(await store.resolveReservation('first', 'Bestand geprüft')).toBe(true);
    expect(store.resolving()).toBe(false);
    expect(store.error()).toBe('Bestandsabruf fehlgeschlagen');
    expect(store.reservations().map((row) => row.draftId)).toEqual(['second']);
  });
  it.each(['workspace', 'user'] as const)(
    'lässt beim %s-Wechsel nur die neue interne Freigabe ihre Ladeflagge beenden',
    async (changed) => {
      api.loadReservations.mockResolvedValue(held);
      await store.reload();
      let finishOld!: () => void;
      let finishNew!: () => void;
      api.resolveReservation
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              finishOld = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              finishNew = resolve;
            }),
        );
      const old = store.resolveReservation('first', 'Alter Kontext');
      if (changed === 'workspace') workspace.set({ id: 'workspace-b' });
      else user.set({ id: 'user-b' });
      TestBed.tick();
      await store.reload();
      const next = store.resolveReservation('second', 'Neuer Kontext');
      finishOld();
      expect(await old).toBe(false);
      expect(store.resolving()).toBe(true);
      api.loadReservations.mockResolvedValue([]);
      finishNew();
      expect(await next).toBe(true);
      expect(store.resolving()).toBe(false);
    },
  );
  it('zeigt persönliche stabile Meldungen mit richtigem Prüfziel und aktualisiert geänderte Reservierungen', async () => {
    api.loadReservations.mockResolvedValue([
      {
        id: 1,
        draftId: 'draft',
        stockLotId: 'lot',
        inventoryItemId: null,
        quantity: 1,
        createdAt: '2026-10-23T12:00:00Z',
      },
    ]);
    await store.reload();
    expect(store.notifications()[0]).toMatchObject({
      id: 'ebay-sale:1',
      read: false,
      link: '/sales/ebay/connection-a/order-1',
    });
    expect(stockReload).toHaveBeenCalledWith(scope.workspaceId);
  });
  it('sendet nach einem Workspacewechsel während der Statusprüfung keine Lesemutation', async () => {
    await store.reload();
    let finish!: (value: unknown) => void;
    status.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const mutation = store.markAsRead('ebay-sale:1');
    workspace.set({ id: 'workspace-b' });
    finish({ configured: true, importAvailable: true, connection });
    await mutation;
    expect(api.updateNotification).not.toHaveBeenCalled();
    expect(store.notifications()).toEqual([]);
  });
  it('erhält interne Reservierungen auch ohne persönliche Kontofreigabe', async () => {
    status.mockRejectedValueOnce(new Error('Privater Zugriff verweigert'));
    api.loadReservations.mockResolvedValueOnce([
      {
        id: 2,
        draftId: 'internal',
        inventoryItemId: 'item',
        stockLotId: null,
        quantity: 1,
        createdAt: '2026-10-23T12:00:00Z',
      },
    ]);
    await store.reload();
    expect(store.reservations()).toHaveLength(1);
    expect(store.notifications()).toEqual([]);
    expect(api.loadDrafts).not.toHaveBeenCalled();
  });
  it('bestätigt Lesen, Ungelesen, Alle lesen und Löschen nur im persönlichen Strom', async () => {
    await store.reload();
    await store.markAsRead('ebay-sale:1');
    expect(store.notifications()[0].read).toBe(true);
    await store.markAsUnread('ebay-sale:1');
    expect(store.notifications()[0].read).toBe(false);
    await store.markAllAsRead();
    expect(store.unreadCount()).toBe(0);
    await store.clearNotifications();
    expect(store.notifications()).toEqual([]);
    expect(api.updateNotification.mock.calls.map((call) => call[2])).toEqual([
      'read',
      'unread',
      'read',
      'dismiss',
    ]);
    expect(playSound).not.toHaveBeenCalled();
  });
  it('überschreibt einen bestätigten Lesestatus nicht durch einen älteren laufenden Abruf', async () => {
    await store.reload();
    let finish!: (value: unknown[]) => void;
    api.loadNotifications.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const refreshing = store.reload();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await store.markAsRead('ebay-sale:1');
    finish([
      {
        ...scope,
        eventId: 1,
        eventKey: 'ebay-sale:1',
        orderId: 'order-1',
        draftId: null,
        state: 'needs_mapping',
        createdAt: '2026-10-23T12:00:00Z',
        readAt: null,
      },
    ]);
    await refreshing;
    expect(store.notifications()[0].read).toBe(true);
    expect(playSound).not.toHaveBeenCalled();
  });
  it('bestätigt eine alte Autorisierungsfassung nicht für Lesemutationen', async () => {
    await store.reload();
    status.mockResolvedValueOnce({
      configured: true,
      importAvailable: true,
      connection: { ...connection, authorizationVersion: 2 },
    });
    await store.markAsRead('ebay-sale:1');
    expect(api.updateNotification).not.toHaveBeenCalled();
    expect(store.notifications()).toEqual([]);
  });
});
