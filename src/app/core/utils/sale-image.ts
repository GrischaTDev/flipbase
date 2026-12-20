import type { CatalogProductSaleMedia, Sale, SaleLine } from '../models/flipbase.models';
export function saleImagePath(sale: Sale, line: SaleLine | undefined): string | null {
  const item =
    line?.inventory_item ??
    (!line || line.inventory_item_id === sale.inventory_item_id ? sale.inventory_item : undefined);
  const images = (item?.media ?? []).filter(
    (media) => !media.mime_type || media.mime_type.startsWith('image/'),
  );
  return (
    images.find((media) => media.is_primary)?.storage_path ??
    images.sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0))[0]
      ?.storage_path ??
    catalogSaleImagePath(line?.catalog_product) ??
    catalogSaleImagePath(item?.purchase_line?.catalog_product) ??
    null
  );
}

function catalogSaleImagePath(product: CatalogProductSaleMedia | null | undefined): string | null {
  const media = [...(product?.catalog_product_media ?? [])].sort(
    (left, right) =>
      Number(right.is_primary) - Number(left.is_primary) ||
      left.sort_order - right.sort_order ||
      (left.created_at ?? '').localeCompare(right.created_at ?? '') ||
      left.id.localeCompare(right.id),
  );
  return media[0]?.storage_path ?? null;
}

export function firstSaleImagePath(sale: Sale): string | null {
  for (const line of sale.lines ?? []) {
    const path = saleImagePath(sale, line);
    if (path) return path;
  }
  return saleImagePath(sale, undefined);
}
