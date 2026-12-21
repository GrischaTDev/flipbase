import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import {
  assertGoLoginApiAvailable,
  GoLoginApiLimitError,
  GoLoginProfileLimitError,
} from './gologin-api-limit.ts';
import { GoLoginProfileNetwork, type GoLoginCustomProxy } from './gologin-profile-network.ts';

interface GoLoginProfileProvisionerOptions {
  supabaseUrl: string;
  publishableKey: string;
  serviceRoleKey: string;
  goLoginToken: string;
  fetch?: typeof fetch;
  /** Optionaler eigener Proxy (z. B. dedizierte ISP-IP) statt GoLogin-Standardpool. */
  resolveProxy?: (scope: BrowserSessionScope) => Promise<GoLoginCustomProxy | null>;
}

const profileIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Erstellt je freigegebener Flipbase-Verbindung höchstens ein dauerhaftes Cloudprofil. */
export class GoLoginProfileProvisioner {
  private readonly baseUrl: string;
  private readonly publishableKey: string;
  private readonly serviceRoleKey: string;
  private readonly goLoginToken: string;
  private readonly request: typeof fetch;
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly network: GoLoginProfileNetwork;
  private readonly resolveProxy?: GoLoginProfileProvisionerOptions['resolveProxy'];

  constructor(options: GoLoginProfileProvisionerOptions) {
    this.baseUrl = options.supabaseUrl.replace(/\/$/, '');
    this.publishableKey = options.publishableKey;
    this.serviceRoleKey = options.serviceRoleKey;
    this.goLoginToken = options.goLoginToken;
    this.request = options.fetch ?? fetch;
    this.network = new GoLoginProfileNetwork(this.goLoginToken, this.request);
    this.resolveProxy = options.resolveProxy;
  }

