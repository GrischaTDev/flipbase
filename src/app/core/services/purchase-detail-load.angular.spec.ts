import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { listQuery } from '../../../test-support/list-query.fixture';
import { InventoryService } from './inventory.service';
import { PurchaseService } from './purchase.service';
import { SourcesService } from './sources.service';
import { StockService } from './stock.service';
import { SupabaseService } from './supabase.service';
import { SuppliersService } from './suppliers.service';
import { SyncStatusService } from './sync-status.service';
import { WebhookService } from './webhook.service';
import { WorkspaceService } from './workspace.service';

afterEach(() => TestBed.resetTestingModule());

it('behält den direkt geöffneten Einkauf beim Laden der Liste und verwirft ihn beim Kontowechsel', async () => {
  const workspace = signal({ id: 'account-a' });
  const purchase = { id: 'purchase-a', workspace_id: workspace().id, purchase_lines: [] };
  let finishDetail!: () => void;
  const detail = new Promise<{ data: typeof purchase; error: null }>((resolve) => {
    finishDetail = () => resolve({ data: purchase, error: null });
  });
  const loadList = vi.fn().mockReturnValue({ data: [purchase], error: null });
  const query = {
    select: () => query,
    eq: () => query,
    single: () => detail,
    order: () => listQuery(loadList),
  };
  const client = {
    from: (table: string) =>
      table === 'purchases'
        ? query
        : {
            ...query,
            order: async () => ({ data: [], error: null }),
          },
    rpc: async () => ({ data: { state: 'recorded', review_inventory_item_id: null }, error: null }),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: { client } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: InventoryService, useValue: { istGeladen: () => false } },
      ...[WebhookService, StockService, SourcesService, SuppliersService, SyncStatusService].map(
        (provide) => ({ provide, useValue: {} }),
      ),
    ],
  });
  const service = TestBed.inject(PurchaseService);
  const pending = service.getPurchaseById(purchase.id);
  TestBed.tick();
  expect(loadList).not.toHaveBeenCalled();
  TestBed.runInInjectionContext(() => service.keepAllLoaded());
  TestBed.tick();
  await vi.waitFor(() => expect(service.loadedWorkspaceId()).toBe(purchase.workspace_id));
  TestBed.tick();
  finishDetail();
  await expect(pending).resolves.toMatchObject(purchase);
  expect(service.selectedPurchase()?.id).toBe(purchase.id);
  expect(loadList).toHaveBeenCalledTimes(1);

  workspace.set({ id: 'account-b' });
  TestBed.tick();
  expect(service.selectedPurchase()).toBeNull();
  expect(service.purchaseSaleHistoryState()).toBe('idle');
});

it('zeigt einen vorbereiteten Einkauf sofort und im nächsten Konto nicht mehr', async () => {
  const workspace = signal({ id: 'account-a' });
  const lines = [
    { id: 'line-2', workspace_id: 'account-a', created_at: '2026-12-02' },
    { id: 'line-1', workspace_id: 'account-a', created_at: '2026-12-01' },
  ];
  const purchase = { id: 'purchase-a', workspace_id: 'account-a', purchase_lines: lines };
  const single = vi.fn(async () => ({ data: purchase, error: null }));
  const query = { select: () => query, eq: () => query, single };
  const client = {
    from: () => query,
    rpc: async () => ({ data: { state: 'recorded', review_inventory_item_id: null }, error: null }),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: { client } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      { provide: InventoryService, useValue: { istGeladen: () => false } },
      ...[WebhookService, StockService, SourcesService, SuppliersService, SyncStatusService].map(
        (provide) => ({ provide, useValue: {} }),
      ),
    ],
  });
  const service = TestBed.inject(PurchaseService);
  const detail = await service.readPurchaseDetail(purchase.id, 'account-a');
  expect(service.selectedPurchase()).toBeNull();

  service.showPurchaseDetail(detail!);
  expect(service.selectedPurchase()?.id).toBe(purchase.id);
  expect(service.purchaseLines().map(({ id }) => id)).toEqual(['line-1', 'line-2']);
  expect(service.purchaseSaleHistoryState()).toBe('recorded');
  expect(single).toHaveBeenCalledOnce();

  workspace.set({ id: 'account-b' });
  TestBed.tick();
  expect(service.selectedPurchase()).toBeNull();
  expect(service.showPurchaseDetail(detail!)).toBeNull();
  expect(service.selectedPurchase()).toBeNull();
});
