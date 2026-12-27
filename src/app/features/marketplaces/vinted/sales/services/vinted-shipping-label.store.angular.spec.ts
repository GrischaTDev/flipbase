import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import { VintedCloudBrowserApiService } from '../../accounts/services/vinted-cloud-browser-api.service';
import { VintedShippingLabelStore } from './vinted-shipping-label.store';

const scope = {
  workspaceId: '46800000-0000-4000-8000-000000000011',
  connectionId: '46800000-0000-4000-8000-000000000021',
};
const row = {
  id: 7,
  ...{ workspace_id: scope.workspaceId, connection_id: scope.connectionId },
  external_transaction_id: '24052549356',
  external_shipment_id: '51458635363',
  external_conversation_id: '500969788562',
  title: 'Carhartt WIP Teddy-Fleecejacke',
  carrier_name: 'DPD Shop2Shop',
  label_type: 'printable',
  storage_path: `${scope.workspaceId}/${scope.connectionId}/24052549356.pdf`,
  mime_type: 'application/pdf',
  requested_by_flipbase: true,
  fetched_at: '2026-11-13T10:00:00+00:00',
};
const sale = {
  ...scope,
  id: '46800000-0000-4000-8000-000000000031',
  shipmentId: '51458635363',
  saleState: 'sold',
} as MarketplaceEntry;

