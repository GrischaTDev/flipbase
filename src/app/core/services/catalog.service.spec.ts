import '@angular/compiler';
import { signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listQuery } from '../../../test-support/list-query.fixture';
import { CatalogService } from './catalog.service';
import { CatalogProduct } from '../models/flipbase.models';
import { SyncStatusService } from './sync-status.service';

const product: CatalogProduct = {
  id: 'product-1',
  workspace_id: 'workspace-1',
  title: 'LED-Lampe',
  tracking_mode: 'quantity',
  is_public_store: false,
};

describe('CatalogService', () => {
  it('verwendet für Artikellisten die kleine Vorschau des Produktbilds', () => {
    const path = 'catalog-products/workspace-1/product-1/a.jpg';
    const getProductThumbnailUrl = vi.fn(() => 'https://images/thumbnail');
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([{ ...product, primary_media_path: path }]),
      media: { getProductThumbnailUrl },
    });

    expect(service.imageUrls()).toEqual({ [product.id]: 'https://images/thumbnail' });
    expect(getProductThumbnailUrl).toHaveBeenCalledExactlyOnceWith(path);
  });

  it('lädt eigene Variantenbilder mit Vorrang vor den Bildern der Gruppe', async () => {
    const root = {
      ...product,
      variant_group_id: product.id,
      catalog_product_media: [
        {
          storage_path: 'root.webp',
          is_primary: true,
          sort_order: 0,
          created_at: '',
          id: 'root-media',
        },
      ],
    };
    const own = {
      ...product,
      id: 'own',
      variant_group_id: product.id,
      catalog_product_media: [
        {
          storage_path: 'own.webp',
          is_primary: true,
          sort_order: 0,
          created_at: '',
          id: 'own-media',
        },
      ],
    };
    const inherited = {
      ...product,
      id: 'inherited',
      variant_group_id: product.id,
      catalog_product_media: [],
    };
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      isLoading: signal(false),
      loadError: signal<Error | null>(null),
      loadedWorkspaceId: signal<string | null>(null),
      loadRequestId: 0,
      workspace: {
        currentWorkspace: () => ({
          id: product.workspace_id,
          shop_enabled: true,
          shop_entitled: true,
        }),
      },
      supabase: {
        client: {
          from: () => listQuery(() => ({ data: [root, own, inherited], error: null })),
        },
      },
    });

    await service.loadProducts(product.workspace_id);

    expect(service.products().map((entry) => entry.primary_media_path)).toEqual([
      'root.webp',
      'own.webp',
      'root.webp',
    ]);
  });

  it('ändert eigene Variantenbilder, ohne die Bilder anderer Varianten zu überschreiben', () => {
    const root = { ...product, variant_group_id: product.id, primary_media_path: 'root.webp' };
    const child = {
      ...product,
      id: 'child',
      variant_group_id: product.id,
      primary_media_path: 'root.webp',
    };
    const other = {
      ...product,
      id: 'other',
      variant_group_id: product.id,
      primary_media_path: 'own.webp',
    };
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([root, child, other]),
      workspace: { currentWorkspace: () => ({ id: product.workspace_id }) },
    });

    service.updateProductPrimaryMedia(child.id, product.workspace_id, 'child.webp');
    expect(service.products().map((entry) => entry.primary_media_path)).toEqual([
      'root.webp',
      'child.webp',
      'own.webp',
    ]);

    service.updateProductPrimaryMedia(root.id, product.workspace_id, 'new-root.webp');
    expect(service.products().map((entry) => entry.primary_media_path)).toEqual([
      'new-root.webp',
      'child.webp',
      'own.webp',
    ]);
  });
  it('fügt eine Größenvariante hinzu und ordnet den bisherigen Artikel derselben Gruppe zu', async () => {
    const source = {
      ...product,
      size: '39',
      variant_group_id: null,
      primary_media_path: 'shoe.webp',
    };
    const variant = { ...product, id: 'product-2', size: '40', variant_group_id: product.id };
    const rpc = vi.fn(async () => ({ data: variant, error: null }));
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([source]),
      workspace: { currentWorkspace: () => ({ id: product.workspace_id }) },
      syncStatus: new SyncStatusService(),
      supabase: { client: { rpc } },
    });

    const result = await service.createVariant({
      workspaceId: product.workspace_id,
      sourceProductId: product.id,
      size: '40',
      color: '',
      ean: '',
      sku: '',
      listingPrice: null,
    });

    expect(result.error).toBeNull();
    expect(rpc).toHaveBeenCalledWith(
      'create_catalog_product_variant',
      expect.objectContaining({ p_size: '40' }),
    );
    expect(service.products().map((entry) => entry.variant_group_id)).toEqual([
      product.id,
      product.id,
    ]);
    expect(service.products()[0].primary_media_path).toBe('shoe.webp');
  });
  it('übernimmt bei neuen Varianten die allgemeinen Bilder statt der Farbe der Ausgangsvariante', async () => {
    const root = { ...product, variant_group_id: product.id, primary_media_path: 'root.webp' };
    const source = {
      ...product,
      id: 'blue',
      variant_group_id: product.id,
      primary_media_path: 'blue.webp',
    };
    const variant = { ...product, id: 'red', variant_group_id: product.id };
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([root, source]),
      workspace: { currentWorkspace: () => ({ id: product.workspace_id }) },
      supabase: { client: { rpc: async () => ({ data: variant, error: null }) } },
    });

    const result = await service.createVariant({
      workspaceId: product.workspace_id,
      sourceProductId: source.id,
      size: '',
      color: 'Rot',
      ean: '',
      sku: '',
      listingPrice: null,
    });

    expect(result.data?.primary_media_path).toBe('root.webp');
  });
  it('fügt die verspätete Anlage aus A nicht in den geladenen Workspace B ein', async () => {
    let complete: ((value: { data: CatalogProduct; error: null }) => void) | undefined;
    const second = { ...product, id: 'product-2', workspace_id: 'workspace-2' };
    let activeId = product.workspace_id;
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([product]),
      loadedWorkspaceId: signal<string | null>('workspace-1'),
      isLoading: signal(false),
      loadError: signal(null),
      loadRequestId: 0,
      workspace: {
        currentWorkspace: () => ({
          id: activeId,
          shop_enabled: true,
          shop_entitled: true,
        }),
      },
      syncStatus: new SyncStatusService(),
      supabase: {
        client: {
          from: () => ({
            insert: () => ({
              select: () => ({
                single: () =>
                  new Promise((resolve) => {
                    complete = resolve;
                  }),
              }),
            }),
            ...listQuery(() => ({ data: [second], error: null })),
          }),
        },
      },
    });
    const creation = service.createProduct({
      workspaceId: product.workspace_id,
      title: product.title,
    });
    activeId = 'workspace-2';
    await service.loadProducts('workspace-2');
    complete?.({ data: product, error: null });
    expect((await creation).data).toEqual(product);
    expect(service.products()).toEqual([{ ...second, primary_media_path: null }]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('übernimmt einen bestätigten Katalogartikel in den lokalen Zustand', async () => {
    const insert = vi.fn(() => ({
      select: () => ({ single: async () => ({ data: product, error: null }) }),
    }));
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      syncStatus: new SyncStatusService(),
      supabase: {
        client: {
          from: () => ({
            insert,
          }),
        },
      },
    });

    const result = await service.createProduct({
      workspaceId: product.workspace_id,
      title: product.title,
      condition: 'new',
      conditionNotes: ' originalverpackt ',
    });

    expect(result).toMatchObject({ data: product, error: null, reportedBySyncStatus: false });
    expect(service.products()).toEqual([product]);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        tracking_mode: 'quantity',
        condition: 'new',
        condition_notes: 'originalverpackt',
      }),
    );
  });

  it('speichert die erweiterten Produktmerkmale ohne Einkaufspreise', async () => {
    let payload: Record<string, unknown> | undefined;
    const insert = vi.fn((value: Record<string, unknown>) => {
      payload = value;
      return {
        select: () => ({ single: async () => ({ data: product, error: null }) }),
      };
    });
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      syncStatus: new SyncStatusService(),
      supabase: { client: { from: () => ({ insert }) } },
    });

    await service.createProduct({
      workspaceId: product.workspace_id,
      title: product.title,
      sku: ' FB-100 ',
      size: ' 42 ',
      color: ' Schwarz ',
      material: ' Leder ',
      description: ' Sneaker mit Karton ',
    });

    expect(payload).toMatchObject({
      sku: 'FB-100',
      size: '42',
      color: 'Schwarz',
      material: 'Leder',
      description: 'Sneaker mit Karton',
    });
    expect(payload).not.toHaveProperty('purchase_price');
  });

  it('sendet beim Anlegen Verweise und keinen abgeleiteten Kategorie- oder Markentext', async () => {
    let payload: Record<string, unknown> | undefined;
    const insert = vi.fn((value: Record<string, unknown>) => {
      payload = value;
      return {
        select: () => ({
          single: async () => ({
            data: {
              ...product,
              category_id: 'el-6-6',
              category: 'Elektronik > Computer > Laptops',
              brand_id: 'brand-1',
              brand: 'Lenovo',
            },
            error: null,
          }),
        }),
      };
    });
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      syncStatus: new SyncStatusService(),
      supabase: { client: { from: () => ({ insert }) } },
    });

    const result = await service.createProduct({
      workspaceId: product.workspace_id,
      title: product.title,
      categoryId: 'el-6-6',
      brandId: 'brand-1',
    });

    expect(payload).toMatchObject({ category_id: 'el-6-6', brand_id: 'brand-1' });
    expect(payload).not.toHaveProperty('category');
    expect(payload).not.toHaveProperty('brand');
    expect(result.data).toMatchObject({
      category: 'Elektronik > Computer > Laptops',
      brand: 'Lenovo',
    });
  });

  it('übernimmt beim Anlegen ohne Markenverweis den alten Markentext für den Trigger', async () => {
    let payload: Record<string, unknown> | undefined;
    const insert = vi.fn((value: Record<string, unknown>) => {
      payload = value;
      return {
        select: () => ({
          single: async () => ({ data: product, error: null }),
        }),
      };
    });
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      syncStatus: new SyncStatusService(),
      supabase: { client: { from: () => ({ insert }) } },
    });

    await service.createProduct({
      workspaceId: product.workspace_id,
      title: product.title,
      brand: ' Anker ',
    });

    expect(payload).toMatchObject({ brand: 'Anker', brand_id: null, category_id: null });
  });

  it('prüft viele EAN in begrenzten Abfragen und bricht bei einem Fehler ab', async () => {
    const eans = Array.from({ length: 201 }, (_, index) => `ean-${index}`);
    const find = vi.fn(async (_column: string, requested: string[]) => ({
      data: requested.filter((ean) => ean === 'ean-1' || ean === 'ean-200').map((ean) => ({ ean })),
      error: null as Error | null,
    }));
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      workspace: { currentWorkspace: () => ({ id: product.workspace_id }) },
      syncStatus: new SyncStatusService(),
      supabase: { client: { from: () => ({ select: () => ({ eq: () => ({ in: find }) }) }) } },
    });

    expect(await service.findExistingEans([...eans, 'ean-1'])).toEqual(
      new Set(['ean-1', 'ean-200']),
    );
    expect(find.mock.calls.map(([, requested]) => requested.length)).toEqual([200, 1]);

    find.mockResolvedValueOnce({ data: [], error: new Error('offline') });
    await expect(service.findExistingEans(['ean-1'])).rejects.toThrow('offline');
  });

  it('stellt einen Ladefehler für die Artikelstammdaten bereit', async () => {
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      isLoading: signal(false),
      loadError: signal<Error | null>(null),
      loadedWorkspaceId: signal<string | null>(null),
      loadRequestId: 0,
      workspace: {
        currentWorkspace: () => ({
          id: product.workspace_id,
          shop_enabled: true,
          shop_entitled: true,
        }),
      },
      syncStatus: new SyncStatusService(),
      supabase: {
        client: {
          from: () => listQuery(() => ({ data: null, error: new Error('Nicht erreichbar') })),
        },
      },
    });

    await service.loadProducts(product.workspace_id);

    expect(service.isLoading()).toBe(false);
    expect(service.loadError()?.message).toContain('Nicht erreichbar');
  });

  it('ignoriert eine verspätete Antwort des zuvor aktiven Workspace', async () => {
    const products = signal<CatalogProduct[]>([product]);
    const loadedWorkspaceId = signal<string | null>('workspace-1');
    const responses = new Map<
      string,
      (result: { data: CatalogProduct[]; error: Error | null }) => void
    >();
    let activeId = product.workspace_id;
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products,
      isLoading: signal(false),
      loadError: signal<Error | null>(null),
      loadedWorkspaceId,
      loadRequestId: 0,
      workspace: {
        currentWorkspace: () => ({
          id: activeId,
          shop_enabled: true,
          shop_entitled: true,
        }),
      },
      syncStatus: new SyncStatusService(),
      supabase: {
        client: {
          from: () =>
            listQuery(
              (workspaceId) =>
                new Promise<{ data: CatalogProduct[]; error: Error | null }>((resolve) =>
                  responses.set(workspaceId, resolve),
                ),
            ),
        },
      },
    });
    const firstLoad = service.loadProducts('workspace-1');
    activeId = 'workspace-2';
    const secondLoad = service.loadProducts('workspace-2');
    expect(products()).toEqual([]);
    expect(loadedWorkspaceId()).toBeNull();
    const secondProduct = { ...product, id: 'product-2', workspace_id: 'workspace-2' };

    responses.get('workspace-2')?.({ data: [secondProduct], error: null });
    await secondLoad;
    responses.get('workspace-1')?.({ data: [product], error: null });
    await firstLoad;

    expect(products()).toEqual([{ ...secondProduct, primary_media_path: null }]);
    expect(loadedWorkspaceId()).toBe('workspace-2');
    expect(service.isLoading()).toBe(false);
    expect(service.loadError()).toBeNull();
  });
});

