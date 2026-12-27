import type { Injector } from '@angular/core';
import { PurchaseService } from '../../core/services/purchase.service';
import { SalesService } from '../../core/services/sales.service';
import { WorkspaceService } from '../../core/services/workspace.service';

/** Die Steuer rechnet mit allen Vorgängen; deshalb erst beim Öffnen und nicht vorab laden. */
export async function preloadAccountingPage(injector: Injector): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const sales = injector.get(SalesService);
  const purchases = injector.get(PurchaseService);
  await Promise.all([
    sales.loadedWorkspaceId() === workspaceId ? null : sales.loadSales(workspaceId),
    purchases.loadedWorkspaceId() === workspaceId ? null : purchases.loadPurchases(workspaceId),
  ]);
}
