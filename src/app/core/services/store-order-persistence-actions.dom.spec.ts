import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { CartItem, CheckoutCustomerInfo } from '../models/store.models';
import { SalesService } from './sales.service';
import { StockService } from './stock.service';
import { StoreService } from './store.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceService } from './workspace.service';
import { CompanyProfileService } from './company-profile.service';
import { companyProfileFixture } from '../../../test-support/company-document.fixture';

const ledLampId = '22222222-2222-4222-8222-222222222222';

const cartLine: CartItem = {
  item: {
    kind: 'catalog_product',
    id: ledLampId,
    title: 'LED-Lampe',
    availableQuantity: 5,
  },
  quantity: 2,
  unitPrice: 9.99,
};

const kunde: CheckoutCustomerInfo = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  street: 'Testweg',
  houseNumber: '1',
  zip: '12345',
  city: 'Berlin',
  country: 'Deutschland',
  shippingMethod: 'dhl_standard',
  paymentMethod: 'bank_transfer',
};

const dbBestellung = {
  id: '33333333-3333-4333-8333-333333333333',
  workspace_id: '11111111-1111-4111-8111-111111111111',
  order_number: 'RF-100001',
  customer: kunde,
  subtotal: 100,
  shipping_cost: 0,
  total: 100,
  payment_method: 'bank_transfer',
  payment_status: 'pending',
  payment_id: 'REF-TEST',
  status: 'pending',
  created_at: '2026-08-24T10:00:00.000Z',
};

const versuch = { orderId: dbBestellung.id, orderNumber: dbBestellung.order_number };

interface RpcAntwort {
  readonly data: typeof dbBestellung | null;
  readonly error: Error | null;
}

function erstelleService(rpcAntwort: RpcAntwort) {
  const readContext = signal({
    workspaceId: dbBestellung.workspace_id,
    scope: { userId: 'owner' },
    shop: true,
  });
  const rpc = vi.fn(async () => rpcAntwort);
  const client = {
    rpc,
    from: vi.fn((tabelle: string) => ({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(async () =>
            tabelle === 'store_orders' ? rpcAntwort : { data: null, error: null },
          ),
        })),
        then: (ok: (wert: { error: null }) => unknown) => Promise.resolve({ error: null }).then(ok),
      })),
    })),
  };
  const syncStatus = new SyncStatusService();
  const sales = signal([{ id: 'alter-verkauf' }]);
  const positions = signal([{ catalog_product_id: ledLampId, available_quantity: 5 }]);
  const refreshSales = vi.fn(async () => sales.set([{ id: 'shop-verkauf' }]));
  const refreshPositions = vi.fn(async () =>
    positions.set([{ catalog_product_id: ledLampId, available_quantity: 3 }]),
  );
  const injector = Injector.create({
    providers: [
      { provide: SupabaseService, useValue: { client } },
      { provide: SyncStatusService, useValue: syncStatus },
      {
        provide: CompanyProfileService,
        useValue: {
          profile: signal({
            ...companyProfileFixture(dbBestellung.workspace_id),
            bankAccountHolder: 'Testkonto',
            iban: 'DE89370400440532013000',
          }),
        },
      },
      {
        provide: WorkspaceService,
        useValue: { readContext, currentWorkspace: () => ({ id: dbBestellung.workspace_id }) },
      },
      { provide: SalesService, useValue: { sales, refreshSales } },
      { provide: StockService, useValue: { positions, refreshPositions } },
    ],
  });
  const service = runInInjectionContext(injector, () => new StoreService());
  service.loadedWorkspaceId.set(dbBestellung.workspace_id);
  service.cart.set([cartLine]);

  return {
    readContext,
    refreshPositions,
    refreshSales,
    positions,
    rpc,
    sales,
    service,
    syncStatus,
  };
}