// Änderungen dürfen ausschließlich den Artikelstamm und dessen Workspace betreffen.
describe('CatalogService.updateProduct', () => {
  function setup() {
    const activeWorkspace = signal({ id: 'workspace-1' });
    const stored = {
      ...product,
      title: 'Alter Titel',
      primary_media_path: 'images/one.webp',
      condition: 'used' as const,
      listing_price: 9,
    };
    const single = vi.fn(
      async (): Promise<{ data: CatalogProduct | null; error: Error | null }> => ({
        data: { ...stored, title: 'Neuer Titel' },
        error: null,
      }),
    );
    const eq = vi.fn();
    eq.mockImplementation(() => ({ eq, select: () => ({ single }) }));
    const update = vi.fn((payload: Record<string, unknown>) => {
      void payload;
      return { eq };
    });
    const insert = vi.fn();
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      workspace: { currentWorkspace: activeWorkspace },
      products: signal<CatalogProduct[]>([stored]),
      requestedWorkspaceId: 'workspace-1',
      syncStatus: new SyncStatusService(),
      supabase: { client: { from: vi.fn(() => ({ update, insert })) } },
    });
    return { service, activeWorkspace, stored, single, eq, update, insert };
  }

  it('aktualisiert statt anzulegen und begrenzt die Abfrage auf ID und Workspace', async () => {
    const { service, update, eq, insert, stored } = setup();
    const result = await service.updateProduct(product.id, {
      workspaceId: product.workspace_id,
      title: ' Neuer Titel ',
      description: ' Text ',
    });
    expect(result.error).toBeNull();
    expect(update).toHaveBeenCalledExactlyOnceWith({ title: 'Neuer Titel', description: 'Text' });
    expect(eq.mock.calls).toEqual([
      ['id', product.id],
      ['workspace_id', product.workspace_id],
    ]);
    expect(insert).not.toHaveBeenCalled();
    expect(service.products()).toEqual([{ ...stored, title: 'Neuer Titel' }]);
  });

  it('speichert Verweise inklusive explizitem Leeren und sendet keine camelCase-Felder', async () => {
    const { service, update } = setup();

    const result = await service.updateProduct(product.id, {
      workspaceId: product.workspace_id,
      categoryId: null,
      brandId: 'brand-1',
    });

    expect(result.error).toBeNull();
    expect(update).toHaveBeenCalledExactlyOnceWith({ category_id: null, brand_id: 'brand-1' });
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty('categoryId');
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty('brandId');
  });

  it('blockiert einen bereits gewechselten Workspace vor dem Schreiben', async () => {
    const { service, activeWorkspace, update } = setup();
    activeWorkspace.set({ id: 'workspace-2' });
    const result = await service.updateProduct(product.id, {
      workspaceId: product.workspace_id,
      title: 'Neu',
    });
    expect(result.error?.message).toContain('Konto');
    expect(update).not.toHaveBeenCalled();
  });

  it('übernimmt eine verspätete Speicherantwort nicht in den neuen Workspace', async () => {
    const { service, activeWorkspace, single, stored } = setup();
    let complete!: (value: { data: CatalogProduct; error: null }) => void;
    single.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const save = service.updateProduct(product.id, {
      workspaceId: product.workspace_id,
      title: 'Neu',
    });
    activeWorkspace.set({ id: 'workspace-2' });
    const other = { ...stored, id: 'other', workspace_id: 'workspace-2' };
    service.products.set([other]);
    complete({ data: { ...stored, title: 'Neu' }, error: null });
    expect((await save).error).toBeNull();
    expect(service.products()).toEqual([other]);
  });

  it.each(['error', 'missing', 'throw'] as const)(
    'lässt lokale Daten bei %s unverändert',
    async (failure) => {
      const { service, single, stored } = setup();
      if (failure === 'throw') single.mockRejectedValueOnce(new Error('Offline'));
      else
        single.mockResolvedValueOnce({
          data: null,
          error: failure === 'error' ? new Error('Offline') : null,
        });
      const result = await service.updateProduct(product.id, {
        workspaceId: product.workspace_id,
        title: 'Neu',
      });
      expect(result.error).toBeInstanceOf(Error);
      expect(service.products()).toEqual([stored]);
    },
  );
});

