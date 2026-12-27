import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SellableItemRef } from '../../core/models/store.models';
import { AuthService } from '../../core/services/auth.service';
import { CatalogService } from '../../core/services/catalog.service';
import { CompanyProfileService } from '../../core/services/company-profile.service';
import { InventoryService } from '../../core/services/inventory.service';
import { LastKnownValuesService } from '../../core/services/last-known-values.service';
import { MediaService } from '../../core/services/media.service';
import { PurchaseService } from '../../core/services/purchase.service';
import { StockService } from '../../core/services/stock.service';
import { StoreService } from '../../core/services/store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { preloadStoreItem, preloadStorePage } from './preload-store-pages';
import { storeProductPhotosKey } from './services/store-product-photos';

describe('Shopseiten vorbereiten', () => {
  const product: SellableItemRef = {
    id: 'product-1',
    workspaceId: 'ws-1',
    kind: 'catalog_product',
    title: 'Kamera',
    unitPrice: 95,
    availableQuantity: 2,
  };
  const loaded = signal<string | null>(null);
  const load = vi.fn();
  const loadProductMedia = vi.fn();
  const preloadMedia = vi.fn();
  const currentWorkspace = signal({ id: 'ws-1', shop_enabled: true });
  const item = { withImages: true, isCurrent: () => true, params: { id: product.id } };

  beforeEach(() => {
    loaded.set(null);
    currentWorkspace.set({ id: 'ws-1', shop_enabled: true });
    load.mockReset().mockResolvedValue(undefined);
    preloadMedia.mockReset().mockResolvedValue(undefined);
    loadProductMedia.mockReset().mockResolvedValue([
      {
        id: 'photo-1',
        catalog_product_id: product.id,
        workspace_id: 'ws-1',
        is_primary: true,
        sort_order: 0,
        storage_path: 'a.webp',
      },
    ]);
    const list = (method: string) => ({ loadedWorkspaceId: loaded, [method]: load });
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        { provide: WorkspaceService, useValue: { currentWorkspace } },
        {
          provide: StoreService,
          useValue: { ...list('loadFromSupabase'), publicProducts: signal([product]) },
        },
        { provide: CompanyProfileService, useValue: list('load') },
        { provide: CatalogService, useValue: list('loadProducts') },
        { provide: StockService, useValue: list('loadPositions') },
        { provide: InventoryService, useValue: list('loadInventory') },
        { provide: PurchaseService, useValue: list('loadPurchases') },
        { provide: MediaService, useValue: { loadProductMedia, preloadMedia } },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('liest nur, was noch fehlt, und ohne aktiven Shop keine Artikel', async () => {
    const injector = TestBed.inject(Injector);
    await preloadStorePage(injector);
    expect(load).toHaveBeenCalledTimes(6);

    load.mockClear();
    currentWorkspace.set({ id: 'ws-1', shop_enabled: false });
    await preloadStorePage(injector);
    expect(load).toHaveBeenCalledTimes(2);

    load.mockClear();
    loaded.set('ws-1');
    await preloadStorePage(injector);
    expect(load).not.toHaveBeenCalled();
  });

  it('übergibt die Produktbilder der geöffneten Artikelseite', async () => {
    await preloadStoreItem(TestBed.inject(Injector), item);
    expect(
      TestBed.inject(LastKnownValuesService).read(storeProductPhotosKey(product)),
    ).toMatchObject([{ id: 'photo-1', path: 'a.webp' }]);
    expect(preloadMedia).toHaveBeenCalledWith(['a.webp'], true);
  });

  it('bereitet die Bilder auch vor, wenn eine andere Angabe nicht lädt', async () => {
    load.mockRejectedValue(new Error('offline'));
    await preloadStoreItem(TestBed.inject(Injector), item);
    expect(preloadMedia).toHaveBeenCalledWith(['a.webp'], true);
  });
});