describe('Vinted-Versandscheine', () => {
  const access = signal({});
  let rows: unknown[];
  let labelQuery: {
    eq: ReturnType<typeof vi.fn>;
    lt: ReturnType<typeof vi.fn>;
    limit: ReturnType<typeof vi.fn>;
  };
  let saleQuery: { eq: ReturnType<typeof vi.fn>; in: ReturnType<typeof vi.fn> };
  let requestShippingLabel: ReturnType<typeof vi.fn>;
  let createSignedUrl: ReturnType<typeof vi.fn>;
  let toast: ToastService;
  let store: VintedShippingLabelStore;

  beforeEach(() => {
    rows = [row];
    requestShippingLabel = vi.fn().mockResolvedValue({ outcome: 'ready', requested: true });
    createSignedUrl = vi.fn().mockResolvedValue({ data: { signedUrl: 'https://signed.test/x' } });
    const query = {
      select: () => query,
      eq: vi.fn(() => query),
      order: () => query,
      lt: vi.fn(() => query),
      limit: vi.fn(async () => ({ data: rows, error: null })),
    };
    const sales = {
      select: () => sales,
      eq: vi.fn(() => sales),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    labelQuery = query;
    saleQuery = sales;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: (table: string) => (table === 'marketplace_shipping_labels' ? query : sales),
              storage: { from: () => ({ createSignedUrl }) },
            },
          },
        },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: scope.workspaceId }), readContext: access },
        },
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: 'user-1' }),
            session: signal({ access_token: 'token' }),
          },
        },
        { provide: VintedCloudBrowserApiService, useValue: { requestShippingLabel } },
      ],
    });
    store = TestBed.inject(VintedShippingLabelStore);
    toast = TestBed.inject(ToastService);
  });
  afterEach(() => {
    toast.toasts().forEach(({ id }) => toast.dismiss(id));
    vi.useRealTimers();
  });

  it('teilt parallele Abrufe, behält bestätigte Scheine und verwirft verspätete Daten nach Rechtewechsel', async () => {
    await Promise.all([store.load(scope), store.load({ ...scope })]);
    expect(labelQuery.limit).toHaveBeenCalledTimes(1);
    labelQuery.limit.mockRejectedValueOnce(new Error('offline'));
    await store.load(scope);
    expect(store.loadError()).toBeTruthy();
    expect(store.labels()).toHaveLength(1);
    const pending = store.load(scope);
    access.set({});
    expect(store.labels()).toEqual([]);
    await pending;
    expect(store.confirmed()).toBe(false);
    expect(store.labels()).toEqual([]);
    rows = [];
    await store.load(scope);
    expect(store.confirmed()).toBe(true);
    labelQuery.limit.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    await store.load(scope);
    expect(store.confirmed()).toBe(false);
  });

  it('lädt eine andere Auswahl vor, ohne die gezeigte zu verändern', async () => {
    await store.load(scope);
    const shown = store.labels();
    await store.preload({ workspaceId: scope.workspaceId });
    expect(store.labels()).toBe(shown);
    expect(store.confirmed()).toBe(true);
    const opened = store.load({ workspaceId: scope.workspaceId });
    expect(store.confirmed()).toBe(true);
    await opened;
  });

  it('klärt beim Vorladen, welche Dateien ohne Formatangabe einen QR-Code enthalten', async () => {
    const check = vi.spyOn(store, 'hasQrCode').mockResolvedValue(true);
    rows = [row, { ...row, id: 8, label_type: null, storage_path: row.storage_path + '.qr.pdf' }];
    await store.preload(scope);
    expect(check).toHaveBeenCalledOnce();
    expect(check.mock.calls[0]?.[0].id).toBe('8');
  });

  it('zeigt beim Zurückwechseln sofort den letzten Stand der Auswahl, aber nie den einer anderen', async () => {
    await store.load(scope);
    const other = store.load({ ...scope, connectionId: 'anderes-konto' });
    expect(store.labels()).toEqual([]);
    expect(store.confirmed()).toBe(false);
    await other;
    const back = store.load(scope);
    expect(store.labels()).toHaveLength(1);
    expect(store.confirmed()).toBe(true);
    await back;
  });

  it('lädt die Versandscheine des Kontos und ordnet sie dem Verkauf zu', async () => {
    rows = [row, { ...row, id: 8, mime_type: 'text/html' }];
    await store.load(scope);
    expect(store.labels()).toHaveLength(1);
    expect(store.findForSale(sale)?.carrierName).toBe('DPD Shop2Shop');
    expect(store.findForSale({ ...sale, connectionId: 'anderes-konto' })).toBeNull();
    expect(store.findForSale({ ...sale, externalId: '999' })).toBeNull();
    expect(store.findForSale({ ...sale, externalId: '24052549356', shipmentId: '999' })).toBeNull();
    expect(store.findForSale({ ...sale, externalId: '24052549356', shipmentId: null })?.id).toBe(
      '7',
    );
  });

  it('liest alle Seiten des Workspace und ordnet Fotos nach Konto und Transaktion zu', async () => {
    const otherAccount = '46800000-0000-4000-8000-000000000022';
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      ...row,
      id: 200 - index,
      external_transaction_id: String(2000 - index),
    }));
    firstPage[0].external_transaction_id = row.external_transaction_id;
    const secondLabel = { ...row, id: 100, connection_id: otherAccount };
    labelQuery.limit
      .mockResolvedValueOnce({ data: firstPage, error: null })
      .mockResolvedValueOnce({ data: [secondLabel], error: null });
    saleQuery.in.mockResolvedValue({
      data: [
        {
          connection_id: otherAccount,
          external_id: row.external_transaction_id,
          image_url: 'https://img.test/b.webp',
        },
        {
          connection_id: scope.connectionId,
          external_id: row.external_transaction_id,
          image_url: 'https://img.test/a.webp',
        },
      ],
      error: null,
    });

    await store.load({ workspaceId: scope.workspaceId });

    expect(labelQuery.lt).toHaveBeenCalledWith('id', 101);
    expect(labelQuery.eq.mock.calls).toEqual([
      ['workspace_id', scope.workspaceId],
      ['workspace_id', scope.workspaceId],
    ]);
    expect(saleQuery.eq).toHaveBeenCalledWith('workspace_id', scope.workspaceId);
    expect(store.labels()).toHaveLength(101);
    expect(store.labels().find((label) => label.id === '200')?.imageUrl).toContain('/a.webp');
    expect(store.labels().find((label) => label.id === '100')?.imageUrl).toContain('/b.webp');
    expect(store.labels().find((label) => label.id === '199')?.imageUrl).toBeUndefined();
  });

  it('verknüpft keine Datei, wenn dieselbe Versandnummer mehrere Verkäufe trifft', async () => {
    rows = [row, { ...row, id: 8, external_transaction_id: '24052549357' }];
    await store.load(scope);
    expect(store.findForSale(sale)).toBeNull();
  });

  it('beobachtet einen gespeicherten Versandscheinauftrag und lädt erst nach Abschluss neu', async () => {
    vi.useFakeTimers();
    rows = [];
    await store.load(scope);
    expect(store.findForSale(sale)).toBeNull();
    let complete: (result: { outcome: 'ready'; requested: boolean }) => void = () => undefined;
    requestShippingLabel.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const request = store.request(sale);
    expect(store.requesting().has(sale.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(requestShippingLabel).toHaveBeenCalledOnce();
    expect(store.requesting().has(sale.id)).toBe(true);
    rows = [row];
    complete({ outcome: 'ready', requested: true });
    await request;
    expect(requestShippingLabel).toHaveBeenCalledOnce();
    expect(requestShippingLabel).toHaveBeenLastCalledWith(scope, sale.id, 'token');
    expect(store.requesting().has(sale.id)).toBe(false);
    expect(store.findForSale(sale)?.id).toBe('7');
    expect(toast.toasts()).toEqual([]);
  });

  it('warnt beim betroffenen Konto nur bei bestätigter leerer Adressliste', async () => {
    requestShippingLabel.mockResolvedValue({
      outcome: 'failed',
      requested: false,
      errorCode: 'address_missing',
    });
    await store.request(sale, 'Konto A');
    expect(toast.toasts().at(-1)).toMatchObject({
      type: 'warning',
      title: expect.stringContaining('Konto A'),
      description: expect.stringContaining('„Meine Einstellungen“ → „Versand“ → „Deine Adresse“'),
    });
    requestShippingLabel.mockResolvedValue({
      outcome: 'failed',
      requested: false,
      errorCode: 'address_choice_required',
    });
    await store.request(sale, 'Konto A');
    expect(toast.toasts().at(-1)?.title).toContain('keine eindeutige Absenderadresse');
  });

  it('zeigt Ablehnungen von Vinted als verständliche Meldung', async () => {
    requestShippingLabel.mockResolvedValue({
      outcome: 'failed',
      requested: false,
      errorCode: 'label_choice_required',
    });
    await store.request(sale);
    expect(toast.toasts().at(-1)?.title).toContain(
      'Bestätige die Versandangaben im Vinted-Verkaufschat',
    );
    requestShippingLabel.mockResolvedValue({ outcome: 'pending', requested: true });
    await store.request(sale);
    expect(toast.toasts().at(-1)?.title).toContain('erstellt den Versandschein noch');
  });

  it('lädt den Versandschein mit sprechendem Dateinamen aus einem kurz gültigen Link', async () => {
    await store.load(scope);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await store.download(store.labels()[0]!);
    expect(createSignedUrl).toHaveBeenCalledWith(row.storage_path, 120, {
      download: 'Versandschein-24052549356.pdf',
    });
    expect(click).toHaveBeenCalledTimes(1);
  });
});
