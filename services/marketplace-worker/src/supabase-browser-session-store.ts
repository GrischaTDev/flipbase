import {
  MarketplaceBrowserSessionBusyError,
  type BrowserLease,
  type BrowserSessionScope,
} from './marketplace-browser-session-broker.ts';
import { validateMarketplaceMessageLease } from './supabase-marketplace-message-store.ts';
import { SupabaseMarketplaceAccountActionStore } from './supabase-marketplace-account-action-store.ts';

interface SupabaseBrowserSessionStoreOptions {
  url: string;
  publishableKey: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
  runtime?: { workerId: string; workerEpoch: number };
  onReservationUncertain?: () => void;
}

const profileIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;

export class SupabaseBrowserSessionStore {
  private readonly baseUrl: string;
  private readonly publishableKey: string;
  private readonly serviceRoleKey: string;
  private readonly request: typeof fetch;
  private readonly runtime?: SupabaseBrowserSessionStoreOptions['runtime'];
  private readonly onReservationUncertain?: () => void;

  constructor(options: SupabaseBrowserSessionStoreOptions) {
    if (!options.publishableKey || !options.serviceRoleKey) throw new Error('Browser-Zugang fehlt');
    this.baseUrl = options.url.replace(/\/$/, '');
    this.publishableKey = options.publishableKey;
    this.serviceRoleKey = options.serviceRoleKey;
    this.request = options.fetch ?? fetch;
    this.runtime = options.runtime;
    this.onReservationUncertain = options.onReservationUncertain;
  }

  async acquire(scope: BrowserSessionScope): Promise<BrowserLease> {
    if (
      [
        scope.syncRead,
        scope.cloudSetup,
        scope.messageWrite,
        scope.favoriteWrite,
        scope.negotiationWrite,
        scope.listingWrite,
        scope.accountAction,
      ].filter(Boolean).length > 1
    )
      throw new Error('Sitzungszugriff verweigert');
    if (scope.accountAction) {
      const checked = await this.actionStore().check(scope);
      if (!checked) throw new Error('Sitzungszugriff verweigert');
      return {
        id: scope.accountAction.sessionId,
        scope: { ...scope },
        expiresAt: checked.expiresAt,
        active: true,
      };
    }
    if (scope.listingWrite) {
      const expiresAt = validateMarketplaceMessageLease(
        await this.callListingRpc(scope),
        scope.listingWrite,
        Date.now(),
      );
      if (expiresAt === null) throw new Error('Sitzungszugriff verweigert');
      return { id: scope.listingWrite.sessionId, scope: { ...scope }, expiresAt, active: true };
    }
    if (scope.favoriteWrite) {
      const expiresAt = validateMarketplaceMessageLease(
        await this.callFavoriteRpc(scope),
        scope.favoriteWrite,
        Date.now(),
      );
      if (expiresAt === null) throw new Error('Sitzungszugriff verweigert');
      return { id: scope.favoriteWrite.sessionId, scope: { ...scope }, expiresAt, active: true };
    }
    if (scope.messageWrite) {
      const expiresAt = validateMarketplaceMessageLease(
        await this.callMessageRpc(scope),
        scope.messageWrite,
        Date.now(),
      );
      if (expiresAt === null) throw new Error('Sitzungszugriff verweigert');
      return { id: scope.messageWrite.sessionId, scope: { ...scope }, expiresAt, active: true };
    }
    if (scope.negotiationWrite) {
      const expiresAt = validateMarketplaceMessageLease(
        await this.callNegotiationRpc(scope),
        scope.negotiationWrite,
        Date.now(),
      );
      if (expiresAt === null) throw new Error('Sitzungszugriff verweigert');
      return { id: scope.negotiationWrite.sessionId, scope: { ...scope }, expiresAt, active: true };
    }
    if (scope.syncRead) {
      const value = await this.callReadRpc(scope, 'marketplace_sync_check');
      if (
        !isRecord(value) ||
        value['active'] !== true ||
        value['sessionId'] !== scope.syncRead.sessionId
      )
        throw new Error('Sitzungszugriff verweigert');
      const expiresAt =
        typeof value['expiresAt'] === 'string' ? Date.parse(value['expiresAt']) : NaN;
      const absoluteExpiresAt =
        typeof value['absoluteExpiresAt'] === 'string'
          ? Date.parse(value['absoluteExpiresAt'])
          : NaN;
      if (
        !Number.isFinite(expiresAt) ||
        !Number.isFinite(absoluteExpiresAt) ||
        expiresAt > absoluteExpiresAt ||
        expiresAt <= Date.now()
      )
        throw new Error('Sitzungszugriff verweigert');
      return { id: scope.syncRead.sessionId, scope: { ...scope }, expiresAt, active: true };
    }
    if ((await this.authenticatedUserId(scope.userAccessToken)) !== scope.userId)
      throw new Error('Sitzungszugriff verweigert');
    const value = await this.callUserRpc(
      scope.cloudSetup
        ? 'marketplace_cloud_setup_session_reserve'
        : 'marketplace_browser_session_reserve',
      scope.userAccessToken,
      {
        p_workspace_id: scope.workspaceId,
        ...(scope.cloudSetup
          ? { p_setup_id: scope.cloudSetup.setupId }
          : { p_connection_id: scope.connectionId }),
      },
    );
    if (
      !isRecord(value) ||
      typeof value['id'] !== 'string' ||
      value['workspaceId'] !== scope.workspaceId ||
      value['connectionId'] !== scope.connectionId ||
      value['state'] !== 'active' ||
      typeof value['expiresAt'] !== 'string'
    ) {
      this.onReservationUncertain?.();
      throw new Error('Ungültige Browser-Sitzung');
    }
    const expiresAt = Date.parse(value['expiresAt']);
    if (!Number.isFinite(expiresAt)) {
      this.onReservationUncertain?.();
      throw new Error('Ungültige Browser-Sitzung');
    }
    if (this.runtime) {
      try {
        const bound = await this.read(
          await this.request(
            new URL('/rest/v1/rpc/marketplace_browser_session_bind_worker', this.baseUrl),
            {
              method: 'POST',
              headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
              body: JSON.stringify({
                p_session_id: value['id'],
                p_worker_id: this.runtime.workerId,
                p_worker_epoch: this.runtime.workerEpoch,
              }),
              signal: AbortSignal.timeout(10_000),
            },
          ),
        );
        if (bound !== true) throw new Error('Sitzungszugriff verweigert');
      } catch {
        this.onReservationUncertain?.();
        throw new Error('Sitzungszugriff verweigert');
      }
    }
    return { id: value['id'], scope: { ...scope }, expiresAt, active: true };
  }

