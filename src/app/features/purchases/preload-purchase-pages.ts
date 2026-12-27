import type { Injector } from '@angular/core';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import { CatalogService } from '../../core/services/catalog.service';
import { InventoryService } from '../../core/services/inventory.service';
import { MediaService } from '../../core/services/media.service';
import { SalesService } from '../../core/services/sales.service';
import { StockService } from '../../core/services/stock.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { PagePreparation } from '../../layout/page-preload.service';
import { prepareRecordHistory } from '../audit/prepare-record-history';
import { preloadPurchaseEntry } from './preload-purchase-entry';
import { preparePurchase, preparePurchaseDocuments } from './prepared-purchase';

/** Liest einen Einkauf mit allem, was seine Seite zeigt; ein Entwurf öffnet gleich die Maske. */
export async function preloadPurchasePage(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  await preparePurchasePage(injector, preparation, false);
}

export async function preloadPurchaseEditPage(
  injector: Injector,
  preparation: PagePreparation,
): Promise<void> {
  await preparePurchasePage(injector, preparation, true);
}

export async function preloadPurchasePrintPage(
  injector: Injector,
  { params, isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  const purchaseId = params['id'];
  if (!workspaceId || !purchaseId) return;
  await Promise.allSettled([
    preparePurchase(injector, purchaseId, workspaceId, isCurrent),
    preparePurchaseDocuments(injector, purchaseId, isCurrent),
  ]);
}

async function preparePurchasePage(
  injector: Injector,
  { params, isCurrent, withImages }: PagePreparation,
  editing: boolean,
): Promise<void> {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  const purchaseId = params['id'];
  if (!workspace || !purchaseId) return;
  const inventory = injector.get(InventoryService);
  const sales = injector.get(SalesService);
  const entry = editing ? preloadPurchaseEntry(injector) : undefined;
  const readPurchase = async () => {
    const detail = await preparePurchase(injector, purchaseId, workspace.id, isCurrent);
    if ((detail?.purchase.entry_status ?? 'draft') !== 'draft' && !editing) return;
    await (entry ?? preloadPurchaseEntry(injector));
    if (withImages && isWorkspaceShopActive(workspace) && detail)
      await preloadLineImages(
        injector,
        detail.purchase.purchase_lines?.map((line) => line.catalog_product_id) ?? [],
      );
  };
  await Promise.allSettled([
    readPurchase(),
    preparePurchaseDocuments(injector, purchaseId, isCurrent),
    prepareRecordHistory(injector, workspace.id, 'purchase', purchaseId, isCurrent),
    injector.get(StockService).preparePositions(workspace.id),
    inventory.loadedWorkspaceId() === workspace.id
      ? undefined
      : inventory.loadInventory(workspace.id),
    sales.loadedWorkspaceId() === workspace.id ? undefined : sales.loadSales(workspace.id),
  ]);
}

async function preloadLineImages(
  injector: Injector,
  productIds: readonly (string | null | undefined)[],
): Promise<void> {
  const used = new Set(productIds);
  await injector.get(MediaService).preloadProductThumbnails(
    injector
      .get(CatalogService)
      .products()
      .flatMap(({ id, primary_media_path }) =>
        used.has(id) && primary_media_path ? [primary_media_path] : [],
      ),
  );
}
