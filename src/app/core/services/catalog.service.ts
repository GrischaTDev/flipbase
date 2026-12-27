import { LIST_BLOCK_SIZE, readCompleteLists } from './complete-list';
import { PendingRead, readContext, workspaceValue } from './pending-read';
import { isWorkspaceShopActive } from '../models/workspace-shop.models';
import { Injectable, inject, signal } from '@angular/core';
import {
  CatalogProduct,
  InventoryItem,
  ItemCondition,
  Purchase,
  PurchaseLine,
} from '../models/flipbase.models';
import { WorkspaceService } from './workspace.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { MutationResult } from '../models/mutation-result.model';
import { normalizeProductHandle } from '../utils/product-seo';
import { MediaService } from './media.service';
import type { Tables, TablesInsert } from '../models/supabase.types';

export type { MutationResult } from '../models/mutation-result.model';

export interface CreateCatalogProductInput {
  readonly workspaceId: string;
  readonly title: string;
  readonly condition?: ItemCondition | null;
  readonly conditionNotes?: string | null;
  /** Verweis auf eine Marke; den Anzeigetext setzt der Trigger. */
  readonly brandId?: string | null;
  readonly brand?: string | null;
  readonly model?: string | null;
  readonly ean?: string | null;
  readonly sku?: string | null;
  readonly size?: string | null;
  readonly color?: string | null;
  readonly material?: string | null;
  /** Verweis auf eine Produktkategorie; den Anzeigetext setzt der Trigger. */
  readonly categoryId?: string | null;
  /** Legacy-Freitext für bestehende Importwege. */
  readonly category?: string | null;
  readonly isPublicStore?: boolean;
  readonly listingPrice?: number | null;
  readonly description?: string | null;
  readonly seoTitle?: string | null;
  readonly seoDescription?: string | null;
  readonly urlHandle?: string | null;
}

export type UpdateCatalogProductInput = Pick<CreateCatalogProductInput, 'workspaceId'> &
  Partial<Omit<CreateCatalogProductInput, 'workspaceId'>>;

export interface CatalogProductEntry extends PurchaseLine {
  readonly inventory_items: InventoryItem[];
  readonly purchase: Pick<Purchase, 'id' | 'title'> | null;
}

/** Begrenzt die Länge der Abfrageadresse. */
const EAN_LOOKUP_SIZE = 200;

type StoredProduct = Tables<'catalog_products'> & {
  readonly catalog_product_media: readonly Pick<
    Tables<'catalog_product_media'>,
    'id' | 'storage_path' | 'is_primary' | 'sort_order' | 'created_at'
  >[];
};

export interface CreateProductVariantInput {
  readonly workspaceId: string;
  readonly sourceProductId: string;
  readonly size: string;
  readonly color: string;
  readonly ean: string;
  readonly sku: string;
  readonly listingPrice: number | null;
}

