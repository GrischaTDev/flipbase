import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sale } from '../models/flipbase.models';
import { InventoryService } from './inventory.service';
import { ProfitEngineService } from './profit-engine.service';
import { SalesService } from './sales.service';
import { StockService } from './stock.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { WebhookService } from './webhook.service';
import { WorkspaceService } from './workspace.service';

function storedSale(index: number, workspaceId = 'ws-a'): Sale {
  return {
    id: `sale-${String(index).padStart(5, '0')}`,
    workspace_id: workspaceId,
    platform: 'ebay',
    sale_price: 10.01,
    sale_date: `2026-${String((index % 12) + 1).padStart(2, '0')}-10`,
    platform_fee: 0,
    shipping_cost: 0,
    packaging_cost: 0,
    other_costs: 0,
    refund_amount: index % 100 === 0 ? 1.1 : 0,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
  };
}

/** Beantwortet Blockabfragen und Kontrollwerte wie die Datenbank, höchstens 1000 Zeilen je Antwort. */
class SalesDatabase {
  readonly rows = new Map<string, Sale[]>();
  readonly blockSizes: number[] = [];
  beforeBlock: (block: number) => void | Promise<void> = () => undefined;
  failingBlock = 0;

  readonly client = {
    from: () => {
      let workspaceId = '';
      let after = '';
      const query = {
        select: () => query,
        eq: (_column: string, value: string) => {
          workspaceId = value;
          return query;
        },
        gt: (_column: string, value: string) => {
          after = value;
          return query;
        },
        order: () => query,
        limit: async (size: number) => {
          const block = this.blockSizes.push(0);
          await this.beforeBlock(block);
          if (block === this.failingBlock)
            return { data: null, count: null, error: new Error('offline') };
          const matching = (this.rows.get(workspaceId) ?? [])
            .filter((sale) => sale.id > after)
            .sort((first, second) => first.id.localeCompare(second.id));
          const data = matching.slice(0, Math.min(size, 1000));
          this.blockSizes[block - 1] = data.length;
          return { data, count: matching.length, error: null };
        },
      };
      return query;
    },
    rpc: async (_name: string, parameters: { p_workspace_id: string }) => {
      const sales = this.rows.get(parameters.p_workspace_id) ?? [];
      return {
        data: {
          count: sales.length,
          voidedCount: sales.filter((sale) => sale.voided_at).length,
          refundAmount: sales.reduce((sum, sale) => sum + (sale.refund_amount ?? 0), 0),
          newestCreatedAt: sales.reduce<string | null>(
            (latest, sale) =>
              latest === null || (sale.created_at ?? '') > latest
                ? (sale.created_at ?? null)
                : latest,
            null,
          ),
        },
        error: null,
      };
    },
  };
}