describe('CatalogService.loadProductEntries', () => {
  it('liest echte Stückbeziehungen samt Verkaufszustand innerhalb des Workspace', async () => {
    const item = {
      id: 'item-1',
      workspace_id: product.workspace_id,
      purchase_line_id: 'line-1',
      title: 'Historisches Stück',
    };
    const entries = [
      {
        id: 'line-1',
        workspace_id: product.workspace_id,
        catalog_product_id: product.id,
        title_snapshot: 'Alter Einkaufstext',
        inventory_items: [
          item,
          { ...item, id: 'wrong-workspace', workspace_id: 'foreign' },
          { ...item, id: 'wrong-line', purchase_line_id: 'other' },
        ],
        purchase: { id: 'purchase-1', title: 'Einkauf' },
      },
    ];
    const order = vi.fn(async () => ({ data: entries, error: null }));
    const filterIds = vi.fn(async () => ({
      data: [
        {
          inventory_item_id: item.id,
          workspace_id: product.workspace_id,
          sale_state: 'sold',
          active_sale_count: 1,
          active_sale_id: 'sale-1',
        },
      ],
      error: null,
    }));
    const eq = vi.fn();
    eq.mockImplementation(() => ({ eq, order, in: filterIds }));
    const from = vi.fn(() => ({ select: () => ({ eq }) }));
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      workspace: { currentWorkspace: () => ({ id: product.workspace_id }) },
      syncStatus: new SyncStatusService(),
      supabase: { client: { from } },
    });
    const result = await service.loadProductEntries(product.id, product.workspace_id);
    expect(result.error).toBeNull();
    expect(from.mock.calls).toEqual([['purchase_lines'], ['inventory_item_sale_states']]);
    expect(eq.mock.calls).toEqual([
      ['workspace_id', product.workspace_id],
      ['catalog_product_id', product.id],
      ['workspace_id', product.workspace_id],
    ]);
    expect(filterIds).toHaveBeenCalledExactlyOnceWith('inventory_item_id', [item.id]);
    expect(result.data?.[0].inventory_items).toEqual([
      { ...item, sale_state: 'sold', active_sale_count: 1, active_sale_id: 'sale-1' },
    ]);
    expect(result.data?.[0].title_snapshot).toBe('Alter Einkaufstext');
  });
});

