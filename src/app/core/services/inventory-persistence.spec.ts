import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { listQuery } from '../../../test-support/list-query.fixture';
import { InventoryItem, ItemCost, Workspace } from '../models/flipbase.models';
import { InventoryService } from './inventory.service';
import { ProfitEngineService } from './profit-engine.service';
import { SupabaseService } from './supabase.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceService } from './workspace.service';

const workspace: Workspace = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Test',
  currency: 'EUR',
  min_roi_percent: 30,
  min_profit_amount: 15,
  created_at: '2026-08-24T10:00:00.000Z',
};

const savedItem: InventoryItem = {
  id: '22222222-2222-4222-8222-222222222222',
  workspace_id: workspace.id,
  purchase_id: '33333333-3333-4333-8333-333333333333',
  title: 'Testartikel',
  condition: 'used',
  status: 'received',
  sale_state: 'no_active_sale',
  sku: null,
  category: null,
  brand: null,
  model: null,
  ean: null,
  description: null,
  allocated_purchase_cost: 0,
  expected_value: 20,
  created_at: '2026-08-24T10:01:00.000Z',
};

interface SupabaseResponse {
  readonly data: InventoryItem | null;
  readonly error: { code: string; message: string } | null;
}

function injectService(client: unknown) {
  const syncStatus = new SyncStatusService();
  const injector = Injector.create({
    providers: [
      ProfitEngineService,
      { provide: SupabaseService, useValue: { client } },
      { provide: SyncStatusService, useValue: syncStatus },
      { provide: WorkspaceService, useValue: { currentWorkspace: signal(workspace) } },
    ],
  });

  return {
    service: runInInjectionContext(injector, () => new InventoryService()),
    syncStatus,
  };
}

function delayedResponse<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

describe('Bestandsaktualisierung nach Reservierung', () => {
  it('erhält bereits geladene Zeilen während eines gezielten Hintergrundabrufs', async () => {
    const pending = delayedResponse<{ data: null; error: { code: string; message: string } }>();
    const { service } = injectService({ from: () => listQuery(() => pending.promise) });
    service.items.set([savedItem]);
    service.loadedWorkspaceId.set(workspace.id);
    const refresh = service.loadInventory(workspace.id, true);
    expect(service.items()).toEqual([savedItem]);
    expect(service.loadedWorkspaceId()).toBe(workspace.id);
    pending.resolve({ data: null, error: { code: 'offline', message: 'Nicht erreichbar' } });
    await refresh;
    expect(service.items()).toEqual([savedItem]);
  });
});
describe('Archivmetadaten im geladenen Inventar', () => {
  it('aktualisiert Liste und Detail ohne Buchungsdaten anzutasten und ignoriert fremde Workspaces', () => {
    const { service } = injectService({});
    const sold: InventoryItem = {
      ...savedItem,
      status: 'sold',
      sale_state: 'sold',
      allocated_purchase_cost: 12,
    };
    service.items.set([sold]);
    service.selectedItem.set(sold);
    service.applyArchiveMetadata('fremd', sold.id, { archived_at: 'wrong', archived_by: 'wrong' });
    expect(service.items()).toEqual([sold]);
    service.applyArchiveMetadata(workspace.id, sold.id, {
      archived_at: '2026-09-05T12:00:00Z',
      archived_by: 'actor',
    });
    expect(service.items()[0]).toEqual({
      ...sold,
      archived_at: '2026-09-05T12:00:00Z',
      archived_by: 'actor',
    });
    expect(service.selectedItem()).toEqual(service.items()[0]);
    service.applyArchiveMetadata(workspace.id, sold.id, { archived_at: null, archived_by: null });
    expect(service.selectedItem()).toEqual({ ...sold, archived_at: null, archived_by: null });
  });
});

function createService(itemResponse: SupabaseResponse) {
  const calls: { table: string; payload: unknown }[] = [];

  const client = {
    from(table: string) {
      if (table === 'inventory_items') {
        return {
          insert(payload: unknown) {
            calls.push({ table, payload });
            return {
              select() {
                return { single: async () => itemResponse };
              },
            };
          },
        };
      }

      if (table === 'activity_logs') {
        return {
          async insert(payload: unknown) {
            calls.push({ table, payload });
            return { error: null };
          },
        };
      }

      throw new Error(`Unerwartete Tabelle: ${table}`);
    },
  };

  const { service, syncStatus } = injectService(client);

  return {
    service,
    calls,
    syncStatus,
  };
}

