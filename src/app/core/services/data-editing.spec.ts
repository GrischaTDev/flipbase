import '@angular/compiler';
import { describe, it, expect, vi } from 'vitest';
import { signal } from '@angular/core';
import { PurchaseService } from './purchase.service';
import { SalesService } from './sales.service';
import { AuthService } from './auth.service';
import { ProfitEngineService } from './profit-engine.service';
import { SyncStatusService } from './sync-status.service';
import { Purchase, Sale, UserProfile } from '../models/flipbase.models';

/**
 * Bearbeiten von Einkauf, Verkauf und Profil.
 *
 * Bis zum 21.08.2026 liess sich in der Anwendung fast nichts aendern: Ein
 * Zahlendreher im Einkaufspreis bedeutete loeschen und neu anlegen - und weil
 * die Artikel per Fremdschluessel am Einkauf haengen, waren sie damit weg. Beim
 * Verkauf lief es ueber Stornieren, mit verfaelschter Auswertung dazwischen.
 *
 * Diese Tests halten fest, was beim Aendern passieren muss - und vor allem,
 * was dabei **nicht** passieren darf.
 */
describe('Bearbeiten vorhandener Daten', () => {
  /** Legt einen Dienst ohne Injektionskontext an und setzt nur das Noetige. */
  function build<T>(prototype: object, fields: Record<string, unknown>): T {
    const service = Object.create(prototype) as T;
    Object.assign(service as object, fields);
    return service;
  }

  describe('Einkauf', () => {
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
      const purchasesRaw = signal<Purchase[]>(list);
      const selectedPurchaseRaw = signal<Purchase | null>(list[0] ?? null);
      return {
        purchasesRaw,
        selectedPurchaseRaw,
        service: build<PurchaseService>(PurchaseService.prototype, {
          changeCount: signal(0),
          isLoading: signal(false),
          purchasesRaw,
          selectedPurchaseRaw,
          sourcesService: { sources: () => [{ id: 'q-1', name: 'Flohmarkt' }] },
          suppliersService: { suppliers: () => [] },
          syncStatus: {
            report: (_scope: string, failure: unknown) => new Error(String(failure)),
          },
          supabase: {
            client: {
              from: () => ({
                update: () => ({ eq: () => Promise.resolve({ error: null }) }),
              }),
            },
          },
        }),
      };
    }

    it('uebernimmt den korrigierten Preis', async () => {
      const { service, purchasesRaw } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', { purchase_price: 249.9 });

      expect(purchasesRaw()[0].purchase_price).toBe(249.9);
    });

    it('laesst die uebrigen Angaben unangetastet', async () => {
      const { service, purchasesRaw } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', { purchase_price: 249.9 });

      expect(purchasesRaw()[0].title).toBe('Konvolut Werkzeug');
      expect(purchasesRaw()[0].purchase_date).toBe('2026-08-10');
    });

    it('aendert nur den gemeinten Einkauf', async () => {
      const second: Purchase = { ...purchase, id: 'p-2', title: 'Palette Retouren' };
      const { service, purchasesRaw } = createServiceWith([purchase, second]);

      await service.updatePurchase('p-1', { title: 'Neuer Titel' });

      expect(purchasesRaw()[1].title).toBe('Palette Retouren');
    });

    it('zieht die geoeffnete Detailansicht mit', async () => {
      const { service, selectedPurchaseRaw } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', { title: 'Konvolut Werkzeug (geprüft)' });

      expect(selectedPurchaseRaw()?.title).toBe('Konvolut Werkzeug (geprüft)');
    });

    /** Wie `createServiceWith`, aber angemeldet - und merkt sich, was zur Datenbank geht. */
    function createServiceWithDatabase(list: Purchase[]) {
      const written: Record<string, unknown>[] = [];
      const purchasesRaw = signal<Purchase[]>(list);
      const selectedPurchaseRaw = signal<Purchase | null>(list[0] ?? null);
      return {
        written,
        purchasesRaw,
        service: build<PurchaseService>(PurchaseService.prototype, {
          changeCount: signal(0),
          isLoading: signal(false),
          purchasesRaw,
          selectedPurchaseRaw,
          sourcesService: { sources: () => [] },
          suppliersService: { suppliers: () => [] },
          syncStatus: {
            report: (_scope: string, failure: unknown) => new Error(String(failure)),
          },
          supabase: {
            client: {
              from: () => ({
                update: (values: Record<string, unknown>) => {
                  written.push(values);
                  return { eq: () => Promise.resolve({ error: null }) };
                },
              }),
            },
          },
        }),
      };
    }

    it('uebernimmt eine geaenderte Einkaufsart in der Anzeige', async () => {
      // Die Art laesst sich im Bearbeiten-Dialog anklicken, wurde beim
      // Speichern aber weggeworfen: Aus einem Lot wurde nie eine Mystery Box.
      const { service, purchasesRaw } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', { type: 'mystery_pack' });

      expect(purchasesRaw()[0].type).toBe('mystery_pack');
    });

    it('schreibt die geaenderte Einkaufsart auch in die Datenbank', async () => {
      // Der eigentliche Fehler: Die Anzeige zog mit, die Spalte `type` stand
      // aber nicht im Schreibbefehl - nach dem naechsten Laden war die alte
      // Art zurueck.
      const { service, written } = createServiceWithDatabase([purchase]);

      await service.updatePurchase('p-1', { type: 'mystery_pack' });

      expect(written[0]['type']).toBe('mystery_pack');
    });

    it('laesst die Art unangetastet, wenn nur der Preis korrigiert wird', async () => {
      const { service, purchasesRaw } = createServiceWithDatabase([purchase]);

      await service.updatePurchase('p-1', { purchase_price: 249.9 });

      expect(purchasesRaw()[0].type).toBe('lot');
    });

    it('haengt die neue Quelle an, wenn sie gewechselt wird', async () => {
      const { service, purchasesRaw } = createServiceWith([purchase]);

      await service.updatePurchase('p-1', { source_id: 'q-1' });

      expect(purchasesRaw()[0].source?.name).toBe('Flohmarkt');
    });
  });

  describe('Verkauf', () => {
    const sale: Sale = {
      id: 's-1',
      workspace_id: 'ws-1',
      inventory_item_id: 'i-1',
      platform: 'ebay',
      sale_price: 379,
      sale_date: '2026-08-18',
      platform_fee: 0,
      shipping_cost: 0,
      packaging_cost: 0,
      other_costs: 0,
    };

    function createServiceWith(list: Sale[]) {
      const sales = signal<Sale[]>(list);
      return {
        sales,
        service: build<SalesService>(SalesService.prototype, {
          sales,
          profitEngine: new ProfitEngineService(),
        }),
      };
    }

    it('lehnt eine freie Preiskorrektur ab und lässt den Verkauf unverändert', async () => {
      const { service, sales } = createServiceWith([sale]);

      const { error } = await service.updateSale('s-1', { sale_price: 399 });

      expect(error?.message).toContain('Korrekturvorgang');
      expect(sales()).toEqual([sale]);
    });

    it('lehnt frei nachgetragene Gebühren ab und lässt den Verkauf unverändert', async () => {
      const { service, sales } = createServiceWith([sale]);

      const { error } = await service.updateSale('s-1', {
        platform_fee: 37.9,
        shipping_cost: 6.99,
      });

      expect(error?.message).toContain('Korrekturvorgang');
      expect(sales()).toEqual([sale]);
    });

    it('lehnt den direkten Retourenvermerk ab und lässt den Verkauf unverändert', async () => {
      const { service, sales } = createServiceWith([sale]);

      const { error } = await service.markAsReturned('s-1', 379);

      expect(error?.message).toContain('atomaren Retourenpfad');
      expect(sales()).toEqual([sale]);
    });
  });

  describe('Profil', () => {
    function profileService() {
      const currentUser = signal<{ id: string } | null>({ id: 'u-1' });
      const profile = signal<UserProfile | null>({
        id: 'u-1',
        email: 'test@example.com',
        full_name: 'Alter Name',
        avatar_url: 'u-1/old.png',
      });
      const single = vi.fn(async () => ({
        data: { ...profile()!, full_name: 'Neuer Name', avatar_url: 'u-1/new.png' },
        error: null,
      }));
      const update = vi.fn((_values: Record<string, unknown>) => ({
        eq: () => ({ select: () => ({ single }) }),
      }));
      const service = build<AuthService>(AuthService.prototype, {
        currentUser,
        profile,
        supabase: { client: { from: () => ({ update }) } },
      });
      return { service, profile, currentUser, update, single };
    }

    it('speichert Name und Profilbild in derselben bestätigten Profiländerung', async () => {
      const { service, update, profile } = profileService();
      const result = await service.updateProfile(' Neuer Name ', 'u-1/new.png');
      expect(result.error).toBeNull();
      expect(update).toHaveBeenCalledWith({
        full_name: 'Neuer Name',
        avatar_url: 'u-1/new.png',
        updated_at: expect.any(String),
      });
      expect(profile()?.avatar_url).toBe('u-1/new.png');
    });

    it('überschreibt bei reiner Namensänderung keinen gespeicherten Bildpfad', async () => {
      const { service, update } = profileService();
      await service.updateProfile('Neuer Name');
      expect(update.mock.calls[0][0]).not.toHaveProperty('avatar_url');
    });

    it('übernimmt eine verspätete Profilantwort nicht in eine neue Anmeldung', async () => {
      const { service, profile, currentUser, single } = profileService();
      const previous = profile();
      single.mockImplementationOnce(async () => {
        currentUser.set({ id: 'u-2' });
        return {
          data: { ...previous!, full_name: 'Neuer Name', avatar_url: 'u-1/new.png' },
          error: null,
        };
      });
      await service.updateProfile('Neuer Name', 'u-1/new.png');
      expect(profile()).toBe(previous);
    });

    it('lehnt einen leeren Namen ab', async () => {
      const service = build<AuthService>(AuthService.prototype, {
        currentUser: () => ({ id: 'u-1' }),
      });

      const { error } = await service.updateProfile('   ');

      expect(error?.message).toContain('leer');
    });

    it('aendert nichts, solange niemand angemeldet ist', async () => {
      const service = build<AuthService>(AuthService.prototype, {
        currentUser: () => null,
      });

      const { error, reportedBySyncStatus } = await service.updateProfile('Grischa');

      expect(error).toBeInstanceOf(Error);
      expect(reportedBySyncStatus).toBe(false);
    });

    it('meldet eine leere Datenbankantwort als Persistenzfehler und behält das bisherige Profil', async () => {
      const previousProfile: UserProfile = {
        id: 'u-1',
        email: 'grischa@example.com',
        full_name: 'Bisheriger Name',
        avatar_url: null,
      };
      const profile = signal<UserProfile | null>(previousProfile);
      const syncStatus = new SyncStatusService();
      const service = build<AuthService>(AuthService.prototype, {
        currentUser: () => ({ id: 'u-1' }),
        profile,
        syncStatus,
        supabase: {
          client: {
            from: () => ({
              update: () => ({
                eq: () => ({
                  select: () => ({
                    single: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            }),
          },
        },
      });

      const result = await service.updateProfile('Neuer Name');

      expect(result.error).toBeInstanceOf(Error);
      expect(result.reportedBySyncStatus).toBe(true);
      expect(profile()).toEqual(previousProfile);
      expect(syncStatus.hasFailures()).toBe(true);
    });
  });
});
