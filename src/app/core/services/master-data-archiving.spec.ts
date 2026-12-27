import '@angular/compiler';
import { describe, it, expect, beforeEach } from 'vitest';
import { signal } from '@angular/core';
import { SourcesService } from './sources.service';
import { SuppliersService } from './suppliers.service';
import { Source, Supplier } from '../models/flipbase.models';
import { activeOnly, isArchived } from './master-data-filter';

/**
 * Quellen und Lieferanten werden archiviert statt geloescht.
 *
 * Hintergrund: `purchases.source_id` und `purchases.supplier_id` verweisen mit
 * ON DELETE SET NULL auf diese Tabellen. Beim Loeschen bleibt der Einkauf zwar
 * bestehen, verliert aber stillschweigend die Angabe seiner Herkunft - und das
 * unwiederbringlich, ausser ueber die Sicherung.
 *
 * Diese Tests sichern genau das ab: dass endgueltiges Loeschen verweigert wird,
 * solange Einkaeufe verweisen.
 *
 * Die Dienste werden wie anderswo im Projekt ueber Object.create erzeugt und
 * mit Attrappen bestueckt - so laesst sich die Entscheidungslogik pruefen,
 * ohne Datenbank und Injektionskontext.
 */

interface Stubs {
  savedSources: Source[];
  savedSuppliers: Supplier[];
}

/** Genuegt fuer die verketteten Update-/Delete-Abfragen der Stammdatendienste. */
function buildSupabaseStub() {
  let changes: Partial<Source> = {};
  const query = {
    update: (value: Partial<Source>) => {
      changes = value;
      return query;
    },
    delete: () => query,
    eq: () => query,
    select: () => query,
    single: async () => ({
      data: {
        id: 'q-1',
        workspace_id: 'ws-1',
        name: 'Flohmarkt',
        is_default: false,
        is_active: true,
        ...changes,
      },
      error: null,
    }),
    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
  };
  return { client: { from: () => query } };
}

function buildSourcesService(state: Stubs, linkedPurchases: number): SourcesService {
  const service = Object.create(SourcesService.prototype) as SourcesService;

  Object.assign(service, {
    sources: signal<Source[]>(state.savedSources),
    isLoading: signal(false),
    showArchived: signal(false),
    syncStatus: { report: (_v: string, e: unknown) => e as Error },
    supabase: buildSupabaseStub(),
    workspaceService: { currentWorkspace: () => ({ id: 'ws-1' }) },
  });

  // Die Zaehlung selbst braucht eine Datenbank - hier durch einen festen Wert
  // ersetzt, damit die Entscheidung darum herum pruefbar bleibt.
  service.countLinkedPurchases = async () =>
    linkedPurchases < 0
      ? { count: null, error: new Error('Prüfen fehlgeschlagen') }
      : { count: linkedPurchases, error: null };

  return service;
}

function buildSuppliersService(state: Stubs, linkedPurchases: number): SuppliersService {
  const service = Object.create(SuppliersService.prototype) as SuppliersService;

  Object.assign(service, {
    suppliers: signal<Supplier[]>(state.savedSuppliers),
    isLoading: signal(false),
    showArchived: signal(false),
    syncStatus: { report: (_v: string, e: unknown) => e as Error },
    supabase: buildSupabaseStub(),
    workspaceService: { currentWorkspace: () => ({ id: 'ws-1' }) },
  });

  service.countLinkedPurchases = async () =>
    linkedPurchases < 0
      ? { count: null, error: new Error('Prüfen fehlgeschlagen') }
      : { count: linkedPurchases, error: null };

  return service;
}

describe('Gemeinsamer Filter fuer Stammdaten', () => {
  it('behandelt Eintraege ohne das Feld als aktiv', () => {
    // Datensaetze aus der Zeit vor der Spalte duerfen nicht stillschweigend
    // aus allen Auswahllisten verschwinden.
    expect(activeOnly([{ name: 'ohne Feld' } as never])).toHaveLength(1);
    expect(isArchived({})).toBe(false);
  });

  it('erkennt nur ausdrueckliches false als archiviert', () => {
    expect(isArchived({ is_active: false })).toBe(true);
    expect(isArchived({ is_active: true })).toBe(false);
  });
});

