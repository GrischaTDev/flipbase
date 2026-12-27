import { VintedListingOriginalPhotoService } from '../../vinted/photos/services/vinted-listing-original-photo.service';
import { VintedWorkspaceCacheService } from '../../vinted/services/vinted-workspace-cache.service';
import type {
  MarketplaceListingQuery,
  MarketplaceOverviewPage,
} from '../../overview/models/marketplace-overview.models';
import { normalizeVintedPublication } from '../../overview/models/marketplace-overview-normalization';
import {
  createOverviewCursor,
  readOverviewCursor,
} from '../../overview/models/marketplace-overview-cursor';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../core/services/supabase.service';
import type { AccountScope, MarketplaceConnection } from '../models/marketplace.models';
import {
  parseVintedAccountListPage,
  vintedAccountEntryKey,
  type VintedAccountListPage,
  type VintedAccountListRequest,
} from '../../vinted/accounts/models/vinted-account-list';
import {
  parseVintedListingStatistics,
  type VintedListingStatistics,
  type VintedStatisticsPeriod,
} from '../../vinted/listings/models/vinted-listing-statistics';
import type {
  MarketplaceConnectionList,
  MarketplaceEntryKind,
  MarketplacePage,
  MarketplaceEntry,
  MarketplaceSnapshot,
  MarketplaceAccountPreview,
} from '../models/marketplace-read.models';
import {
  MarketplaceResponseError,
  parseMarketplaceConnections,
  parseMarketplacePage,
  parseMarketplaceSnapshot,
} from '../models/marketplace-response';
import {
  parseVintedStatisticsOverview,
  type VintedStatisticsOverview,
  type VintedStatisticsRange,
  type VintedStatisticsRequestScope,
} from '../../vinted/statistics/models/vinted-statistics-overview';

interface RpcResult {
  data: unknown;
  error: { code?: string } | null;
  status?: number;
}
export interface VintedConversationItemTarget {
  readonly kind: 'publication' | 'sale';
  readonly id: string;
}
export class MarketplaceApiError extends Error {
  constructor(
    readonly code: 'forbidden' | 'unavailable' | 'request_failed' | 'account_limit',
    readonly response?: { readonly code?: string; readonly status?: number },
  ) {
    super(
      code === 'account_limit'
        ? 'Du kannst höchstens zehn Vinted-Konten pro Flipbase-Konto hinzufügen.'
        : code === 'forbidden'
          ? 'Du hast keinen Verwaltungszugriff auf diese Marktplatzkonten.'
          : code === 'unavailable'
            ? 'Die Marktplatzverwaltung ist auf diesem Server noch nicht verfügbar.'
            : 'Die Anfrage konnte nicht bestätigt werden. Lade die Ansicht erneut, bevor du die Aktion wiederholst.',
    );
  }
}
function dataOf(result: RpcResult): unknown {
  if (result.error) {
    const code = result.error.code;
    throw new MarketplaceApiError(
      code === '54000'
        ? 'account_limit'
        : code === '42501' || code === 'PGRST301'
          ? 'forbidden'
          : code === 'PGRST202' || code === '42883'
            ? 'unavailable'
            : 'request_failed',
      { code, status: result.status },
    );
  }
  return result.data;
}
function confirmWrite(result: RpcResult): void {
  const data = dataOf(result);
  if (!data || typeof data !== 'object' || !('ok' in data) || data.ok !== true)
    throw new MarketplaceResponseError();
}

/** Kontodaten und private Aktualisierungsmeldungen mit serverseitig geprüftem Zugriff. */
@Injectable({ providedIn: 'root' })
export class MarketplaceApiService {
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  private readonly originals = inject(VintedListingOriginalPhotoService);
  private readonly client = inject(SupabaseService).client;

