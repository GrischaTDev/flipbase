import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { InventoryService } from '../../core/services/inventory.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalesService } from '../../core/services/sales.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadAnalyticsPage } from './preload-analytics-page';

afterEach(() => TestBed.resetTestingModule());

function setup(shopEnabled: boolean) {
  const loadSales = vi.fn().mockRejectedValue(new Error('offline'));
  const loadPurchases = vi.fn().mockResolvedValue(undefined);
  const loadInventory = vi.fn().mockResolvedValue(undefined);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: 'ws-1', shop_enabled: shopEnabled }) },
      },
      {
        provide: SalesService,
        useValue: { loadedWorkspaceId: signal(null), sales: signal([]), loadSales },
      },
      {
        provide: PurchaseService,
        useValue: { loadedWorkspaceId: signal('ws-1'), loadPurchases },
      },
      { provide: InventoryService, useValue: { loadedWorkspaceId: signal(null), loadInventory } },
    ],
  });
  return { loadSales, loadPurchases, loadInventory };
}

it('liest nur fehlende Listen und bleibt bei einem Fehler still', async () => {
  const { loadSales, loadPurchases, loadInventory } = setup(true);
  await expect(preloadAnalyticsPage(TestBed.inject(Injector))).resolves.toBeUndefined();
  expect(loadSales).toHaveBeenCalledWith('ws-1');
  expect(loadPurchases).not.toHaveBeenCalled();
  expect(loadInventory).toHaveBeenCalledWith('ws-1');
});

it('liest ohne aktiven Shop keine Artikel', async () => {
  const { loadInventory } = setup(false);
  await preloadAnalyticsPage(TestBed.inject(Injector));
  expect(loadInventory).not.toHaveBeenCalled();
});
