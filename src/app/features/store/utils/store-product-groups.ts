import { SellableItemRef } from '../../../core/models/store.models';

/** Zeigt im Sortiment eine Karte je Artikelgruppe; der Warenkorb nutzt weiterhin Varianten-IDs. */
export function storeCatalogCards(items: readonly SellableItemRef[]): SellableItemRef[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.kind}:${item.variantGroupId ?? item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function storeThumbnailPath(item: SellableItemRef): string | null {
  if (item.thumbnailPath) return item.thumbnailPath;
  const media = item.media ?? [];
  return (media.find((photo) => photo.is_primary) ?? media[0])?.storage_path ?? null;
}
