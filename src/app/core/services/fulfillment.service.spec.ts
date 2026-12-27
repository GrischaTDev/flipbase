import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { FulfillmentService } from './fulfillment.service';
import { ShippingOrder } from '../models/fulfillment.models';
import { SyncStatusService } from './sync-status.service';

describe('Fulfillment & Smart Bundling Engine (Chapter 27)', () => {
  let service: FulfillmentService;

  const testOrders: ShippingOrder[] = [
    {
      id: 'ship-1',
      workspace_id: 'ws-1',
      sale_id: 'sale-1',
      order_number: 'ORD-1001',
      order_date: '2026-09-19T10:00:00.000Z',
      platform: 'ebay',
      item_title: 'Konsole',
      sale_price: 360,
      customer: {
        name: 'Maximilian Weber',
        street: 'Hauptstraße',
        house_number: '42b',
        postal_code: '80331',
        city: 'München',
        country: 'Deutschland',
        email: 'max@example.com',
      },
      carrier: 'dhl',
      package_type: 'DHL Paket bis 2 kg',
      status: 'ready_to_pack',
      created_at: '2026-09-19T10:00:00.000Z',
    },
    {
      id: 'ship-2',
      workspace_id: 'ws-1',
      sale_id: 'sale-2',
      order_number: 'ORD-1002',
      order_date: '2026-09-19T10:00:00.000Z',
      platform: 'ebay',
      item_title: 'Controller',
      sale_price: 55,
      customer: {
        name: 'Maximilian Weber',
        street: 'Hauptstraße',
        house_number: '42b',
        postal_code: '80331',
        city: 'München',
        country: 'Deutschland',
        email: 'max@example.com',
      },
      carrier: 'dhl',
      package_type: 'DHL Warenpost',
      status: 'ready_to_pack',
      created_at: '2026-09-19T10:00:00.000Z',
    },
  ];

  beforeEach(() => {
    const injector = Injector.create({ providers: [] });
    service = runInInjectionContext(injector, () => new FulfillmentService());
    service.orders.set(testOrders);
  });

  it('startet ohne erfundene Carrier-Konten und ohne Absenderadresse', () => {
    expect(service.carrierConfig()).toMatchObject({
      dhlEnabled: false,
      dhlEkp: '',
      hermesEnabled: false,
      hermesClientId: '',
    });
    expect(service.getSenderAddress()).toBeNull();
  });

  it('verwendet ausschließlich die gespeicherte Absenderadresse des Workspaces', () => {
    service.carrierConfig.set({
      ...service.carrierConfig(),
      useCompanyAddress: false,
      senderName: 'Ada Lovelace',
      senderCompany: 'Analytical Engines GmbH',
      senderStreet: 'Testweg',
      senderHouseNumber: '42a',
      senderPostalCode: '10115',
      senderCity: 'Berlin',
      senderCountry: 'Deutschland',
      senderEmail: 'ada@example.com',
      senderPhone: '+49 30 123456',
    } as never);

    expect(service.getSenderAddress()).toEqual({
      name: 'Ada Lovelace',
      company: 'Analytical Engines GmbH',
      street: 'Testweg',
      house_number: '42a',
      postal_code: '10115',
      city: 'Berlin',
      country: 'Deutschland',
      email: 'ada@example.com',
      phone: '+49 30 123456',
    });
  });

  it('leert ausgewählte Versanddaten bei Workspace-Wechsel oder Abmeldung', async () => {
    const order = service.orders()[0];
    service.selectedOrderForLabel.set(order);
    service.selectedOrderForSlip.set(order);
    service.selectedOrderForPurchase.set(order);
    service.selectedBundleCandidate.set(service.bundleCandidates()[0]);

    await service.loadFromSupabase('');

    expect(service.selectedOrderForLabel()).toBeNull();
    expect(service.selectedOrderForSlip()).toBeNull();
    expect(service.selectedOrderForPurchase()).toBeNull();
    expect(service.selectedBundleCandidate()).toBeNull();
  });

  it('should automatically detect bundle candidates for same customer', () => {
    const candidates = service.bundleCandidates();
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    expect(candidates[0].customerName).toBe('Maximilian Weber');
    expect(candidates[0].itemsCount).toBeGreaterThanOrEqual(2);
    expect(candidates[0].potentialSavings).toBeGreaterThanOrEqual(0);
  });

  it('should bundle multiple orders into single combined order', async () => {
    const candidate = service.bundleCandidates()[0];
    const initialOrdersCount = service.orders().length;
    const result = await service.bundleOrders(candidate);
    const bundled = result.data;

    expect(result.error).toBeNull();
    if (!bundled) throw new Error('Das Sammelpaket fehlt.');
    expect(bundled.is_bundled).toBe(true);
    expect(bundled.item_title).toContain('SAMMELPAKET');
    expect(bundled.bundled_item_titles?.length).toBe(candidate.itemsCount);
    expect(service.orders().length).toBe(initialOrdersCount - candidate.itemsCount + 1);
  });

  it('should unbundle a bundled order back to individual shipments', async () => {
    const candidate = service.bundleCandidates()[0];
    const result = await service.bundleOrders(candidate);
    const bundled = result.data;

    if (!bundled) throw new Error('Das Sammelpaket fehlt.');
    const unbundleResult = await service.unbundleOrder(bundled.id);
    expect(unbundleResult.error).toBeNull();
    expect(service.orders().some((o) => o.id === bundled.id)).toBe(false);
  });

  it('erfindet keine Sendungsnummer, wenn kein Zusteller angebunden ist', async () => {
    // Dieser Test stand frueher andersherum: Er verlangte eine Nummer, die mit
    // "00340434" beginnt - dem echten DHL-Format. Damit war die Erfindung
    // festgeschrieben. Es wurde nie eine Marke gekauft, aber die Nummer landete
    // auf dem Etikett und damit beim Kaeufer.
    expect(service.carrierConnected).toBe(false);
    await expect(service.purchaseShippingLabel()).rejects.toThrow();
  });

  it('uebernimmt eine selbst eingetragene Sendungsnummer', async () => {
    // Der ehrliche Weg: Marke beim Zusteller kaufen, echte Nummer eintragen.
    const order = service.orders()[0];

    const result = await service.markAsShipped(order.id, '00340434161094015902', 'dhl');

    expect(result.error).toBeNull();
    const updated = service.orders().find((o) => o.id === order.id);
    expect(updated?.tracking_number).toBe('00340434161094015902');
  });

  it('erfindet beim Versand keine Sendungsnummer', async () => {
    const order = service.orders()[0];

    const result = await service.markAsShipped(order.id, '   ', 'dhl');

    expect(result.data).toBeNull();
    expect(result.error?.message).toContain('Sendungsnummer');
    expect(service.orders().find((o) => o.id === order.id)?.status).toBe('ready_to_pack');
  });

  it('übernimmt den Zustellstatus erst nach bestätigter Datenbankänderung', async () => {
    const order = { ...service.orders()[0], status: 'shipped' as const };
    service.orders.set([order]);
    let confirmDatabase!: (value: { error: null; count: number }) => void;
    const databaseResponse = new Promise<{ error: null; count: number }>((resolve) => {
      confirmDatabase = resolve;
    });
    const workspaceEq = vi.fn(() => databaseResponse);
    const idEq = vi.fn(() => ({ eq: workspaceEq }));
    const update = vi.fn(() => ({ eq: idEq }));
    Object.assign(service, {
      supabase: { client: { from: () => ({ update }) } },
      workspaceService: { currentWorkspace: () => ({ id: order.workspace_id }) },
    });

    const operation = service.markAsDelivered(order.id);

    expect(service.orders()[0].status).toBe('shipped');
    confirmDatabase({ error: null, count: 1 });
    const result = await operation;

    expect(result).toMatchObject({ error: null, reportedBySyncStatus: false });
    expect(service.orders()[0].status).toBe('delivered');
  });

  it('meldet einen Zustell-Nulltreffer zentral und lässt den lokalen Status unverändert', async () => {
    const order = { ...service.orders()[0], status: 'shipped' as const };
    const syncStatus = new SyncStatusService();
    service.orders.set([order]);
    const update = vi.fn(() => ({
      eq: () => ({
        eq: async () => ({ error: null, count: 0 }),
      }),
    }));
    Object.assign(service, {
      supabase: { client: { from: () => ({ update }) } },
      workspaceService: { currentWorkspace: () => ({ id: order.workspace_id }) },
      syncStatus,
    });

    const result = await service.markAsDelivered(order.id);

    expect(result).toMatchObject({ data: null, reportedBySyncStatus: true });
    expect(service.orders()[0].status).toBe('shipped');
    expect(syncStatus.failures()[0].operation).toBe('Markieren der Sendung als zugestellt');
  });

  it('übernimmt beim Bündeln ausschließlich die von der RPC zurückgegebene UUID', async () => {
    const candidate = service.bundleCandidates()[0];
    const realId = '7f7d9ca8-f1e6-4c4f-b5d6-4d0dc32a3cd9';
    const databaseBundle: ShippingOrder = {
      ...candidate.orders[0],
      id: realId,
      order_number: 'BUNDLE-2x-ORD-1001',
      item_title: 'SAMMELPAKET (2 Artikel)',
      is_bundled: true,
      bundled_order_ids: candidate.orders.map((order) => order.id),
      bundled_item_titles: candidate.orders.map((order) => order.item_title),
    };
    const rpc = vi.fn(async () => ({ data: databaseBundle, error: null }));
    Object.assign(service, {
      supabase: { client: { rpc } },
      workspaceService: { currentWorkspace: () => ({ id: candidate.orders[0].workspace_id }) },
    });

    const result = await service.bundleOrders(candidate);

    expect(result).toEqual({ data: databaseBundle, error: null });
    expect(service.orders().map((order) => order.id)).toContain(realId);
    expect(service.orders().map((order) => order.id)).not.toContain(candidate.orders[0].id);
    expect(rpc).toHaveBeenCalledWith(
      'bundle_shipping_orders',
      expect.objectContaining({
        p_workspace_id: candidate.orders[0].workspace_id,
        p_order_ids: candidate.orders.map((order) => order.id),
      }),
    );
  });

  it('belässt den lokalen Bestand beim fehlgeschlagenen atomaren Bündeln unverändert', async () => {
    const candidate = service.bundleCandidates()[0];
    const before = service.orders();
    Object.assign(service, {
      supabase: {
        client: { rpc: vi.fn(async () => ({ data: null, error: new Error('offline') })) },
      },
      workspaceService: { currentWorkspace: () => ({ id: candidate.orders[0].workspace_id }) },
    });

    const result = await service.bundleOrders(candidate);

    expect(result.data).toBeNull();
    expect(result.error).not.toBeNull();
    expect(service.orders()).toEqual(before);
  });

  it('übernimmt ein verspätetes Sammelpaket nicht in den neuen Workspace', async () => {
    const candidate = service.bundleCandidates()[0];
    let currentWorkspaceId = candidate.orders[0].workspace_id;
    let resolveRpc!: (value: { data: ShippingOrder; error: null }) => void;
    const response = new Promise<{ data: ShippingOrder; error: null }>((resolve) => {
      resolveRpc = resolve;
    });
    Object.assign(service, {
      supabase: { client: { rpc: vi.fn(() => response) } },
      workspaceService: { currentWorkspace: () => ({ id: currentWorkspaceId }) },
    });

    const operation = service.bundleOrders(candidate);
    currentWorkspaceId = 'ws-2';
    const workspaceBOrder = { ...testOrders[0], id: 'ship-b', workspace_id: 'ws-2' };
    service.orders.set([workspaceBOrder]);
    resolveRpc({
      data: {
        ...candidate.orders[0],
        id: '16e23c35-3972-49fe-a4df-afb37990088d',
        is_bundled: true,
        bundled_order_ids: candidate.orders.map((order) => order.id),
        bundled_item_titles: candidate.orders.map((order) => order.item_title),
      },
      error: null,
    });
    const result = await operation;

    expect(result.error?.message).toContain('Konto');
    expect(service.orders()).toEqual([workspaceBOrder]);
  });

  it('beendet den Ladezustand mit einem sichtbaren Fehler', async () => {
    const databaseError = { message: 'Datenbank offline' };
    Object.assign(service, {
      workspaceService: { currentWorkspace: () => ({ id: 'ws-1' }) },
      supabase: {
        client: {
          from: (table: string) => ({
            select: () => ({
              eq: () =>
                table === 'shipping_orders'
                  ? { order: async () => ({ data: null, error: databaseError }) }
                  : { maybeSingle: async () => ({ data: null, error: null }) },
            }),
          }),
        },
      },
    });

    await service.loadFromSupabase('ws-1');

    expect(service.loadedWorkspaceId()).toBe('ws-1');
    expect(service.loadError()?.message).toBe(databaseError.message);
  });

  it('stellt beim Auflösen die ausschließlich von der RPC zurückgegebenen Originalaufträge wieder her', async () => {
    const original = service.orders()[0];
    const bundle: ShippingOrder = {
      ...original,
      id: '7f7d9ca8-f1e6-4c4f-b5d6-4d0dc32a3cd9',
      is_bundled: true,
      bundled_order_ids: [original.id],
      bundled_item_titles: [original.item_title],
    };
    const restored: ShippingOrder = {
      ...original,
      id: '52eeea31-b6e3-4ee7-bf98-20552fd3302d',
    };
    service.orders.set([bundle]);
    const rpc = vi.fn(async () => ({ data: [restored], error: null }));
    Object.assign(service, {
      supabase: { client: { rpc } },
      workspaceService: { currentWorkspace: () => ({ id: bundle.workspace_id }) },
    });

    const result = await service.unbundleOrder(bundle.id);

    expect(result).toEqual({ data: [restored], error: null });
    expect(service.orders()).toEqual([restored]);
    expect(rpc).toHaveBeenCalledWith('unbundle_shipping_order', {
      p_workspace_id: bundle.workspace_id,
      p_bundled_order_id: bundle.id,
    });
  });

  it('behält beim Bündeln die gemeinsame sale_id eines Sammelpakets', async () => {
    const initialCandidate = service.bundleCandidates()[0];
    const candidate = {
      ...initialCandidate,
      orders: initialCandidate.orders.map((order) => ({ ...order, sale_id: 'sale-gleich' })),
    };

    const result = await service.bundleOrders(candidate);

    expect(result.data?.sale_id).toBe('sale-gleich');
  });

  it('setzt die sale_id bei gemischten Quellverkäufen bewusst zurück', async () => {
    const initialCandidate = service.bundleCandidates()[0];
    const candidate = {
      ...initialCandidate,
      orders: initialCandidate.orders.map((order, index) => ({
        ...order,
        sale_id: index === 0 ? 'sale-a' : 'sale-b',
      })),
    };

    const result = await service.bundleOrders(candidate);

    expect(result.data?.sale_id).toBeNull();
  });

  it('bewahrt eine leere sale_id beim Reload als null', async () => {
    const databaseRow = {
      ...service.orders()[0],
      sale_id: null,
      customer: service.orders()[0].customer,
    };
    const from = vi.fn((table: string) => {
      if (table === 'shipping_orders') {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({ data: [databaseRow], error: null }),
            }),
          }),
        };
      }

      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    });
    Object.assign(service, {
      supabase: { client: { from } },
    });

    await service.loadFromSupabase('ws-1');

    expect(service.orders()[0].sale_id).toBeNull();
  });
});
