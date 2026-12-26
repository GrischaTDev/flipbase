import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { listQuery } from '../../../test-support/list-query.fixture';
import { InventoryItem, Purchase, PurchaseLine, Workspace } from '../models/flipbase.models';
import { InventoryService } from './inventory.service';
import { PurchaseService, toExactCents } from './purchase.service';
import { SyncStatusService } from './sync-status.service';

describe('PurchaseService', () => {
  describe('Persistenz', () => {
    const einkauf: Purchase = {
      id: '33333333-3333-4333-8333-333333333333',
      workspace_id: '11111111-1111-4111-8111-111111111111',
      type: 'mystery_pack',
      title: 'Mystery Box',
      purchase_date: '2026-08-24',
      purchase_price: 31.98,
      shipping_cost: 0,
      source_id: null,
      supplier_id: null,
      cost_allocation_mode: 'even',
      created_at: '2026-08-24T10:00:00.000Z',
    };

    describe('PurchaseService – fehlgeschlagenes Neuladen', () => {
      it('behält den letzten bestätigten Bestand desselben Workspaces sichtbar', async () => {
        const purchasesRaw = signal<Purchase[]>([einkauf]);
        const loadedWorkspaceId = signal<string | null>(einkauf.workspace_id);
        const service = Object.create(PurchaseService.prototype) as PurchaseService;
        Object.assign(service, {
          changeCount: signal(0),
          loadRequestId: 0,
          purchasesRaw,
          loadedWorkspaceId,
          isLoading: signal(false),
          loadError: signal<Error | null>(null),
          workspaceService: { currentWorkspace: signal({ id: einkauf.workspace_id }) },
          syncStatus: new SyncStatusService(),
          supabase: {
            client: {
              from: () => listQuery(() => ({ data: null, error: { message: 'offline' } })),
            },
          },
        });

        await service.loadPurchases(einkauf.workspace_id);

        expect(purchasesRaw()).toEqual([einkauf]);
        expect(loadedWorkspaceId()).toBe(einkauf.workspace_id);
        expect(service.loadError()).toBeInstanceOf(Error);
      });
    });

    describe('PurchaseService – Status- und Trackingantworten', () => {
      it.each(['Status', 'Sendungsnummer'])(
        'meldet Fehler beim lokalen Übernehmen von %s',
        async (field) => {
          const service = Object.create(PurchaseService.prototype) as PurchaseService;
          const failure = new Error('Bestand konnte nicht aktualisiert werden.');
          const report = vi.fn(() => failure);
          const purchases = signal([einkauf]);
          vi.spyOn(purchases, 'update').mockImplementation(() => {
            throw failure;
          });
          Object.assign(service, {
            changeCount: signal(0),
            loadedWorkspaceId: signal<string | null>(einkauf.workspace_id),
            isLoading: signal(false),
            purchases,
            purchasesRaw: purchases,
            selectedPurchaseRaw: signal(einkauf),
            syncStatus: { melde: report },
            supabase: {
              client: { rpc: async () => ({ data: { purchase: einkauf }, error: null }) },
            },
          });
          const result =
            field === 'Status'
              ? await service.setPurchaseWorkflowStatus(einkauf.id, 'ordered')
              : await service.updatePurchaseTracking(einkauf.id, 'TRACK-NEU');
          expect(result.error).toBe(failure);
          expect(report).toHaveBeenCalledWith(
            field === 'Status' ? 'Ändern des Einkaufsstatus' : 'Aktualisieren des Tracking-Status',
            failure,
          );
        },
      );

      it('übernimmt einen Workflowstatus ausschließlich aus der bestätigten RPC-Antwort', async () => {
        const purchasesRaw = signal<Purchase[]>([einkauf]);
        const selectedPurchaseRaw = signal<Purchase | null>(einkauf);
        const updated = { ...einkauf, receiving_status: 'ordered' as const };
        const rpc = vi.fn(async () => ({
          data: { purchase: updated, eventId: 'event-1' },
          error: null,
        }));
        const service = Object.create(PurchaseService.prototype) as PurchaseService;
        Object.assign(service, {
          changeCount: signal(0),
          loadedWorkspaceId: signal<string | null>(einkauf.workspace_id),
          isLoading: signal(false),
          purchasesRaw,
          purchases: () => purchasesRaw(),
          selectedPurchaseRaw,
          selectedPurchase: () => selectedPurchaseRaw(),
          syncStatus: new SyncStatusService(),
          supabase: { client: { rpc } },
        });

        const result = await service.setPurchaseWorkflowStatus(einkauf.id, 'ordered');

        expect(result.error).toBeNull();
        expect(rpc).toHaveBeenCalledWith('update_purchase_workflow', {
          p_purchase_id: einkauf.id,
          p_status: 'ordered',
        });
        expect(purchasesRaw()).toEqual([updated]);
        expect(selectedPurchaseRaw()).toEqual(updated);
      });

      it('behält angereicherte Einkaufsdaten bei einer teilweisen Workflow-Antwort', async () => {
        const enrichedPurchase: Purchase = {
          ...einkauf,
          supplier: {
            id: 'supplier-1',
            workspace_id: einkauf.workspace_id,
            name: 'Verkäufer GmbH',
          },
          costs: [{ id: 'cost-1', purchase_id: einkauf.id, type: 'shipping', amount: 4.5 }],
          purchase_lines: [
            {
              id: 'line-1',
              workspace_id: einkauf.workspace_id,
              purchase_id: einkauf.id,
              title_snapshot: 'Controller',
              line_kind: 'quantity',
              ordered_quantity: 1,
              received_quantity: 0,
              unit_purchase_price: 31.98,
              line_total: 31.98,
            },
          ],
          items_count: 1,
          total_purchase_cost: 36.48,
        };
        const purchasesRaw = signal<Purchase[]>([enrichedPurchase]);
        const selectedPurchaseRaw = signal<Purchase | null>(enrichedPurchase);
        const partialPurchase = {
          id: einkauf.id,
          receiving_status: 'ordered' as const,
          shipment_status: 'not_shipped' as const,
          updated_at: '2026-09-10T10:00:00.000Z',
        };
        const rpc = vi.fn(async () => ({
          data: { purchase: partialPurchase, eventId: 'event-1' },
          error: null,
        }));
        const service = Object.create(PurchaseService.prototype) as PurchaseService;
        Object.assign(service, {
          changeCount: signal(0),
          loadedWorkspaceId: signal<string | null>(einkauf.workspace_id),
          isLoading: signal(false),
          purchasesRaw,
          purchases: () => purchasesRaw(),
          selectedPurchaseRaw,
          selectedPurchase: () => selectedPurchaseRaw(),
          syncStatus: new SyncStatusService(),
          supabase: { client: { rpc } },
        });

        await service.setPurchaseWorkflowStatus(einkauf.id, 'ordered');

        expect(purchasesRaw()[0]).toMatchObject({ ...enrichedPurchase, ...partialPurchase });
        expect(selectedPurchaseRaw()).toMatchObject({ ...enrichedPurchase, ...partialPurchase });
      });

      it('behält angereicherte Einkaufsdaten bei einer teilweisen Tracking-Antwort', async () => {
        const enrichedPurchase: Purchase = {
          ...einkauf,
          supplier: {
            id: 'supplier-1',
            workspace_id: einkauf.workspace_id,
            name: 'Verkäufer GmbH',
          },
          costs: [{ id: 'cost-1', purchase_id: einkauf.id, type: 'shipping', amount: 4.5 }],
          purchase_lines: [
            {
              id: 'line-1',
              workspace_id: einkauf.workspace_id,
              purchase_id: einkauf.id,
              title_snapshot: 'Controller',
              line_kind: 'quantity',
              ordered_quantity: 1,
              received_quantity: 0,
              unit_purchase_price: 31.98,
              line_total: 31.98,
            },
          ],
          items_count: 1,
          total_purchase_cost: 36.48,
        };
        const purchasesRaw = signal<Purchase[]>([enrichedPurchase]);
        const selectedPurchaseRaw = signal<Purchase | null>(enrichedPurchase);
        const partialPurchase = {
          id: einkauf.id,
          tracking_number: 'TRACK-NEU',
          tracking_carrier: 'dhl' as const,
          tracking_status: 'in_transit' as const,
          updated_at: '2026-09-10T10:00:00.000Z',
        };
        const rpc = vi.fn(async () => ({
          data: { purchase: partialPurchase, eventId: 'event-1' },
          error: null,
        }));
        const service = Object.create(PurchaseService.prototype) as PurchaseService;
        Object.assign(service, {
          changeCount: signal(0),
          loadedWorkspaceId: signal<string | null>(einkauf.workspace_id),
          isLoading: signal(false),
          purchasesRaw,
          purchases: () => purchasesRaw(),
          selectedPurchaseRaw,
          selectedPurchase: () => selectedPurchaseRaw(),
          syncStatus: new SyncStatusService(),
          supabase: { client: { rpc } },
        });

        await service.updatePurchaseTracking(einkauf.id, 'TRACK-NEU', 'dhl', 'in_transit');

        expect(purchasesRaw()[0]).toMatchObject({ ...enrichedPurchase, ...partialPurchase });
        expect(selectedPurchaseRaw()).toMatchObject({ ...enrichedPurchase, ...partialPurchase });
      });
    });
  });

  describe('Anlegen', () => {
    const workspace: Workspace = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Test',
      currency: 'EUR',
      min_roi_percent: 30,
      min_profit_amount: 15,
      created_at: '2026-08-24T10:00:00.000Z',
    };

    const gespeicherterEinkauf: Purchase = {
      id: '33333333-3333-4333-8333-333333333333',
      workspace_id: workspace.id,
      type: 'single',
      title: 'Konsole',
      purchase_date: '2026-08-24',
      purchase_price: 80,
      shipping_cost: 0,
      source_id: null,
      supplier_id: null,
      cost_allocation_mode: 'even',
      created_at: '2026-08-24T10:01:00.000Z',
    };

    function erstelleDienste(client: unknown) {
      const syncStatus = new SyncStatusService();
      const inventory = Object.create(InventoryService.prototype) as InventoryService;
      Object.assign(inventory, {
        supabase: { client },
        syncStatus,
        workspaceService: { currentWorkspace: signal(workspace) },
        items: signal<InventoryItem[]>([]),
        selectedItem: signal<InventoryItem | null>(null),
        itemCosts: signal([]),
        activityLogs: signal([]),
        istGeladen: signal(true),
      });

      const purchase = Object.create(PurchaseService.prototype) as PurchaseService;
      Object.assign(purchase, {
        changeCount: signal(0),
        loadedWorkspaceId: signal<string | null>(null),
        isLoading: signal(false),
        supabase: { client },
        syncStatus,
        workspaceService: { currentWorkspace: signal(workspace) },
        purchasesRaw: signal<Purchase[]>([]),
        selectedPurchaseRaw: signal<Purchase | null>(null),
        selectedPurchase: () => null,
        sourcesService: { sources: signal([]) },
        suppliersService: { suppliers: signal([]) },
        inventory,
        webhookService: { sendPurchaseNotification: vi.fn() },
      });

      return { purchase, inventory, syncStatus };
    }

    describe('PurchaseService – abhängige Schreibvorgänge beim Anlegen', () => {
      it('keeps authoritative EANs when a lost response is retried with reversed line order', async () => {
        const firstLine = {
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          workspace_id: workspace.id,
          purchase_id: gespeicherterEinkauf.id,
          catalog_product_id: '99999999-9999-4999-8999-999999999999',
          title_snapshot: 'Erste Position',
          ean_snapshot: '4006381333931',
          line_kind: 'quantity',
          ordered_quantity: 1,
          received_quantity: 0,
          unit_purchase_price: 1,
          line_total: 1,
          allocated_additional_cost: 0,
        };
        const secondLine = {
          ...firstLine,
          id: '11111111-1111-4111-8111-111111111111',
          title_snapshot: 'Zweite Position',
          ean_snapshot: '9780201379624',
        };
        let creates = 0;
        const rpc = vi.fn(async (name: string) => {
          if (name !== 'create_purchase') return { data: null, error: null };
          creates++;
          if (creates === 1) throw new Error('response lost after commit');
          return {
            data: {
              purchase: gespeicherterEinkauf,
              purchase_costs: [],
              purchase_lines: [secondLine, firstLine],
            },
            error: null,
          };
        });
        const { purchase } = erstelleDienste({ rpc });
        const payload = {
          request_id: '77777777-7777-4777-8777-777777777777',
          type: 'lot' as const,
          title: '',
          purchase_date: '2026-10-13',
          purchase_price: 2,
          purchase_lines: [firstLine, secondLine].map((line) => ({
            catalogProductId: line.catalog_product_id,
            titleSnapshot: line.title_snapshot,
            ean: line.ean_snapshot,
            lineKind: 'quantity' as const,
            orderedQuantity: 1,
            condition: 'used' as const,
            unitPurchasePrice: 1,
            lineTotal: 1,
          })),
        };
        expect((await purchase.createPurchase(payload)).status).toBe('failed');
        const retry = await purchase.createPurchase(payload);
        expect(retry.error).toBeNull();
        expect(retry.data?.purchase_lines?.map((line) => [line.id, line.ean_snapshot])).toEqual([
          [secondLine.id, secondLine.ean_snapshot],
          [firstLine.id, firstLine.ean_snapshot],
        ]);
        expect(rpc.mock.calls.every(([name]) => name === 'create_purchase')).toBe(true);
      });

      it('berechnet die Gesamtkosten einschließlich Versand bei fehlendem Summenfeld der RPC', async () => {
        const rpc = vi.fn(async () => ({
          data: {
            purchase: gespeicherterEinkauf,
            purchase_costs: [
              {
                id: 'cost-1',
                purchase_id: gespeicherterEinkauf.id,
                type: 'shipping',
                amount: 0.05,
                description: 'Versand',
              },
            ],
            purchase_lines: [
              {
                id: 'line-1',
                workspace_id: workspace.id,
                purchase_id: gespeicherterEinkauf.id,
                catalog_product_id: 'catalog-1',
                title_snapshot: 'LED-Lampe',
                line_kind: 'quantity',
                ordered_quantity: 3,
                received_quantity: 0,
                unit_purchase_price: 4.99,
                line_total: 14.97,
                allocated_additional_cost: 0.05,
              },
            ],
          },
          error: null,
        }));
        const { purchase } = erstelleDienste({ rpc });

        const ergebnis = await purchase.createPurchase({
          type: 'lot',
          title: 'LED-Lampen',
          purchase_date: '2026-08-29',
          purchase_price: 14.97,
          cost_allocation_mode: 'even',
          initial_costs: [{ type: 'shipping', amount: 0.05, description: 'Versand' }],
          purchase_lines: [
            {
              catalogProductId: 'catalog-1',
              titleSnapshot: 'LED-Lampe',
              lineKind: 'quantity',
              orderedQuantity: 3,
              unitPurchasePrice: 4.99,
              lineTotal: 14.97,
            },
          ],
        });

        expect(ergebnis).toMatchObject({
          status: 'success',
          data: { id: gespeicherterEinkauf.id, total_purchase_cost: 15.02 },
        });
        expect(rpc).toHaveBeenCalledOnce();
      });
    });
  });

  describe('Centbeträge', () => {
    describe('toExactCents', () => {
      it('akzeptiert übliche, binär nicht exakt darstellbare Centbeträge', () => {
        expect(toExactCents(0.07)).toBe(7);
        expect(toExactCents(0.29)).toBe(29);
        expect(toExactCents(0.58)).toBe(58);
      });

      it('lehnt Beträge ab, die nicht auf volle Cent fallen', () => {
        expect(toExactCents(0.001)).toBeNull();
        expect(toExactCents(1.999)).toBeNull();
        expect(toExactCents(0.2900000001)).toBeNull();
      });
    });
  });

  describe('Zusatzkosten', () => {
    function draftService(purchases: Purchase[], storedTotal: number | null) {
      const rpc = vi.fn(async (name: string, payload: Record<string, unknown>) => {
        const purchase = payload['p_purchase'] as Record<string, unknown>;
        const expenses = (payload['p_expenses'] as Record<string, unknown>[]) ?? [];
        const purchaseId =
          name === 'update_purchase_draft' ? String(payload['p_purchase_id']) : 'db-neu';
        return {
          data: {
            purchase: {
              ...purchase,
              id: purchaseId,
              workspace_id: 'ws-1',
              total_purchase_cost: storedTotal,
            },
            purchase_lines: [],
            purchase_costs: expenses.map((expense, index) => ({
              ...expense,
              id: `db-kosten-${index + 1}`,
              purchase_id: purchaseId,
            })),
          },
          error: null,
        };
      });
      const purchasesRaw = signal<Purchase[]>(purchases);
      const selectedPurchaseRaw = signal<Purchase | null>(purchases[0] ?? null);
      const service = Object.create(PurchaseService.prototype) as PurchaseService;
      Object.assign(service, {
        changeCount: signal(0),
        loadedWorkspaceId: signal<string | null>('ws-1'),
        isLoading: signal(false),
        purchasesRaw,
        selectedPurchaseRaw,
        selectedPurchase: selectedPurchaseRaw.asReadonly(),
        workspaceService: { currentWorkspace: () => ({ id: 'ws-1' }) },
        sourcesService: { sources: () => [] },
        suppliersService: { suppliers: () => [] },
        syncStatus: { melde: (_b: string, f: unknown) => new Error(String(f)) },
        webhookService: { sendPurchaseNotification: () => undefined },
        inventory: { createItem: () => Promise.resolve({ data: null, error: null }) },
        persistPurchaseLineEans: vi.fn(async () => null),
        purchaseLinesRaw: signal<PurchaseLine[]>([]),
        supabase: { client: { rpc } },
      });
      return { service, rpc, purchasesRaw, selectedPurchaseRaw };
    }

    const einkauf: Purchase = {
      id: 'p-1',
      workspace_id: 'ws-1',
      type: 'lot',
      title: 'Konvolut Werkzeug',
      purchase_date: '2026-08-10',
      purchase_price: 230,
      cost_allocation_mode: 'even',
    };

    it('ersetzt einen gespeicherten Entwurf sofort mit den bestätigten Kosten in der Liste', async () => {
      const existing: Purchase = {
        ...einkauf,
        record_number: '2026-123',
        supplier: { id: 'supplier-1', workspace_id: 'ws-1', name: 'Händler' },
        total_purchase_cost: 230,
      };
      const { service, purchasesRaw, selectedPurchaseRaw } = draftService([existing], 250);

      const result = await service.updatePurchaseDraft(existing.id, {
        type: 'lot',
        title: '',
        purchase_date: '2026-08-10',
        purchase_price: 250,
        notes: null,
        purchase_lines: [],
      });

      expect(result.error).toBeNull();
      expect(purchasesRaw()[0]).toMatchObject({
        id: existing.id,
        record_number: '2026-123',
        total_purchase_cost: 250,
      });
      expect(selectedPurchaseRaw()?.total_purchase_cost).toBe(250);
    });

    it('berechnet die Gesamtkosten sofort neu, wenn die RPC noch keine Summe zurückgibt', async () => {
      const existing: Purchase = {
        ...einkauf,
        total_purchase_cost: null,
      };
      const { service, purchasesRaw, selectedPurchaseRaw } = draftService([existing], null);

      const result = await service.updatePurchaseDraft(existing.id, {
        type: 'lot',
        title: '',
        purchase_date: '2026-08-10',
        purchase_price: 230,
        discount_amount: 5,
        notes: null,
        purchase_lines: [],
        initial_costs: [{ type: 'shipping', amount: 12.9 }],
      });

      expect(result.error).toBeNull();
      expect(purchasesRaw()[0].total_purchase_cost).toBe(237.9);
      expect(selectedPurchaseRaw()?.total_purchase_cost).toBe(237.9);
    });

    it.each(['purchase_price', 'expense', null] as const)(
      'überträgt die bewusste Zusatzkostenherkunft %s ohne Ableitung aus Versand',
      async (taxTreatment) => {
        // Die bestätigte Summe weicht absichtlich von den lokal berechneten 105 EUR ab.
        const { service, rpc } = draftService([], 100);
        const result = await service.createPurchase({
          type: 'lot',
          title: 'Werkzeug',
          purchase_date: '2026-09-13',
          purchase_price: 100,
          initial_costs: [{ type: 'shipping', amount: 5, taxTreatment }],
        });
        expect(rpc).toHaveBeenCalledOnce();
        expect(rpc).toHaveBeenCalledWith(
          'create_purchase',
          expect.objectContaining({
            p_expenses: [expect.objectContaining({ tax_treatment: taxTreatment })],
          }),
        );
        expect(result.data).toMatchObject({
          total_purchase_cost: 100,
          costs: [{ purchase_id: 'db-neu' }],
        });
      },
    );
  });
});