describe('Stammdaten archivieren statt loeschen', () => {
  let state: Stubs;

  beforeEach(() => {
    state = {
      savedSources: [
        { id: 'q-1', workspace_id: 'ws-1', name: 'Flohmarkt', is_default: false, is_active: true },
        { id: 'q-2', workspace_id: 'ws-1', name: 'eBay', is_default: false, is_active: true },
      ],
      savedSuppliers: [
        { id: 'l-1', workspace_id: 'ws-1', name: 'Grosshaendler Nord', is_active: true },
      ],
    };
  });

  describe('Quellen', () => {
    it('verweigert das Loeschen, solange Einkaeufe daran haengen', async () => {
      const service = buildSourcesService(state, 2);

      const { error } = await service.deleteSource('q-1');

      expect(error).toBeTruthy();
      expect(error?.message).toContain('2 Einkäufe');
      expect(error?.message).toContain('Archiviere');
      // Und der Eintrag ist noch da.
      expect(service.sources().some((s) => s.id === 'q-1')).toBe(true);
    });

    it('nennt die Einzahl richtig, wenn genau ein Einkauf haengt', async () => {
      const service = buildSourcesService(state, 1);

      const { error } = await service.deleteSource('q-1');

      expect(error?.message).toContain('hängt 1 Einkauf');
    });

    it('loescht endgueltig, wenn kein Einkauf verweist', async () => {
      const service = buildSourcesService(state, 0);

      const { error } = await service.deleteSource('q-1');

      expect(error).toBeNull();
      expect(service.sources().some((s) => s.id === 'q-1')).toBe(false);
    });

    it('verweigert das Loeschen, wenn sich die Verknuepfungen nicht pruefen liessen', async () => {
      // Im Zweifel nicht loeschen - eine verlorene Herkunftsangabe waere
      // schlimmer als eine verweigerte Aktion.
      const service = buildSourcesService(state, -1);

      const { error } = await service.deleteSource('q-1');

      expect(error).toBeTruthy();
      expect(service.sources().some((s) => s.id === 'q-1')).toBe(true);
    });

    it('nimmt eine archivierte Quelle aus der Liste, ohne sie zu loeschen', async () => {
      const service = buildSourcesService(state, 5);

      const { error } = await service.setSourceArchived('q-1', true);

      expect(error).toBeNull();
      // Aus der Ansicht verschwunden, weil archivierte ausgeblendet sind ...
      expect(service.sources().some((s) => s.id === 'q-1')).toBe(false);
      // ... und das trotz fuenf verknuepfter Einkaeufe: Archivieren ist immer
      // erlaubt, gerade weil die Verweise erhalten bleiben.
    });

    it('behaelt archivierte Eintraege sichtbar, wenn sie eingeblendet sind', async () => {
      const service = buildSourcesService(state, 0);
      service.showArchived.set(true);

      await service.setSourceArchived('q-1', true);

      const entry = service.sources().find((s) => s.id === 'q-1');
      expect(entry).toBeTruthy();
      expect(entry?.is_active).toBe(false);
    });

    it('holt eine archivierte Quelle zurueck', async () => {
      const service = buildSourcesService(state, 0);
      service.showArchived.set(true);

      await service.setSourceArchived('q-1', true);
      await service.setSourceArchived('q-1', false);

      expect(service.sources().find((s) => s.id === 'q-1')?.is_active).toBe(true);
    });

    it('aendert den Namen und laesst die Kennung unangetastet', async () => {
      const service = buildSourcesService(state, 3);

      const { error } = await service.updateSource('q-1', { name: '  Flohmarkt Bielefeld  ' });

      expect(error).toBeNull();
      const entry = service.sources().find((s) => s.id === 'q-1');
      expect(entry?.name).toBe('Flohmarkt Bielefeld');
      expect(entry?.id).toBe('q-1');
    });

    it('weist einen leeren Namen ab', async () => {
      const service = buildSourcesService(state, 0);

      const { error } = await service.updateSource('q-1', { name: '   ' });

      expect(error?.message).toContain('darf nicht leer sein');
      expect(service.sources().find((s) => s.id === 'q-1')?.name).toBe('Flohmarkt');
    });

    it('blendet archivierte Eintraege aus den Auswahllisten aus', () => {
      const sources: Source[] = [
        { id: 'q-1', workspace_id: 'ws-1', name: 'Aktiv', is_default: false, is_active: true },
        {
          id: 'q-2',
          workspace_id: 'ws-1',
          name: 'Archiviert',
          is_default: false,
          is_active: false,
        },
      ];

      expect(activeOnly(sources).map((s) => s.name)).toEqual(['Aktiv']);
    });
  });

  describe('Lieferanten', () => {
    it('verweigert das Loeschen, solange Einkaeufe daran haengen', async () => {
      const service = buildSuppliersService(state, 4);

      const { error } = await service.deleteSupplier('l-1');

      expect(error?.message).toContain('4 Einkäufe');
      expect(service.suppliers().some((s) => s.id === 'l-1')).toBe(true);
    });

    it('loescht endgueltig, wenn kein Einkauf verweist', async () => {
      const service = buildSuppliersService(state, 0);

      const { error } = await service.deleteSupplier('l-1');

      expect(error).toBeNull();
      expect(service.suppliers()).toHaveLength(0);
    });

    it('archiviert statt zu loeschen', async () => {
      const service = buildSuppliersService(state, 9);
      service.showArchived.set(true);

      const { error } = await service.setSupplierArchived('l-1', true);

      expect(error).toBeNull();
      expect(service.suppliers().find((s) => s.id === 'l-1')?.is_active).toBe(false);
    });

    it('aendert Name und Kontaktangaben', async () => {
      const service = buildSuppliersService(state, 0);

      await service.updateSupplier('l-1', {
        name: 'Grosshaendler Sued',
        contact_info: 'info@example.org',
      });

      const entry = service.suppliers().find((s) => s.id === 'l-1');
      expect(entry?.name).toBe('Grosshaendler Sued');
      expect(entry?.contact_info).toBe('info@example.org');
    });

    it('blendet archivierte Eintraege aus den Auswahllisten aus', () => {
      const suppliers: Supplier[] = [
        { id: 'l-1', workspace_id: 'ws-1', name: 'Aktiv', is_active: true },
        { id: 'l-2', workspace_id: 'ws-1', name: 'Archiviert', is_active: false },
      ];

      expect(activeOnly(suppliers).map((s) => s.name)).toEqual(['Aktiv']);
    });
  });
});
