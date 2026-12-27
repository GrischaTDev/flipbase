import type { Injector } from '@angular/core';
import { BrandService } from '../../core/services/brand.service';
import { CatalogService } from '../../core/services/catalog.service';
import { MediaService } from '../../core/services/media.service';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { ProductCategoryService } from '../../core/services/product-category.service';
import { StockService } from '../../core/services/stock.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { PagePreparation } from '../../layout/page-preload.service';
import { productDetailKey, readProductDetail } from './pages/product-detail/product-detail-read';

/** So viele Bilder zeigt die Galerie ohne Scrollen. */
const VISIBLE_IMAGES = 6;

/** Liest einen Artikel samt Bildern, Varianten und Bestand; beim Anlegen nur die Auswahllisten. */
export async function preloadProductPage(
  injector: Injector,
  { params, withImages, isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const productId = params['id'];
  await Promise.allSettled([
    injector.get(BrandService).ensureLoaded(),
    productId
      ? preloadProduct(injector, productId, workspaceId, withImages, isCurrent)
      : injector.get(PlatformOperatorService).isOperator(),
  ]);
}

async function preloadProduct(
  injector: Injector,
  productId: string,
  workspaceId: string,
  withImages: boolean,
  isCurrent: () => boolean,
): Promise<void> {
  const media = injector.get(MediaService);
  const { product, images } = await injector
    .get(PreparedReadService)
    .prepare(
      productDetailKey(productId),
      () =>
        readProductDetail(
          { catalog: injector.get(CatalogService), stock: injector.get(StockService), media },
          productId,
          workspaceId,
        ),
      isCurrent,
    );
  const categoryId = product.data?.category_id;
  await Promise.allSettled([
    categoryId ? injector.get(ProductCategoryService).getById(categoryId) : undefined,
    images.status === 'fulfilled'
      ? media.preloadMedia(
          images.value.slice(0, VISIBLE_IMAGES).map(({ storage_path }) => storage_path),
          withImages,
        )
      : undefined,
  ]);
}