describe('InventoryService – abhängige Schreibvorgänge', () => {
  it('lässt bei überlappenden Detailaufrufen nur den neuesten Artikel samt Kosten und Verlauf gewinnen', async () => {
    const itemA = {
      ...savedItem,
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'Artikel A',
      costs: [{ id: 'kosten-a', type: 'repair', amount: 11 }],
    };
    const itemB = {
      ...savedItem,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      title: 'Artikel B',
      costs: [{ id: 'kosten-b', type: 'cleaning', amount: 22 }],
    };
    const responseA = delayedResponse<{ data: typeof itemA; error: null }>();
    const responseB = delayedResponse<{ data: typeof itemB; error: null }>();
    const responses = new Map([
      [itemA.id, responseA],
      [itemB.id, responseB],
    ]);
    const client = {
      from(table: string) {
        if (table === 'inventory_items') {
          return {
            select() {
              let itemId = '';
              const query = {
                eq(column: string, value: string) {
                  if (column === 'id') itemId = value;
                  return query;
                },
                single: () => responses.get(itemId)?.promise,
              };
              return query;
            },
          };
        }
        if (table === 'inventory_item_sale_states') {
          return {
            select() {
              let itemId = '';
              const query = {
                eq(column: string, value: string) {
                  if (column === 'inventory_item_id') itemId = value;
                  return query;
                },
                then(resolve: (value: unknown) => void) {
                  resolve({
                    data: [
                      {
                        inventory_item_id: itemId,
                        workspace_id: workspace.id,
                        sale_state: 'no_active_sale',
                        active_sale_count: 0,
                        active_sale_id: null,
                      },
                    ],
                    error: null,
                  });
                },
              };
              return query;
            },
          };
        }
        if (table === 'activity_logs') {
          return {
            select() {
              let itemId = '';
              const query = {
                eq(column: string, value: string) {
                  if (column === 'inventory_item_id') itemId = value;
                  return query;
                },
                order: async () => ({
                  data: [
                    {
                      id: `verlauf-${itemId}`,
                      workspace_id: workspace.id,
                      inventory_item_id: itemId,
                      action: `Verlauf ${itemId}`,
                      created_at: '2026-08-30T12:00:00.000Z',
                    },
                  ],
                  error: null,
                }),
              };
              return query;
            },
          };
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service } = injectService(client);

    const loadA = service.getItemById(itemA.id);
    const loadB = service.getItemById(itemB.id);
    responseB.resolve({ data: itemB, error: null });
    await loadB;
    responseA.resolve({ data: itemA, error: null });
    await loadA;

    expect(service.selectedItem()?.id).toBe(itemB.id);
    expect(service.itemCosts()).toEqual(itemB.costs);
    expect(service.activityLogs()).toEqual([
      expect.objectContaining({ inventory_item_id: itemB.id }),
    ]);
  });

  it('merged den bestandswirksamen View-Zustand anhand der Artikel-ID', async () => {
    let updatePayload: Record<string, unknown> | null = null;
    const client = {
      from(table: string) {
        if (table === 'inventory_items') {
          return {
            ...listQuery(() => ({ data: [savedItem], error: null })),
            update(payload: unknown) {
              updatePayload = payload as Record<string, unknown>;
              return { eq: async () => ({ error: null, count: 1 }) };
            },
          };
        }
        if (table === 'inventory_item_sale_states') {
          return listQuery(() => ({
            data: [
              {
                inventory_item_id: savedItem.id,
                workspace_id: workspace.id,
                sale_state: 'legacy_sold_unverified',
                active_sale_count: 0,
                active_sale_id: null,
              },
            ],
            error: null,
          }));
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service } = injectService(client);

    await service.loadInventory(workspace.id);

    expect(service.items()[0]).toMatchObject({
      id: savedItem.id,
      sale_state: 'legacy_sold_unverified',
      active_sale_count: 0,
      active_sale_id: null,
    });
    expect(service.items()[0]).not.toHaveProperty('inventory_item_id');

    const sellableItem = {
      ...service.items()[0],
      status: 'ready' as const,
      sale_state: 'no_active_sale' as const,
    };
    service.items.set([sellableItem]);
    await service.updateItem(savedItem.id, sellableItem);

    expect(updatePayload).not.toHaveProperty('inventory_item_id');
    expect(updatePayload).not.toHaveProperty('sale_state');
    expect(updatePayload).not.toHaveProperty('active_sale_count');
    expect(updatePayload).not.toHaveProperty('active_sale_id');
  });

  it('blockiert generische Service-Mutationen für verkaufte und widersprüchliche Artikel', async () => {
    const { service } = injectService({
      from: () => {
        throw new Error('Datenbankzugriff darf nicht stattfinden');
      },
    });
    const lockedItem: InventoryItem = {
      ...savedItem,
      status: 'sold',
      sale_state: 'multiple_active_sales',
    };
    service.items.set([lockedItem]);
    service.selectedItem.set(lockedItem);

    const results = await Promise.all([
      service.updateItem(lockedItem.id, { title: 'Manipuliert' }),
      service.updateItemStatus(lockedItem.id, 'ready'),
      service.addItemCost(lockedItem.id, 'other', 1),
      service.deleteItemCost(lockedItem.id, 'cost-1'),
      service.deleteItem(lockedItem.id),
    ]);

    expect(results.every(({ error }) => error?.message.includes('Korrekturvorgang'))).toBe(true);
    expect(service.items()[0]).toEqual(lockedItem);
  });

  it('blockiert generische Service-Mutationen auch bei fehlendem Verkaufszustand', async () => {
    const { service } = injectService({
      from: () => {
        throw new Error('Datenbankzugriff darf nicht stattfinden');
      },
    });
    const lockedItem: InventoryItem = {
      ...savedItem,
      status: 'ready',
      sale_state: undefined,
    };
    service.items.set([lockedItem]);
    service.selectedItem.set(lockedItem);

    const results = await Promise.all([
      service.updateItem(lockedItem.id, { title: 'Manipuliert' }),
      service.updateItemStatus(lockedItem.id, 'listed'),
      service.addItemCost(lockedItem.id, 'other', 1),
      service.deleteItemCost(lockedItem.id, 'cost-1'),
      service.deleteItem(lockedItem.id),
    ]);

    expect(results.every(({ error }) => error?.message.includes('Korrekturvorgang'))).toBe(true);
    expect(service.items()[0]).toEqual(lockedItem);
  });

  it.each([
    ['ungeklärten Altbestand', 'legacy_sold_unverified', 'sold', 0, null],
    [
      'Legacy-Verkaufskopf ohne Position',
      'legacy_sale_header_without_line',
      'sold',
      1,
      '55555555-5555-4555-8555-555555555551',
    ],
    ['mehrere aktive Verkäufe', 'multiple_active_sales', 'sold', 2, null],
    ['Statuskonflikt', 'sale_status_conflict', 'ready', 1, '55555555-5555-4555-8555-555555555552'],
  ] as const)(
    'merged beim kalten Supabase-Detailaufruf %s und blockiert generische Mutationen',
    async (_label, saleState, status, activeSaleCount, activeSaleId) => {
      const rawItem: InventoryItem = { ...savedItem, status };
      const client = {
        from(table: string) {
          if (table === 'inventory_items') {
            return {
              select() {
                const query = {
                  eq: () => query,
                  single: async () => ({ data: rawItem, error: null }),
                };
                return query;
              },
              update() {
                return { eq: async () => ({ error: null, count: 1 }) };
              },
            };
          }
          if (table === 'inventory_item_sale_states') {
            return {
              select() {
                const query = {
                  eq: () => query,
                  then: (
                    onfulfilled: (value: {
                      data: {
                        inventory_item_id: string;
                        workspace_id: string;
                        sale_state: typeof saleState;
                        active_sale_count: number;
                        active_sale_id: string | null;
                      }[];
                      error: null;
                    }) => unknown,
                  ) =>
                    Promise.resolve({
                      data: [
                        {
                          inventory_item_id: rawItem.id,
                          workspace_id: workspace.id,
                          sale_state: saleState,
                          active_sale_count: activeSaleCount,
                          active_sale_id: activeSaleId,
                        },
                      ],
                      error: null,
                    }).then(onfulfilled),
                };
                return query;
              },
            };
          }
          if (table === 'activity_logs') {
            return {
              select() {
                const query = {
                  eq: () => query,
                  order: async () => ({ data: [], error: null }),
                };
                return query;
              },
              insert: async () => ({ error: null }),
            };
          }
          throw new Error(`Unerwartete Tabelle: ${table}`);
        },
      };
      const { service } = injectService(client);

      const detail = await service.getItemById(rawItem.id);
      const mutation = await service.updateItemStatus(rawItem.id, 'ready');

      expect(detail).toMatchObject({
        id: rawItem.id,
        sale_state: saleState,
        active_sale_count: activeSaleCount,
        active_sale_id: activeSaleId,
      });
      expect(service.selectedItem()).toEqual(detail);
      expect(mutation.error?.message).toContain('Korrekturvorgang');
    },
  );

  it('veröffentlicht beim kalten Supabase-Detailaufruf keinen Artikel ohne sicheren View-Zustand', async () => {
    const client = {
      from(table: string) {
        if (table === 'inventory_items') {
          return {
            select() {
              return {
                eq() {
                  return {
                    single: async () => ({ data: savedItem, error: null }),
                  };
                },
              };
            },
          };
        }
        if (table === 'inventory_item_sale_states') {
          return {
            select() {
              return {
                eq: async () => ({
                  data: null,
                  error: { code: '42501', message: 'view denied' },
                }),
              };
            },
          };
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service, syncStatus } = injectService(client);

    const detail = await service.getItemById(savedItem.id);

    expect(detail).toBeNull();
    expect(service.selectedItem()).toBeNull();
    expect(syncStatus.hasFailures()).toBe(true);
  });

  it('aktualisiert lokale Signale erst nach bestätigter Legacy-Klärung', async () => {
    let resolveRpcResponse!: (value: unknown) => void;
    const pendingResponse = new Promise((resolve) => {
      resolveRpcResponse = resolve;
    });
    const rpc = vi.fn(() => pendingResponse);
    const client = { rpc };
    const { service } = injectService(client);
    const legacyItem: InventoryItem = {
      ...savedItem,
      status: 'sold',
      sale_state: 'legacy_sold_unverified',
      active_sale_count: 0,
      active_sale_id: null,
    };
    service.items.set([legacyItem]);
    service.selectedItem.set(legacyItem);

    const resolution = service.resolveLegacySoldItem(legacyItem.id);
    expect(rpc).toHaveBeenCalledWith('resolve_legacy_sold_item', {
      p_workspace_id: workspace.id,
      p_inventory_item_id: legacyItem.id,
      p_action: 'restore_stock',
      p_reason: 'Historische Statuskorrektur: Artikel ist noch vorhanden.',
    });
    expect(service.items()[0].status).toBe('sold');

    resolveRpcResponse({
      data: { inventory_item: { ...legacyItem, status: 'ready' } },
      error: null,
    });
    const result = await resolution;

    expect(result.error).toBeNull();
    expect(service.items()[0]).toMatchObject({
      status: 'ready',
      sale_state: 'no_active_sale',
      active_sale_count: 0,
      active_sale_id: null,
    });
    expect(service.selectedItem()?.status).toBe('ready');
  });

  it('behält lokale Signale bei, wenn die Legacy-Klärung scheitert', async () => {
    const client = {
      rpc: async () => ({
        data: null,
        error: { code: '22023', message: 'Korrektur erforderlich' },
      }),
    };
    const { service } = injectService(client);
    const legacyItem: InventoryItem = {
      ...savedItem,
      status: 'sold',
      sale_state: 'legacy_sold_unverified',
    };
    service.items.set([legacyItem]);
    service.selectedItem.set(legacyItem);

    const result = await service.resolveLegacySoldItem(legacyItem.id);

    expect(result.error).toBeInstanceOf(Error);
    expect(service.items()[0]).toEqual(legacyItem);
    expect(service.selectedItem()).toEqual(legacyItem);
  });

  it('veröffentlicht einen neuen Artikel nicht während das Datenbank-Insert noch offen ist', async () => {
    let completeInsert!: (response: SupabaseResponse) => void;
    const pendingResponse = new Promise<SupabaseResponse>((resolve) => {
      completeInsert = resolve;
    });
    const client = {
      from(table: string) {
        if (table === 'inventory_items') {
          return {
            insert() {
              return {
                select() {
                  return { single: () => pendingResponse };
                },
              };
            },
          };
        }
        if (table === 'activity_logs') {
          return { insert: async () => ({ error: null }) };
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service } = injectService(client);
    service.loadedWorkspaceId.set(workspace.id);

    const resultPromise = service.createItem({
      title: 'Testartikel',
      condition: 'used',
      allocated_purchase_cost: 0,
    });

    expect(service.items()).toEqual([]);
    completeInsert({ data: savedItem, error: null });
    await resultPromise;
    expect(service.items()).toEqual([expect.objectContaining({ id: savedItem.id })]);
  });

  it('speichert den Artikel vor dem Aktivitätsprotokoll und verwendet dessen echte ID', async () => {
    const { service, calls, syncStatus } = createService({
      data: savedItem,
      error: null,
    });
    service.loadedWorkspaceId.set(workspace.id);

    const result = await service.createItem({
      purchase_id: savedItem.purchase_id,
      title: 'Testartikel',
      condition: 'used',
      allocated_purchase_cost: 0,
      expected_value: 20,
    });

    expect(result.error).toBeNull();
    expect(calls.map(({ table }) => table)).toEqual(['inventory_items', 'activity_logs']);
    expect(calls[1].payload).toMatchObject({
      inventory_item_id: savedItem.id,
    });
    expect(service.items().map(({ id }) => id)).toEqual([savedItem.id]);
    expect(syncStatus.hasFailures()).toBe(false);
  });

  it('entfernt den vorläufigen Artikel und schreibt kein Protokoll, wenn der Artikel fehlschlägt', async () => {
    const { service, calls } = createService({
      data: null,
      error: { code: '23503', message: 'purchase missing' },
    });

    const result = await service.createItem({
      purchase_id: savedItem.purchase_id,
      title: 'Testartikel',
      condition: 'used',
      allocated_purchase_cost: 0,
    });

    expect(result.error).toBeInstanceOf(Error);
    expect(calls.map(({ table }) => table)).toEqual(['inventory_items']);
    expect(service.items()).toEqual([]);
    expect(service.activityLogs()).toEqual([]);
  });

  it('protokolliert einen Statuswechsel erst nach erfolgreicher Datenbankänderung', async () => {
    const calls: string[] = [];
    const client = {
      from(table: string) {
        if (table === 'inventory_items') {
          return {
            update() {
              calls.push('inventory_items');
              return {
                async eq() {
                  return { error: { code: '42501', message: 'denied' } };
                },
              };
            },
          };
        }
        if (table === 'activity_logs') {
          return {
            async insert() {
              calls.push('activity_logs');
              return { error: null };
            },
          };
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service } = injectService(client);
    service.items.set([savedItem]);

    const result = await service.updateItemStatus(savedItem.id, 'ready');

    expect(result.error).toBeInstanceOf(Error);
    expect(calls).toEqual(['inventory_items']);
    expect(service.items()[0].status).toBe('received');
    expect(service.activityLogs()).toEqual([]);
  });

  it('übernimmt Artikeländerungen erst nach erfolgreicher Datenbankänderung', async () => {
    const client = {
      from(table: string) {
        if (table !== 'inventory_items') throw new Error(`Unerwartete Tabelle: ${table}`);
        return {
          update() {
            return {
              async eq() {
                return { error: { code: '42501', message: 'denied' } };
              },
            };
          },
        };
      },
    };
    const { service } = injectService(client);
    service.items.set([savedItem]);
    service.selectedItem.set(savedItem);

    const result = await service.updateItem(savedItem.id, {
      is_public_store: true,
    });

    expect(result.error).toBeInstanceOf(Error);
    expect(service.items()[0].is_public_store).toBeUndefined();
    expect(service.selectedItem()?.is_public_store).toBeUndefined();
  });

  it('sendet abgeleitete Verkaufszustände nicht an inventory_items', async () => {
    let sentPayload: Record<string, unknown> | null = null;
    const client = {
      from(table: string) {
        if (table !== 'inventory_items') throw new Error(`Unerwartete Tabelle: ${table}`);
        return {
          update(payload: unknown) {
            sentPayload = payload as Record<string, unknown>;
            return {
              async eq() {
                return { error: null, count: 1 };
              },
            };
          },
        };
      },
    };
    const { service } = injectService(client);

    const result = await service.updateItem(savedItem.id, {
      title: 'Aktualisierter Titel',
      sale_state: 'sold',
      active_sale_count: 1,
      active_sale_id: '55555555-5555-4555-8555-555555555555',
    });

    expect(result.error).toBeNull();
    expect(sentPayload).toMatchObject({
      title: 'Aktualisierter Titel',
      updated_at: expect.any(String),
    });
    expect(sentPayload).not.toHaveProperty('sale_state');
    expect(sentPayload).not.toHaveProperty('active_sale_count');
    expect(sentPayload).not.toHaveProperty('active_sale_id');
  });

  it('behandelt Updates ohne betroffene Artikelzeile als Fehler', async () => {
    const client = {
      from(table: string) {
        if (table !== 'inventory_items') throw new Error(`Unerwartete Tabelle: ${table}`);
        return {
          update(_payload: unknown, options?: { count?: string }) {
            return {
              eq: async () => ({
                error: null,
                count: options?.count === 'exact' ? 0 : undefined,
              }),
            };
          },
        };
      },
    };
    const { service, syncStatus } = injectService(client);
    service.items.set([savedItem]);
    service.selectedItem.set(savedItem);

    const itemResult = await service.updateItem(savedItem.id, {
      is_public_store: true,
    });
    const statusResult = await service.updateItemStatus(savedItem.id, 'ready');

    expect(itemResult.error).toBeInstanceOf(Error);
    expect(statusResult.error).toBeInstanceOf(Error);
    expect(service.items()[0]).toMatchObject({ status: 'received' });
    expect(service.items()[0].is_public_store).toBeUndefined();
    expect(syncStatus.failures()).toHaveLength(2);
  });

  it('übernimmt bei Artikelkosten die Datenbank-ID und protokolliert danach', async () => {
    const savedCosts: ItemCost = {
      id: '44444444-4444-4444-8444-444444444444',
      inventory_item_id: savedItem.id,
      type: 'repair',
      amount: 4.5,
      description: 'Schalter',
      created_at: '2026-08-24T10:02:00.000Z',
    };
    const calls: string[] = [];
    const client = {
      from(table: string) {
        if (table === 'item_costs') {
          return {
            insert() {
              calls.push('item_costs');
              return {
                select() {
                  return { single: async () => ({ data: savedCosts, error: null }) };
                },
              };
            },
          };
        }
        if (table === 'activity_logs') {
          return {
            async insert() {
              calls.push('activity_logs');
              return { error: null };
            },
          };
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service } = injectService(client);
    service.items.set([savedItem]);

    const result = await service.addItemCost(savedItem.id, 'repair', 4.5, 'Schalter');

    expect(result.error).toBeNull();
    expect(calls).toEqual(['item_costs', 'activity_logs']);
    expect(service.itemCosts().map(({ id }) => id)).toEqual([savedCosts.id]);
  });

  it('bricht bei leerer Artikelkosten-Antwort vor lokalem Erfolg und Aktivitätsprotokoll ab', async () => {
    const client = {
      from(table: string) {
        if (table === 'item_costs') {
          return {
            insert() {
              return {
                select() {
                  return { single: async () => ({ data: null, error: null }) };
                },
              };
            },
          };
        }
        if (table === 'activity_logs') {
          return { insert: async () => ({ error: null }) };
        }
        throw new Error(`Unerwartete Tabelle: ${table}`);
      },
    };
    const { service, syncStatus } = injectService(client);
    service.items.set([savedItem]);

    const result = await service.addItemCost(savedItem.id, 'repair', 4.5, 'Schalter');

    expect(result.error).toBeInstanceOf(Error);
    expect(service.itemCosts()).toEqual([]);
    expect(service.activityLogs()).toEqual([]);
    expect(syncStatus.hasFailures()).toBe(true);
  });

  it('behält Artikelkosten bei, wenn das Löschen in der Datenbank fehlschlägt', async () => {
    const costs: ItemCost = {
      id: '44444444-4444-4444-8444-444444444444',
      inventory_item_id: savedItem.id,
      type: 'repair',
      amount: 4.5,
      description: null,
      created_at: '2026-08-24T10:02:00.000Z',
    };
    let deletedId = '';
    const client = {
      from(table: string) {
        if (table !== 'item_costs') throw new Error(`Unerwartete Tabelle: ${table}`);
        return {
          delete() {
            return {
              async eq(_column: string, id: string) {
                deletedId = id;
                return { error: { code: '42501', message: 'denied' } };
              },
            };
          },
        };
      },
    };
    const { service } = injectService(client);
    service.itemCosts.set([costs]);
    service.items.set([{ ...savedItem, costs: [costs] }]);

    const result = await service.deleteItemCost(savedItem.id, costs.id!);

    expect(result.error).toBeInstanceOf(Error);
    expect(deletedId).toBe(costs.id!);
    expect(service.itemCosts()).toEqual([costs]);
    expect(service.items()[0].costs).toEqual([costs]);
  });

  it('behält einen Artikel bei, wenn das Löschen in der Datenbank fehlschlägt', async () => {
    const client = {
      from(table: string) {
        if (table !== 'inventory_items') throw new Error(`Unerwartete Tabelle: ${table}`);
        return {
          delete() {
            return {
              async eq() {
                return { error: { code: '42501', message: 'denied' } };
              },
            };
          },
        };
      },
    };
    const { service } = injectService(client);
    service.items.set([savedItem]);
    service.selectedItem.set(savedItem);

    const result = await service.deleteItem(savedItem.id);

    expect(result.error).toBeInstanceOf(Error);
    expect(service.items()).toEqual([savedItem]);
    expect(service.selectedItem()).toEqual(savedItem);
  });

  it('behandelt Löschvorgänge ohne betroffene Zeile als Fehler', async () => {
    const costs: ItemCost = {
      id: '44444444-4444-4444-8444-444444444444',
      inventory_item_id: savedItem.id,
      type: 'repair',
      amount: 4.5,
      description: null,
      created_at: '2026-08-24T10:02:00.000Z',
    };
    const client = {
      from(table: string) {
        if (table !== 'item_costs' && table !== 'inventory_items') {
          throw new Error(`Unerwartete Tabelle: ${table}`);
        }
        return {
          delete(options?: { count?: string }) {
            return {
              eq: async () => ({
                error: null,
                count: options?.count === 'exact' ? 0 : undefined,
              }),
            };
          },
        };
      },
    };
    const { service, syncStatus } = injectService(client);
    service.itemCosts.set([costs]);
    service.items.set([{ ...savedItem, costs: [costs] }]);
    service.selectedItem.set(savedItem);

    const costResult = await service.deleteItemCost(savedItem.id, costs.id!);
    const itemResult = await service.deleteItem(savedItem.id);

    expect(costResult.error).toBeInstanceOf(Error);
    expect(itemResult.error).toBeInstanceOf(Error);
    expect(service.itemCosts()).toEqual([costs]);
    expect(service.items()).toHaveLength(1);
    expect(service.selectedItem()).toEqual(savedItem);
    expect(syncStatus.failures()).toHaveLength(2);
  });
});

describe('Paketinhalt im Inventar', () => {
  it.each([null, 0, 10])('behält Einzelkosten %s beim Laden samt Zusatzkosten', (cost) => {
    const { service } = injectService({});
    const enriched = service.enrichItemTotals({
      ...savedItem,
      source_package_line_id: 'package',
      allocated_purchase_cost: cost,
      total_item_cost: 999,
      profit_potential: 999,
      costs: [{ type: 'repair', amount: 2 }],
    });
    expect(enriched.allocated_purchase_cost).toBe(cost);
    expect(enriched.total_item_cost).toBe(cost === null ? undefined : cost + 2);
    expect(enriched.profit_potential).toBe(cost === null ? undefined : 18 - cost);
    expect(enriched.purchase_id).toBe(savedItem.purchase_id);
    expect(enriched.source_package_line_id).toBe('package');
  });
  it('speichert eine Artikeländerung mit NULL und blockiert das Ablösen der Herkunft', async () => {
    const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null, count: 1 })) }));
    const { service } = injectService({ from: () => ({ update }) });
    const content = {
      ...savedItem,
      allocated_purchase_cost: null,
      source_package_line_id: 'package',
    };
    service.items.set([content]);
    service.selectedItem.set(content);
    expect(
      (
        await service.updateItem(content.id, {
          title: 'Neue Beschreibung',
          allocated_purchase_cost: null,
        })
      ).error,
    ).toBeNull();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ allocated_purchase_cost: null }),
      { count: 'exact' },
    );
    expect(service.selectedItem()).toMatchObject({
      title: 'Neue Beschreibung',
      allocated_purchase_cost: null,
      source_package_line_id: 'package',
      purchase_id: content.purchase_id,
    });
    for (const updates of [
      { purchase_id: null },
      { source_package_line_id: null },
      { purchase_line_id: 'other' },
    ]) {
      expect((await service.updateItem(content.id, updates)).error?.message).toContain('Herkunft');
    }
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('InventoryService – Kategorie und Marke', () => {
  it('sendet beim Anlegen Verweise und keinen abgeleiteten Text', async () => {
    const { service, calls } = createService({
      data: {
        ...savedItem,
        category_id: 'el-6-6',
        category: 'Elektronik > Computer > Laptops',
        brand_id: 'brand-1',
        brand: 'Lenovo',
      },
      error: null,
    });

    const result = await service.createItem({
      title: 'Laptop',
      condition: 'used',
      categoryId: 'el-6-6',
      brandId: 'brand-1',
      allocated_purchase_cost: 0,
    });

    const insertPayload = calls.find(({ table }) => table === 'inventory_items')?.payload;
    expect(insertPayload).toMatchObject({ category_id: 'el-6-6', brand_id: 'brand-1' });
    expect(insertPayload).not.toHaveProperty('category');
    expect(insertPayload).not.toHaveProperty('brand');
    expect(result.data).toMatchObject({
      category: 'Elektronik > Computer > Laptops',
      brand: 'Lenovo',
    });
  });

  it('liest nach geänderten Verweisen die abgeleiteten Texte aus der Datenbank nach', async () => {
    const update = vi.fn((payload: Record<string, unknown>, options?: unknown) => {
      void payload;
      void options;
      return {
        eq: vi.fn(async () => ({ error: null, count: 1 })),
      };
    });
    const maybeSingle = vi.fn(async () => ({
      data: {
        category_id: 'el-6-6',
        category: 'Elektronik > Computer > Laptops',
        brand_id: null,
        brand: null,
      },
      error: null,
    }));
    const select = vi.fn(() => ({
      eq: () => ({ maybeSingle }),
    }));
    const { service } = injectService({
      from: () => ({ update, select }),
    });
    const oldItem = {
      ...savedItem,
      category_id: 'old-category',
      category: 'Alt',
      brand_id: 'old-brand',
      brand: 'Alt',
    };
    service.items.set([oldItem]);

    const result = await service.updateItem(oldItem.id, {
      categoryId: 'el-6-6',
      brandId: null,
    });

    expect(result.error).toBeNull();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ category_id: 'el-6-6', brand_id: null }),
      { count: 'exact' },
    );
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty('categoryId');
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty('brandId');
    expect(select).toHaveBeenCalledWith('category_id, category, brand_id, brand');
    expect(service.items()[0]).toMatchObject({
      category_id: 'el-6-6',
      category: 'Elektronik > Computer > Laptops',
      brand_id: null,
      brand: null,
    });
  });

  it('liest bei anderen Änderungen keine Kategorie- oder Markenfelder nach', async () => {
    const update = vi.fn(() => ({
      eq: vi.fn(async () => ({ error: null, count: 1 })),
    }));
    const select = vi.fn();
    const { service } = injectService({ from: () => ({ update, select }) });
    const oldItem = {
      ...savedItem,
      category_id: 'old-category',
      brand_id: 'old-brand',
    };
    service.items.set([oldItem]);

    await service.updateItem(oldItem.id, { title: 'Neu' });

    expect(select).not.toHaveBeenCalled();
    expect(service.items()[0]).toMatchObject({
      title: 'Neu',
      category_id: 'old-category',
      brand_id: 'old-brand',
    });
  });
});
