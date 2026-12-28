import type {
  CloudSetupRequest,
  CloudSetupResult,
  CloudSetupResumeRequest,
  CloudSetupResumeResult,
  CloudSetupView,
} from '../../../supabase/functions/_shared/marketplace-cloud-setup-contracts.d.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import type { VintedLoginTrace } from './vinted-login-trace.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import type {
  SupabaseMarketplaceCloudSetupStore,
  PrivateCloudSetup,
} from './supabase-marketplace-cloud-setup-store.ts';
import type { VintedAccountIdentity } from './vinted-browser-reader.ts';
import type { ServerResponse } from 'node:http';
import {
  actionRecord,
  actionUuid,
  type AccountActionClaim,
  type SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';

interface SetupPresence {
  scope: BrowserSessionScope;
  setupId: string;
  dialogId: string;
  response: ServerResponse;
  connected: boolean;
  sessionId?: string;
  heartbeat?: ReturnType<typeof setInterval>;
  verificationDeadline?: number;
  disconnectedDeadline?: number;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

export class CloudSetupPresenceRequiredError extends Error {
  constructor() {
    super('Die Verbindung zur Cloud-Anmeldung wird wiederhergestellt.');
  }
}

interface SetupOptions {
  actions?: Pick<SupabaseMarketplaceAccountActionStore, 'enqueue' | 'finish' | 'read'>;
  wake?: () => void;
  refreshInventory?: () => Promise<void>;
  purchaseIp?: (
    request: CloudSetupRequest,
    userId: string,
    token: string,
  ) => Promise<
    | 'available'
    | 'purchase_pending'
    | 'purchase_failed'
    | 'limit_reached'
    | 'no_capacity'
    | 'price_limit_exceeded'
  >;
  purchaseCompleted?: (request: CloudSetupRequest, userId: string) => Promise<void>;
  reconcilePurchases?: (request: CloudSetupRequest, userId: string) => Promise<void>;
  store: Pick<
    SupabaseMarketplaceCloudSetupStore,
    | 'availability'
    | 'begin'
    | 'resume'
    | 'read'
    | 'cancel'
    | 'readAuthorized'
    | 'step'
    | 'rows'
    | 'presence'
  >;
  profiles: {
    prepareCloudSetup(scope: BrowserSessionScope, setupId: string): Promise<void>;
    cleanupCloudSetup(scope: BrowserSessionScope, setup: PrivateCloudSetup): Promise<void>;
  };
  broker: {
    expiresAt?(scope: BrowserSessionScope, id: string): number;
    open(scope: BrowserSessionScope): Promise<string>;
    run<T>(
      scope: BrowserSessionScope,
      id: string,
      operation: (browser: BrowserInfo, trace?: VintedLoginTrace) => Promise<T>,
    ): Promise<T>;
    close(scope: BrowserSessionScope, id: string): Promise<void>;
    handoffCloudSetup?(
      scope: BrowserSessionScope,
      id: string,
      setupId: string,
      token: string,
    ): Promise<void>;
    discardUnstartedAction?(scope: BrowserSessionScope): Promise<void>;
  };
}
function record(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}

/** Einrichtungssitzungen erhalten ausschließlich eine interne Anmeldeberechtigung. */
export class MarketplaceCloudSetup {
  private readonly options: SetupOptions;
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly preparations = new Map<string, Promise<CloudSetupResult>>();
  private readonly presences = new Map<string, SetupPresence>();
  constructor(options: SetupOptions) {
    this.options = options;
  }
  availability(workspaceId: string, accessToken: string): Promise<boolean> {
    return this.options.store.availability(workspaceId, accessToken);
  }
  resume(request: CloudSetupResumeRequest, accessToken: string): Promise<CloudSetupResumeResult> {
    // Wiederaufnahme läuft ohne Kaufvorbereitung über die bestehende Kontoverbindung.
    return this.options.store.resume(request, accessToken);
  }
  async begin(
    request: CloudSetupRequest,
    userId: string,
    accessToken: string,
  ): Promise<CloudSetupResult> {
    const key = JSON.stringify([userId, request.workspaceId, request.requestId, request]);
    let preparation = this.preparations.get(key);
    if (preparation && !(await this.options.store.availability(request.workspaceId, accessToken)))
      throw new Error('Cloud-Einrichtung ist nicht freigegeben');
    if (!preparation) {
      preparation = this.prepare(request, userId, accessToken);
      this.preparations.set(key, preparation);
      const current = preparation;
      const expire = () => {
        // Ein geschlossener Dialog darf kein fertiges Ergebnis dauerhaft im Speicher halten.
        setTimeout(() => {
          if (this.preparations.get(key) === current) this.preparations.delete(key);
        }, 60_000).unref();
      };
      void preparation.then(expire, expire);
    }
    const waiting = Symbol('preparation_pending');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        preparation,
        new Promise<typeof waiting>((resolve) => {
          timeout = setTimeout(() => resolve(waiting), 1000);
        }),
      ]);
      if (result === waiting) return { status: 'purchase_pending' };
      if (this.preparations.get(key) === preparation) this.preparations.delete(key);
      return result;
    } catch (failure) {
      if (this.preparations.get(key) === preparation) this.preparations.delete(key);
      throw failure;
    } finally {
      clearTimeout(timeout);
    }
  }
  private async prepare(
    request: CloudSetupRequest,
    userId: string,
    accessToken: string,
  ): Promise<CloudSetupResult> {
    if (this.options.refreshInventory) {
      if (!(await this.options.store.availability(request.workspaceId, accessToken)))
        throw new Error('Cloud-Einrichtung ist nicht freigegeben');
      await this.options.refreshInventory();
      await this.options.reconcilePurchases?.(request, userId);
    }
    let result = await this.options.store.begin(request, accessToken);
    if (result.status === 'no_capacity' && this.options.purchaseIp) {
      const purchase = await this.options.purchaseIp(request, userId, accessToken);
      if (purchase !== 'available') return { status: purchase };
      await this.options.refreshInventory?.();
      result = await this.options.store.begin(request, accessToken);
      // Eine bezahlte IP fehlt kurz nach der Bestätigung oft noch; die App wartet dann weiter.
      if (result.status === 'no_capacity') return { status: 'purchase_pending' };
    }
    if (result.status === 'ready') await this.options.purchaseCompleted?.(request, userId);
    return result;
  }
  read(scope: BrowserSessionScope, setupId: string): Promise<CloudSetupView> {
    return this.options.store.read(scope, setupId);
  }
  async authorize(scope: BrowserSessionScope, setupId: string): Promise<BrowserSessionScope> {
    this.assertPresent(scope, setupId);
    const setup = await this.options.store.readAuthorized(scope, setupId);
    this.assertPresent(scope, setupId, setup.setup.sessionId ?? undefined);
    if (!['login', 'verified'].includes(setup.setup.state))
      throw new Error('Einrichtungssitzung nicht verfügbar');
    return { ...scope, cloudSetup: { setupId } };
  }
  assertPresent(scope: BrowserSessionScope, setupId: string, sessionId?: string): void {
    const presence = this.presences.get(setupId);
    if (
      !presence ||
      !this.present(presence, scope, presence.dialogId) ||
      (sessionId !== undefined && presence.sessionId !== sessionId)
    )
      throw new CloudSetupPresenceRequiredError();
  }
  async verificationRequired(
    scope: BrowserSessionScope,
    setupId: string,
    sessionId: string,
  ): Promise<void> {
    this.assertPresent(scope, setupId, sessionId);
    const presence = this.presences.get(setupId)!;
    if (presence.verificationDeadline !== undefined) return;
    const observedAt = Date.now();
    const setup = await this.options.store.readAuthorized(scope, setupId);
    this.assertPresent(scope, setupId, sessionId);
    if (this.presences.get(setupId) !== presence || setup.setup.sessionId !== sessionId)
      throw new CloudSetupPresenceRequiredError();
    const deadline = Math.min(
      observedAt + 120_000,
      Date.parse(setup.expiresAt),
      this.options.broker.expiresAt?.({ ...scope, cloudSetup: { setupId } }, sessionId) ?? 0,
    );
    if (!Number.isFinite(deadline) || deadline <= Date.now())
      throw new CloudSetupPresenceRequiredError();
    presence.verificationDeadline = Math.min(presence.verificationDeadline ?? deadline, deadline);
  }
  requestOpen(
    scope: BrowserSessionScope,
    setupId: string,
    dialogId: string,
  ): Promise<CloudSetupView> {
    return this.exclusive(setupId, async () => {
      actionUuid(dialogId);
      const presence = this.presences.get(setupId);
      if (!presence || !this.present(presence, scope, dialogId) || !this.options.actions)
        throw new Error('Öffne die Einrichtung erneut.');
      await this.options.profiles.prepareCloudSetup(scope, setupId);
      const setup = await this.read(scope, setupId);
      if (setup.startState === 'running' && setup.sessionId) return setup;
      if (!this.present(presence, scope, dialogId))
        throw new Error('Einrichtungsdialog wurde geschlossen.');
      actionRecord(
        await this.options.actions.enqueue(scope, dialogId, 'cloud_setup_open', {
          setupId,
          dialogId,
        }),
      );
      this.options.wake?.();
      return this.read(scope, setupId);
    });
  }
  private present(presence: SetupPresence, scope: BrowserSessionScope, dialogId: string): boolean {
    return (
      this.presences.get(presence.setupId) === presence &&
      presence.connected &&
      !presence.response.destroyed &&
      !presence.response.writableEnded &&
      presence.dialogId === dialogId &&
      presence.scope.userId === scope.userId &&
      presence.scope.workspaceId === scope.workspaceId &&
      presence.scope.connectionId === scope.connectionId
    );
  }
  shutdownPresence(): void {
    for (const presence of this.presences.values()) {
      void this.closePresence(presence).catch(() => {
        // Der anschließende Broker-Shutdown bestätigt auch fehlgeschlagene Stopps.
      });
    }
  }
  private async closePresence(presence: SetupPresence): Promise<void> {
    if (this.presences.get(presence.setupId) !== presence) return;
    this.presences.delete(presence.setupId);
    presence.connected = false;
    clearInterval(presence.heartbeat);
    clearTimeout(presence.disconnectTimer);
    presence.response.end();
    if (presence.sessionId)
      await this.options.broker.close(
        { ...presence.scope, cloudSetup: { setupId: presence.setupId } },
        presence.sessionId,
      );
  }
  async connectPresence(
    scope: BrowserSessionScope,
    setupId: string,
    dialogId: string,
    response: ServerResponse,
  ): Promise<void> {
    actionUuid(dialogId);
    return this.exclusive(setupId, async () => {
      const previous = this.presences.get(setupId);
      const resuming = previous !== undefined && !previous.connected;
      if (
        resuming &&
        (previous.dialogId !== dialogId ||
          previous.scope.userId !== scope.userId ||
          previous.scope.workspaceId !== scope.workspaceId ||
          previous.scope.connectionId !== scope.connectionId ||
          !previous.sessionId ||
          !(Number(previous.disconnectedDeadline) > Date.now()))
      )
        throw new CloudSetupPresenceRequiredError();
      const setup = await this.options.store.presence(scope, setupId, dialogId, true);
      if (
        resuming &&
        (this.presences.get(setupId) !== previous ||
          !(Number(previous.disconnectedDeadline) > Date.now()) ||
          setup.sessionId !== previous.sessionId ||
          setup.startState !== 'running' ||
          !['login', 'verified'].includes(setup.state))
      ) {
        await this.closePresence(previous);
        await this.options.store.presence(scope, setupId, dialogId, false);
        throw new CloudSetupPresenceRequiredError();
      }
      if (resuming && (response.destroyed || response.writableEnded)) {
        await this.options.store.presence(scope, setupId, dialogId, false);
        return;
      }
      const presence: SetupPresence = {
        scope,
        setupId,
        dialogId,
        response,
        connected: true,
        ...(setup.startState === 'running' && setup.sessionId
          ? { sessionId: setup.sessionId }
          : {}),
        ...(previous?.sessionId === setup.sessionId
          ? { verificationDeadline: previous?.verificationDeadline }
          : {}),
      };
      this.presences.set(setupId, presence);
      if (previous) {
        previous.connected = false;
        clearInterval(previous.heartbeat);
        clearTimeout(previous.disconnectTimer);
        previous.response.end();
      }
      let refreshing = false;
      const disconnect = async () => {
        presence.connected = false;
        clearInterval(presence.heartbeat);
        if (this.presences.get(setupId) !== presence) return;
        presence.disconnectedDeadline = Math.min(
          Date.now() + 90_000,
          presence.verificationDeadline ?? 0,
        );
        const remaining = presence.disconnectedDeadline - Date.now();
        if (presence.sessionId && remaining > 0) {
          presence.disconnectTimer = setTimeout(() => {
            void this.closePresence(presence).catch(() => {
              // Ein unbestätigter Stopp bleibt für die bestehende Recovery reserviert.
            });
          }, remaining);
          presence.disconnectTimer.unref();
        }
        await this.exclusive(setupId, async () => {
          if (this.presences.get(setupId) !== presence) return;
          try {
            await this.options.store.presence(scope, setupId, dialogId, false);
          } finally {
            if (!presence.disconnectTimer) await this.closePresence(presence);
          }
        });
      };
      response.once('close', () => {
        void disconnect().catch(() => {
          // Lokaler Widerruf gilt sofort; fehlgeschlagene Stopps bleiben für Recovery reserviert.
        });
      });
      if (response.destroyed || response.writableEnded) {
        void disconnect().catch(() => undefined);
        return;
      }
      response.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      });
      if (!response.write('event: setup_changed\ndata: ' + JSON.stringify(setup) + '\n\n')) {
        response.end();
        return;
      }
      presence.heartbeat = setInterval(() => {
        if (refreshing || !this.present(presence, scope, dialogId)) return;
        refreshing = true;
        void this.options.store
          .presence(scope, setupId, dialogId, true)
          .then((view) => {
            if (
              this.present(presence, scope, dialogId) &&
              !response.write('event: setup_changed\ndata: ' + JSON.stringify(view) + '\n\n')
            )
              response.end();
          })
          .catch(() => response.end())
          .finally(() => {
            refreshing = false;
          });
      }, 10_000);
      presence.heartbeat.unref();
    });
  }
  runQueuedSetup(claim: AccountActionClaim): Promise<void> {
    return this.exclusive(actionUuid(claim.payload.setupId), async () => {
      const setupId = actionUuid(claim.payload.setupId),
        dialogId = actionUuid(claim.payload.dialogId);
      const presence = this.presences.get(setupId);
      const actions = this.options.actions;
      if (
        !actions ||
        !this.options.broker.handoffCloudSetup ||
        !this.options.broker.discardUnstartedAction
      )
        throw new Error('Einrichtungswarteschlange ist nicht verfügbar.');
      if (!presence || !this.present(presence, claim.scope, dialogId)) {
        await this.options.broker.discardUnstartedAction(claim.scope);
        await actions.finish(claim.scope, 'failed', null, 'setup_dialog_closed');
        return;
      }
      let opened: string | undefined;
      let handedOff = false;
      let finishAttempted = false;
      let finishConfirmed = false;
      try {
        opened = await this.options.broker.open(claim.scope);
        if (!this.present(presence, claim.scope, dialogId)) {
          await this.options.broker.close(claim.scope, opened);
          await actions.finish(claim.scope, 'failed', null, 'setup_dialog_closed');
          return;
        }
        await this.options.broker.handoffCloudSetup(
          claim.scope,
          opened,
          setupId,
          presence.scope.userAccessToken,
        );
        handedOff = true;
        finishAttempted = true;
        // Der Datenbankabschluss veröffentlicht die Sitzung erst nach der lokalen Übergabe.
        try {
          await actions.finish(claim.scope, 'succeeded', { id: opened });
        } catch (failure) {
          const receipt = actionRecord(
            actionRecord(await actions.read(presence.scope, claim.actionId)).action,
          );
          if (
            receipt.id !== claim.actionId ||
            receipt.workspaceId !== claim.scope.workspaceId ||
            receipt.connectionId !== claim.scope.connectionId ||
            receipt.state !== 'succeeded' ||
            actionRecord(receipt.result).id !== opened
          )
            throw failure;
        }
        finishConfirmed = true;
        presence.sessionId = opened;
        if (!this.present(presence, claim.scope, dialogId)) {
          await this.options.broker.close({ ...presence.scope, cloudSetup: { setupId } }, opened);
          return;
        }
        const view = await this.read(presence.scope, setupId);
        if (
          this.present(presence, claim.scope, dialogId) &&
          !presence.response.write('event: setup_changed\ndata: ' + JSON.stringify(view) + '\n\n')
        )
          presence.response.end();
      } catch {
        if (opened)
          await this.options.broker.close(
            handedOff ? { ...presence.scope, cloudSetup: { setupId } } : claim.scope,
            opened,
          );
        else if (!opened) await this.options.broker.discardUnstartedAction(claim.scope);
        if (finishAttempted && !finishConfirmed)
          throw new Error('Einrichtungsabschluss muss geprüft werden.');
        if (!finishAttempted)
          await actions.finish(claim.scope, 'failed', null, 'browser_unavailable');
      }
    });
  }
  async verify(
    scope: BrowserSessionScope,
    setupId: string,
    identity: VintedAccountIdentity,
  ): Promise<void> {
    this.assertPresent(scope, setupId);
    await this.options.store.readAuthorized(scope, setupId);
    this.assertPresent(scope, setupId);
    this.presences.get(setupId)!.verificationDeadline = undefined;
    await this.options.store.step(scope, setupId, 'verify', {
      externalAccountId: identity.id,
      username: identity.username,
    });
  }
  complete(scope: BrowserSessionScope, setupId: string): Promise<CloudSetupView> {
    return this.exclusive(setupId, async () => {
      let setup = await this.read(scope, setupId);
      if (setup.state === 'completed') return setup;
      let loginTrace: VintedLoginTrace | undefined;
      if (setup.state !== 'finalizing') {
        if (!setup.sessionId) throw new Error('Bestätigte Anmeldesitzung fehlt');
        const setupScope = await this.authorize(scope, setupId);
        this.presences.get(setupId)!.verificationDeadline = undefined;
        const identity = await this.options.broker.run(
          setupScope,
          setup.sessionId,
          async (browser, trace) => {
            loginTrace = trace;
            this.assertPresent(scope, setupId, setup.sessionId ?? undefined);
            if (!browser.identify) throw new Error('Identitätsprüfung fehlt');
            const identity = await browser.identify();
            this.assertPresent(scope, setupId, setup.sessionId ?? undefined);
            await trace?.observe(browser, 'identify', identity ? 'authenticated' : 'unknown');
            return identity;
          },
        );
        if (!identity) throw new Error('Vinted-Anmeldung fehlt');
        await this.verify(scope, setupId, identity);
        loginTrace?.confirm('confirmed');
        setup = (await this.options.store.step(scope, setupId, 'finalize')).setup;
      }
      if (setup.sessionId) {
        const presence = this.presences.get(setupId);
        if (presence?.sessionId === setup.sessionId) {
          presence.verificationDeadline = undefined;
          clearTimeout(presence.disconnectTimer);
          presence.disconnectTimer = undefined;
        }
        await this.options.broker.close({ ...scope, cloudSetup: { setupId } }, setup.sessionId);
        if (presence && this.presences.get(setupId) === presence) presence.sessionId = undefined;
      }
      try {
        setup = (await this.options.store.step(scope, setupId, 'complete')).setup;
      } catch {
        // Ein verlorenes Commit-ACK darf das inzwischen aktive Cloudkonto nicht zurücksetzen.
        setup = await this.read(scope, setupId);
        if (setup.state !== 'completed')
          throw new Error('Cloudwechsel konnte nicht abgeschlossen werden');
      }
      if (setup.state === 'completed') loginTrace?.completed();
      return setup;
    });
  }
  cancel(scope: BrowserSessionScope, setupId: string): Promise<CloudSetupView> {
    return this.exclusive(setupId, async () => {
      const setup = await this.options.store.cancel(scope, setupId);
      if (setup.state === 'completed' || setup.state === 'cancelled') return setup;
      const presence = this.presences.get(setupId);
      if (presence) {
        this.presences.delete(setupId);
        presence.connected = false;
        clearInterval(presence.heartbeat);
        clearTimeout(presence.disconnectTimer);
        presence.response.end();
      }
      if (setup.sessionId)
        await this.options.broker.close({ ...scope, cloudSetup: { setupId } }, setup.sessionId);
      return this.cleanup(scope, setupId);
    });
  }
  private async cleanup(scope: BrowserSessionScope, setupId: string): Promise<CloudSetupView> {
    const setup = await this.options.store.step(scope, setupId, 'recover');
    if (setup.setup.state === 'cancelled') return setup.setup;
    if (setup.setup.state !== 'cleanup_pending') throw new Error('Cloudkonto bleibt zugeordnet');
    await this.options.profiles.cleanupCloudSetup(scope, setup);
    return (await this.options.store.step(scope, setupId, 'cleanup')).setup;
  }
  async recover(allInterrupted = false): Promise<void> {
    const rows = await this.options.store.rows('marketplace_cloud_setups', {
      select:
        'public_id,workspace_id,connection_id,requested_by,state,expires_at,marketplace_connections(execution_mode)',
      state: 'neq.cancelled',
    });
    let failed = false;
    for (const row of rows) {
      if (
        !record(row) ||
        ['public_id', 'workspace_id', 'connection_id', 'requested_by', 'state', 'expires_at'].some(
          (field) => typeof row[field] !== 'string',
        ) ||
        !record(row['marketplace_connections'])
      )
        throw new Error('Cloudbereinigung konnte nicht geprüft werden');
      const scope = {
        workspaceId: row['workspace_id'] as string,
        connectionId: row['connection_id'] as string,
        userId: row['requested_by'] as string,
        userAccessToken: '',
      };
      const setupId = row['public_id'] as string;
      const local = row['marketplace_connections']['execution_mode'] === 'local';
      if (
        row['state'] === 'completed'
          ? !local
          : !allInterrupted &&
            row['state'] !== 'cleanup_pending' &&
            !(Date.parse(row['expires_at'] as string) <= Date.now())
      )
        continue;
      try {
        await this.exclusive(setupId, async () => {
          if (row['state'] === 'completed') {
            await this.options.store.step(scope, setupId, 'recover');
            await this.options.store.step(scope, setupId, 'release');
          }
          await this.cleanup(scope, setupId);
        });
      } catch {
        failed = true;
      }
    }
    if (failed) throw new Error('Cloudbereinigung bleibt ausstehend');
  }
  async releaseConnection(scope: BrowserSessionScope): Promise<void> {
    const rows = await this.options.store.rows('marketplace_cloud_setups', {
      select: 'public_id,requested_by,state',
      workspace_id: `eq.${scope.workspaceId}`,
      connection_id: `eq.${scope.connectionId}`,
      state: 'neq.cancelled',
    });
    if (!rows.length) return;
    const row = rows[0];
    if (
      rows.length !== 1 ||
      !record(row) ||
      typeof row['public_id'] !== 'string' ||
      typeof row['requested_by'] !== 'string'
    )
      throw new Error('Cloudzuordnung konnte nicht geprüft werden');
    const setupId = row['public_id'];
    const owner = { ...scope, userId: row['requested_by'] };
    await this.exclusive(setupId, async () => {
      await this.options.store.step(owner, setupId, 'recover');
      if (row['state'] === 'completed') await this.options.store.step(owner, setupId, 'release');
      await this.cleanup(owner, setupId);
    });
  }
  private async exclusive<T>(setupId: string, operation: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(setupId);
    if (existing) {
      await existing.catch(() => undefined);
      return this.exclusive(setupId, operation);
    }
    const current = operation().finally(() => this.pending.delete(setupId));
    this.pending.set(setupId, current);
    return current;
  }
}