  async prepare(scope: BrowserSessionScope): Promise<void> {
    // Jede Anfrage wird selbst autorisiert, auch wenn dieselbe Verbindung gerade
    // durch einen anderen Aufruf vorbereitet wird.
    await this.assertConnection(scope);
    const key = `${scope.workspaceId}:${scope.connectionId}`;
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const operation = this.prepareNew(scope).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, operation);
    return operation;
  }

  private async assertConnection(scope: BrowserSessionScope, allowPaused = false): Promise<string> {
    const response = await this.request(
      `${this.baseUrl}/rest/v1/rpc/marketplace_list_connections`,
      {
        method: 'POST',
        headers: {
          apikey: this.publishableKey,
          Authorization: `Bearer ${scope.userAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_workspace_id: scope.workspaceId }),
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!response.ok) throw new Error('Kontozugriff verweigert');
    const result: unknown = await response.json();
    if (!isRecord(result) || !Array.isArray(result['connections']))
      throw new Error('Kontozugriff verweigert');
    const account = result['connections'].find(
      (item: unknown) =>
        isRecord(item) &&
        item['workspaceId'] === scope.workspaceId &&
        item['connectionId'] === scope.connectionId &&
        item['marketplace'] === 'vinted',
    );
    if (
      !isRecord(account) ||
      (!allowPaused &&
        (account['executionMode'] !== 'cloud' ||
          account['status'] === 'paused' ||
          account['status'] === 'blocked'))
    )
      throw new Error('Kontozugriff verweigert');
    return String(account['status']);
  }

  async remove(scope: BrowserSessionScope, stopSessions: () => Promise<void>): Promise<void> {
    const status = await this.assertConnection(scope, true);
    if (status !== 'blocked') {
      const pause = await this.request(`${this.baseUrl}/rest/v1/rpc/marketplace_set_paused`, {
        method: 'POST',
        headers: {
          apikey: this.publishableKey,
          Authorization: `Bearer ${scope.userAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_paused: true,
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!pause.ok) throw new Error('Konto konnte nicht für das Löschen gesperrt werden');
    }
    await stopSessions();
    await this.assertConnection(scope, true);
    const unresolvedUrl = new URL(`${this.baseUrl}/rest/v1/marketplace_browser_sessions`);
    unresolvedUrl.searchParams.set('select', 'id');
    unresolvedUrl.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
    unresolvedUrl.searchParams.set('connection_id', `eq.${scope.connectionId}`);
    unresolvedUrl.searchParams.set('state', 'in.(active,stopping)');
    const unresolved = await this.request(unresolvedUrl, {
      headers: { apikey: this.serviceRoleKey, Authorization: `Bearer ${this.serviceRoleKey}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!unresolved.ok) throw new Error('Browsersitzung konnte nicht geprüft werden');
    const sessions: unknown = await unresolved.json();
    if (!Array.isArray(sessions)) throw new Error('Browsersitzung konnte nicht geprüft werden');
    if (sessions.length > 0) throw new Error('Browsersitzung wird noch beendet');
    const profileId = await this.savedProfile(scope);
    if (profileId) await this.deleteProfile(profileId);
    await this.assertConnection(scope, true);
    const deleteUrl = new URL(`${this.baseUrl}/rest/v1/marketplace_connections`);
    deleteUrl.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
    deleteUrl.searchParams.set('id', `eq.${scope.connectionId}`);
    deleteUrl.searchParams.set('select', 'id');
    const deleted = await this.request(deleteUrl, {
      method: 'DELETE',
      headers: {
        apikey: this.serviceRoleKey,
        Authorization: `Bearer ${this.serviceRoleKey}`,
        Prefer: 'return=representation',
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (!deleted.ok) throw new Error('Konto konnte nicht gelöscht werden');
    const rows: unknown = await deleted.json();
    if (!Array.isArray(rows) || rows.length !== 1)
      throw new Error('Löschung konnte nicht bestätigt werden');
  }

  private async prepareNew(scope: BrowserSessionScope): Promise<void> {
    const savedProfile = await this.savedProfile(scope);
    if (savedProfile) {
      await this.network.assertConfigured(savedProfile);
      return;
    }
    const response = await this.request('https://api.gologin.com/browser/quick', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.goLoginToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: `Flipbase Vinted ${scope.connectionId}`, os: 'win' }),
      signal: AbortSignal.timeout(20_000),
    });
    await assertGoLoginApiAvailable(response);
    if (response.status !== 201) throw new Error('Browserprofil konnte nicht erstellt werden');
    const created: unknown = await response.json();
    if (
      !isRecord(created) ||
      typeof created['id'] !== 'string' ||
      !profileIdPattern.test(created['id'])
    )
      throw new Error('Browserprofil konnte nicht bestätigt werden');
    const profileId = created['id'];
    try {
      // Wird die Berechtigung während des Anbieteraufrufs entzogen, darf keine
      // neue Zuordnung entstehen.
      await this.assertConnection(scope);
      const customProxy = await this.resolveProxy?.(scope);
      if (customProxy) await this.network.configureCustomProxy(profileId, customProxy);
      else await this.network.configureNew(profileId);
      await this.assertConnection(scope);
      const saved = await this.request(`${this.baseUrl}/rest/v1/marketplace_browser_profiles`, {
        method: 'POST',
        headers: {
          apikey: this.serviceRoleKey,
          Authorization: `Bearer ${this.serviceRoleKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          workspace_id: scope.workspaceId,
          connection_id: scope.connectionId,
          provider_profile_id: profileId,
        }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!saved.ok) throw new Error('Browserprofil konnte nicht zugeordnet werden');
    } catch (error) {
      // Ein verlorenes Datenbank-ACK kann bereits einen Eintrag geschrieben
      // haben. Vor dem Löschen muss deshalb die gespeicherte Zuordnung geprüft
      // werden; bei Datenbankausfall bleibt das Profil zur manuellen Klärung.
      let stored: string | null;
      try {
        stored = await this.savedProfile(scope);
      } catch {
        // Bei unklarer Datenbanklage darf ein eventuell schon verknüpftes
        // Profil keinesfalls beim Anbieter gelöscht werden.
        throw new Error('Browserprofil muss geprüft werden');
      }
      if (stored === profileId) return;
      return this.rollbackProfile(profileId, error, 'Browserprofil konnte nicht zugeordnet werden');
    }
  }

  private async savedProfile(scope: BrowserSessionScope): Promise<string | null> {
    const url = new URL(`${this.baseUrl}/rest/v1/marketplace_browser_profiles`);
    url.searchParams.set('select', 'provider_profile_id');
    url.searchParams.set('workspace_id', `eq.${scope.workspaceId}`);
    url.searchParams.set('connection_id', `eq.${scope.connectionId}`);
    const response = await this.request(url, {
      headers: { apikey: this.serviceRoleKey, Authorization: `Bearer ${this.serviceRoleKey}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error('Browserprofil konnte nicht geprüft werden');
    const rows: unknown = await response.json();
    if (!Array.isArray(rows) || rows.length > 1) throw new Error('Ungültige Profilzuordnung');
    if (rows.length === 0) return null;
    const row = rows[0];
    if (!isRecord(row) || typeof row['provider_profile_id'] !== 'string')
      throw new Error('Ungültige Profilzuordnung');
    return row['provider_profile_id'];
  }

  async createWindowsProfileWithProxy(
    connectionId: string,
    proxy: GoLoginCustomProxy,
  ): Promise<string> {
    const response = await this.request('https://api.gologin.com/browser/quick', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.goLoginToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: `Flipbase Vinted ${connectionId}`, os: 'win' }),
      signal: AbortSignal.timeout(20_000),
    });
    await assertGoLoginApiAvailable(response);
    if (response.status !== 201) throw new Error('Browserprofil konnte nicht erstellt werden');
    const created: unknown = await response.json();
    if (
      !isRecord(created) ||
      typeof created['id'] !== 'string' ||
      !profileIdPattern.test(created['id'])
    )
      throw new Error('Browserprofil konnte nicht bestätigt werden');
    const profileId = created['id'];
    try {
      await this.network.configureCustomProxy(profileId, proxy);
      return profileId;
    } catch (error) {
      return this.rollbackProfile(
        profileId,
        error,
        'Eigener Proxy konnte dem GoLogin-Profil nicht zugeordnet werden',
      );
    }
  }

  private async rollbackProfile(
    profileId: string,
    error: unknown,
    message: string,
  ): Promise<never> {
    await this.deleteProfileById(profileId);
    if (error instanceof GoLoginApiLimitError || error instanceof GoLoginProfileLimitError)
      throw error;
    // Unbekannte Anbieterfehler können Zugangsdaten enthalten, auch in der Fehlerursache.
    throw new Error(message);
  }

  async deleteProfileById(profileId: string): Promise<void> {
    try {
      await this.deleteProfile(profileId);
    } catch {
      throw new Error('Browserprofil konnte nicht bereinigt werden');
    }
  }

  private async deleteProfile(profileId: string): Promise<void> {
    const response = await this.request('https://api.gologin.com/browser', {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${this.goLoginToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ profilesToDelete: [profileId] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 204) return;
    if (response.status === 404) {
      const check = await this.request(`https://api.gologin.com/browser/${profileId}`, {
        headers: { Authorization: `Bearer ${this.goLoginToken}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (check.status === 404) return;
    }
    throw new Error('Browserprofil konnte nicht bereinigt werden');
  }
}