  /** Ein fremdes Konto darf eine freie Sitzung erst nach eigener Zugangsprüfung ablösen. */
  async authorizeScope(scope: BrowserSessionScope): Promise<void> {
    if (
      (await this.authenticatedUserId(scope.userAccessToken)) !== scope.userId ||
      (await this.callUserRpc('marketplace_can_manage_cloud', scope.userAccessToken, {
        p_workspace_id: scope.workspaceId,
      })) !== true
    )
      throw new Error('Sitzungszugriff verweigert');
    const url = new URL('/rest/v1/marketplace_connections', this.baseUrl);
    url.searchParams.set('select', 'id,status');
    url.searchParams.set('id', `eq.${scope.connectionId}`);
    url.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
    url.searchParams.set('execution_mode', 'eq.cloud');
    url.searchParams.set('marketplace', 'eq.vinted');
    const rows = await this.read(
      await this.request(url, {
        headers: { apikey: this.publishableKey, Authorization: `Bearer ${scope.userAccessToken}` },
        signal: AbortSignal.timeout(10000),
      }),
    );
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      !isRecord(rows[0]) ||
      rows[0]['id'] !== scope.connectionId ||
      ['paused', 'blocked'].includes(String(rows[0]['status']))
    )
      throw new Error('Sitzungszugriff verweigert');
  }

  async assertActive(lease: BrowserLease): Promise<boolean> {
    if (
      [
        lease.scope.syncRead,
        lease.scope.cloudSetup,
        lease.scope.messageWrite,
        lease.scope.favoriteWrite,
        lease.scope.negotiationWrite,
        lease.scope.listingWrite,
        lease.scope.accountAction,
      ].filter(Boolean).length > 1
    )
      return false;
    if (lease.scope.accountAction) {
      if (lease.id !== lease.scope.accountAction.sessionId) return false;
      const checked = await this.actionStore().check(lease.scope);
      if (!checked) return false;
      lease.expiresAt = checked.expiresAt;
      return true;
    }
    if (lease.scope.listingWrite) {
      if (lease.id !== lease.scope.listingWrite.sessionId) return false;
      const expiresAt = validateMarketplaceMessageLease(
        await this.callListingRpc(lease.scope),
        lease.scope.listingWrite,
        Date.now(),
      );
      if (expiresAt === null) return false;
      lease.expiresAt = expiresAt;
      return true;
    }
    if (lease.scope.favoriteWrite) {
      if (lease.id !== lease.scope.favoriteWrite.sessionId) return false;
      const expiresAt = validateMarketplaceMessageLease(
        await this.callFavoriteRpc(lease.scope),
        lease.scope.favoriteWrite,
        Date.now(),
      );
      if (expiresAt === null) return false;
      lease.expiresAt = expiresAt;
      return true;
    }
    if (lease.scope.messageWrite) {
      if (
        lease.scope.syncRead ||
        lease.scope.cloudSetup ||
        lease.id !== lease.scope.messageWrite.sessionId
      )
        return false;
      const expiresAt = validateMarketplaceMessageLease(
        await this.callMessageRpc(lease.scope),
        lease.scope.messageWrite,
        Date.now(),
      );
      if (expiresAt === null) return false;
      lease.expiresAt = expiresAt;
      return true;
    }
    if (lease.scope.negotiationWrite) {
      if (
        lease.scope.syncRead ||
        lease.scope.cloudSetup ||
        lease.id !== lease.scope.negotiationWrite.sessionId
      )
        return false;
      const expiresAt = validateMarketplaceMessageLease(
        await this.callNegotiationRpc(lease.scope),
        lease.scope.negotiationWrite,
        Date.now(),
      );
      if (expiresAt === null) return false;
      lease.expiresAt = expiresAt;
      return true;
    }
    if (lease.scope.syncRead) {
      const value = await this.callReadRpc(lease.scope, 'marketplace_sync_heartbeat');
      if (
        !isRecord(value) ||
        value['active'] !== true ||
        value['sessionId'] !== lease.id ||
        typeof value['expiresAt'] !== 'string'
      )
        return false;
      const expiresAt = Date.parse(value['expiresAt']);
      const absoluteExpiresAt = Date.parse(lease.scope.syncRead.absoluteExpiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > absoluteExpiresAt)
        return false;
      lease.expiresAt = expiresAt;
      return true;
    }
    if ((await this.authenticatedUserId(lease.scope.userAccessToken)) !== lease.scope.userId)
      return false;
    const value = await this.callUserRpc(
      lease.scope.cloudSetup
        ? 'marketplace_cloud_setup_session_check'
        : 'marketplace_browser_session_check',
      lease.scope.userAccessToken,
      {
        p_workspace_id: lease.scope.workspaceId,
        ...(lease.scope.cloudSetup
          ? { p_setup_id: lease.scope.cloudSetup.setupId }
          : { p_connection_id: lease.scope.connectionId }),
        p_session_id: lease.id,
      },
    );
    return (
      isRecord(value) &&
      value['id'] === lease.id &&
      value['workspaceId'] === lease.scope.workspaceId &&
      value['connectionId'] === lease.scope.connectionId &&
      value['active'] === true
    );
  }

  async requestBrowser(lease: BrowserLease): Promise<'granted' | 'waiting' | 'ended'> {
    if (!this.runtime) return 'granted';
    const answer = await this.read(
      await this.request(
        new URL('/rest/v1/rpc/marketplace_browser_session_request_chrome', this.baseUrl),
        {
          method: 'POST',
          headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            p_session_id: lease.id,
            p_worker_id: this.runtime.workerId,
            p_worker_epoch: this.runtime.workerEpoch,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      ),
    );
    if (answer !== 'granted' && answer !== 'waiting' && answer !== 'ended')
      throw new Error('Ungültige Antwort zum Browserplatz');
    return answer;
  }

  async resolve(lease: BrowserLease): Promise<string> {
    const url = new URL('/rest/v1/marketplace_browser_sessions', this.baseUrl);
    url.searchParams.set('select', 'provider_profile_id');
    url.searchParams.set('public_id', `eq.${lease.id}`);
    url.searchParams.set('workspace_id', `eq.${lease.scope.workspaceId}`);
    url.searchParams.set('connection_id', `eq.${lease.scope.connectionId}`);
    url.searchParams.set('started_by', `eq.${lease.scope.userId}`);
    url.searchParams.set('state', 'eq.active');
    url.searchParams.set(
      'cloud_setup_id',
      lease.scope.cloudSetup || lease.scope.accountAction?.setupId
        ? `eq.${lease.scope.cloudSetup?.setupId ?? lease.scope.accountAction?.setupId}`
        : 'is.null',
    );
    const rows = await this.read(
      await this.request(url, {
        headers: this.serverHeaders(),
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      !isRecord(rows[0]) ||
      typeof rows[0]['provider_profile_id'] !== 'string' ||
      !profileIdPattern.test(rows[0]['provider_profile_id'])
    )
      throw new Error('Browserprofil fehlt');
    return rows[0]['provider_profile_id'];
  }

  /** Ein widerrufener Dialog darf seinen unveränderlich gebundenen Browser weiterhin bereinigen. */
  resolveForCleanup(lease: BrowserLease): Promise<string> {
    return this.resolve(lease);
  }

  async release(lease: BrowserLease): Promise<void> {
    const url = new URL('/rest/v1/marketplace_browser_sessions', this.baseUrl);
    url.searchParams.set('public_id', `eq.${lease.id}`);
    url.searchParams.set('workspace_id', `eq.${lease.scope.workspaceId}`);
    url.searchParams.set('connection_id', `eq.${lease.scope.connectionId}`);
    url.searchParams.set('started_by', `eq.${lease.scope.userId}`);
    url.searchParams.set('state', 'in.(active,stopping)');
    const rows = await this.read(
      await this.request(url, {
        method: 'PATCH',
        headers: {
          ...this.serverHeaders(),
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({ state: 'closed', provider_stopped_at: new Date().toISOString() }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (!Array.isArray(rows) || rows.length !== 1)
      throw new Error('Browser-Sperre konnte nicht freigegeben werden');
  }

  async isClosed(lease: BrowserLease): Promise<boolean> {
    const binding = lease.scope.accountAction;
    if (
      !binding ||
      !this.runtime ||
      binding.workerId !== this.runtime.workerId ||
      binding.workerEpoch !== this.runtime.workerEpoch
    )
      return false;
    const url = new URL('/rest/v1/marketplace_browser_sessions', this.baseUrl);
    for (const [key, value] of Object.entries({
      public_id: lease.id,
      workspace_id: lease.scope.workspaceId,
      connection_id: lease.scope.connectionId,
      started_by: lease.scope.userId,
      worker_id: binding.workerId,
      worker_epoch: String(binding.workerEpoch),
      account_action_id: binding.actionId,
      state: 'closed',
    }))
      url.searchParams.set(key, 'eq.' + value);
    url.searchParams.set('select', 'provider_stopped_at');
    const rows = await this.read(
      await this.request(url, {
        headers: this.serverHeaders(),
        signal: AbortSignal.timeout(10_000),
      }),
    );
    return (
      Array.isArray(rows) &&
      rows.length === 1 &&
      isRecord(rows[0]) &&
      typeof rows[0]['provider_stopped_at'] === 'string' &&
      Number.isFinite(Date.parse(rows[0]['provider_stopped_at']))
    );
  }

  private async authenticatedUserId(userAccessToken: string): Promise<string> {
    const response = await this.request(new URL('/auth/v1/user', this.baseUrl), {
      headers: this.userHeaders(userAccessToken),
      signal: AbortSignal.timeout(10_000),
    });
    const value = await this.read(response);
    if (!isRecord(value) || typeof value['id'] !== 'string')
      throw new Error('Anmeldung konnte nicht geprüft werden');
    return value['id'];
  }

  private actionStore(): SupabaseMarketplaceAccountActionStore {
    return new SupabaseMarketplaceAccountActionStore({
      url: this.baseUrl,
      serviceRoleKey: this.serviceRoleKey,
      fetch: this.request,
    });
  }

  private async callReadRpc(scope: BrowserSessionScope, name: string): Promise<unknown> {
    const authorization = scope.syncRead;
    if (!authorization) throw new Error('Leseauftrag fehlt');
    return this.read(
      await this.request(new URL(`/rest/v1/rpc/${name}`, this.baseUrl), {
        method: 'POST',
        headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_operation_id: authorization.operationId,
          p_runner_id: authorization.runnerId,
          p_worker_epoch: authorization.workerEpoch,
        }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
  }

  private async callFavoriteRpc(scope: BrowserSessionScope): Promise<unknown> {
    const binding = scope.favoriteWrite;
    if (
      !binding ||
      scope.userAccessToken ||
      !this.runtime ||
      binding.workerId !== this.runtime.workerId ||
      binding.workerEpoch !== this.runtime.workerEpoch
    )
      throw new Error('Sitzungszugriff verweigert');
    return this.read(
      await this.request(new URL('/rest/v1/rpc/marketplace_cloud_favorite_check', this.baseUrl), {
        method: 'POST',
        headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_event_id: binding.eventId,
          p_claim_token: binding.claimToken,
          p_worker_id: binding.workerId,
          p_worker_epoch: binding.workerEpoch,
          p_phase: binding.phase,
        }),
        signal: AbortSignal.timeout(10000),
      }),
    );
  }

  private async callMessageRpc(scope: BrowserSessionScope): Promise<unknown> {
    const binding = scope.messageWrite;
    if (
      !binding ||
      scope.userAccessToken ||
      !this.runtime ||
      binding.workerId !== this.runtime.workerId ||
      binding.workerEpoch !== this.runtime.workerEpoch
    )
      throw new Error('Sitzungszugriff verweigert');
    return this.read(
      await this.request(new URL('/rest/v1/rpc/marketplace_cloud_message_check', this.baseUrl), {
        method: 'POST',
        headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_message_id: binding.messageId,
          p_claim_token: binding.claimToken,
          p_worker_id: binding.workerId,
          p_worker_epoch: binding.workerEpoch,
        }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
  }

  private async callNegotiationRpc(scope: BrowserSessionScope): Promise<unknown> {
    const binding = scope.negotiationWrite;
    if (
      !binding ||
      scope.userAccessToken ||
      !this.runtime ||
      binding.workerId !== this.runtime.workerId ||
      binding.workerEpoch !== this.runtime.workerEpoch
    )
      throw new Error('Sitzungszugriff verweigert');
    return this.read(
      await this.request(
        new URL('/rest/v1/rpc/marketplace_cloud_negotiation_check', this.baseUrl),
        {
          method: 'POST',
          headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            p_workspace_id: scope.workspaceId,
            p_connection_id: scope.connectionId,
            p_job_id: binding.jobId,
            p_claim_token: binding.claimToken,
            p_worker_id: binding.workerId,
            p_worker_epoch: binding.workerEpoch,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      ),
    );
  }

  private async callListingRpc(scope: BrowserSessionScope): Promise<unknown> {
    const binding = scope.listingWrite;
    if (
      !binding ||
      scope.userAccessToken ||
      !this.runtime ||
      binding.workerId !== this.runtime.workerId ||
      binding.workerEpoch !== this.runtime.workerEpoch
    )
      throw new Error('Sitzungszugriff verweigert');
    return this.read(
      await this.request(new URL('/rest/v1/rpc/marketplace_cloud_listing_check', this.baseUrl), {
        method: 'POST',
        headers: { ...this.serverHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_job_id: binding.jobId,
          p_claim_token: binding.claimToken,
          p_worker_id: binding.workerId,
          p_worker_epoch: binding.workerEpoch,
        }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
  }

  private async callUserRpc(
    name: string,
    userAccessToken: string,
    body: Record<string, string>,
  ): Promise<unknown> {
    const isReservation =
      name === 'marketplace_browser_session_reserve' ||
      name === 'marketplace_cloud_setup_session_reserve';
    let response: Response;
    try {
      response = await this.request(new URL(`/rest/v1/rpc/${name}`, this.baseUrl), {
        method: 'POST',
        headers: { ...this.userHeaders(userAccessToken), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      if (isReservation) this.onReservationUncertain?.();
      throw new Error('Browser-Datenbank nicht erreichbar');
    }
    if (isReservation && response.status === 500) {
      let rejection: unknown;
      try {
        rejection = await response.clone().json();
      } catch {
        // Ohne lesbaren SQLSTATE bleibt eine möglicherweise geschriebene Reservierung ungeklärt.
        rejection = null;
      }
      // PostgREST liefert diese vollständig zurückgerollte Ablehnung als HTTP 500.
      // Sie darf weder eine fremde Sitzung stoppen noch die Worker-Runtime verwerfen.
      if (isRecord(rejection) && rejection['code'] === '55P03')
        throw new MarketplaceBrowserSessionBusyError();
    }
    try {
      return await this.read(response);
    } catch {
      if (isReservation && (response.ok || response.status >= 500)) this.onReservationUncertain?.();
      throw new Error('Browser-Datenbank nicht erreichbar');
    }
  }

  private userHeaders(userAccessToken: string): Record<string, string> {
    return { apikey: this.publishableKey, Authorization: `Bearer ${userAccessToken}` };
  }

  private serverHeaders(): Record<string, string> {
    return { apikey: this.serviceRoleKey, Authorization: `Bearer ${this.serviceRoleKey}` };
  }

  private async read(response: Response): Promise<unknown> {
    if (!response.ok) throw new Error('Browser-Datenbank nicht erreichbar');
    try {
      return await response.json();
    } catch {
      throw new Error('Ungültige Browser-Datenbankantwort');
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
