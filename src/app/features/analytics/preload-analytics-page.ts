import type { Injector } from '@angular/core';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import { InventoryService } from '../../core/services/inventory.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalesService } from '../../core/services/sales.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadImage } from '../../core/utils/preload-image';
import { marketplacePlatformAppearance } from '../../shared/models/marketplace-platform';

/** Die Auswertung rechnet mit allen Vorgängen; bereits geladene Listen bleiben unberührt. */
export async function preloadAnalyticsPage(injector: Injector): Promise<void> {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  if (!workspace) return;
  const { id } = workspace;
  const sales = injector.get(SalesService);
  const purchases = injector.get(PurchaseService);
  const inventory = injector.get(InventoryService);
  await Promise.allSettled([
    sales.loadedWorkspaceId() === id ? null : sales.loadSales(id),
    purchases.loadedWorkspaceId() === id ? null : purchases.loadPurchases(id),
    !isWorkspaceShopActive(workspace) || inventory.loadedWorkspaceId() === id
      ? null
      : inventory.loadInventory(id),
  ]);
  const platforms = new Set(sales.sales().map(({ platform }) => platform));
  await Promise.all(
    [...platforms].map((platform) => preloadImage(marketplacePlatformAppearance(platform).logo)),
  );
}