  listenAccountImports(
    scope: AccountScope,
    onImport: (lastSyncedAt: string) => void,
    onReconnect: () => void,
    onFavoriteConversationReady?: (conversationId: string) => void,
    onListingConfirmed?: () => void,
  ): () => void {
    const channel = this.client
      .channel(`workspace:${scope.workspaceId}:marketplace_account:${scope.connectionId}`, {
        config: { private: true },
      })
      .on('broadcast', { event: 'account_imported' }, ({ payload }: { payload: unknown }) => {
        if (!payload || typeof payload !== 'object') return;
        const data = payload as Record<string, unknown>;
        if (
          data['workspaceId'] === scope.workspaceId &&
          data['connectionId'] === scope.connectionId &&
          typeof data['lastSyncedAt'] === 'string' &&
          Number.isFinite(Date.parse(data['lastSyncedAt']))
        )
          onImport(data['lastSyncedAt']);
      })
      .on(
        'broadcast',
        { event: 'favorite_conversation_ready' },
        ({ payload }: { payload: unknown }) => {
          if (!payload || typeof payload !== 'object') return;
          const data = payload as Record<string, unknown>;
          if (
            data['workspaceId'] === scope.workspaceId &&
            data['connectionId'] === scope.connectionId &&
            typeof data['conversationId'] === 'string' &&
            /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(data['conversationId'])
          )
            onFavoriteConversationReady?.(data['conversationId']);
        },
      )
      // Ein bestätigtes neues Inserat ist schon als Karte gespeichert. Das Ereignis meldet nur diesen
      // einen Eintrag; es ändert weder Abgleichzeit noch Vollständigkeit des Kontos.
      .on(
        'broadcast',
        { event: 'listing_entry_confirmed' },
        ({ payload }: { payload: unknown }) => {
          if (!payload || typeof payload !== 'object') return;
          const data = payload as Record<string, unknown>;
          if (
            data['workspaceId'] === scope.workspaceId &&
            data['connectionId'] === scope.connectionId &&
            typeof data['externalId'] === 'string' &&
            /^[1-9][0-9]{0,31}$/u.test(data['externalId'])
          )
            onListingConfirmed?.();
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') onReconnect();
      });
    return () => {
      void this.client.removeChannel(channel).catch(() => undefined);
    };
  }

  authenticateImports(token: string): void {
    void this.client.realtime.setAuth(token).catch(() => undefined);
  }

  async readListingStatistics(
    scope: AccountScope,
    period: VintedStatisticsPeriod,
  ): Promise<VintedListingStatistics> {
    return parseVintedListingStatistics(
      dataOf(
        await this.client.rpc('marketplace_read_listing_metric_changes', {
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_period_minutes: period,
        }),
      ),
      scope,
      period,
    );
  }

  async readStatisticsOverview(
    scope: VintedStatisticsRequestScope,
    range: VintedStatisticsRange,
  ): Promise<VintedStatisticsOverview> {
    return parseVintedStatisticsOverview(
      dataOf(
        await this.client.rpc('marketplace_read_listing_statistics_overview', {
          p_workspace_id: scope.workspaceId,
          p_period: range,
          // Ohne Kontokennung fasst die Datenbank alle Vinted-Konten zusammen.
          ...(scope.connectionId ? { p_connection_id: scope.connectionId } : {}),
        }),
      ),
      scope,
      range,
    );
  }

  canManage(workspaceId: string): Promise<boolean> {
    return this.workspaceCache.readOnce(
      ['canManage', workspaceId],
      async () =>
        dataOf(await this.client.rpc('marketplace_can_manage', { p_workspace_id: workspaceId })) ===
        true,
    );
  }
  async readCloudAccountCapacity(workspaceId: string): Promise<{ used: number; free: number }> {
    const { data, error } = await this.client
      .rpc('vinted_cloud_account_capacity', {
        p_workspace_id: workspaceId,
      })
      .single();
    if (
      error ||
      !data ||
      !Number.isSafeInteger(data.used_slots) ||
      !Number.isSafeInteger(data.free_slots) ||
      data.used_slots < 0 ||
      data.free_slots < 0
    )
      throw new Error('Die Cloud-Plätze konnten nicht geladen werden.');
    return { used: data.used_slots, free: data.free_slots };
  }

