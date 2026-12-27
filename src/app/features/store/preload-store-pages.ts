import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../layout/page-preload.service';
import { isWorkspaceShopActive } from '../../core/models/workspace-shop.models';
import { CatalogService } from '../../core/services/catalog.service';
import { CompanyProfileService } from '../../core/services/company-profile.service';
import { InventoryService } from '../../core/services/inventory.service';
import { LastKnownValuesService } from '../../core/services/last-known-values.service';
import { MediaService } from '../../core/services/media.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { StockService } from '../../core/services/stock.service';
import { StoreService } from '../../core/services/store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import {
  catalogProductPhotos,
  inventoryItemPhotos,
  readCatalogProductMedia,
  storeProductPhotosKey,
} from './services/store-product-photos';
import { storeCatalogCards, storeThumbnailPath } from './utils/store-product-groups';

const FIRST_CARDS = 8;

/** Rahmen, Warenkorb und Bestellungen: genügt für Kasse und Bestellbestätigung. */
export async function preloadStorePage(injector: Injector): Promise<void> {
  const workspace = injector.get(WorkspaceService).currentWorkspace();
  if (!workspace) return;
  const { id } = workspace;
  const store = injector.get(StoreService);
  const company = injector.get(CompanyProfileService);
  const catalog = injector.get(CatalogService);
  const stock = injector.get(StockService);
  const inventory = injector.get(InventoryService);
  const purchases = injector.get(PurchaseService);
  await Promise.allSettled([
    store.loadedWorkspaceId() === id ? null : store.loadFromSupabase(id),
    company.loadedWorkspaceId() === id ? null : company.load(id),
    ...(isWorkspaceShopActive(workspace)
      ? [
          catalog.loadedWorkspaceId() === id ? null : catalog.loadProducts(id),
          stock.loadedWorkspaceId() === id ? null : stock.loadPositions(id),
          inventory.loadedWorkspaceId() === id ? null : inventory.loadInventory(id),
          purchases.loadedWorkspaceId() === id ? null : purchases.loadPurchases(id),
        ]
      : []),
  ]);
}

export async function preloadStoreCatalog(
  injector: Injector,
  { withImages, isCurrent }: PagePreparation,
): Promise<void> {
  await preloadStorePage(injector);
  if (!isCurrent()) return;
  await injector.get(MediaService).preloadMedia(
    storeCatalogCards(injector.get(StoreService).publicProducts())
      .slice(0, FIRST_CARDS)
      .flatMap((item) => storeThumbnailPath(item) ?? []),
    withImages,
  );
}

export async function preloadStoreItem(
  injector: Injector,
  { withImages, isCurrent, params }: PagePreparation,
): Promise<void> {
  const lastKnown = injector.get(LastKnownValuesService);
  const context = lastKnown.currentContext();
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  await preloadStorePage(injector);
  const item = injector
    .get(StoreService)
    .publicProducts()
    .find(({ id }) => id === params['id']);
  if (!item || !workspaceId || !isCurrent()) return;
  let photos = inventoryItemPhotos(item);
  if (item.kind === 'catalog_product') {
    const media = await readCatalogProductMedia(injector.get(MediaService), item);
    if (!isCurrent()) return;
    photos = catalogProductPhotos(item, workspaceId, media);
    lastKnown.store(storeProductPhotosKey(item), photos, context);
  }
  await injector.get(MediaService).preloadMedia(
    photos.map(({ path }) => path),
    withImages,
  );
}
