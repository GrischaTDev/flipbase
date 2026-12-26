import '@angular/compiler';
import { signal, type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap, ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from '../../core/services/catalog.service';
import { InventoryService } from '../../core/services/inventory.service';
import { MediaService } from '../../core/services/media.service';
import { StockService } from '../../core/services/stock.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';
import { CatalogComponent } from './catalog.component';
import { ArticleLifecycleService } from './services/article-lifecycle.service';
import { ArticleMediaCleanupService } from './services/article-media-cleanup.service';
import type { ArticlesListCriteria, ArticlesPage } from './models/articles-page.models';
import { ArticlesListStore } from './services/articles-list.store';
import { CatalogViewStateService } from './services/catalog-view-state.service';

const row: ReturnType<CatalogComponent['rows']>[number] = {
  key: 'catalog:product',
  id: 'product',
  kind: 'catalog',
  title: 'Kamera',
  brand: null,
  ean: null,
  category: null,
  imagePath: null,
  detailLink: '/catalog/product',
  onHand: 3,
  available: 3,
  reserved: 0,
  sellableQuantity: 3,
  inventoryValue: 45,
  archivedAt: null,
  canOfferDelete: false,
};

function setup() {
  const workspace = signal<{ id: string } | null>({ id: 'own' });
  const confirm = vi.fn().mockResolvedValue(true);
  const archive = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const cleanup = vi.fn().mockResolvedValue({ completed: 0, pending: 0, failed: 0 });
  const page = signal<ArticlesPage | null>(null);
  let criteria!: Signal<ArticlesListCriteria>;
  const navigate = vi.fn().mockResolvedValue(true);
  const routeParams = convertToParamMap({});
  const queryParams = new BehaviorSubject(routeParams);
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: routeParams }, queryParamMap: queryParams },
      },
      { provide: Router, useValue: { navigate } },
      {
        provide: CatalogViewStateService,
        useValue: { searchFor: () => '', rememberSearch: vi.fn() },
      },
      {
        provide: TablePreferencesService,
        useValue: {
          getTableConfig: () => ({ columns: [], sortOptions: [] }),
          getTablePreferences: () =>
            signal({ columns: [], sort: { field: 'title', direction: 'asc' } }),
        },
      },
      {
        provide: ArticlesListStore,
        useValue: {
          page,
          connect: (connected: Signal<ArticlesListCriteria>) => (criteria = connected),
        },
      },
      { provide: CatalogService, useValue: { refreshProducts: refresh } },
      { provide: InventoryService, useValue: { refreshInventory: refresh } },
      { provide: StockService, useValue: { refreshPositions: refresh } },
      { provide: MediaService, useValue: { getMediaUrl: () => null, reportMediaFailure: vi.fn() } },
      { provide: ConfirmDialogService, useValue: { frage: confirm } },
      {
        provide: ArticleLifecycleService,
        useValue: {
          pendingIds: signal(new Set<string>()),
          setArchived: archive,
          deleteUnused: remove,
        },
      },
      {
        provide: ArticleMediaCleanupService,
        useValue: { status: signal(null), error: signal(null), retry: cleanup },
      },
    ],
  });
  const component = TestBed.runInInjectionContext(() => new CatalogComponent());
  return {
    component,
    workspace,
    confirm,
    archive,
    remove,
    refresh,
    cleanup,
    page,
    criteria,
    queryParams,
    navigate,
  };
}