describe('SalesService – alle Verkäufe vollständig laden', () => {
  let database: SalesDatabase;
  const workspace = signal<{ id: string } | null>(null);

  beforeEach(() => {
    database = new SalesDatabase();
    workspace.set({ id: 'ws-a' });
    TestBed.configureTestingModule({
      providers: [
        SalesService,
        ProfitEngineService,
        SyncStatusService,
        { provide: SupabaseService, useValue: { client: database.client } },
        { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
        { provide: InventoryService, useValue: { items: signal([]) } },
        { provide: StockService, useValue: { lots: signal([]) } },
        { provide: WebhookService, useValue: {} },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  function store(count: number, workspaceId = 'ws-a'): Sale[] {
    const sales = Array.from({ length: count }, (_, index) => storedSale(index + 1, workspaceId));
    database.rows.set(workspaceId, sales);
    return sales;
  }

  it.each([
    { count: 0, blocks: [0] },
    { count: 500, blocks: [500] },
    { count: 1000, blocks: [500, 500] },
    { count: 1001, blocks: [500, 500, 1] },
    { count: 3000, blocks: [500, 500, 500, 500, 500, 500] },
  ])('lädt $count Verkäufe vollständig, einmalig und neueste zuerst', async ({ count, blocks }) => {
    store(count);
    const service = TestBed.inject(SalesService);

    const sales = await service.requireAllSales('ws-a');

    expect(database.blockSizes).toEqual(blocks);
    expect(new Set(sales.map((sale) => sale.id)).size).toBe(count);
    expect(sales.reduce((sum, sale) => sum + Math.round(sale.sale_price * 100), 0)).toBe(
      count * 1001,
    );
    expect(sales.map((sale) => sale.sale_date)).toEqual(
      sales.map((sale) => sale.sale_date).sort((first, second) => second.localeCompare(first)),
    );
    expect(service.loadedWorkspaceId()).toBe('ws-a');
  });

  it('zeigt bei einem Fehler im dritten Block keine Teilliste', async () => {
    store(3000);
    database.failingBlock = 3;
    const service = TestBed.inject(SalesService);

    await expect(service.requireAllSales('ws-a')).rejects.toThrow('offline');

    expect(service.sales()).toEqual([]);
    expect(service.loadedWorkspaceId()).toBeNull();
    expect(service.loadError()).not.toBeNull();
    expect(service.isLoading()).toBe(false);
  });

  it.each([
    {
      change: 'neuen Verkauf im bereits gelesenen Bereich',
      apply: (sales: Sale[]) => sales.push({ ...storedSale(9999), id: 'sale-00000' }),
      count: 1002,
    },
    {
      change: 'gelöschten Verkauf im bereits gelesenen Bereich',
      apply: (sales: Sale[]) => sales.splice(0, 1),
      count: 1000,
    },
    {
      change: 'Erstattung im bereits gelesenen Bereich',
      apply: (sales: Sale[]) => (sales[0] = { ...sales[0], refund_amount: 5 }),
      count: 1001,
    },
    {
      change: 'Storno im bereits gelesenen Bereich',
      apply: (sales: Sale[]) => (sales[0] = { ...sales[0], voided_at: '2026-12-01' }),
      count: 1001,
    },
  ])('liest nach einem $change zwischen zwei Blöcken neu', async ({ apply, count }) => {
    const stored = store(1001);
    database.beforeBlock = (block) => {
      if (block === 2) apply(stored);
    };

    const sales = await TestBed.inject(SalesService).requireAllSales('ws-a');

    expect(database.blockSizes.length).toBeGreaterThan(3);
    expect(sales).toHaveLength(count);
    expect(sales.map((sale) => sale.id).sort()).toEqual(stored.map((sale) => sale.id).sort());
    expect(sales.find((sale) => sale.id === 'sale-00001')?.refund_amount).toBe(
      stored.find((sale) => sale.id === 'sale-00001')?.refund_amount,
    );
  });

  it('bricht ab, wenn sich die Verkäufe bei jedem Versuch ändern', async () => {
    const stored = store(1001);
    let next = 5000;
    database.beforeBlock = () => {
      stored.push({ ...storedSale(next++), id: `sale-0000${'-'.repeat(next % 7)}` });
    };
    const service = TestBed.inject(SalesService);

    await expect(service.requireAllSales('ws-a')).rejects.toThrow();
    expect(service.sales()).toEqual([]);
  });

  it('verwirft die Blöcke des alten Kontos nach einem Kontowechsel', async () => {
    store(1001);
    store(2, 'ws-b');
    const service = TestBed.inject(SalesService);
    let second: Promise<void> | undefined;
    database.beforeBlock = (block) => {
      if (block !== 2) return;
      workspace.set({ id: 'ws-b' });
      second = service.loadSales('ws-b');
    };

    await expect(service.requireAllSales('ws-a')).rejects.toThrow();
    await second;

    expect(service.sales().map((sale) => sale.workspace_id)).toEqual(['ws-b', 'ws-b']);
    expect(service.loadedWorkspaceId()).toBe('ws-b');
  });

  it('lädt alle Verkäufe nur, solange eine rechnende Ansicht offen ist', async () => {
    store(3);
    const service = TestBed.inject(SalesService);
    TestBed.tick();
    expect(database.blockSizes).toEqual([]);

    const view = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    view.runInContext(() => service.keepAllLoaded());
    TestBed.tick();
    await vi.waitFor(() => expect(service.sales()).toHaveLength(3));

    database.rows.get('ws-a')!.push(storedSale(4));
    await service.refreshSales('ws-a');
    expect(service.sales()).toHaveLength(4);

    view.destroy();
    database.blockSizes.length = 0;
    await service.refreshSales('ws-a');
    TestBed.tick();
    expect(database.blockSizes).toEqual([]);
    expect(service.sales()).toEqual([]);
    expect(service.changeCount()).toBe(2);
  });
});