  listConnections(workspaceId: string): Promise<MarketplaceConnectionList> {
    return this.workspaceCache.readOnce(['connections', workspaceId], async () =>
      parseMarketplaceConnections(
        dataOf(
          await this.client.rpc('marketplace_list_connections', { p_workspace_id: workspaceId }),
        ),
        workspaceId,
      ),
    );
  }
  async createConnection(workspaceId: string, displayName: string): Promise<MarketplaceConnection> {
    const data = dataOf(
      await this.client.rpc('marketplace_create_connection', {
        p_workspace_id: workspaceId,
        p_display_name: displayName,
      }),
    );
    return parseMarketplaceConnections({ canManage: true, connections: [data] }, workspaceId)
      .connections[0];
  }
  async renameConnection(scope: AccountScope, displayName: string): Promise<void> {
    confirmWrite(
      await this.client.rpc('marketplace_rename_connection', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_display_name: displayName,
      }),
    );
  }
  async reorderConnections(workspaceId: string, connectionIds: readonly string[]): Promise<void> {
    confirmWrite(
      await this.client.rpc('marketplace_reorder_connections', {
        p_workspace_id: workspaceId,
        p_connection_ids: [...connectionIds],
      }),
    );
  }
  /** Blendet ein aus einem gesperrten Konto neu eingestelltes Inserat aus; die Lesekopie bleibt. */
  async markBannedEntryReposted(scope: AccountScope, entryId: string): Promise<void> {
    confirmWrite(
      await this.client.rpc('marketplace_mark_banned_entry_reposted', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_entry_id: entryId,
      }),
    );
  }
  async setPaused(scope: AccountScope, paused: boolean): Promise<void> {
    confirmWrite(
      await this.client.rpc('marketplace_set_paused', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_paused: paused,
      }),
    );
  }
  async markConversationRead(
    scope: AccountScope,
    conversationId: string,
    readVersion: string,
    observedAt?: string,
  ): Promise<boolean> {
    const result = dataOf(
      await this.client.rpc('marketplace_mark_conversation_read', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_conversation_id: conversationId,
        p_read_version: readVersion,
        ...(observedAt === undefined ? {} : { p_observed_at: observedAt }),
      }),
    );
    if (
      !result ||
      typeof result !== 'object' ||
      !('ok' in result) ||
      result.ok !== true ||
      !('marked' in result) ||
      typeof result.marked !== 'boolean'
    )
      throw new MarketplaceResponseError();
    return result.marked;
  }
  async readAccountPreview(scope: AccountScope): Promise<MarketplaceAccountPreview> {
    // Nur Profil und Anzahlen lesen, keine Nachrichten oder vollständigen Inseratlisten.
    const query = () =>
      this.client
        .from('marketplace_visible_account_entries')
        .select('body', { count: 'exact', head: true })
        .eq('workspace_id', scope.workspaceId)
        .eq('connection_id', scope.connectionId);
    const [profile, publications, sales] = await Promise.all([
      this.client
        .from('marketplace_visible_account_entries')
        .select('body')
        .eq('workspace_id', scope.workspaceId)
        .eq('connection_id', scope.connectionId)
        .eq('kind', 'profile')
        .maybeSingle(),
      query().eq('kind', 'publication'),
      this.readVisibleSaleCount(scope),
    ]);
    if (
      profile.error ||
      publications.error ||
      sales.error ||
      publications.count === null ||
      sales.count === null
    )
      throw new MarketplaceApiError('request_failed');
    const body = profile.data?.body;
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)))
      throw new MarketplaceResponseError();
    const emptyPage = { items: [], total: 0, nextCursor: null };
    const parsed = parseMarketplaceSnapshot(
      {
        ...scope,
        profile: body ? { ...body, ...scope } : null,
        publications: emptyPage,
        conversations: emptyPage,
        sales: emptyPage,
        activity: emptyPage,
      },
      scope,
    );
    return {
      ...scope,
      profile: parsed.profile,
      publicationCount: publications.count,
      saleCount: sales.count,
    };
  }

  private readVisibleSaleCount(scope: AccountScope) {
    return this.client
      .from('marketplace_visible_account_entries')
      .select('body', { count: 'exact', head: true })
      .eq('workspace_id', scope.workspaceId)
      .eq('connection_id', scope.connectionId)
      .eq('kind', 'sale')
      .or('body->>saleState.is.null,body->>saleState.neq.relisted');
  }

  private async readVisibleSalesPage(
    scope: AccountScope,
    page: MarketplacePage<MarketplaceEntry>,
  ): Promise<MarketplacePage<MarketplaceEntry>> {
    const items = page.items.filter((entry) => entry.saleState !== 'relisted');
    if (page.nextCursor === null && page.total === page.items.length)
      return { ...page, items, total: items.length };
    const { count, error } = await this.readVisibleSaleCount(scope);
    if (error || count === null) throw new MarketplaceApiError('request_failed');
    if (count < items.length) throw new MarketplaceResponseError();
    // Die Gesamtzahl muss auch Wiederaufnahmen auf noch nicht geladenen Seiten ausschließen.
    return {
      ...page,
      items,
      total: count,
    };
  }

  async readSnapshot(scope: AccountScope): Promise<MarketplaceSnapshot> {
    const snapshot = parseMarketplaceSnapshot(
      dataOf(
        await this.client.rpc('marketplace_read_snapshot', {
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
        }),
      ),
      scope,
    );
    const [sales, publicationItems] = await Promise.all([
      this.readVisibleSalesPage(scope, snapshot.sales),
      this.originals.entries(scope, snapshot.publications.items),
    ]);
    return {
      ...snapshot,
      sales,
      publications: { ...snapshot.publications, items: publicationItems },
    };
  }
  async readPublication(scope: AccountScope, entryId: string): Promise<MarketplaceEntry | null> {
    const { data, error } = await this.client
      .from('marketplace_account_entries')
      .select('id,external_id,body')
      .eq('workspace_id', scope.workspaceId)
      .eq('connection_id', scope.connectionId)
      .eq('kind', 'publication')
      .eq('id', entryId)
      .maybeSingle();
    if (error) throw new MarketplaceApiError('request_failed');
    if (!data) return null;
    if (!data.body || typeof data.body !== 'object' || Array.isArray(data.body))
      throw new MarketplaceResponseError();
    const entry = parseMarketplacePage(
      {
        items: [{ ...data.body, id: data.id, externalId: data.external_id, ...scope }],
        total: 1,
        nextCursor: null,
      },
      scope,
    ).items[0];
    // Ein Einzelabruf nach einer Bestätigung muss auch die Fotoreihe neu aus der Datenbank lesen.
    return (await this.originals.entries(scope, [entry], true))[0] ?? null;
  }

  async readConversationItemTarget(
    scope: AccountScope,
    conversationId: string,
    itemId: string | null,
  ): Promise<VintedConversationItemTarget | null> {
    const conversation = await this.visibleAccountEntries(scope, 'conversation')
      .eq('id', conversationId)
      .maybeSingle();
    if (conversation.error) dataOf(conversation);
    const externalConversationId = conversation.data?.external_id;
    if (!externalConversationId) return null;

    const sale = await this.visibleAccountEntries(scope, 'sale')
      .eq('body->>externalConversationId', externalConversationId)
      .in('body->>saleState', ['sold', 'shipped', 'completed', 'cancelled', 'relisted'])
      .order('sort_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (sale.error) dataOf(sale);
    const saleBody = sale.data?.body;
    if (
      sale.data?.id &&
      saleBody &&
      typeof saleBody === 'object' &&
      !Array.isArray(saleBody) &&
      saleBody['saleState'] !== 'relisted'
    )
      return { kind: 'sale', id: sale.data.id };

    if (!itemId) return null;
    const publication = await this.visibleAccountEntries(scope, 'publication')
      .eq('external_id', itemId)
      .in('body->>publicationState', ['active', 'reserved'])
      .maybeSingle();
    if (publication.error) dataOf(publication);
    return publication.data?.id ? { kind: 'publication', id: publication.data.id } : null;
  }

  async readVisibleSale(scope: AccountScope, saleId: string): Promise<MarketplaceEntry | null> {
    const sale = await this.visibleAccountEntries(scope, 'sale')
      .eq('id', saleId)
      .or('body->>saleState.is.null,body->>saleState.neq.relisted')
      .maybeSingle();
    if (sale.error) dataOf(sale);
    const row = sale.data;
    if (!row?.id) return null;
    const body = row.body;
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new MarketplaceResponseError();

    // Wie beim paginierten Abruf für den Chat-Link die interne Flipbase-ID ermitteln.
    let conversationId: string | null = null;
    if (typeof body['externalConversationId'] === 'string' && body['externalConversationId']) {
      const conversation = await this.visibleAccountEntries(scope, 'conversation')
        .eq('external_id', body['externalConversationId'])
        .maybeSingle();
      if (conversation.error) dataOf(conversation);
      conversationId = conversation.data?.id ?? null;
    }
    return (
      parseMarketplacePage(
        {
          items: [{ ...body, ...scope, id: row.id, externalId: row.external_id, conversationId }],
          total: 1,
          nextCursor: null,
        },
        scope,
      ).items[0] ?? null
    );
  }

  private visibleAccountEntries(scope: AccountScope, kind: MarketplaceEntryKind) {
    return this.client
      .from('marketplace_visible_account_entries')
      .select('id,external_id,body')
      .eq('workspace_id', scope.workspaceId)
      .eq('connection_id', scope.connectionId)
      .eq('kind', kind);
  }
  async readPage(
    scope: AccountScope,
    kind: MarketplaceEntryKind,
    cursor: string | null = null,
    conversationId: string | null = null,
  ): Promise<MarketplacePage<MarketplaceEntry>> {
    const page = parseMarketplacePage(
      dataOf(
        await this.client.rpc('marketplace_read_page', {
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_kind: kind,
          p_cursor: cursor ?? undefined,
          p_parent_id: conversationId ?? undefined,
        }),
      ),
      scope,
      kind === 'message' ? (conversationId ?? undefined) : undefined,
    );
    if (kind === 'sale') return this.readVisibleSalesPage(scope, page);
    return kind === 'publication'
      ? { ...page, items: await this.originals.entries(scope, page.items) }
      : page;
  }

  /** Kontenübergreifende Vinted-Lesekopie mit einem gemeinsamen Seitencursor. */
  readVintedList(request: VintedAccountListRequest): Promise<VintedAccountListPage> {
    return this.workspaceCache.readOnce(
      [
        'list',
        request.workspaceId,
        request.kind,
        request.cursor,
        request.query,
        request.filter,
        request.oldestFirst,
        request.connectionId,
        request.entryId,
        request.includeBanned,
      ],
      () => this.fetchVintedList(request),
    );
  }
  private async fetchVintedList(request: VintedAccountListRequest): Promise<VintedAccountListPage> {
    const page = parseVintedAccountListPage(
      dataOf(
        await this.client.rpc('marketplace_read_vinted_list', {
          p_workspace_id: request.workspaceId,
          p_kind: request.kind,
          p_cursor: request.cursor,
          p_query: request.query,
          p_filter: request.filter,
          p_oldest_first: request.oldestFirst,
          p_connection_id: request.connectionId,
          p_entry_id: request.entryId,
          p_include_banned: request.includeBanned,
        }),
      ),
      request.workspaceId,
      request.connectionId,
    );
    if (request.kind !== 'publication' && request.kind !== 'provider_draft') return page;
    const groups = new Map<string, MarketplaceEntry[]>();
    for (const entry of page.items) {
      const entries = groups.get(entry.connectionId);
      if (entries) entries.push(entry);
      else groups.set(entry.connectionId, [entry]);
    }
    const originals = await Promise.all(
      [...groups].map(([connectionId, entries]) =>
        this.originals
          .entries({ workspaceId: request.workspaceId, connectionId }, entries)
          .catch(() => entries),
      ),
    );
    const enriched = new Map(
      originals.flat().map((entry) => [vintedAccountEntryKey(entry), entry]),
    );
    return {
      ...page,
      items: page.items.map((entry) => enriched.get(vintedAccountEntryKey(entry)) ?? entry),
    };
  }

  /** Eigene Inserate mit vollständiger Kennung und Filtern über die ganze Lesekopie. */
  readOverviewPublications(
    scope: AccountScope,
    query: MarketplaceListingQuery,
  ): Promise<MarketplaceOverviewPage> {
    return this.workspaceCache.readOnce(
      [
        'overview',
        scope.workspaceId,
        scope.connectionId,
        query.state,
        query.search,
        query.limit,
        query.cursor,
      ],
      () => this.fetchOverviewPublications(scope, query),
    );
  }
  private async fetchOverviewPublications(
    scope: AccountScope,
    query: MarketplaceListingQuery,
  ): Promise<MarketplaceOverviewPage> {
    const account = { platform: 'vinted' as const, ...scope };
    const cursor = readOverviewCursor(query.cursor, account, query);
    const at = cursor?.['at'];
    const id = cursor?.['id'];
    if (
      cursor &&
      (typeof at !== 'string' ||
        !/^[0-9T:Z.+-]+$/.test(at) ||
        !Number.isFinite(Date.parse(at)) ||
        typeof id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    )
      throw new Error('Ungültige Inseratseite.');
    const filtered = (head: boolean) => {
      let request = (
        query.state === 'draft'
          ? this.client
              .from('marketplace_account_entries')
              .select('id,external_id,body,sort_at', { count: 'exact', head })
          : this.client
              .from('marketplace_visible_account_entries')
              .select('id,external_id,body,sort_at', { count: 'exact', head })
      )
        .eq('workspace_id', scope.workspaceId)
        .eq('connection_id', scope.connectionId)
        .eq('kind', 'publication');
      if (query.search.trim())
        request = request.ilike(
          'body->>title',
          '%' + query.search.trim().replace(/[%_\\]/g, '\\$&') + '%',
        );
      if (query.state !== 'all') request = request.eq('body->>publicationState', query.state);
      return request;
    };
    let pageRequest = filtered(false)
      .order('sort_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(query.limit + 1);
    if (cursor)
      pageRequest = pageRequest.or(
        'sort_at.lt.' + at + ',and(sort_at.eq.' + at + ',id.lt.' + id + ')',
      );
    const [page, count] = await Promise.all([pageRequest, filtered(true)]);
    if (
      [page.error, count.error].some(
        (error) => error?.code === '42501' || error?.code === 'PGRST301',
      )
    )
      throw new MarketplaceApiError('forbidden');
    if (page.error || count.error || count.count === null || !Array.isArray(page.data))
      throw new MarketplaceApiError('request_failed');
    const rows = page.data.slice(0, query.limit).map((row) => {
      if (!row.body || typeof row.body !== 'object' || Array.isArray(row.body))
        throw new MarketplaceResponseError();
      return { ...row, body: row.body as Record<string, unknown> };
    });
    const parsed = rows.map(
      (row) =>
        parseMarketplacePage(
          {
            items: [{ ...row.body, id: row.id, externalId: row.external_id, ...scope }],
            total: 1,
            nextCursor: null,
          },
          scope,
        ).items[0],
    );
    const items = (await this.originals.entries(scope, parsed)).map(normalizeVintedPublication);
    const last = rows.at(-1);
    return {
      items,
      total: count.count,
      completeness: 'partial',
      nextCursor:
        last && page.data.length > query.limit
          ? createOverviewCursor(account, query, { at: last.sort_at, id: last.id })
          : null,
    };
  }
}
