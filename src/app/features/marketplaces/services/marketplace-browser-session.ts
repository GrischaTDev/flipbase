import { DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { MarketplaceAccountStore } from './marketplace-account.store';
import type { CloudSetupView } from '../models/marketplace-cloud-setup';
import {
  vintedAccountActionStatus,
  type VintedAccountAction,
} from '../models/vinted-account-action';
import {
  BrowserTestSessionBusyError,
  BrowserTestSessionEndedError,
  CloudNetworkUnavailableError,
  GoLoginApiLimitError,
  GoLoginProfileLimitError,
  MarketplaceBrowserTestApiService,
  type BrowserTestInput,
  type BrowserTestScope,
  type BrowserSessionTarget,
} from './marketplace-browser-test-api.service';

/** Nachladezeitpunkte des Browserbilds nach einer bestätigten Eingabe. */
export const frameReloadDelaysAfterInputMs = [700, 2000] as const;

class CloudDialogDisconnectedError extends Error {
  constructor() {
    super('Die Verbindung zur Cloud-Einrichtung wurde unterbrochen. Öffne die Einrichtung erneut.');
  }
}

export interface BrowserTestSession {
  key: string;
  userId: string;
  scope: BrowserTestScope;
  accessToken: string;
  id: string;
  frameUrl: string | null;
}

/** Sitzung, Browserbild und Erreichbarkeit des verbundenen Kontos. */
export class MarketplaceBrowserSession {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly api = inject(MarketplaceBrowserTestApiService);
  private readonly cloudSetupId = signal<string | null>(null);
  private isNewCloudAccount = false;
  private readonly cloudVerifiedKey = signal<string | null>(null);
  private readonly cloudCompletedState = signal(false);
  private readonly cloudCancelledState = signal(false);
  readonly cloudCancelled = this.cloudCancelledState.asReadonly();
  readonly cloudVerified = computed(
    () => this.cloudVerifiedKey() !== null && this.cloudVerifiedKey() === this.contextKey(),
  );
  readonly cloudCompleted = this.cloudCompletedState.asReadonly();
  readonly cloudSetup = this.cloudSetupId.asReadonly();
  private readonly state = signal<BrowserTestSession | null>(null);
  private readonly busyState = signal<string | null>(null);
  readonly errorState = signal<{ key: string; message: string } | null>(null);
  private readonly availableState = signal(false);
  private readonly outdatedState = signal(false);
  private readonly availabilityCheckedState = signal(false);
  private readonly readOnlyState = signal(true);
  private readonly dragSupportedState = signal(false);
  private revision = 0;
  private destroyed = false;
  private cloudPresence: AbortController | null = null;
  private cloudPresenceKey: string | null = null;
  private readonly manualLoginKey = signal<string | null>(null);
  private readonly pageTarget = signal<{ key: string; target: BrowserSessionTarget } | null>(null);
  readonly progressState = signal<{ key: string; message: string } | null>(null);
  readonly manualLogin = computed(
    () => this.session() !== null && this.manualLoginKey() === this.contextKey(),
  );
  readonly accountPage = computed(() => {
    const page = this.pageTarget();
    return page && page.key === this.contextKey() && this.session() ? page.target : null;
  });

  readonly contextKey = computed(() => {
    const userId = this.auth.currentUser()?.id;
    const token = this.auth.session()?.access_token;
    const currentWorkspace = this.workspace.currentWorkspace();
    const account = this.accounts.selectedConnection();
    return userId &&
      token &&
      currentWorkspace &&
      !currentWorkspace.archived_at &&
      this.accounts.canManage() &&
      (account?.executionMode !== 'local' || this.cloudSetupId() !== null) &&
      account?.workspaceId === currentWorkspace.id
      ? JSON.stringify([
          userId,
          currentWorkspace.id,
          account.connectionId,
          this.accounts.selectionVersion(),
          this.cloudSetupId(),
        ])
      : null;
  });

  readonly connection = computed(() =>
    this.contextKey() === null ? null : this.accounts.selectedConnection(),
  );
  readonly session = computed(() => {
    const state = this.state();
    return state?.key === this.contextKey() ? state : null;
  });
  readonly available = this.availableState.asReadonly();
  readonly outdated = this.outdatedState.asReadonly();
  readonly availabilityChecked = this.availabilityCheckedState.asReadonly();
  readonly readOnly = this.readOnlyState.asReadonly();
  readonly dragSupported = this.dragSupportedState.asReadonly();
  readonly busy = computed(
    () => this.busyState() === this.contextKey() && this.busyState() !== null,
  );
  readonly error = computed(() => {
    const state = this.errorState();
    return state?.key === this.contextKey() ? state.message : null;
  });
  readonly canStart = computed(() => {
    const connection = this.connection();
    return (
      this.available() &&
      connection !== null &&
      connection.status !== 'paused' &&
      connection.status !== 'blocked' &&
      !this.session() &&
      !this.cloudCancelled() &&
      !this.busy()
    );
  });
  readonly canAct = computed(
    () => this.session() !== null && !this.busy() && !this.cloudVerified(),
  );

  constructor(private readonly onConfirmedEnd: () => void) {
    effect(() => {
      const key = this.contextKey();
      const active = this.state();
      if (this.cloudPresenceKey && this.cloudPresenceKey !== key) {
        this.stopPresence();
      }
      if (active && active.key !== key) {
        this.state.set(null);
        this.releaseFrame(active.frameUrl);
        void this.api
          .close(active.scope, active.id, this.cleanupToken(active))
          .catch(() => undefined);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.cloudPresence?.abort();
      this.revision += 1;
      const active = this.state();
      if (active) {
        this.releaseFrame(active.frameUrl);
        void this.api
          .close(active.scope, active.id, this.cleanupToken(active))
          .catch(() => undefined);
      }
    });
  }

  configureCloudSetup(setupId: string | null, isNewCloudAccount = false): void {
    this.isNewCloudAccount = isNewCloudAccount;
    if (setupId === this.cloudSetupId()) return;
    this.stopPresence();
    this.revision++;
    this.cloudVerifiedKey.set(null);
    this.cloudCompletedState.set(false);
    this.cloudCancelledState.set(false);
    this.cloudSetupId.set(setupId);
  }

  async checkAvailability(): Promise<void> {
    try {
      const availability = await this.api.available();
      this.availableState.set(availability.available);
      this.outdatedState.set(availability.outdated === true);
      this.readOnlyState.set(availability.readOnly);
      this.dragSupportedState.set(availability.dragSupported === true && !availability.readOnly);
    } catch {
      this.dragSupportedState.set(false);
      this.availableState.set(false);
      this.outdatedState.set(false);
      this.readOnlyState.set(true);
    } finally {
      this.availabilityCheckedState.set(true);
    }
  }

  async start(loadPreview = true, target?: BrowserSessionTarget): Promise<void> {
    const connection = this.connection();
    const key = this.contextKey();
    const token = this.auth.session()?.access_token;
    const userId = this.auth.currentUser()?.id;
    if (!connection || !key || !token || !userId || !this.canStart()) return;
    this.accounts.clearMutationError();
    const setupId = this.cloudSetupId();
    const scope: BrowserTestScope = {
      workspaceId: connection.workspaceId,
      connectionId: connection.connectionId,
      ...(setupId ? { cloudSetupId: setupId } : {}),
    };
    const revision = ++this.revision;
    this.manualLoginKey.set(null);
    this.pageTarget.set(target ? { key, target } : null);
    this.busyState.set(key);
    this.errorState.set(null);
    try {
      const id = setupId
        ? await this.startCloud(scope, token, key, revision)
        : this.readOnly()
          ? await this.api.open(scope, token)
          : await this.startConnectedSession(scope, token, key, revision, target);
      if (!this.isCurrent(key, revision)) {
        void this.api.close(scope, id, token).catch(() => undefined);
        return;
      }
      this.state.set({ key, userId, scope, accessToken: token, id, frameUrl: null });
      if (loadPreview) await this.loadFrame(key, revision, scope, id, token);
    } catch (error) {
      if (this.isCurrent(key, revision) && !this.handleConfirmedEnd(error, key) && !this.error())
        this.setError(
          key,
          error,
          target === 'username_change'
            ? 'Der Vinted-Namensdialog konnte nicht geöffnet werden.'
            : undefined,
        );
    } finally {
      this.finishAction(key, revision);
    }
  }

  private async startConnectedSession(
    scope: BrowserTestScope,
    token: string,
    key: string,
    revision: number,
    target?: BrowserSessionTarget,
  ): Promise<string> {
    this.cloudPresence?.abort();
    const presence = new AbortController();
    this.cloudPresence = presence;
    this.cloudPresenceKey = key;
    const dialogId = crypto.randomUUID();
    let resolveReady: () => void = () => undefined;
    let rejectReady: (reason: unknown) => void = () => undefined;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    presence.signal.addEventListener(
      'abort',
      () => rejectReady(new Error('Der Anmeldedialog wurde geschlossen.')),
      { once: true },
    );
    void this.api
      .listenBrowserSessionPresence(scope, dialogId, token, resolveReady, presence.signal)
      .catch(() => {
        const failure = new Error(
          target === 'username_change'
            ? 'Die Verbindung zum Vinted-Namensdialog wurde unterbrochen. Öffne den Dialog erneut.'
            : 'Die Verbindung zur Vinted-Anmeldung wurde unterbrochen. Öffne den Dialog erneut.',
        );
        rejectReady(failure);
        if (!presence.signal.aborted && this.isCurrent(key, revision))
          this.errorState.set({ key, message: failure.message });
        presence.abort();
      });
    try {
      await ready;
      if (presence.signal.aborted || !this.isCurrent(key, revision))
        throw new Error('Die Vinted-Anmeldung wurde geschlossen.');
      const changed = (action: VintedAccountAction) => {
        if (!presence.signal.aborted && this.isCurrent(key, revision))
          this.progressState.set({ key, message: vintedAccountActionStatus(action) });
      };
      const id = await (target
        ? this.api.open(scope, token, dialogId, changed, target)
        : this.api.open(scope, token, dialogId, changed));
      if (presence.signal.aborted) {
        await this.api.close(scope, id, token).catch(() => undefined);
        throw new Error('Dialog geschlossen');
      }
      return id;
    } catch (error) {
      presence.abort();
      throw error;
    }
  }

  private async startCloud(
    scope: BrowserTestScope,
    token: string,
    key: string,
    revision: number,
  ): Promise<string> {
    this.cloudPresence?.abort();
    const presence = new AbortController();
    this.cloudPresence = presence;
    this.cloudPresenceKey = key;
    const dialogId = crypto.randomUUID();
    let readyResolve: () => void = () => undefined;
    let readyReject: (reason: unknown) => void = () => undefined;
    let sessionResolve: (id: string) => void = () => undefined;
    let sessionReject: (reason: unknown) => void = () => undefined;
    const ready = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    const session = new Promise<string>((resolve, reject) => {
      sessionResolve = resolve;
      sessionReject = reject;
    });
    void session.catch(() => undefined);
    presence.signal.addEventListener(
      'abort',
      () => {
        const failure = new Error('Die Cloud-Einrichtung wurde geschlossen.');
        readyReject(failure);
        sessionReject(failure);
      },
      { once: true },
    );
    let version = -1;
    let openingAcknowledged = false;
    let startActionId: string | null = null;
    const changed = (setup: CloudSetupView) => {
      if (presence.signal.aborted || !this.isCurrent(key, revision)) return;
      readyResolve();
      if (!openingAcknowledged || setup.startActionId !== startActionId || setup.version < version)
        return;
      version = setup.version;
      if (setup.startState === 'running' && setup.sessionId) sessionResolve(setup.sessionId);
      else if (setup.state === 'cancelled' || setup.state === 'cleanup_pending')
        sessionReject(new Error('Die Cloud-Einrichtung wurde beendet.'));
      else
        this.progressState.set({
          key,
          message:
            setup.waitReason === 'account_busy'
              ? 'Wartet · Konto ist beschäftigt'
              : setup.waitReason === 'pool_busy'
                ? 'Wartet · Alle Browserplätze sind belegt'
                : setup.startState === 'starting'
                  ? 'Cloud-Browser wird gestartet …'
                  : 'Cloud-Einrichtung wird vorbereitet …',
        });
    };
    void this.api.listenCloudSetup(scope, dialogId, token, changed, presence.signal).catch(() => {
      if (presence.signal.aborted || this.cloudPresence !== presence) return;
      const failure = new CloudDialogDisconnectedError();
      readyReject(failure);
      sessionReject(failure);
      // Nach einer Eingabe hat sich die Aktionsnummer geändert, der Dialog bleibt derselbe.
      if (
        !this.destroyed &&
        this.contextKey() === key &&
        !this.cloudVerified() &&
        !this.cloudCompleted()
      )
        this.errorState.set({ key, message: failure.message });
      presence.abort(failure);
    });
    try {
      await ready;
      if (presence.signal.aborted || !this.isCurrent(key, revision))
        throw new Error('Die Cloud-Einrichtung wurde geschlossen.');
      const accepted = await this.api.openCloud(scope, dialogId, token);
      if (!accepted.startActionId)
        throw new Error('Der Einrichtungsauftrag konnte nicht bestätigt werden.');
      startActionId = accepted.startActionId;
      openingAcknowledged = true;
      changed(accepted);
      return await session;
    } catch (error) {
      presence.abort();
      throw error;
    }
  }

  async startManualLogin(): Promise<void> {
    if (this.readOnly() || !this.canStart()) return;
    const key = this.contextKey();
    await this.start(true);
    if (key && this.session()?.key === key) this.manualLoginKey.set(key);
  }

  async startAccountPage(target: BrowserSessionTarget): Promise<void> {
    const connection = this.connection();
    if (
      this.readOnly() ||
      !this.canStart() ||
      this.cloudSetupId() !== null ||
      connection?.executionMode !== 'cloud' ||
      connection.status !== 'connected' ||
      (target === 'username_change' && (connection.accountBanned || !connection.externalAccountId))
    )
      return;
    await this.start(true, target);
  }

  async refresh(): Promise<void> {
    const active = this.session();
    if (!active || this.busy()) return;
    const revision = this.beginAction(active.key);
    try {
      await this.loadFrame(active.key, revision, active.scope, active.id, this.currentToken());
    } catch (error) {
      if (this.isCurrent(active.key, revision)) {
        if (this.handleConfirmedEnd(error, active.key)) return;
        const current = this.session();
        if (current?.id === active.id) {
          this.releaseFrame(current.frameUrl);
          this.state.set({ ...current, frameUrl: null });
        }
        this.setError(active.key);
      }
    } finally {
      this.finishAction(active.key, revision);
    }
  }

  async input(input: BrowserTestInput): Promise<void> {
    const active = this.session();
    if (
      !active ||
      this.busy() ||
      this.readOnly() ||
      this.cloudVerified() ||
      (input.kind === 'drag' && !this.dragSupported())
    )
      return;
    const revision = this.beginAction(active.key);
    try {
      const token = this.currentToken();
      await this.api.input(active.scope, active.id, input, token);
      await this.loadFrame(active.key, revision, active.scope, active.id, token);
      this.reloadFrameAfterInput(active, revision, token);
    } catch (error) {
      if (this.isCurrent(active.key, revision) && !this.handleConfirmedEnd(error, active.key))
        this.errorState.set({
          key: active.key,
          message: 'Die Eingabe ist nicht sicher bestätigt. Prüfe zuerst das Browserbild.',
        });
    } finally {
      this.finishAction(active.key, revision);
    }
  }

  /**
   * Der Cloud-Browser zeichnet die Seite nach einer Eingabe oft erst kurz danach neu.
   * Deshalb wird das Bild zweimal nachgeladen, solange keine neuere Aktion begonnen hat.
   */
  reloadFrameAfterInput(active: BrowserTestSession, revision: number, token: string): void {
    for (const delay of frameReloadDelaysAfterInputMs)
      setTimeout(() => {
        if (
          !this.isCurrent(active.key, revision) ||
          this.busy() ||
          this.session()?.id !== active.id
        )
          return;
        void this.loadFrame(active.key, revision, active.scope, active.id, token).catch(
          () => undefined,
        );
      }, delay);
  }

  async loadFrame(
    key: string,
    revision: number,
    scope: BrowserTestScope,
    id: string,
    token: string,
  ): Promise<void> {
    const frame = await this.api.frame(scope, id, token);
    if (!this.isCurrent(key, revision)) return;
    const old = this.session();
    if (!old || old.id !== id) return;
    const frameUrl = URL.createObjectURL(frame);
    this.state.set({ ...old, frameUrl });
    this.releaseFrame(old.frameUrl);
  }

  currentToken(): string {
    const token = this.auth.session()?.access_token;
    if (!token) throw new Error('Anmeldung fehlt');
    return token;
  }

  private cleanupToken(active: BrowserTestSession): string {
    return this.auth.currentUser()?.id === active.userId
      ? (this.auth.session()?.access_token ?? active.accessToken)
      : active.accessToken;
  }

  isCurrent(key: string, revision: number): boolean {
    return !this.destroyed && this.contextKey() === key && this.revision === revision;
  }

  private setError(
    key: string,
    error?: unknown,
    fallback = 'Die Browsersitzung konnte nicht bestätigt werden.',
  ): void {
    this.errorState.set({
      key,
      message:
        error instanceof BrowserTestSessionBusyError ||
        error instanceof CloudNetworkUnavailableError ||
        error instanceof GoLoginApiLimitError ||
        error instanceof GoLoginProfileLimitError
          ? error.message
          : fallback,
    });
  }

  handleConfirmedEnd(error: unknown, key: string): boolean {
    if (!(error instanceof BrowserTestSessionEndedError)) return false;
    const reason = this.cloudPresenceKey === key ? this.cloudPresence?.signal.reason : undefined;
    const active = this.session();
    if (active) this.releaseFrame(active.frameUrl);
    this.state.set(null);
    this.onConfirmedEnd();
    this.errorState.set({
      key,
      message:
        reason instanceof CloudDialogDisconnectedError
          ? reason.message
          : 'Die Browsersitzung wurde beendet. Du kannst die Anmeldung erneut öffnen.',
    });
    return true;
  }

  beginAction(key: string): number {
    const revision = ++this.revision;
    this.busyState.set(key);
    this.errorState.set(null);
    return revision;
  }

  finishAction(key: string, revision: number): void {
    if (this.isCurrent(key, revision)) this.busyState.set(null);
  }

  // Beim Abschluss kann das Neuladen der Konten den Sitzungsschlüssel bereits geändert haben.
  finishCloudAction(key: string): void {
    if (this.busyState() === key) this.busyState.set(null);
  }

  cancelPendingActions(): void {
    this.revision++;
    this.busyState.set(null);
    this.progressState.set(null);
  }

  stopPresence(): void {
    this.cloudPresence?.abort();
    this.cloudPresence = null;
    this.cloudPresenceKey = null;
  }

  clearAccountPage(): void {
    this.pageTarget.set(null);
  }

  verifyCloud(key: string): void {
    this.cloudVerifiedKey.set(key);
  }

  completeCloud(): void {
    this.cloudCompletedState.set(true);
    this.cloudVerifiedKey.set(null);
  }

  cancelCloud(): void {
    this.cloudVerifiedKey.set(null);
    this.cloudCancelledState.set(true);
  }

  get newCloudAccount(): boolean {
    return this.isNewCloudAccount;
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  clearFrame(active: BrowserTestSession): void {
    this.releaseFrame(active.frameUrl);
    this.state.set({ ...active, frameUrl: null });
  }

  endSession(active: BrowserTestSession): void {
    this.releaseFrame(active.frameUrl);
    this.state.set(null);
  }

  private releaseFrame(url: string | null): void {
    if (url) URL.revokeObjectURL(url);
  }
}
