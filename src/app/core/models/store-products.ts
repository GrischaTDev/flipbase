import { summarizeStockQuantities } from '../utils/stock-quantity';
import {
  InventoryItem,
  CatalogProduct,
  Purchase,
  StockLot,
  StockMovement,
  StockPosition,
} from './flipbase.models';
import { isSellableInventoryItem } from './inventory-sellability';
import { SellableItemRef } from './store.models';

export function toSellableItem(item: SellableItemRef | InventoryItem): SellableItemRef {
  if ('kind' in item) return item;
  return {
    kind: 'inventory_item',
    id: item.id,
    title: item.title,
    workspaceId: item.workspace_id,
    description: item.description,
    conditionNotes: item.condition_notes,
    ean: item.ean,
    availableQuantity: 1,
    unitPrice: item.expected_value ?? 0,
    brand: item.brand,
    model: item.model,
    category: item.category,
    sku: item.sku,
    condition: item.condition,
    media: item.media,
    created_at: item.created_at,
  };
}
interface StoreProductSource {
  workspaceId: string | undefined;
  catalogReady: boolean;
  inventoryReady: boolean;
  purchasesReady: boolean;
  products: readonly CatalogProduct[];
  items: readonly InventoryItem[];
  purchases: readonly Purchase[];
  stock: { positions: StockPosition[]; lots: StockLot[]; movements: StockMovement[] };
}
export function publicStoreProducts({
  workspaceId,
  catalogReady,
  inventoryReady,
  purchasesReady,
  products,
  items,
  purchases,
  stock,
}: StoreProductSource): SellableItemRef[] {
  const linkedProductIds = new Map(
    purchases
      .flatMap((purchase) => purchase.purchase_lines ?? [])
      .filter((line) => line.catalog_product_id)
      .map((line) => [line.id, line.catalog_product_id!]),
  );
  const activeCatalogProductIds = new Set(
    products.filter((product) => !product.archived_at).map((product) => product.id),
  );
  const quantityProducts = products.flatMap((product) => {
    if (!catalogReady || (workspaceId && product.workspace_id !== workspaceId)) return [];
    const positions = stock.positions.filter(
      (position) => position.catalog_product_id === product.id,
    );
    const lots = stock.lots.filter(
      (lot) => lot.catalog_product_id === product.id && lot.workspace_id === product.workspace_id,
    );
    const quantities = summarizeStockQuantities(positions, lots, stock.movements);
    const availableQuantity = quantities.available;
    if (
      quantities.state !== 'known' ||
      !!product.archived_at ||
      !product.is_public_store ||
      availableQuantity <= 0 ||
      !product.listing_price ||
      product.listing_price <= 0 ||
      !Number.isFinite(product.listing_price)
    ) {
      return [];
    }
    return [
      {
        kind: 'catalog_product' as const,
        id: product.id,
        title: product.title,
        workspaceId: product.workspace_id,
        description: product.description,
        seoTitle: product.seo_title,
        seoDescription: product.seo_description,
        urlHandle: product.url_handle,
        thumbnailPath: product.primary_media_path,
        condition: product.condition ?? undefined,
        conditionNotes: product.condition_notes,
        ean: product.ean,
        created_at: product.created_at,
        availableQuantity,
        unitPrice: product.listing_price,
        brand: product.brand,
        model: product.model,
        category: product.category,
        sku: product.sku,
        variantGroupId: product.variant_group_id,
        size: product.size,
        color: product.color,
      },
    ];
  });
  const individualItems = items
    .filter(
      (item) =>
        (!workspaceId || (inventoryReady && item.workspace_id === workspaceId)) &&
        item.is_public_store &&
        isSellableInventoryItem(item) &&
        (!item.purchase_line_id ||
          (catalogReady &&
            purchasesReady &&
            activeCatalogProductIds.has(linkedProductIds.get(item.purchase_line_id) ?? ''))) &&
        Number.isFinite(item.expected_value) &&
        (item.expected_value ?? 0) > 0,
    )
    .map((item) => toSellableItem(item));
  return [...quantityProducts, ...individualItems];
}
