import type { Injector } from '@angular/core';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import type { PagePreparation } from '../../../../layout/page-preload.service';
import { StoreOrderListService } from '../../services/store-order-list.service';

/** `true`, wenn die Bestellungen gerade für diese Seite gelesen wurden. */
export const STORE_ORDERS_PREPARED = 'store-orders-prepared';

export async function preloadStoreOrders(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const orders = injector.get(StoreOrderListService);
  const read = async () => {
    await orders.loadOrders(workspaceId);
    return orders.confirmed() && !orders.error();
  };
  await injector.get(PreparedReadService).prepare(STORE_ORDERS_PREPARED, read, isCurrent);
}