describe('Artikelaktionen', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('fragt Suche, Filter und Sortierung der Ansicht ab', () => {
    const { component, criteria, queryParams } = setup();
    expect(criteria()).toMatchObject({ search: '', view: 'all' });
    component.searchControl.setValue('Kamera');
    queryParams.next(convertToParamMap({ view: 'archive' }));
    expect(criteria()).toEqual({
      search: 'Kamera',
      view: 'archive',
      sort: { field: 'title', direction: 'asc' },
      linkedEntryId: null,
    });
  });

  it('zeigt die Summen aller Treffer und führt Stammartikel und Einzelstücke zu ihrer Seite', () => {
    const { component, page } = setup();
    expect(component.metrics().map((metric) => metric.value)).toEqual([0, null, null, null]);
    page.set({
      page: 1,
      pageSize: 50,
      total: 3000,
      onHand: 2990,
      reserved: 12,
      inventoryValue: 45_000.5,
      rows: [row, { ...row, id: 'piece', kind: 'item' }],
    });
    expect(component.metrics().map((metric) => metric.value)).toEqual([3000, 2990, 12, 45_000.5]);
    expect(component.rows().map(({ key, detailLink }) => [key, detailLink])).toEqual([
      ['catalog:product', '/catalog/product'],
      ['item:piece', '/inventory/piece'],
    ]);
  });

  it('zeigt Auf Lager als Status und hält reservierte Stücke vom Verkauf ausgeschlossen', () => {
    const { component } = setup();
    const reserved = { ...row, onHand: 1, available: 0, reserved: 1, sellableQuantity: 0 };
    expect(component.statusLabel(reserved)).toBe('Reserviert');
    expect(component.canSell(reserved)).toBe(false);
    expect(component.statusLabel(row)).toBe('Auf Lager');
    expect(component.statusLabel({ ...row, onHand: null })).toBe('Zu prüfen');
    expect(component.statusLabel({ ...row, onHand: 0, available: 0 })).toBe('Ohne Bestand');
    expect(component.statusLabel({ ...row, archivedAt: '2026-10-13' })).toBe('Archiviert');
  });

  it('nennt Bestand und Wert vor der Archivierung und lädt die Tabelle danach neu', async () => {
    const { component, confirm, archive, refresh } = setup();
    await component.setArchived(row);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        titel: 'Artikel archivieren?',
        text: expect.stringContaining('3 Stück Bestand'),
      }),
    );
    expect(confirm.mock.calls[0]?.[0].text).toContain('45,00');
    expect(archive).toHaveBeenCalledWith('own', 'catalog', 'product', true);
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(component.actionMessage()).toBe('Artikel archiviert.');
  });

  it('zeigt einen Fehler und lässt den Artikel ohne Erfolgsmeldung stehen', async () => {
    const { component, archive } = setup();
    archive.mockRejectedValueOnce(new Error('Reservierung offen'));
    await component.setArchived(row);
    expect(component.actionError()).toBe('Reservierung offen');
    expect(component.actionMessage()).toBeNull();
  });

  it('ignoriert eine verspätete Antwort nach einem Workspacewechsel', async () => {
    const { component, archive, workspace, refresh } = setup();
    let finish!: () => void;
    archive.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = component.setArchived(row);
    await Promise.resolve();
    workspace.set({ id: 'other' });
    finish();
    await pending;
    expect(refresh).not.toHaveBeenCalled();
    expect(component.actionMessage()).toBeNull();
  });

  it('bietet Löschen nur für wahrscheinliche Fehleingaben an und startet die Bildbereinigung', async () => {
    const { component, remove, cleanup } = setup();
    await component.deleteUnused(row);
    expect(remove).not.toHaveBeenCalled();
    await component.deleteUnused({ ...row, canOfferDelete: true });
    expect(remove).toHaveBeenCalledWith('own', 'catalog', 'product');
    expect(cleanup).toHaveBeenCalledWith('own');
  });

  it('liest die Liste nach dem Löschen neu und behält die Suche', async () => {
    const { component, remove, refresh } = setup();
    component.searchControl.setValue('Kamera');
    let finish!: () => void;
    remove.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));

    const deleting = component.deleteUnused({ ...row, canOfferDelete: true });
    await Promise.resolve();
    expect(refresh).not.toHaveBeenCalled();
    finish();
    await deleting;

    expect(refresh).toHaveBeenCalledTimes(3);
    expect(refresh).toHaveBeenCalledWith('own');
    expect(component.searchControl.value).toBe('Kamera');
    expect(component.actionMessage()).toBe('Artikel gelöscht.');
  });

  it('meldet abgelehntes Löschen und lädt die Liste nicht neu', async () => {
    const { component, remove, refresh } = setup();
    remove.mockRejectedValueOnce(new Error('Artikel wird noch verwendet.'));

    await component.deleteUnused({ ...row, canOfferDelete: true });

    expect(component.actionError()).toBe('Artikel wird noch verwendet.');
    expect(component.actionMessage()).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('ändert nach einem Workspacewechsel nichts durch eine verspätete Löschantwort', async () => {
    const { component, remove, workspace, refresh, cleanup } = setup();
    let finish!: () => void;
    remove.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    const deleting = component.deleteUnused({ ...row, canOfferDelete: true });
    await Promise.resolve();
    workspace.set({ id: 'other' });
    finish();
    await deleting;

    expect(component.actionMessage()).toBeNull();
    expect(cleanup).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('führt verkaufbare Einzelstücke zum vorbelegten Verkaufsformular', () => {
    const { component, navigate } = setup();
    const itemRow = {
      ...row,
      key: 'item:item-1',
      id: 'item-1',
      kind: 'item' as const,
      title: 'Controller',
      available: 1,
      sellableQuantity: 1,
    };

    expect(component.canSell(itemRow)).toBe(true);
    component.openSale(itemRow);
    expect(navigate).toHaveBeenCalledWith(['/sales/new'], {
      state: {
        saleTarget: { kind: 'inventory_item', inventoryItemId: 'item-1', title: 'Controller' },
        returnUrl: '/catalog?view=stock',
      },
    });
    expect(component.canSell({ ...itemRow, archivedAt: '2026-09-24T00:00:00Z' })).toBe(false);
  });
});
