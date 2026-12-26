import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';
import { InventoryService } from './inventory.service';
import { MediaService } from './media.service';
import { PurchaseService } from './purchase.service';
import { SourcesService } from './sources.service';
import { StockService } from './stock.service';
import { SupabaseService } from './supabase.service';
import { SuppliersService } from './suppliers.service';
import { SyncStatusService } from './sync-status.service';
import { WebhookService } from './webhook.service';
import { WorkspaceService } from './workspace.service';

type StoredRow = Record<string, unknown>;

/** Antwortet blockweise wie die Datenbank und nennt den Prüfwert der angefragten Liste. */
class BlockDatabase {
  readonly tables = new Map<string, StoredRow[]>();
  readonly requests: { table: string; rows: number }[] = [];
  readonly checkedLists = new Set<string>();
  beforeBlock: (block: number) => void = () => undefined;
  revision = 1;

  readonly client = {
    from: (table: string) => {
      let after: { column: string; value: string } | null = null;
      let orderedBy = '';
      const query = {
        select: () => query,
        eq: () => query,
        gt: (column: string, value: string) => {
          after = { column, value };
          return query;
        },
        order: (column: string) => {
          orderedBy = column;
          return query;
        },
        limit: async (size: number) => {
          this.beforeBlock(this.requests.length + 1);
          const matching = (this.tables.get(table) ?? [])
            .filter((row) => !after || String(row[after.column]) > after.value)
            .sort((first, second) =>
              String(first[orderedBy]).localeCompare(String(second[orderedBy])),
            );
          const data = matching.slice(0, size);
          this.requests.push({ table, rows: data.length });
          return { data, count: matching.length, error: null };
        },
      };
      return query;
    },
    rpc: async (_name: string, parameters: { p_list: string }) => {
      this.checkedLists.add(parameters.p_list);
      return { data: String(this.revision), error: null };
    },
  };
}

const ROW_COUNT = 1001;
const rowId = (index: number) => `row-${String(index).padStart(5, '0')}`;
const storedRow = (index: number): StoredRow => ({
  id: rowId(index),
  inventory_item_id: rowId(index),
  workspace_id: 'ws-a',
  title: `Eintrag ${index}`,
  type: 'lot',
  purchase_date: '2026-01-01',
  purchase_price: 10,
  sale_state: 'no_active_sale',
  created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
});

const lists = [
  {
    list: 'inventory_items',
    tables: ['inventory_items', 'inventory_item_sale_states'],
    open: () => {
      const service = TestBed.inject(InventoryService);
      return { service, keep: () => service.keepAllLoaded(), rows: () => service.items() };
    },
  },
  {
    list: 'purchases',
    tables: ['purchases'],
    open: () => {
      const service = TestBed.inject(PurchaseService);
      return { service, keep: () => service.keepAllLoaded(), rows: () => service.purchases() };
    },
  },
  {
    list: 'stock',
    tables: ['stock_lots', 'stock_movements'],
    open: () => {
      const service = TestBed.inject(StockService);
      return {
        service,
        keep: () => void service.loadPositions('ws-a'),
        rows: () => service.lots(),
      };
    },
  },
  {
    list: 'catalog_products',
    tables: ['catalog_products'],
    open: () => {
      const service = TestBed.inject(CatalogService);
      return {
        service,
        keep: () => void service.loadProducts('ws-a'),
        rows: () => service.products(),
      };
    },
  },
];

describe('Vollständiges Laden von Artikeln, Beständen und Einkäufen', () => {
  let database: BlockDatabase;

  beforeEach(() => {
    database = new BlockDatabase();
    const workspace = signal({ id: 'ws-a', shop_enabled: true, shop_entitled: true });
    TestBed.configureTestingModule({
      providers: [
        SyncStatusService,
        { provide: SupabaseService, useValue: { client: database.client } },
        { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
        ...[WebhookService, SourcesService, SuppliersService, MediaService].map((provide) => ({
          provide,
          useValue: {},
        })),
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  function openView(keep: () => void) {
    const view = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    view.runInContext(keep);
    TestBed.tick();
    return view;
  }

  it.each(lists)(
    'liest $list erst bei Bedarf, dann aber über 1000 Zeilen hinaus',
    async ({ list, tables, open }) => {
      for (const table of tables)
        database.tables.set(
          table,
          Array.from({ length: ROW_COUNT }, (_, index) => storedRow(index)),
        );
      const { service, keep, rows } = open();
      TestBed.tick();
      expect(database.requests).toEqual([]);

      openView(keep);
      await vi.waitFor(() => expect(service.loadedWorkspaceId()).toBe('ws-a'));

      expect(new Set(rows().map((row) => row.id)).size).toBe(ROW_COUNT);
      expect(rows()).toHaveLength(ROW_COUNT);
      expect(Math.max(...database.requests.map((request) => request.rows))).toBe(500);
      expect([...database.checkedLists]).toEqual([list]);
    },
  );

  it.each(lists)(
    'liest $list neu, wenn sich die Daten zwischen zwei Blöcken ändern',
    async ({ tables, open }) => {
      for (const table of tables)
        database.tables.set(
          table,
          Array.from({ length: ROW_COUNT }, (_, index) => storedRow(index + 1)),
        );
      database.beforeBlock = (block) => {
        if (block !== tables.length * 2 + 1) return;
        for (const table of tables) database.tables.get(table)!.push(storedRow(0));
        database.revision += 1;
      };
      const { service, keep, rows } = open();
      openView(keep);
      await vi.waitFor(() => expect(service.loadedWorkspaceId()).toBe('ws-a'));

      expect(rows()).toHaveLength(ROW_COUNT + 1);
      expect(rows().some((row) => row.id === rowId(0))).toBe(true);
    },
  );

  it('verwirft alle Artikel nach einer Buchung, wenn keine rechnende Ansicht mehr offen ist', async () => {
    database.tables.set('inventory_items', [storedRow(1)]);
    database.tables.set('inventory_item_sale_states', [storedRow(1)]);
    const inventory = TestBed.inject(InventoryService);
    const view = openView(() => inventory.keepAllLoaded());
    await vi.waitFor(() => expect(inventory.items()).toHaveLength(1));

    database.tables.get('inventory_items')!.push(storedRow(2));
    await inventory.refreshInventory('ws-a');
    expect(inventory.items()).toHaveLength(2);

    view.destroy();
    database.requests.length = 0;
    await inventory.refreshInventory('ws-a');
    expect(database.requests).toEqual([]);
    expect(inventory.items()).toEqual([]);
    expect(inventory.loadedWorkspaceId()).toBeNull();
  });
});
