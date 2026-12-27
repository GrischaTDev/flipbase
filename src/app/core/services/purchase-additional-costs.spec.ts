import '@angular/compiler';
import { describe, it, expect } from 'vitest';
import { signal } from '@angular/core';
import { PurchaseService } from './purchase.service';
import { Purchase } from '../models/flipbase.models';

/**
 * Zusatzkosten und Sendungsangaben eines Einkaufs.
 *
 * Das Erfassungsformular fragt nach Versand, Fahrtkosten, Zoll und einer
 * Sendungsnummer. Beim Anlegen wurden die Kostenzeilen nur aufsummiert und nie
 * gespeichert - nach dem naechsten Laden rechnete die Liste die Summe aus dem
 * Einkaufspreis plus den (nicht vorhandenen) Kostenzeilen neu, und die
 * Zusatzkosten waren spurlos weg. Beim Bearbeiten kamen sie gar nicht erst im
 * Formular an.
 *
 * Diese Tests halten fest, dass jede Angabe des Formulars auch dort landet, wo
 * sie das naechste Laden ueberlebt.
 */
describe('Zusatzkosten und Sendungsangaben', () => {
  function build<T>(prototype: object, fields: Record<string, unknown>): T {
    const service = Object.create(prototype) as T;
    Object.assign(service as object, fields);
    return service;
  }

  interface Entry {
    table: string;
    action: 'insert' | 'update' | 'delete' | 'rpc';
    values: unknown;
  }

  /** Ein Supabase-Doppel, das mitschreibt, was tatsaechlich abgeschickt wird. */
  function databaseDouble() {
    const log: Entry[] = [];
    const client = {
      rpc: (functionName: string, payload: Record<string, unknown>) => {
        log.push({ table: functionName, action: 'rpc', values: payload });
        const purchase = payload['p_purchase'] as Record<string, unknown>;
        const expenses = (payload['p_expenses'] as Record<string, unknown>[]) ?? [];
        return Promise.resolve({
          data: {
            purchase: { ...purchase, id: 'db-neu', workspace_id: 'ws-1' },
            purchase_lines: [],
            purchase_costs: expenses.map((expense, index) => ({
              ...expense,
              id: `db-kosten-${index + 1}`,
              purchase_id: 'db-neu',
            })),
          },
          error: null,
        });
      },
      from: (table: string) => ({
        insert: (values: unknown) => {
          log.push({ table, action: 'insert', values });
          const response = Promise.resolve({ data: null, error: null });
          return Object.assign(response, {
            select: () => {
              const lines = (Array.isArray(values) ? values : [values]).map((value, index) => ({
                ...((value ?? {}) as Record<string, unknown>),
                id: `db-kosten-${index + 1}`,
              }));
              return Object.assign(Promise.resolve({ data: lines, error: null }), {
                single: () => Promise.resolve({ data: { id: 'db-neu' }, error: null }),
              });
            },
          });
        },
        update: (values: unknown) => {
          log.push({ table, action: 'update', values });
          return { eq: () => Promise.resolve({ error: null }) };
        },
        delete: () => {
          log.push({ table, action: 'delete', values: null });
          return { eq: () => Promise.resolve({ error: null }) };
        },
      }),
    };
    return { log, client };
  }

  function lines(log: Entry[], table: string, action: Entry['action']) {
    return log.filter((e) => e.table === table && e.action === action);
  }

  const purchase: Purchase = {
    id: 'p-1',
    workspace_id: 'ws-1',
    type: 'lot',
    title: 'Konvolut Werkzeug',
    purchase_date: '2026-08-10',
    purchase_price: 230,
    cost_allocation_mode: 'even',
  };

  function createServiceWith(list: Purchase[]) {
    const { log, client } = databaseDouble();
    const purchasesRaw = signal<Purchase[]>(list);
    const selectedPurchaseRaw = signal<Purchase | null>(list[0] ?? null);
    return {
      log,
      purchasesRaw,
      selectedPurchaseRaw,
      service: build<PurchaseService>(PurchaseService.prototype, {
        changeCount: signal(0),
        loadedWorkspaceId: signal<string | null>(null),
        isLoading: signal(false),
        purchasesRaw,
        selectedPurchaseRaw,
        selectedPurchase: selectedPurchaseRaw.asReadonly(),
        sourcesService: { sources: () => [] },
        suppliersService: { suppliers: () => [] },
        syncStatus: { report: (_b: string, f: unknown) => new Error(String(f)) },
        supabase: { client },
      }),
    };
  }

  describe('Beim Bearbeiten', () => {
    it('haengt eine neu gebuchte Kostenposition mit dem Workspace an die bestehende Liste an', async () => {
      // Der Detaildialog zeigt seine Zeilen aus `selectedPurchase.costs`.
      // Nur die Gesamtsumme zu aktualisieren laesst dort weiterhin allein
      // den alten Eintrag stehen und wirkt wie ein Ueberschreiben.
      const withShipping: Purchase = {
        ...purchase,
        total_purchase_cost: 242.9,
        costs: [
          {
            id: 'kosten-alt',
            purchase_id: 'p-1',
            type: 'shipping',
            amount: 12.9,
            description: 'DHL Paket',
            tax_treatment: null,
          },
        ],
      };
      const { service, log, selectedPurchaseRaw } = createServiceWith([withShipping]);

      await service.addPurchaseCost('p-1', 'travel', 7.1, 'Abholung', 'expense');

      expect(selectedPurchaseRaw()?.costs).toEqual([
        withShipping.costs?.[0],
        {
          id: 'db-neu',
          workspace_id: 'ws-1',
          purchase_id: 'p-1',
          type: 'travel',
          amount: 7.1,
          description: 'Abholung',
          tax_treatment: 'expense',
        },
      ]);
      expect(selectedPurchaseRaw()?.total_purchase_cost).toBe(250);
      expect(lines(log, 'purchase_costs', 'insert')[0].values).toEqual({
        workspace_id: 'ws-1',
        purchase_id: 'p-1',
        type: 'travel',
        amount: 7.1,
        description: 'Abholung',
        tax_treatment: 'expense',
      });
    });

    it.each(['purchase_price', 'expense', null] as const)(
      'übernimmt die bestätigte Kostenherkunft %s in den lokalen Einkauf',
      async (taxTreatment) => {
        const { service, selectedPurchaseRaw } = createServiceWith([purchase]);
        const result = await service.replaceAdditionalCosts('p-1', [
          { type: 'shipping', amount: 8, taxTreatment },
        ]);
        expect(result.error).toBeNull();
        expect(selectedPurchaseRaw()?.costs?.[0].tax_treatment).toBe(taxTreatment);
      },
    );

    it('übernimmt eine ungültige Kostenherkunft aus der Datenbank nicht in die Anzeige', async () => {
      const { service, selectedPurchaseRaw } = createServiceWith([purchase]);
      Object.assign(service, {
        supabase: {
          client: {
            from: () => ({
              delete: () => ({ eq: async () => ({ error: null }) }),
              insert: () => ({
                select: async () => ({
                  data: [
                    {
                      id: 'cost-invalid',
                      purchase_id: 'p-1',
                      type: 'shipping',
                      amount: 8,
                      description: null,
                      tax_treatment: 'unsupported',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          },
        },
      });
      const result = await service.replaceAdditionalCosts('p-1', [{ type: 'shipping', amount: 8 }]);
      expect(result.error?.message).toContain('Kostenherkunft ist ungültig');
      expect(selectedPurchaseRaw()).toEqual(purchase);
    });

    it('schreibt eine nachgetragene Kostenzeile in die Datenbank', async () => {
      // Der gemeldete Fall: Kosten im Bearbeiten-Dialog eintragen, speichern,
      // und nichts passiert.
      const { service, log } = createServiceWith([purchase]);

      await service.replaceAdditionalCosts('p-1', [
        { type: 'shipping', amount: 12.9, description: 'DHL Paket' },
      ]);

      const inserted = lines(log, 'purchase_costs', 'insert');
      expect(inserted).toHaveLength(1);
      expect(inserted[0].values).toEqual([
        {
          workspace_id: 'ws-1',
          purchase_id: 'p-1',
          type: 'shipping',
          amount: 12.9,
          description: 'DHL Paket',
          tax_treatment: null,
        },
      ]);
      expect(lines(log, 'purchases', 'update')).toHaveLength(0);
    });

    it('raeumt die alten Zeilen weg, statt sie zu verdoppeln', async () => {
      // Der Dialog schickt immer die vollstaendige Liste. Ohne Aufraeumen
      // stuende nach dem zweiten Speichern jede Position doppelt da.
      const { service, log } = createServiceWith([purchase]);

      await service.replaceAdditionalCosts('p-1', [
        { type: 'travel', amount: 8, description: null },
      ]);

      expect(lines(log, 'purchase_costs', 'delete')).toHaveLength(1);
    });

    it('loescht auch dann, wenn die letzte Kostenzeile entfernt wurde', async () => {
      const { service, log } = createServiceWith([purchase]);

      await service.replaceAdditionalCosts('p-1', []);

      expect(lines(log, 'purchase_costs', 'delete')).toHaveLength(1);
      expect(lines(log, 'purchase_costs', 'insert')).toHaveLength(0);
    });

    it('zieht die Gesamtkosten der Anzeige sofort nach', async () => {
      // Sonst zeigt die Kachel bis zum naechsten Laden den alten Betrag.
      const { service, purchasesRaw } = createServiceWith([purchase]);

      await service.replaceAdditionalCosts('p-1', [
        { type: 'shipping', amount: 12.9, description: null },
        { type: 'travel', amount: 7.1, description: null },
      ]);

      expect(purchasesRaw()[0].total_purchase_cost).toBe(250);
    });

    it('deutet Zusatzkosten bei unbekanntem Warenpreis nicht als vollstaendige Gesamtkosten', async () => {
      const unknownPurchase: Purchase = {
        ...purchase,
        purchase_price: null,
        total_purchase_cost: null,
      };
      const { service, purchasesRaw } = createServiceWith([unknownPurchase]);

      await service.replaceAdditionalCosts('p-1', [
        { type: 'shipping', amount: 12.9, description: null },
      ]);

      expect(purchasesRaw()[0].total_purchase_cost).toBeNull();
    });

    it('haengt die neuen Kostenzeilen an den geoeffneten Einkauf', async () => {
      const { service, selectedPurchaseRaw } = createServiceWith([purchase]);

      await service.replaceAdditionalCosts('p-1', [
        { type: 'customs', amount: 19, description: 'Zoll' },
      ]);

      expect(selectedPurchaseRaw()?.costs).toHaveLength(1);
      expect(selectedPurchaseRaw()?.costs?.[0].amount).toBe(19);
    });

    it('uebernimmt die Datenbank-IDs der ersetzten Kostenzeilen', async () => {
      // Ohne ID blendet die Detailansicht den Loeschbutton fuer diese Zeile
      // aus, obwohl die Zeile bereits in der Datenbank gespeichert ist.
      const { service, selectedPurchaseRaw } = createServiceWith([purchase]);

      await service.replaceAdditionalCosts('p-1', [
        { type: 'shipping', amount: 12.9, description: 'DHL' },
        { type: 'packaging', amount: 3.5, description: 'Karton' },
      ]);

      expect(selectedPurchaseRaw()?.costs?.map((costs) => costs.id)).toEqual([
        'db-kosten-1',
        'db-kosten-2',
      ]);
    });

    it('speichert eine nachgetragene Sendungsnummer', async () => {
      // Das Feld stand im Bearbeiten-Dialog, wurde aber nie mitgeschickt.
      const { service, log } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', {
        tracking_number: '00340434161094042557',
        tracking_carrier: 'dhl',
      });

      const values = lines(log, 'purchases', 'update')[0].values as Record<string, unknown>;
      expect(values['tracking_number']).toBe('00340434161094042557');
      expect(values['tracking_carrier']).toBe('dhl');
    });

    it('setzt eine nachgetragene Sendung auf unterwegs', async () => {
      // Ohne das bliebe sie auf 'pending' stehen - und die Zustellmeldung, die
      // die Artikel auf 'eingetroffen' setzt, haette nie einen Anlass.
      const { service, log } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', { tracking_number: '00340434161094042557' });

      const values = lines(log, 'purchases', 'update')[0].values as Record<string, unknown>;
      expect(values['tracking_status']).toBe('in_transit');
    });

    it('setzt eine geloeschte Sendungsnummer wieder zurueck', async () => {
      const withShipment: Purchase = {
        ...purchase,
        tracking_number: '123',
        tracking_status: 'in_transit',
      };
      const { service, log } = createServiceWith([withShipment]);

      await service.updatePurchase('p-1', { tracking_number: null });

      const values = lines(log, 'purchases', 'update')[0].values as Record<string, unknown>;
      expect(values['tracking_status']).toBe('pending');
      expect(values['tracking_carrier']).toBe(null);
    });

    it('ruehrt den Sendungsstatus nicht an, wenn die Nummer gar nicht im Spiel war', async () => {
      // Eine Preiskorrektur darf eine laufende Sendung nicht zuruecksetzen.
      const inTransit: Purchase = {
        ...purchase,
        tracking_number: '123',
        tracking_status: 'out_for_delivery',
      };
      const { service, log } = createServiceWith([inTransit]);

      await service.updatePurchase('p-1', { purchase_price: 249.9 });

      const values = lines(log, 'purchases', 'update')[0].values as Record<string, unknown>;
      expect(values['tracking_status']).toBeUndefined();
    });

    it('loescht die vorhandene Sendungsnummer nicht bei einer Preiskorrektur', async () => {
      // Der Schreibbefehl laesst weg, was `undefined` ist. Ein leeres Feld
      // gegen `null` zu tauschen haette hier die laufende Sendung geloescht.
      const inTransit: Purchase = { ...purchase, tracking_number: '123', tracking_carrier: 'dhl' };
      const { service, log } = createServiceWith([inTransit]);

      await service.updatePurchase('p-1', { purchase_price: 249.9 });

      const values = lines(log, 'purchases', 'update')[0].values as Record<string, unknown>;
      expect(values['tracking_number']).toBeUndefined();
      expect(values['tracking_carrier']).toBeUndefined();
    });
  });

  describe('Beim Anlegen', () => {
    /** Ein Dienst mit allem, was `createPurchase` anfasst. */
    function createCreationService() {
      const { log, client } = databaseDouble();
      const purchasesRaw = signal<Purchase[]>([]);
      const selectedPurchaseRaw = signal<Purchase | null>(null);
      return {
        log,
        purchasesRaw,
        service: build<PurchaseService>(PurchaseService.prototype, {
          changeCount: signal(0),
          loadedWorkspaceId: signal<string | null>(null),
          isLoading: signal(false),
          purchasesRaw,
          selectedPurchaseRaw,
          selectedPurchase: selectedPurchaseRaw.asReadonly(),
          workspaceService: { currentWorkspace: () => ({ id: 'ws-1' }) },
          sourcesService: { sources: () => [] },
          suppliersService: { suppliers: () => [] },
          syncStatus: { report: (_b: string, f: unknown) => new Error(String(f)) },
          webhookService: { sendPurchaseNotification: () => undefined },
          inventory: { createItem: () => Promise.resolve({ data: null, error: null }) },
          supabase: { client },
        }),
      };
    }

    it('übergibt die erfassten Zusatzkosten an die atomare Einkaufstransaktion', async () => {
      // Bis hierhin wurden sie nur zur Gesamtsumme addiert. Weil die Liste
      // beim Laden aus Preis plus Kostenzeilen neu rechnet, war der Betrag
      // nach dem naechsten Aufruf wieder verschwunden.
      const { service, log } = createCreationService();

      await service.createPurchase({
        type: 'lot',
        title: 'Konvolut Werkzeug',
        purchase_date: '2026-08-21',
        purchase_price: 230,
        initial_costs: [
          { type: 'shipping', amount: 12.9, description: 'DHL' },
          { type: 'travel', amount: 7.1 },
        ],
      });

      const call = lines(log, 'create_purchase', 'rpc');
      expect(call).toHaveLength(1);
      expect((call[0].values as { p_expenses: unknown[] }).p_expenses).toEqual([
        {
          type: 'shipping',
          amount: 12.9,
          description: 'DHL',
          allocation_method: 'value_weighted',
          target_purchase_line_ref: null,
          tax_treatment: null,
        },
        {
          type: 'travel',
          amount: 7.1,
          description: null,
          allocation_method: 'value_weighted',
          target_purchase_line_ref: null,
          tax_treatment: null,
        },
      ]);
    });

    it('übernimmt die Kostenzeilen mit der endgültigen Einkaufskennung', async () => {
      // Der Einkauf laeuft bis zur Antwort der Datenbank unter einer
      // Behelfskennung. Wuerden die Kosten daran haengen, zeigte der
      // Fremdschluessel ins Leere.
      const { service } = createCreationService();

      const result = await service.createPurchase({
        type: 'lot',
        title: 'Konvolut',
        purchase_date: '2026-08-21',
        purchase_price: 100,
        initial_costs: [{ type: 'shipping', amount: 5 }],
      });

      expect(result.data?.costs?.[0].purchase_id).toBe('db-neu');
    });

    it('schreibt keine Kostenzeile ohne Betrag', async () => {
      const { service, log } = createCreationService();

      await service.createPurchase({
        type: 'lot',
        title: 'Konvolut',
        purchase_date: '2026-08-21',
        purchase_price: 100,
        initial_costs: [{ type: 'shipping', amount: 0 }],
      });

      const call = lines(log, 'create_purchase', 'rpc');
      expect((call[0].values as { p_expenses: unknown[] }).p_expenses).toEqual([]);
    });
  });
});
