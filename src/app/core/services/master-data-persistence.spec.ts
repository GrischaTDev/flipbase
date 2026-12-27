import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { Source, Supplier } from '../models/flipbase.models';
import { SourcesService } from './sources.service';
import { SuppliersService } from './suppliers.service';
import { SyncStatusService } from './sync-status.service';

const source: Source = {
  id: 'source-1',
  workspace_id: 'workspace-1',
  name: 'Flohmarkt',
  type: 'flea_market',
  is_default: false,
  is_active: true,
};

const supplier: Supplier = {
  id: 'supplier-1',
  workspace_id: 'workspace-1',
  name: 'Händler',
  contact_info: null,
  notes: null,
  is_active: true,
};

type Action = 'anlegen' | 'ändern' | 'archivieren' | 'löschen';

function failingClient(masterDataTable: 'sources' | 'suppliers') {
  return {
    from(table: string) {
      if (table === 'purchases') {
        return {
          select: () => ({
            eq: async () => ({ count: 0, error: null }),
          }),
        };
      }
      if (table !== masterDataTable) throw new Error(`Unerwartete Tabelle: ${table}`);
      const response = { data: null, error: { code: '42501', message: 'denied' } };
      return {
        insert: () => ({ select: () => ({ single: async () => response }) }),
        update: () => ({ eq: async () => response }),
        delete: () => ({ eq: async () => response }),
      };
    },
  };
}

function createSourcesService() {
  const service = Object.create(SourcesService.prototype) as SourcesService;
  Object.assign(service, {
    supabase: { client: failingClient('sources') },
    syncStatus: new SyncStatusService(),
    workspaceService: { currentWorkspace: signal({ id: 'workspace-1' }) },
    sources: signal<Source[]>([source]),
    showArchived: signal(false),
  });
  return { service };
}

function createSuppliersService() {
  const service = Object.create(SuppliersService.prototype) as SuppliersService;
  Object.assign(service, {
    supabase: { client: failingClient('suppliers') },
    syncStatus: new SyncStatusService(),
    workspaceService: { currentWorkspace: signal({ id: 'workspace-1' }) },
    suppliers: signal<Supplier[]>([supplier]),
    showArchived: signal(false),
  });
  return { service };
}

describe('Stammdatenservices – bestätigte lokale Zustände', () => {
  it('speichert Verkäuferkontakte strukturiert ohne alten Profilverweis', async () => {
    let insertPayload: Record<string, unknown> | null = null;
    const service = Object.create(SuppliersService.prototype) as SuppliersService;
    Object.assign(service, {
      supabase: {
        client: {
          from: () => ({
            insert: (payload: Record<string, unknown>) => {
              insertPayload = payload;
              return {
                select: () => ({
                  single: async () => ({ data: { id: 'supplier-new' }, error: null }),
                }),
              };
            },
          }),
        },
      },
      syncStatus: new SyncStatusService(),
      workspaceService: { currentWorkspace: signal({ id: 'workspace-1' }) },
      suppliers: signal<Supplier[]>([]),
    });

    const result = await service.createSupplier({
      seller_type: 'business',
      name: ' Close Vintage ',
      contact_person: ' Ada Beispiel ',
      country_code: 'DE',
      street: '',
      address_extra: '',
      postal_code: '10115',
      city: 'Berlin',
      email: 'mail@example.com',
      phone: '+491701234567',
      website: '',
      notes: '',
    });

    expect(result.error).toBeNull();
    expect(insertPayload).toEqual(
      expect.objectContaining({
        workspace_id: 'workspace-1',
        seller_type: 'business',
        name: 'Close Vintage',
        contact_person: 'Ada Beispiel',
        country_code: 'DE',
        phone: '+491701234567',
      }),
    );
    expect(insertPayload).not.toHaveProperty('contact_info');
    expect(insertPayload).not.toHaveProperty('profile_url');
  });

  it('löscht explizit geleerte strukturierte Kontakt- und Adressfelder', async () => {
    let updatePayload: Record<string, unknown> | null = null;
    const structuredSupplier: Supplier = {
      ...supplier,
      seller_type: 'business',
      contact_person: 'Ada Beispiel',
      country_code: 'DE',
      street: 'Musterstraße 1',
      address_extra: 'Hinterhaus',
      postal_code: '10115',
      city: 'Berlin',
      email: 'ada@example.com',
      phone: '+491701234567',
      website: 'https://example.com',
      notes: 'Rückruf vormittags',
    };
    const service = Object.create(SuppliersService.prototype) as SuppliersService;
    Object.assign(service, {
      supabase: {
        client: {
          from: () => ({
            update: (payload: Record<string, unknown>) => {
              updatePayload = payload;
              return { eq: async () => ({ error: null }) };
            },
          }),
        },
      },
      syncStatus: new SyncStatusService(),
      suppliers: signal<Supplier[]>([structuredSupplier]),
    });

    const result = await service.updateSupplier(structuredSupplier.id, {
      seller_type: 'business',
      contact_person: null,
      street: null,
      address_extra: null,
      postal_code: null,
      city: null,
      email: null,
      phone: null,
    });

    expect(result.error).toBeNull();
    expect(updatePayload).toEqual(
      expect.objectContaining({
        contact_person: null,
        street: null,
        address_extra: null,
        postal_code: null,
        city: null,
        email: null,
        phone: null,
        country_code: 'DE',
        website: 'https://example.com',
        notes: 'Rückruf vormittags',
      }),
    );
    expect(service.suppliers()[0]).toEqual(
      expect.objectContaining({
        contact_person: null,
        street: null,
        address_extra: null,
        postal_code: null,
        city: null,
        email: null,
        phone: null,
      }),
    );
  });

  it.each<Action>(['anlegen', 'ändern', 'archivieren', 'löschen'])(
    'übernimmt Quellen beim %s erst nach Datenbankerfolg',
    async (action) => {
      const { service } = createSourcesService();
      const result =
        action === 'anlegen'
          ? await service.createSource('Kleinanzeigen')
          : action === 'ändern'
            ? await service.updateSource(source.id, { name: 'Geändert' })
            : action === 'archivieren'
              ? await service.setSourceArchived(source.id, false)
              : await service.deleteSource(source.id);

      expect(result.error).toBeInstanceOf(Error);
      expect(service.sources()).toEqual([source]);
    },
  );

  it.each<Action>(['anlegen', 'ändern', 'archivieren', 'löschen'])(
    'übernimmt Lieferanten beim %s erst nach Datenbankerfolg',
    async (action) => {
      const { service } = createSuppliersService();
      const result =
        action === 'anlegen'
          ? await service.createSupplier('Neu')
          : action === 'ändern'
            ? await service.updateSupplier(supplier.id, { name: 'Geändert' })
            : action === 'archivieren'
              ? await service.setSupplierArchived(supplier.id, false)
              : await service.deleteSupplier(supplier.id);

      expect(result.error).toBeInstanceOf(Error);
      expect(service.suppliers()).toEqual([supplier]);
    },
  );
});