describe('StoreService – bestätigte Bestellpersistenz', () => {
  it('trennt Warenkörbe und liest keine Bestellungen ohne Kontozuordnung ein', () => {
    const current = {
      scope: { userId: 'owner' },
      workspaceId: 'shop',
      role: 'owner',
      permissions: '[]',
      shop: true,
    };
    const readContext = signal<typeof current | null>(current);
    const injector = Injector.create({
      providers: [
        { provide: SupabaseService, useValue: {} },
        { provide: WorkspaceService, useValue: { readContext } },
      ],
    });
    localStorage.setItem('flipbase_store_orders', JSON.stringify([dbBestellung]));
    localStorage.setItem('flipbase_store_cart', JSON.stringify([cartLine]));
    try {
      const service = runInInjectionContext(injector, () => new StoreService());
      expect(service.orders()).toEqual([]);
      expect(service.cart()).toEqual([]);
      service.cart.set([cartLine]);
      service.updateQuantity(cartLine.item.id, 1);
      readContext.set({ ...current, scope: { userId: 'other' } });
      expect(service.cart()).toEqual([]);
      readContext.set({ ...current, permissions: '["sales"]' });
      expect(service.cart()).toEqual([]);
      readContext.set(current);
      expect(service.cart()).toHaveLength(1);
      service.clearCart();
      readContext.set(null);
      expect(service.cart()).toEqual([]);
    } finally {
      localStorage.removeItem('flipbase_store_orders');
      localStorage.removeItem('flipbase_store_cart');
    }
  });

  it('übernimmt eine verspätet bestätigte Bestellung nicht in das neue Konto', async () => {
    const { service, readContext } = erstelleService({ data: dbBestellung, error: null });
    const pending = service.placeOrder(kunde, versuch);
    readContext.set({ ...readContext(), scope: { userId: 'other' } });
    service.cart.set([{ ...cartLine, quantity: 1 }]);
    expect((await pending).status).toBe('success');
    expect(service.cart()[0]?.quantity).toBe(1);
    expect(service.orders()).toEqual([]);
  });

  it('bucht Mengenartikel atomar als custom_store-Verkaufsposition und leert erst nach Bestätigung', async () => {
    const { refreshPositions, refreshSales, positions, rpc, sales, service } = erstelleService({
      data: dbBestellung,
      error: null,
    });

    const ergebnis = await service.placeOrder(kunde, versuch);

    expect(ergebnis).toMatchObject({ status: 'success', order: { id: dbBestellung.id } });
    expect(rpc).toHaveBeenCalledWith(
      'place_store_order',
      expect.objectContaining({
        p_items: [
          expect.objectContaining({
            catalog_product_id: ledLampId,
            inventory_item_id: null,
            item_title: 'LED-Lampe',
            quantity: 2,
            price: 9.99,
          }),
        ],
      }),
    );
    expect(service.orders()).toHaveLength(1);
    expect(service.cart()).toEqual([]);
    expect(refreshSales).toHaveBeenCalledWith(dbBestellung.workspace_id);
    expect(refreshPositions).toHaveBeenCalledWith(dbBestellung.workspace_id);
    expect(sales()).toEqual([{ id: 'shop-verkauf' }]);
    expect(positions()).toEqual([{ catalog_product_id: ledLampId, available_quantity: 3 }]);
  });

  it('behält den Warenkorb bei unzureichendem Bestand unverändert', async () => {
    const { service } = erstelleService({
      data: null,
      error: new Error('Nicht genügend verfügbarer Bestand'),
    });

    const ergebnis = await service.placeOrder(kunde, versuch);

    expect(ergebnis).toMatchObject({ status: 'failed', order: null });
    expect(service.orders()).toEqual([]);
    expect(service.cart()).toEqual([cartLine]);
  });

  it('behandelt eine leere RPC-Rückgabe wie einen fehlgeschlagenen Parent', async () => {
    const { service, syncStatus } = erstelleService({ data: null, error: null });

    const ergebnis = await service.placeOrder(kunde, versuch);

    expect(ergebnis).toMatchObject({ status: 'failed', order: null });
    expect(syncStatus.fehler()).toHaveLength(1);
    expect(service.cart()).toHaveLength(1);
  });
});
