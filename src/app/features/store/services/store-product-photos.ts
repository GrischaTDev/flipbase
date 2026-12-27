import type { CatalogProductMedia } from '../../../core/models/flipbase.models';
import type { SellableItemRef } from '../../../core/models/store.models';
import type { MediaService } from '../../../core/services/media.service';

export interface ProductPhoto {
  readonly id: string;
  readonly path: string;
  readonly altText?: string | null;
}

export function storeProductPhotosKey({ id, variantGroupId }: SellableItemRef): string {
  return 'store-product-photos:' + JSON.stringify([id, variantGroupId ?? null]);
}

/** Einzelstücke bringen ihre Bilder schon mit. */
export function inventoryItemPhotos(item: SellableItemRef): readonly ProductPhoto[] {
  return [...(item.media ?? [])]
    .sort(
      (a, b) =>
        Number(b.is_primary) - Number(a.is_primary) || (a.sort_order ?? 0) - (b.sort_order ?? 0),
    )
    .map((photo) => ({ id: photo.id, path: photo.storage_path }));
}

/** Liest die Bilder des Artikels und die seiner Artikelgruppe. */
export function readCatalogProductMedia(
  media: MediaService,
  item: SellableItemRef,
): Promise<[CatalogProductMedia[], CatalogProductMedia[]]> {
  const groupId = item.variantGroupId ?? item.id;
  return Promise.all([
    media.loadProductMedia(item.id),
    groupId === item.id ? Promise.resolve([]) : media.loadProductMedia(groupId),
  ]);
}

/** Ohne eigene Bilder zeigt eine Variante die Bilder ihrer Artikelgruppe. */
export function catalogProductPhotos(
  item: SellableItemRef,
  workspaceId: string,
  [ownPhotos, groupPhotos]: readonly [CatalogProductMedia[], CatalogProductMedia[]],
): readonly ProductPhoto[] {
  const ownerId = ownPhotos.length ? item.id : (item.variantGroupId ?? item.id);
  return (ownPhotos.length ? ownPhotos : groupPhotos)
    .filter((photo) => photo.workspace_id === workspaceId && photo.catalog_product_id === ownerId)
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order)
    .map((photo) => ({ id: photo.id, path: photo.storage_path, altText: photo.alt_text }));
}