describe('CatalogService.loadProduct', () => {
  it('lädt Details direkt per Kennung unabhängig vom geladenen Katalog', async () => {
    const maybeSingle = vi.fn(async () => ({ data: product, error: null }));
    const eq = vi.fn();
    eq.mockImplementation(() => ({ eq, maybeSingle }));
    const from = vi.fn(() => ({ select: () => ({ eq }) }));
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      workspace: { currentWorkspace: () => ({ id: product.workspace_id }) },
      syncStatus: new SyncStatusService(),
      supabase: { client: { from } },
    });
    expect((await service.loadProduct(product.id, product.workspace_id)).data).toEqual(product);
    expect(eq.mock.calls).toEqual([
      ['workspace_id', product.workspace_id],
      ['id', product.id],
    ]);
    expect(service.products()).toEqual([]);
  });
});

it('aktualisiert das Hauptbild nur im passenden Workspace und kann es leeren', () => {
  const service = Object.create(CatalogService.prototype) as CatalogService;
  const workspace = signal({ id: product.workspace_id });
  const original = { ...product, primary_media_path: 'old.png' };
  const other = { ...product, workspace_id: 'foreign', primary_media_path: 'other.png' };
  Object.assign(service, {
    products: signal([original, other]),
    workspace: { currentWorkspace: workspace },
  });
  service.updateProductPrimaryMedia(product.id, product.workspace_id, 'new.png');
  expect(service.products()[0]?.primary_media_path).toBe('new.png');
  expect(original.primary_media_path).toBe('old.png');
  expect(service.products()[1]).toBe(other);
  service.updateProductPrimaryMedia(product.id, product.workspace_id, null);
  expect(service.products()[0]?.primary_media_path).toBeNull();
  workspace.set({ id: 'foreign' });
  service.updateProductPrimaryMedia(product.id, product.workspace_id, 'stale.png');
  expect(service.products()[0]?.primary_media_path).toBeNull();
});

