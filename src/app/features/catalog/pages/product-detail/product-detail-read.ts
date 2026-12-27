import type { CatalogProduct, CatalogProductMedia } from '../../../../core/models/flipbase.models';
import type { MutationResult } from '../../../../core/models/mutation-result.model';
import type {
  CatalogProductEntry,
  CatalogService,
} from '../../../../core/services/catalog.service';
import type { MediaService } from '../../../../core/services/media.service';
import type { StockService } from '../../../../core/services/stock.service';
import { summarizeProductStock } from './product-detail-stock';

export interface ProductDetailServices {
  readonly catalog: CatalogService;
  readonly stock: StockService;
  readonly media: MediaService;
}

export interface ProductVariantsRead {
  readonly variants: readonly CatalogProduct[];
  readonly quantities: Readonly<Record<string, number | null>>;
  readonly error: Error | null;
}

/** Alles, was die Artikelseite beim Öffnen zeigt; Teilfehler stehen neben den übrigen Angaben. */
export interface ProductDetailRead {
  readonly product: MutationResult<CatalogProduct>;
  readonly images: PromiseSettledResult<CatalogProductMedia[]>;
  readonly entries: MutationResult<CatalogProductEntry[]>;
  readonly variants: ProductVariantsRead | null;
}

export const productDetailKey = (productId: string): string => `product-detail:${productId}`;

export async function readProductDetail(
  services: ProductDetailServices,
  productId: string,
  workspaceId: string,
): Promise<ProductDetailRead> {
  const [product, [images], entries] = await Promise.all([
    services.catalog.loadProduct(productId, workspaceId),
    Promise.allSettled([services.media.loadProductMedia(productId)]),
    services.catalog.loadProductEntries(productId, workspaceId),
    services.stock.loadPositions(workspaceId),
  ]);
  return {
    product,
    images,
    entries,
    variants: product.data
      ? await readProductVariants(services, product.data).catch((cause: unknown) => ({
          variants: [],
          quantities: {},
          error: cause instanceof Error ? cause : new Error(String(cause)),
        }))
      : null,
  };
}

/** Varianten samt Menge; der Bestand muss bereits geladen sein. */
export async function readProductVariants(
  { catalog, stock }: Pick<ProductDetailServices, 'catalog' | 'stock'>,
  product: CatalogProduct,
): Promise<ProductVariantsRead> {
  const { data, error } = await catalog.loadVariants(product);
  const variants = data ?? [];
  const quantities = await Promise.all(
    variants.map(async (variant) => {
      const entries = await catalog.loadProductEntries(variant.id, variant.workspace_id);
      const quantity =
        entries.error || stock.loadError() || stock.loadedWorkspaceId() !== variant.workspace_id
          ? null
          : summarizeProductStock(
              stock.positions().find(({ catalog_product_id }) => catalog_product_id === variant.id),
              stock.lots().filter(({ catalog_product_id }) => catalog_product_id === variant.id),
              (entries.data ?? []).flatMap((entry) => entry.inventory_items),
              stock.movements(),
            ).onHand;
      return [variant.id, quantity] as const;
    }),
  );
  return { variants, quantities: Object.fromEntries(quantities), error };
}