@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly media = inject(MediaService);
  private readonly workspace = inject(WorkspaceService);

  imageUrls(): Readonly<Record<string, string>> {
    return Object.fromEntries(
      this.products().flatMap((product) =>
        product.primary_media_path
          ? [[product.id, this.media.getProductThumbnailUrl(product.primary_media_path)]]
          : [],
      ),
    );
  }

  updateProductPrimaryMedia(
    productId: string,
    workspaceId: string,
    primaryMediaPath: string | null,
  ): void {
    this.pendingList?.invalidate();
    if (this.workspace.currentWorkspace()?.id !== workspaceId) return;
    const groupId =
      this.products().find((product) => product.id === productId)?.variant_group_id ?? productId;
    const previousGroupPath = this.products().find(
      (product) => product.id === groupId,
    )?.primary_media_path;
    const displayedPath =
      productId === groupId ? primaryMediaPath : (primaryMediaPath ?? previousGroupPath ?? null);
    this.products.update((products) =>
      products.map((product) =>
        product.workspace_id === workspaceId &&
        (product.id === productId ||
          (productId === groupId &&
            product.variant_group_id === groupId &&
            product.primary_media_path === previousGroupPath))
          ? { ...product, primary_media_path: displayedPath }
          : product,
      ),
    );
  }

  invalidateProductImage(productId: string): void {
    const path = this.products().find((product) => product.id === productId)?.primary_media_path;
    if (path) this.media.reportProductThumbnailFailure(path);
  }

  readonly products = workspaceValue<CatalogProduct[]>(this.workspace, []);
  readonly isLoading = signal(false);
  readonly loadError = workspaceValue<Error | null>(this.workspace, null);
  readonly loadedWorkspaceId = workspaceValue<string | null>(this.workspace, null);
  private loadRequestId = 0;
  private requestedWorkspaceId: string | null = null;

  private pendingList?: PendingRead<void>;

  loadProducts(workspaceId: string, afterMutation = false): Promise<void> {
    const context = readContext(this.workspace);
    if (this.workspace.currentWorkspace()?.id !== workspaceId) return Promise.resolve();
    this.pendingList ??= new PendingRead<void>();
    if (afterMutation) this.pendingList.invalidate();
    return this.pendingList.run(context, () => this.fetchProducts(workspaceId, context));
  }

  /** Liest alle Artikel vor dem Öffnen einer Seite, die danach `loadProducts` aufruft. */
  async prepareProducts(workspaceId: string): Promise<void> {
    const context = readContext(this.workspace);
    if (this.workspace.currentWorkspace()?.id !== workspaceId) return;
    this.pendingList ??= new PendingRead<void>();
    await this.pendingList.prepare(context, () => this.fetchProducts(workspaceId, context));
    // Nach einem Fehler liest die geöffnete Seite selbst noch einmal.
    if (this.loadError()) this.pendingList.invalidate();
  }

  private async fetchProducts(
    workspaceId: string,
    context: ReturnType<typeof readContext>,
  ): Promise<void> {
    const requestId = ++this.loadRequestId;
    this.requestedWorkspaceId = workspaceId;
    if (!isWorkspaceShopActive(this.workspace.currentWorkspace())) {
      this.products.set([]);
      this.loadedWorkspaceId.set(null);
      this.isLoading.set(false);
      this.loadError.set(null);
      return;
    }
    if (this.loadedWorkspaceId() !== workspaceId) {
      this.products.set([]);
      this.loadedWorkspaceId.set(null);
    }
    this.isLoading.set(true);
    this.loadError.set(null);
    try {
      const lists = await this.readAllProducts(
        workspaceId,
        () =>
          context === readContext(this.workspace) &&
          requestId === this.loadRequestId &&
          isWorkspaceShopActive(this.workspace.currentWorkspace()),
      );
      if (!lists) return;
      const loadedProducts = lists[0].map((product) => {
        const media = [...(product.catalog_product_media ?? [])].sort(
          (left, right) =>
            Number(right.is_primary) - Number(left.is_primary) ||
            left.sort_order - right.sort_order ||
            left.created_at.localeCompare(right.created_at) ||
            left.id.localeCompare(right.id),
        );
        return {
          ...this.mapProduct(product),
          primary_media_path: media[0]?.storage_path ?? null,
        };
      });
      loadedProducts.sort((first, second) => first.title.localeCompare(second.title, 'de'));
      const groupMedia = new Map(
        loadedProducts.map((product) => [product.id, product.primary_media_path]),
      );
      this.products.set(
        loadedProducts.map((product) => ({
          ...product,
          primary_media_path:
            product.primary_media_path ??
            groupMedia.get(product.variant_group_id ?? product.id) ??
            null,
        })),
      );
      this.loadedWorkspaceId.set(workspaceId);
    } catch (error: unknown) {
      if (context !== readContext(this.workspace) || requestId !== this.loadRequestId) return;
      this.loadError.set(this.syncStatus.report('Laden der Artikelstammdaten', error));
    } finally {
      if (requestId === this.loadRequestId) this.isLoading.set(false);
    }
  }

  /** Nach einer Änderung: alle Artikel nur neu laden, wenn sie bereits geladen sind. */
  async refreshProducts(workspaceId: string): Promise<void> {
    if (this.loadedWorkspaceId() === workspaceId || this.isLoading())
      await this.loadProducts(workspaceId, true);
  }

  /** Welche dieser EAN/GTIN im aktiven Konto schon vergeben sind. */
  async findExistingEans(eans: readonly string[]): Promise<ReadonlySet<string>> {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!workspaceId) throw new Error('Kein aktives Konto geladen.');
    const requested = [...new Set(eans)];
    const existing = new Set<string>();
    for (let start = 0; start < requested.length; start += EAN_LOOKUP_SIZE) {
      const { data, error } = await this.supabase.client
        .from('catalog_products')
        .select('ean')
        .eq('workspace_id', workspaceId)
        .in('ean', requested.slice(start, start + EAN_LOOKUP_SIZE));
      if (error) throw this.syncStatus.report('Prüfen vorhandener EAN/GTIN', error);
      for (const product of data) if (product.ean) existing.add(product.ean);
    }
    return existing;
  }

  private readAllProducts(workspaceId: string, isCurrent: () => boolean) {
    return readCompleteLists<[StoredProduct]>({
      lists: [
        (last) => {
          let query = this.supabase.client
            .from('catalog_products')
            .select(
              '*, catalog_product_media(storage_path, is_primary, sort_order, created_at, id)',
              { count: 'exact' },
            )
            .eq('workspace_id', workspaceId);
          if (last) query = query.gt('id', last.id);
          return query.order('id').limit(LIST_BLOCK_SIZE);
        },
      ],
      readRevision: () =>
        this.supabase.client.rpc('read_list_revision', {
          p_workspace_id: workspaceId,
          p_list: 'catalog_products',
        }),
      isCurrent,
    });
  }

  async loadProduct(
    productId: string,
    workspaceId: string,
  ): Promise<MutationResult<CatalogProduct>> {
    try {
      if (this.workspace.currentWorkspace()?.id !== workspaceId)
        throw new Error('Das Konto wurde gewechselt.');
      const { data, error } = await this.supabase.client
        .from('catalog_products')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('id', productId)
        .maybeSingle();
      if (error) throw error;
      return {
        data: data ? this.mapProduct(data) : null,
        error: null,
        reportedBySyncStatus: false,
      };
    } catch (error: unknown) {
      return this.failure('Laden des Artikels', error);
    }
  }

  async loadVariants(product: CatalogProduct): Promise<MutationResult<CatalogProduct[]>> {
    const workspaceId = product.workspace_id;
    if (!product.variant_group_id)
      return { data: [product], error: null, reportedBySyncStatus: false };
    try {
      if (this.workspace.currentWorkspace()?.id !== workspaceId)
        throw new Error('Das Konto wurde gewechselt.');
      const { data, error } = await this.supabase.client
        .from('catalog_products')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('variant_group_id', product.variant_group_id)
        .order('size')
        .order('color');
      if (error) throw error;
      return {
        data: (data ?? []).map((row) => this.mapProduct(row)),
        error: null,
        reportedBySyncStatus: false,
      };
    } catch (error: unknown) {
      return this.failure('Laden der Artikelvarianten', error);
    }
  }

  async createVariant(input: CreateProductVariantInput): Promise<MutationResult<CatalogProduct>> {
    try {
      if (this.workspace.currentWorkspace()?.id !== input.workspaceId)
        throw new Error('Das Konto wurde gewechselt.');
      if (!input.size.trim() && !input.color.trim())
        throw new Error('Bitte Größe oder Farbe für die Variante angeben.');
      const { data, error } = await this.supabase.client.rpc('create_catalog_product_variant', {
        p_workspace_id: input.workspaceId,
        p_product_id: input.sourceProductId,
        p_size: input.size.trim(),
        p_color: input.color.trim(),
        p_ean: input.ean.trim(),
        p_sku: input.sku.trim(),
        // Die erzeugten RPC-Typen bilden nullable SQL-Parameter nicht ab.
        p_listing_price: input.listingPrice as number,
      });
      if (error || !data) throw error ?? new Error('Die Variante wurde nicht zurückgegeben.');
      const product = this.mapProduct(data);
      const groupId = product.variant_group_id ?? input.sourceProductId;
      product.primary_media_path =
        this.products().find((entry) => entry.id === groupId)?.primary_media_path ?? null;
      this.products.update((products) =>
        products.map((entry) =>
          entry.id === input.sourceProductId && entry.workspace_id === input.workspaceId
            ? { ...entry, variant_group_id: product.variant_group_id }
            : entry,
        ),
      );
      this.includeCreatedProduct(product);
      return { data: product, error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return this.failure('Anlegen der Artikelvariante', error);
    }
  }

  async createProduct(input: CreateCatalogProductInput): Promise<MutationResult<CatalogProduct>> {
    if (this.workspace && this.workspace.currentWorkspace()?.id !== input.workspaceId)
      return this.failure('Anlegen des Artikels', new Error('Das Konto wurde gewechselt.'));

    try {
      const insertPayload: TablesInsert<'catalog_products'> = {
        workspace_id: input.workspaceId,
        title: input.title.trim(),
        tracking_mode: 'quantity',
        condition: input.condition ?? null,
        condition_notes: input.conditionNotes?.trim() || null,
        brand_id: input.brandId ?? null,
        model: input.model?.trim() || null,
        ean: input.ean?.trim() || null,
        sku: input.sku?.trim() || null,
        size: input.size?.trim() || null,
        color: input.color?.trim() || null,
        material: input.material?.trim() || null,
        category_id: input.categoryId ?? null,
        description: input.description?.trim() || null,
        seo_title: input.seoTitle?.trim() || null,
        seo_description: input.seoDescription?.trim() || null,
        url_handle: normalizeProductHandle(input.urlHandle?.trim() || input.title) || null,
        is_public_store: input.isPublicStore ?? false,
        listing_price: input.listingPrice ?? null,
        ...(input.brandId === undefined ? { brand: input.brand?.trim() || null } : {}),
        ...(input.categoryId === undefined ? { category: input.category?.trim() || null } : {}),
      };

      const { data, error } = await this.supabase.client
        .from('catalog_products')
        .insert(insertPayload)
        .select()
        .single();
      if (error || !data) {
        return this.failure(
          'Anlegen des Artikelstamms',
          error ?? new Error('Der Artikel wurde nicht zurückgegeben.'),
        );
      }
      const product = this.mapProduct(data);
      this.includeCreatedProduct(product);
      return { data: product, error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return this.failure('Anlegen des Artikelstamms', error);
    }
  }

  async updateProduct(
    productId: string,
    input: UpdateCatalogProductInput,
  ): Promise<MutationResult<CatalogProduct>> {
    try {
      if (this.workspace.currentWorkspace()?.id !== input.workspaceId)
        throw new Error('Das Konto wurde gewechselt. Bitte den Artikel erneut öffnen.');
      const patch: Partial<Omit<CatalogProduct, 'primary_media_path'>> = {};
      if (input.title !== undefined) {
        if (!input.title.trim()) throw new Error('Bitte einen Namen eingeben.');
        patch.title = input.title.trim();
      }
      if (input.brandId !== undefined) patch.brand_id = input.brandId;
      else if (input.brand !== undefined) patch.brand = input.brand?.trim() || null;
      if (input.model !== undefined) patch.model = input.model?.trim() || null;
      if (input.ean !== undefined) patch.ean = input.ean?.trim() || null;
      if (input.sku !== undefined) patch.sku = input.sku?.trim() || null;
      if (input.size !== undefined) patch.size = input.size?.trim() || null;
      if (input.color !== undefined) patch.color = input.color?.trim() || null;
      if (input.material !== undefined) patch.material = input.material?.trim() || null;
      if (input.categoryId !== undefined) patch.category_id = input.categoryId;
      else if (input.category !== undefined) patch.category = input.category?.trim() || null;
      if (input.description !== undefined) patch.description = input.description?.trim() || null;
      if (input.seoTitle !== undefined) patch.seo_title = input.seoTitle?.trim() || null;
      if (input.seoDescription !== undefined)
        patch.seo_description = input.seoDescription?.trim() || null;
      if (input.urlHandle !== undefined)
        patch.url_handle = normalizeProductHandle(input.urlHandle ?? '') || null;
      if (input.condition !== undefined) patch.condition = input.condition;
      if (input.conditionNotes !== undefined)
        patch.condition_notes = input.conditionNotes?.trim() || null;
      if (input.isPublicStore !== undefined) patch.is_public_store = input.isPublicStore;
      if (input.listingPrice !== undefined) {
        if (
          input.listingPrice !== null &&
          (!Number.isFinite(input.listingPrice) || input.listingPrice <= 0)
        )
          throw new Error('Bitte einen positiven Shoppreis eingeben.');
        patch.listing_price = input.listingPrice;
      }
      const { data, error } = await this.supabase.client
        .from('catalog_products')
        .update(patch)
        .eq('id', productId)
        .eq('workspace_id', input.workspaceId)
        .select()
        .single();
      if (error || !data)
        throw error ?? new Error('Artikel wurde nicht gefunden oder ist nicht zugänglich.');
      this.pendingList?.invalidate();
      const product = this.mapProduct(data);
      if (
        this.workspace.currentWorkspace()?.id === input.workspaceId &&
        (!this.requestedWorkspaceId || this.requestedWorkspaceId === input.workspaceId)
      ) {
        this.products.update((products) =>
          products.map((entry) => {
            if (entry.workspace_id !== input.workspaceId) return entry;
            if (entry.id === productId) return { ...entry, ...product };
            if (!product.variant_group_id || entry.variant_group_id !== product.variant_group_id)
              return entry;
            return {
              ...entry,
              title: product.title,
              brand_id: product.brand_id,
              brand: product.brand,
              model: product.model,
              category_id: product.category_id,
              category: product.category,
              material: product.material,
              description: product.description,
              seo_title: product.seo_title,
              seo_description: product.seo_description,
              url_handle: product.url_handle,
            };
          }),
        );
      }
      return { data: product, error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return this.failure('Speichern des Artikels', error);
    }
  }

  async loadProductEntries(
    productId: string,
    workspaceId: string,
  ): Promise<MutationResult<CatalogProductEntry[]>> {
    try {
      if (this.workspace.currentWorkspace()?.id !== workspaceId)
        throw new Error('Das Konto wurde gewechselt.');
      const { data, error } = await this.supabase.client
        .from('purchase_lines')
        .select(
          '*, inventory_items!inventory_items_purchase_line_id_fkey(*), purchase:purchases!purchase_lines_purchase_id_fkey(id, title)',
        )
        .eq('workspace_id', workspaceId)
        .eq('catalog_product_id', productId)
        .order('created_at');
      if (error) throw error;
      const entries = (data ?? []) as CatalogProductEntry[];
      const itemIds = entries.flatMap((line) =>
        line.inventory_items
          .filter((item) => item.workspace_id === workspaceId && item.purchase_line_id === line.id)
          .map((item) => item.id),
      );
      if (!itemIds.length)
        return {
          data: entries.map((line) => ({ ...line, inventory_items: [] })),
          error: null,
          reportedBySyncStatus: false,
        };
      const states = await this.supabase.client
        .from('inventory_item_sale_states')
        .select('inventory_item_id, workspace_id, sale_state, active_sale_count, active_sale_id')
        .eq('workspace_id', workspaceId)
        .in('inventory_item_id', itemIds);
      if (states.error) throw states.error;
      const stateByItem = new Map(
        (states.data ?? []).map((state) => [state.inventory_item_id, state]),
      );
      return {
        data: entries.map((line) => ({
          ...line,
          inventory_items: line.inventory_items
            .filter(
              (item) => item.workspace_id === workspaceId && item.purchase_line_id === line.id,
            )
            .map((item) => {
              const state = stateByItem.get(item.id);
              return {
                ...item,
                sale_state: state?.sale_state as InventoryItem['sale_state'],
                active_sale_count: state?.active_sale_count ?? undefined,
                active_sale_id: state?.active_sale_id ?? null,
              };
            }),
        })),
        error: null,
        reportedBySyncStatus: false,
      };
    } catch (error: unknown) {
      return this.failure('Laden der Einkaufsherkunft', error);
    }
  }

  private includeCreatedProduct(product: CatalogProduct): void {
    this.pendingList?.invalidate();
    if (this.workspace && this.workspace.currentWorkspace()?.id !== product.workspace_id) return;
    if (this.requestedWorkspaceId && this.requestedWorkspaceId !== product.workspace_id) return;
    this.products.update((products) => [
      product,
      ...products.filter((entry) => entry.id !== product.id),
    ]);
  }

  private mapProduct(product: Record<string, unknown>): CatalogProduct {
    return product as unknown as CatalogProduct;
  }

  private failure<T>(operation: string, cause: unknown): MutationResult<T> {
    const error = this.syncStatus.report(operation, cause);
    return { data: null, error, reportedBySyncStatus: this.syncStatus.isCentrallyReported(error) };
  }
}