it('überspringt Katalogabfragen bei ausgeschaltetem Shop und verwirft veraltete Listen', async () => {
  const from = vi.fn();
  const service = Object.create(CatalogService.prototype) as CatalogService;
  Object.assign(service, {
    products: signal([product]),
    loadedWorkspaceId: signal(product.workspace_id),
    isLoading: signal(false),
    loadError: signal(null),
    loadRequestId: 0,
    workspace: {
      currentWorkspace: () => ({
        id: product.workspace_id,
        shop_enabled: false,
        shop_entitled: true,
      }),
    },
    supabase: { client: { from } },
  });
  await service.loadProducts(product.workspace_id);
  expect(from).not.toHaveBeenCalled();
  expect(service.products()).toEqual([]);
  expect(service.loadedWorkspaceId()).toBeNull();
  expect(service.isLoading()).toBe(false);
});

describe('CatalogService: Vorbereitung einer Seite', () => {
  function createPreparedCatalog() {
    const readList = vi.fn<() => { data: readonly CatalogProduct[] | null; error: Error | null }>(
      () => ({ data: [product], error: null }),
    );
    const service = Object.create(CatalogService.prototype) as CatalogService;
    Object.assign(service, {
      products: signal<CatalogProduct[]>([]),
      isLoading: signal(false),
      loadError: signal<Error | null>(null),
      loadedWorkspaceId: signal<string | null>(null),
      loadRequestId: 0,
      workspace: { currentWorkspace: () => ({ id: product.workspace_id, shop_enabled: true }) },
      syncStatus: new SyncStatusService(),
      supabase: {
        client: {
          from: () => listQuery(readList),
          rpc: async () => ({ data: 1, error: null }),
        },
      },
    });
    return { service, readList };
  }

  it('liest für die geöffnete Seite nicht ein zweites Mal', async () => {
    const { service, readList } = createPreparedCatalog();
    await service.prepareProducts(product.workspace_id);
    expect(service.products()).toHaveLength(1);
    readList.mockClear();

    await service.loadProducts(product.workspace_id);
    expect(readList).not.toHaveBeenCalled();
    await service.loadProducts(product.workspace_id);
    expect(readList).toHaveBeenCalled();
  });

  it('liest nach einer Änderung oder einem Fehler neu', async () => {
    const { service, readList } = createPreparedCatalog();
    await service.prepareProducts(product.workspace_id);
    service.updateProductPrimaryMedia(product.id, product.workspace_id, 'neu.webp');
    readList.mockClear();
    await service.loadProducts(product.workspace_id);
    expect(readList).toHaveBeenCalled();

    readList.mockReturnValueOnce({ data: null, error: new Error('Offline') });
    await service.prepareProducts(product.workspace_id);
    expect(service.loadError()).not.toBeNull();
    await service.loadProducts(product.workspace_id);
    expect(service.loadError()).toBeNull();
  });
});
