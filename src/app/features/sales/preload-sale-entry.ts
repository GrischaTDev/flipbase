import type { Injector } from '@angular/core';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import { CatalogService } from '../../core/services/catalog.service';
import { InventoryService } from '../../core/services/inventory.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { StockService } from '../../core/services/stock.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import { waitUntil } from '../../core/utils/wait-until';
import type { PagePreparation } from '../../layout/page-preload.service';
import { saleDraftKey } from './models/sale-draft.models';
import { SaleDraftService } from './services/sale-draft.service';

/** Liest Plattformen, Artikel und Bestand für die Verkaufsmaske. */
export async function preloadSaleEntry(injector: Injector): Promise<void> {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  if (!workspace) return;
  const { id } = workspace;
  const purchases = injector.get(PurchaseService);
  const platforms = injector.get(SalePlatformsService);
  const reads: Promise<void>[] = [
    waitUntil(injector, () => platforms.loadedWorkspaceId() === id || platforms.error() !== null),
  ];
  if (purchases.loadedWorkspaceId() !== id) reads.push(purchases.loadPurchases(id));
  if (isWorkspaceShopActive(workspace)) {
    const inventory = injector.get(InventoryService);
    const catalog = injector.get(CatalogService);
    if (inventory.loadedWorkspaceId() !== id) reads.push(inventory.loadInventory(id));
    if (catalog.loadedWorkspaceId() !== id) reads.push(catalog.loadProducts(id));
    reads.push(injector.get(StockService).preparePositions(id));
  }
  await Promise.allSettled(reads);
}

/** Wie `preloadSaleEntry`; `?draft=` öffnet zusätzlich einen gespeicherten Entwurf. */
export async function preloadSaleCreatePage(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const draftId = openingQueryParams(injector).get('draft');
  await Promise.allSettled([
    preloadSaleEntry(injector),
    draftId
      ? injector
          .get(PreparedReadService)
          .prepare(
            saleDraftKey(draftId),
            () => injector.get(SaleDraftService).get(workspaceId, draftId),
            isCurrent,
          )
      : undefined,
  ]);
}
