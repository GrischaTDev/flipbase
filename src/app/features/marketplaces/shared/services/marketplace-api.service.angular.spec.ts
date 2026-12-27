import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../core/services/supabase.service';
import { MarketplaceApiService } from './marketplace-api.service';
import { createMarketplaceFixtures } from '../testing/marketplace-fixtures';

const connection = createMarketplaceFixtures().connections[0];
const scope = { workspaceId: connection.workspaceId, connectionId: connection.connectionId };
const page = { items: [], total: 0, nextCursor: null };
const snapshot = {
  ...scope,
  profile: null,
  publications: page,
  conversations: page,
  sales: page,
  activity: page,
};
let rpc: ReturnType<typeof vi.fn>;
let api: MarketplaceApiService;
let visibleSaleCount: number;
let saleCountError: { code: string } | null;
const saleFilters = vi.fn<(field: string, content: string) => void>();
const readSingleEntry = vi.fn();
beforeEach(() => {
  rpc = vi.fn().mockResolvedValue({ data: null, error: null });
  visibleSaleCount = 0;
  saleCountError = null;
  saleFilters.mockReset();
  readSingleEntry.mockReset();
  const countQuery = {
    select: () => countQuery,
    eq: (field: string, amount: string) => {
      saleFilters(field, amount);
      return countQuery;
    },
    or: (filter: string) => {
      saleFilters('or', filter);
      return countQuery;
    },
    in: (field: string, values: readonly string[]) => {
      saleFilters(field, values.join(','));
      return countQuery;
    },
    order: () => countQuery,
    limit: () => countQuery,
    maybeSingle: readSingleEntry,
    then: (resolve: (result: unknown) => unknown) =>
      Promise.resolve({ count: visibleSaleCount, error: saleCountError }).then(resolve),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      MarketplaceApiService,
      { provide: SupabaseService, useValue: { client: { rpc, from: () => countQuery } } },
    ],
  });
  api = TestBed.inject(MarketplaceApiService);
});
describe('Marktplatz-API', () => {
  it.each([
    { databaseCode: '57014', status: 500, code: 'request_failed' },
    { databaseCode: 'PGRST003', status: 504, code: 'request_failed' },
    { databaseCode: '', status: 0, code: 'request_failed' },
    { databaseCode: '42501', status: 403, code: 'forbidden' },
    { databaseCode: 'PGRST202', status: 404, code: 'unavailable' },
  ])(
    'behält beim Listenfehler $databaseCode den Servercode und HTTP-Status für die Wiederholung',
    async ({ databaseCode, status, code }) => {
      rpc.mockResolvedValueOnce({ data: null, error: { code: databaseCode }, status });

      await expect(
        api.readVintedList({ workspaceId: scope.workspaceId, kind: 'conversation' }),
      ).rejects.toMatchObject({ code, response: { code: databaseCode, status } });
      expect(rpc).toHaveBeenCalledOnce();
    },
  );

  it('liest ein bestätigtes Inserat mit der Vinted-ID aus seiner eigenen Tabellenzeile', async () => {
    const photo = 'https://images1.vinted.net/t/photo/f800/12345678.jpeg';
    const id = 'publication';
    readSingleEntry.mockResolvedValueOnce({
      data: {
        id,
        external_id: '123456789',
        body: { title: 'Jacke', imageUrl: photo, imageUrls: [photo], listingPhotosEdited: true },
      },
      error: null,
    });
    rpc.mockResolvedValueOnce({ data: { items: [] }, error: null });

    await expect(api.readPublication(scope, id)).resolves.toMatchObject({
      ...scope,
      id,
      externalId: '123456789',
      imageUrls: [photo],
    });
    expect(saleFilters).toHaveBeenCalledWith('workspace_id', scope.workspaceId);
    expect(saleFilters).toHaveBeenCalledWith('connection_id', scope.connectionId);
    expect(saleFilters).toHaveBeenCalledWith('kind', 'publication');
    expect(saleFilters).toHaveBeenCalledWith('id', id);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('marketplace_read_listing_photo_sources', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_external_ids: ['123456789'],
    });
  });

  it('ordnet einen älteren bestätigten Verkauf dem gespeicherten Gespräch im selben Konto zu', async () => {
    readSingleEntry
      .mockResolvedValueOnce({ data: { external_id: '899' }, error: null })
      .mockResolvedValueOnce({
        data: { id: 'old-sale', body: { saleState: 'completed' } },
        error: null,
      });

    await expect(api.readConversationItemTarget(scope, 'chat-entry', '456')).resolves.toEqual({
      kind: 'sale',
      id: 'old-sale',
    });
    expect(saleFilters).toHaveBeenCalledWith('workspace_id', scope.workspaceId);
    expect(saleFilters).toHaveBeenCalledWith('connection_id', scope.connectionId);
    expect(saleFilters).toHaveBeenCalledWith('id', 'chat-entry');
    expect(saleFilters).toHaveBeenCalledWith('body->>externalConversationId', '899');
    expect(readSingleEntry).toHaveBeenCalledTimes(2);
  });

  it('verlinkt nach bestätigtem Wiederanbieten das aktive Inserat', async () => {
    readSingleEntry
      .mockResolvedValueOnce({ data: { external_id: '899' }, error: null })
      .mockResolvedValueOnce({
        data: { id: 'old-sale', body: { saleState: 'relisted' } },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: 'publication' }, error: null });

    await expect(api.readConversationItemTarget(scope, 'chat-entry', '456')).resolves.toEqual({
      kind: 'publication',
      id: 'publication',
    });
    expect(saleFilters).toHaveBeenCalledWith('external_id', '456');
    expect(saleFilters).toHaveBeenCalledWith('body->>publicationState', 'active,reserved');
  });

  it('liest einen einzelnen Verkauf mit der internen ID des zugehörigen Gesprächs', async () => {
    readSingleEntry
      .mockResolvedValueOnce({
        data: {
          id: 'old-sale',
          external_id: 'sale-123',
          body: { title: 'Jacke', saleState: 'completed', externalConversationId: '899' },
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: { id: 'chat-entry' }, error: null });

    await expect(api.readVisibleSale(scope, 'old-sale')).resolves.toMatchObject({
      ...scope,
      id: 'old-sale',
      conversationId: 'chat-entry',
      saleState: 'completed',
    });
    expect(saleFilters).toHaveBeenCalledWith('id', 'old-sale');
    expect(saleFilters).toHaveBeenCalledWith('external_id', '899');
  });

  it('entfernt Wiederaufnahmen aus Snapshot und Gesamtzahl ohne den Kleiderschrank umzuschreiben', async () => {
    const items = ['sold', 'shipped', 'completed', 'cancelled', null, 'relisted'].map(
      (saleState, index) => ({
        ...scope,
        id: `sale-${index}`,
        title: saleState,
        saleState,
      }),
    );
    rpc.mockResolvedValue({
      data: { ...snapshot, sales: { items, total: 6, nextCursor: 'next' } },
      error: null,
    });
    visibleSaleCount = 5;
    const result = await api.readSnapshot(scope);
    expect(result.sales.items.map((entry) => entry.saleState)).toEqual([
      'sold',
      'shipped',
      'completed',
      'cancelled',
      null,
    ]);
    expect(result.sales.total).toBe(5);
    expect(result.sales.nextCursor).toBe('next');
    expect(result.publications).toEqual(page);
    expect(saleFilters).toHaveBeenCalledWith('workspace_id', scope.workspaceId);
    expect(saleFilters).toHaveBeenCalledWith('connection_id', scope.connectionId);
    expect(saleFilters).toHaveBeenCalledWith(
      'or',
      'body->>saleState.is.null,body->>saleState.neq.relisted',
    );
  });
  it('erhält den Nachladecursor einer vollständig wieder eingestellten Teilseite und zählt alle sichtbaren Vorgänge', async () => {
    rpc.mockResolvedValue({
      data: {
        items: [{ ...scope, id: 'old', title: 'Wiederaufnahme', saleState: 'relisted' }],
        total: 80,
        nextCursor: 'next',
      },
      error: null,
    });
    visibleSaleCount = 57;
    const result = await api.readPage(scope, 'sale', 'previous');
    expect(result).toEqual({ items: [], total: 57, nextCursor: 'next' });
    expect(rpc).toHaveBeenCalledWith(
      'marketplace_read_page',
      expect.objectContaining({ p_cursor: 'previous', p_kind: 'sale' }),
    );
  });
  it('übernimmt einen fehlgeschlagenen Anzahlabruf nicht als leere Verkaufsliste', async () => {
    rpc.mockResolvedValue({
      data: { ...snapshot, sales: { items: [], total: 3, nextCursor: 'next' } },
      error: null,
    });
    saleCountError = { code: '42501' };
    await expect(api.readSnapshot(scope)).rejects.toThrow();
  });
  it('erfindet bei einem inzwischen geänderten Gesamtbestand keine passende Anzahl', async () => {
    rpc.mockResolvedValue({
      data: {
        ...snapshot,
        sales: {
          items: [{ ...scope, id: 'sale', title: 'Jacke', saleState: 'sold' }],
          total: 4,
          nextCursor: 'next',
        },
      },
      error: null,
    });
    visibleSaleCount = 0;
    await expect(api.readSnapshot(scope)).rejects.toThrow();
  });
  it('zählt eine vollständig geladene Verkaufsliste ohne zusätzlichen Abruf exakt', async () => {
    rpc.mockResolvedValue({
      data: {
        ...snapshot,
        sales: {
          items: ['cancelled', 'relisted'].map((saleState, index) => ({
            ...scope,
            id: `sale-${index}`,
            title: saleState,
            saleState,
          })),
          total: 2,
          nextCursor: null,
        },
      },
      error: null,
    });
    const result = await api.readSnapshot(scope);
    expect(result.sales.total).toBe(1);
    expect(result.sales.items).toHaveLength(1);
    expect(result.sales.items[0].saleState).toBe('cancelled');
    expect(saleFilters).not.toHaveBeenCalled();
  });
  it('bestätigt nur die geladene Gesprächsversion als gelesen', async () => {
    rpc.mockResolvedValueOnce({ data: { ok: true, marked: true }, error: null });
    expect(
      await api.markConversationRead(
        scope,
        'conversation-a',
        'a'.repeat(32),
        '2026-10-09T07:00:00Z',
      ),
    ).toBe(true);
    expect(rpc).toHaveBeenCalledWith('marketplace_mark_conversation_read', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_conversation_id: 'conversation-a',
      p_read_version: 'a'.repeat(32),
      p_observed_at: '2026-10-09T07:00:00Z',
    });
    rpc.mockResolvedValueOnce({ data: { ok: true, marked: false }, error: null });
    expect(
      await api.markConversationRead(
        scope,
        'conversation-a',
        'a'.repeat(32),
        '2026-10-09T07:00:00Z',
      ),
    ).toBe(false);
    rpc.mockResolvedValueOnce({ data: { ok: true }, error: null });
    await expect(
      api.markConversationRead(scope, 'conversation-a', 'a'.repeat(32), '2026-10-09T07:00:00Z'),
    ).rejects.toThrow();
  });
  it('sendet ausschließlich die Workspace-Reihenfolge und verlangt eine Schreibbestätigung', async () => {
    rpc.mockResolvedValueOnce({ data: { ok: true }, error: null });
    await api.reorderConnections(scope.workspaceId, ['account-b', 'account-a']);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('marketplace_reorder_connections', {
      p_workspace_id: scope.workspaceId,
      p_connection_ids: ['account-b', 'account-a'],
    });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(api.reorderConnections(scope.workspaceId, [])).rejects.toThrow();
  });
  it('übersetzt die atomare Kontogrenze in einen verständlichen Fehler', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '54000' } });
    await expect(api.createConnection(scope.workspaceId, 'Elftes Konto')).rejects.toThrow('zehn');
  });
  it('liest für Kontokacheln nur ein scoped Profil und zwei Anzahlen, keine vollständigen Listen', async () => {
    const queries: {
      filters: Record<string, string>;
      head: boolean;
      query: Record<string, unknown>;
    }[] = [];
    const from = vi.fn().mockImplementation(() => {
      const entry = {
        filters: {} as Record<string, string>,
        head: false,
        query: {} as Record<string, unknown>,
      };
      const query = {
        select: vi.fn().mockImplementation((_columns, options) => {
          entry.head = options?.head ?? false;
          return query;
        }),
        eq: vi.fn().mockImplementation((field, value) => {
          entry.filters[field] = value;
          return query;
        }),
        or: vi.fn().mockImplementation((filter) => {
          entry.filters['or'] = filter;
          return query;
        }),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            body: {
              username: 'testkonto',
              feedbackCount: 2,
              feedbackReputation: 0.96,
              itemCount: 12,
            },
          },
          error: null,
        }),
        then: (resolve: (value: unknown) => void) =>
          Promise.resolve({
            count: entry.filters['kind'] === 'publication' ? 15 : 4,
            error: null,
          }).then(resolve),
      };
      entry.query = query;
      queries.push(entry);
      return query;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        MarketplaceApiService,
        { provide: SupabaseService, useValue: { client: { from } } },
      ],
    });
    const result = await TestBed.inject(MarketplaceApiService).readAccountPreview(scope);
    expect(from).toHaveBeenNthCalledWith(2, 'marketplace_visible_account_entries');
    expect(result).toMatchObject({
      ...scope,
      profile: { username: 'testkonto', itemCount: 12 },
      publicationCount: 15,
      saleCount: 4,
    });
    expect(queries.map(({ filters, head }) => ({ ...filters, head }))).toEqual([
      {
        workspace_id: scope.workspaceId,
        connection_id: scope.connectionId,
        kind: 'profile',
        head: false,
      },
      {
        workspace_id: scope.workspaceId,
        connection_id: scope.connectionId,
        kind: 'publication',
        head: true,
      },
      {
        workspace_id: scope.workspaceId,
        connection_id: scope.connectionId,
        kind: 'sale',
        or: 'body->>saleState.is.null,body->>saleState.neq.relisted',
        head: true,
      },
    ]);
    expect(from).toHaveBeenCalledTimes(3);
  });
  it('abonniert nur den privaten Kontokanal und ignoriert fremde Live-Meldungen', () => {
    const events = new Map<string, (message: { payload: unknown }) => void>();
    let subscribe!: (status: string) => void;
    const channel = {
      on: vi.fn().mockImplementation((_event, filter, callback) => {
        events.set(filter.event, callback);
        return channel;
      }),
      subscribe: vi.fn().mockImplementation((callback) => {
        subscribe = callback;
        return channel;
      }),
    };
    const client = {
      channel: vi.fn().mockReturnValue(channel),
      removeChannel: vi.fn().mockResolvedValue('ok'),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [MarketplaceApiService, { provide: SupabaseService, useValue: { client } }],
    });
    const api = TestBed.inject(MarketplaceApiService);
    const imported = vi.fn();
    const reconnected = vi.fn();
    const favoriteConversationReady = vi.fn();
    const listingConfirmed = vi.fn();
    const close = api.listenAccountImports(
      scope,
      imported,
      reconnected,
      favoriteConversationReady,
      listingConfirmed,
    );
    const receive = events.get('account_imported')!;
    expect(client.channel).toHaveBeenCalledWith(
      `workspace:${scope.workspaceId}:marketplace_account:${scope.connectionId}`,
      { config: { private: true } },
    );
    const payload = { ...scope, lastSyncedAt: '2026-10-02T12:30:00Z' };
    receive({ payload: { ...payload, connectionId: 'other' } });
    receive({ payload: { ...payload, workspaceId: 'other' } });
    receive({ payload: { ...payload, lastSyncedAt: 'invalid' } });
    expect(imported).not.toHaveBeenCalled();
    receive({ payload });
    subscribe('SUBSCRIBED');
    expect(imported).toHaveBeenCalledExactlyOnceWith(payload.lastSyncedAt);
    expect(reconnected).toHaveBeenCalledOnce();
    const favorite = events.get('favorite_conversation_ready')!;
    const conversationId = 'c0ffee00-0000-4000-8000-000000000022';
    favorite({ payload: { ...scope, connectionId: 'other', conversationId } });
    favorite({ payload: { ...scope, workspaceId: 'other', conversationId } });
    favorite({ payload: { ...scope, conversationId: 'wrong' } });
    expect(favoriteConversationReady).not.toHaveBeenCalled();
    favorite({ payload: { ...scope, conversationId } });
    expect(favoriteConversationReady).toHaveBeenCalledExactlyOnceWith(conversationId);
    const confirmed = events.get('listing_entry_confirmed')!;
    confirmed({ payload: { ...scope, connectionId: 'other', externalId: '123' } });
    confirmed({ payload: { ...scope, workspaceId: 'other', externalId: '123' } });
    confirmed({ payload: { ...scope, externalId: '0123' } });
    expect(listingConfirmed).not.toHaveBeenCalled();
    confirmed({ payload: { ...scope, externalId: '123' } });
    expect(listingConfirmed).toHaveBeenCalledOnce();
    expect(imported).toHaveBeenCalledOnce();
    close();
    expect(client.removeChannel).toHaveBeenCalledWith(channel);
  });
  it('bindet Statistikantworten an Konto und gewählten Zeitraum', async () => {
    rpc.mockResolvedValue({ data: { ...scope, periodMinutes: 60, items: [] }, error: null });
    expect(await api.readListingStatistics(scope, 60)).toMatchObject({
      ...scope,
      periodMinutes: 60,
    });
    rpc.mockResolvedValue({
      data: { ...scope, connectionId: 'other', periodMinutes: 60, items: [] },
      error: null,
    });
    await expect(api.readListingStatistics(scope, 60)).rejects.toThrow();
  });
  it('fragt Verwaltungsrechte am Server ab, statt sie aus einer UI-Rolle abzuleiten', async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await api.canManage(scope.workspaceId)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('marketplace_can_manage', {
      p_workspace_id: scope.workspaceId,
    });
  });
  it('lädt Konten über den bestehenden RPC', async () => {
    rpc.mockResolvedValue({ data: { canManage: true, connections: [connection] }, error: null });
    expect((await api.listConnections(scope.workspaceId)).connections).toEqual([connection]);
    expect(rpc).toHaveBeenCalledWith('marketplace_list_connections', {
      p_workspace_id: scope.workspaceId,
    });
  });
  it('legt nur Metadaten an und übermittelt keine Sitzungsschlüssel', async () => {
    rpc.mockResolvedValue({ data: { ...connection, status: 'needs_login' }, error: null });
    expect((await api.createConnection(scope.workspaceId, 'Konto A')).status).toBe('needs_login');
    expect(rpc).toHaveBeenCalledWith('marketplace_create_connection', {
      p_workspace_id: scope.workspaceId,
      p_display_name: 'Konto A',
    });
  });
  it('bindet Umbenennen und Pausieren ausdrücklich an Konto und Workspace', async () => {
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    await api.renameConnection(scope, 'Neu');
    await api.setPaused(scope, true);
    expect(rpc).toHaveBeenCalledWith('marketplace_rename_connection', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_display_name: 'Neu',
    });
    expect(rpc).toHaveBeenCalledWith('marketplace_set_paused', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_paused: true,
    });
  });
  it('verweigert einen nur scheinbar erfolgreichen Schreibaufruf', async () => {
    rpc.mockResolvedValue({ data: { ok: false }, error: null });
    await expect(api.setPaused(scope, false)).rejects.toThrow();
  });
  it('liest Snapshot und Folgeseiten einschließlich der Gesprächszuordnung', async () => {
    rpc
      .mockResolvedValueOnce({ data: snapshot, error: null })
      .mockResolvedValueOnce({ data: page, error: null });
    expect(await api.readSnapshot(scope)).toEqual(snapshot);
    await api.readPage(scope, 'message', 'cursor-a', 'conversation-a');
    expect(rpc).toHaveBeenLastCalledWith('marketplace_read_page', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_kind: 'message',
      p_cursor: 'cursor-a',
      p_parent_id: 'conversation-a',
    });
  });
  it('zeigt bei fehlender Migration einen verständlichen Fehler statt einer leeren Kontoliste', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'internal details' } });
    await expect(api.listConnections(scope.workspaceId)).rejects.toThrow('noch nicht verfügbar');
  });
  it('gibt eine abgelehnte Berechtigung weiter, aber keine internen Fehlermeldungen', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'secret details' } });
    await expect(api.listConnections(scope.workspaceId)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });
});
