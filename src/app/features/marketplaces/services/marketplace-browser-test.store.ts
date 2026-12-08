import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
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
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
  VintedInteractionRequiredError,
  MarketplaceBrowserTestApiService,
  type BrowserTestInput,
  type VintedLoginCredentials,
  type VintedRegistrationDetails,
  type VintedRegistrationStep,
  type BrowserTestScope,
  type BrowserSessionTarget,
} from './marketplace-browser-test-api.service';

/** Nachladezeitpunkte des Browserbilds nach einer bestätigten Eingabe. */
export const frameReloadDelaysAfterInputMs = [700, 2000] as const;

interface BrowserTestSession {
  key: string;
  userId: string;
  scope: BrowserTestScope;
  accessToken: string;
  id: string;
  frameUrl: string | null;
}

@Injectable()
export class MarketplaceBrowserTestStore {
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
  private readonly syncContext = signal<string | null>(null);
  readonly synchronizationOpen = computed(
    () => this.syncContext() !== null && this.syncContext() === this.contextKey(),
  );
  private readonly state = signal<BrowserTestSession | null>(null);
  private readonly busyState = signal<string | null>(null);
  private readonly errorState = signal<{ key: string; message: string } | null>(null);
  private readonly availableState = signal(false);
  private readonly outdatedState = signal(false);
  private readonly availabilityCheckedState = signal(false);
  private readonly readOnlyState = signal(true);
  private readonly dragSupportedState = signal(false);
  private revision = 0;
  private destroyed = false;
  private cloudPresence: AbortController | null = null;
  private cloudPresenceKey: string | null = null;
  private readonly loginKey = signal<string | null>(null);
  private readonly loginNeedsClose = signal<string | null>(null);
  private readonly loginPagePendingKey = signal<string | null>(null);
  private readonly verificationKey = signal<string | null>(null);
  private readonly interactionRequiredKey = signal<string | null>(null);
  private readonly manualLoginKey = signal<string | null>(null);
  private readonly pageTarget = signal<{ key: string; target: BrowserSessionTarget } | null>(null);
  private readonly registrationKey = signal<string | null>(null);
  private loginDeadline = 0;
  private readonly progressState = signal<{ key: string; message: string } | null>(null);
  private readonly registrationStepState = signal<{ key: string; message: string } | null>(null);
  /** Ergebnis des zuletzt gesendeten Codes oder der Handynummer nach einer Registrierung. */
  readonly registrationStepStatus = computed(() => {
    const state = this.registrationStepState();
    return state?.key === this.contextKey() && !this.error() ? state.message : null;
  });
  readonly progress = computed(() => {
    const state = this.progressState();
    return state?.key === this.contextKey() &&
      !this.error() &&
      (this.busy() || this.awaitingLogin())
      ? state.message
      : null;
  });
  readonly awaitingLogin = computed(
    () => this.session() !== null && this.loginKey() === this.contextKey(),
  );
  readonly awaitingVerification = computed(
    () => this.awaitingLogin() && this.verificationKey() === this.contextKey(),
  );
  readonly interactionRequired = computed(
    () => this.session() !== null && this.interactionRequiredKey() === this.contextKey(),
  );
  readonly manualLogin = computed(
    () => this.session() !== null && this.manualLoginKey() === this.contextKey(),
  );
  /** Die Browseransicht zeigt Vinteds Registrierung nach dem automatischen Ausfüllen. */
  readonly registration = computed(
    () => this.interactionRequired() && this.registrationKey() === this.contextKey(),
  );
  readonly accountPage = computed(() => {
    const page = this.pageTarget();
    return page && page.key === this.contextKey() && this.session() ? page.target : null;
  });

  private readonly contextKey = computed(() => {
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
  readonly canLogin = computed(
    () =>
      !this.readOnly() &&
      !this.manualLogin() &&
      !this.awaitingLogin() &&
      !this.interactionRequired() &&
      this.loginNeedsClose() !== this.contextKey() &&
      (this.canStart() || this.canAct()),
  );

  constructor() {
    effect(() => {
      const key = this.contextKey();
      const active = this.state();
      if (this.cloudPresenceKey && this.cloudPresenceKey !== key) {
        this.cloudPresence?.abort();
        this.cloudPresence = null;
        this.cloudPresenceKey = null;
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
    this.cloudPresence?.abort();
    this.cloudPresence = null;
    this.cloudPresenceKey = null;
    this.revision++;
    this.cloudVerifiedKey.set(null);
    this.cloudCompletedState.set(false);
    this.cloudCancelledState.set(false);
    this.cloudSetupId.set(setupId);
  }

  async completeCloud(): Promise<void> {
    const active = this.session();
    if (!active || !this.cloudVerified() || this.busy()) return;
    const revision = ++this.revision;
    this.busyState.set(active.key);
    this.errorState.set(null);
    try {
      await this.finishCloudSetup(active, revision, this.currentToken());
    } catch {
      if (this.isCurrent(active.key, revision))
        this.errorState.set({
          key: active.key,
          message: this.isNewCloudAccount
            ? 'Die Cloud-Einrichtung ist noch ausstehend. Versuche den Abschluss erneut.'
            : 'Der Cloud-Wechsel ist noch ausstehend. Beende laufende lokale Aktionen und versuche den Abschluss erneut.',
        });
    } finally {
      if (this.busyState() === active.key) this.busyState.set(null);
    }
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
      if (this.isCurrent(key, revision)) this.busyState.set(null);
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
      const failure = new Error(
        'Die Verbindung zur Cloud-Einrichtung wurde unterbrochen. Öffne die Einrichtung erneut.',
      );
      readyReject(failure);
      sessionReject(failure);
      if (!presence.signal.aborted && this.isCurrent(key, revision))
        this.errorState.set({ key, message: failure.message });
      presence.abort();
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

  async finishAccountPage(): Promise<boolean> {
    const key = this.contextKey();
    if (!this.accountPage()) return false;
    await this.close();
    if (this.session() || key !== this.contextKey()) return false;
    this.pageTarget.set(null);
    void this.accounts.syncSelectedConnection();
    return true;
  }

  async refresh(): Promise<void> {
    const active = this.session();
    if (!active || this.busy()) return;
    const revision = ++this.revision;
    this.busyState.set(active.key);
    this.errorState.set(null);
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
      if (this.isCurrent(active.key, revision)) this.busyState.set(null);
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
    const revision = ++this.revision;
    this.busyState.set(active.key);
    this.errorState.set(null);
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
      if (this.isCurrent(active.key, revision)) this.busyState.set(null);
    }
  }

  async login(credentials: VintedLoginCredentials): Promise<void> {
    const key = this.contextKey();
    if (
      !key ||
      this.readOnly() ||
      this.busy() ||
      !credentials.username.trim() ||
      !credentials.password
    )
      return;
    if (!this.canLogin()) return;
    this.progressState.set({ key, message: 'Deine Kontoverbindung wird vorbereitet …' });
    if (!this.session()) await this.start(false);
    const active = this.session();
    if (!active || active.key !== key || this.busy()) return;
    const revision = ++this.revision;
    this.busyState.set(key);
    this.errorState.set(null);
    this.loginKey.set(key);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.registrationKey.set(null);
    this.progressState.set({ key, message: 'Die Anmeldung bei Vinted läuft im Hintergrund …' });
    let confirmedByWorker = false;
    try {
      const result = await this.api.login(
        active.scope,
        active.id,
        credentials,
        this.currentToken(),
      );
      if (!this.isCurrent(key, revision)) return;
      if (result === 'already_authenticated') {
        confirmedByWorker = true;
        await this.completeConfirmedAccount(active, revision, this.currentToken());
        return;
      }
      if (result === 'verification_required') {
        this.loginDeadline = Date.now() + 120_000;
        this.verificationKey.set(key);
        this.progressState.set(null);
        return;
      }
      if (result === 'interaction_required') {
        await this.pauseForInteraction(active, revision);
        return;
      }
      if (result === 'form_unavailable') {
        this.loginKey.set(null);
        await this.loadFrame(key, revision, active.scope, active.id, this.currentToken()).catch(
          () => undefined,
        );
        this.errorState.set({
          key,
          message:
            'Das Vinted-Anmeldeformular konnte nicht automatisch bedient werden. Möglicherweise verlangt Vinted eine zusätzliche Prüfung. In der Browser-Ansicht unten kannst Du die Prüfung direkt bedienen.',
        });
        return;
      }
      this.loginDeadline = Date.now() + 60_000;
      this.progressState.set({
        key,
        message: active.frameUrl
          ? 'Die Anmeldung wurde gesendet. Klicke nach der Vinted-Bestätigung auf „Anmeldung prüfen & verbinden“.'
          : 'Anmeldung wird geprüft. Dein Konto wird nach bestätigter Anmeldung automatisch verbunden …',
      });
    } catch (error) {
      if (this.isCurrent(key, revision)) this.loginKey.set(null);
      if (this.isCurrent(key, revision) && !this.handleConfirmedEnd(error, key)) {
        this.loginNeedsClose.set(key);
        this.errorState.set({
          key,
          message: confirmedByWorker
            ? 'Dein Vinted-Konto wurde bestätigt, aber die Browsersitzung konnte nicht sicher beendet werden. Beende den Versuch.'
            : 'Die Anmeldung ist nicht bestätigt. Deine Eingaben werden nicht automatisch erneut gesendet. Beende den Versuch, bevor Du Dich erneut anmeldest.',
        });
      }
    } finally {
      if (this.isCurrent(key, revision)) this.busyState.set(null);
    }
  }

  /**
   * Füllt Vinteds Registrierung im Cloud-Profil dieses Kontos aus. Danach bleibt die
   * Browseransicht offen: Bestätigungen von Vinted erledigt die Person dort selbst, und
   * Flipbase verbindet das Konto, sobald Vinted es angemeldet zeigt.
   */
  async register(registration: VintedRegistrationDetails): Promise<void> {
    const key = this.contextKey();
    if (
      !key ||
      this.readOnly() ||
      this.busy() ||
      registration.termsAccepted !== true ||
      !registration.username.trim() ||
      !registration.email.trim() ||
      !registration.password
    )
      return;
    if (!this.canLogin()) return;
    this.progressState.set({ key, message: 'Deine Kontoverbindung wird vorbereitet …' });
    if (!this.session()) await this.start(false);
    const active = this.session();
    if (!active || active.key !== key || this.busy()) return;
    const revision = ++this.revision;
    this.busyState.set(key);
    this.errorState.set(null);
    this.loginKey.set(key);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.registrationKey.set(key);
    this.progressState.set({ key, message: 'Die Registrierung bei Vinted wird ausgefüllt …' });
    let confirmedByWorker = false;
    try {
      const result = await this.api.register(
        active.scope,
        active.id,
        registration,
        this.currentToken(),
      );
      if (!this.isCurrent(key, revision)) return;
      if (result === 'already_authenticated') {
        confirmedByWorker = true;
        this.registrationKey.set(null);
        await this.completeConfirmedAccount(active, revision, this.currentToken());
        return;
      }
      if (result === 'submitted' || result === 'interaction_required') {
        await this.pauseForInteraction(active, revision);
        return;
      }
      this.loginKey.set(null);
      this.registrationKey.set(null);
      await this.loadFrame(key, revision, active.scope, active.id, this.currentToken()).catch(
        () => undefined,
      );
      // Ohne Absenden ist bei Vinted nichts entstanden; ein neuer Versuch bleibt im selben Fenster.
      if (result !== 'form_unavailable') this.loginNeedsClose.set(key);
      this.errorState.set({
        key,
        message:
          result === 'form_unavailable'
            ? 'Das Vinted-Registrierungsformular konnte nicht automatisch ausgefüllt werden. Es wurde nichts an Vinted gesendet. Gib Dein Passwort erneut ein und versuche es noch einmal.'
            : 'Die Registrierung wurde abgeschickt, aber nicht bestätigt. Prüfe das Ergebnis in der Browseransicht. Deine Angaben werden nicht automatisch erneut gesendet.',
      });
    } catch (error) {
      if (this.isCurrent(key, revision)) {
        this.loginKey.set(null);
        this.registrationKey.set(null);
      }
      if (this.isCurrent(key, revision) && !this.handleConfirmedEnd(error, key)) {
        this.loginNeedsClose.set(key);
        this.errorState.set({
          key,
          message: confirmedByWorker
            ? 'Dein Vinted-Konto wurde bestätigt, aber die Browsersitzung konnte nicht sicher beendet werden. Beende den Versuch.'
            : 'Die Registrierung ist nicht bestätigt. Deine Angaben werden nicht automatisch erneut gesendet. Beende den Versuch, bevor Du es erneut versuchst.',
        });
      }
    } finally {
      if (this.isCurrent(key, revision)) this.busyState.set(null);
    }
  }

  async checkLogin(): Promise<void> {
    if (!this.manualLogin() && this.interactionRequired() && !this.busy() && !this.error()) {
      await this.confirmAccount(true);
      return;
    }
    if (this.manualLogin() || !this.awaitingLogin() || this.busy() || this.error()) return;
    if (Date.now() >= this.loginDeadline) {
      const key = this.contextKey();
      this.loginKey.set(null);
      this.loginNeedsClose.set(key);
      if (key)
        this.errorState.set({
          key,
          message:
            this.verificationKey() === key
              ? 'Der Bestätigungscode wurde nicht rechtzeitig eingegeben. Beende den Versuch und starte die Anmeldung erneut.'
              : this.loginPagePendingKey() === key
                ? 'Vinted zeigt nach einer Minute weiterhin das Anmeldeformular. Die Anmeldung wurde dort nicht bestätigt. Dein Konto wurde nicht verbunden. Beende den Versuch, bevor Du Dich erneut anmeldest.'
                : 'Die Anmeldung wurde innerhalb einer Minute nicht bestätigt. Vinted kann eine zusätzliche Bestätigung verlangen; auch der Kontodatenabruf kann fehlgeschlagen sein. Dein Konto wurde nicht als verbunden markiert. Beende den Versuch und melde Dich später erneut an.',
        });
      return;
    }
    if (this.awaitingVerification()) return;
    await this.confirmAccount(true);
  }

  /**
   * Trägt einen Code oder die Telefonnummer, die Vinted nach einer Registrierung verlangt,
   * in das aktuelle Vinted-Feld ein. Unklare Ergebnisse werden nie automatisch wiederholt.
   */
  async submitRegistrationStep(step: VintedRegistrationStep, value: string): Promise<boolean> {
    const active = this.session();
    const valid = step === 'code' ? /^[0-9]{4,8}$/.test(value) : /^[0-9]{5,15}$/.test(value);
    if (!active || this.readOnly() || this.busy() || this.cloudVerified() || !valid) return false;
    const revision = ++this.revision;
    this.busyState.set(active.key);
    this.errorState.set(null);
    this.registrationStepState.set(null);
    try {
      const token = this.currentToken();
      const result = await this.api.registrationStep(active.scope, active.id, step, value, token);
      if (!this.isCurrent(active.key, revision)) return false;
      await this.loadFrame(active.key, revision, active.scope, active.id, token).catch(
        () => undefined,
      );
      this.reloadFrameAfterInput(active, revision, token);
      if (result === 'submitted' || result === 'filled' || result === 'interaction_required') {
        this.registrationStepState.set({
          key: active.key,
          message:
            result === 'filled'
              ? 'Die Telefonnummer ist eingetragen. Bestätige sie im Browserbild.'
              : result === 'interaction_required'
                ? 'Vinted braucht Deine Bestätigung im Browserbild.'
                : step === 'code'
                  ? 'Der Code wurde an Vinted gesendet.'
                  : 'Die Telefonnummer wurde an Vinted gesendet.',
        });
        return true;
      }
      this.errorState.set({
        key: active.key,
        message:
          result === 'form_unavailable'
            ? step === 'code'
              ? 'Vinted zeigt gerade kein Codefeld. Es wurde nichts gesendet.'
              : 'Vinted zeigt gerade kein Feld für die Telefonnummer. Es wurde nichts gesendet.'
            : 'Ob Vinted die Eingabe angenommen hat, ist unklar. Prüfe das Browserbild, bevor Du es erneut versuchst.',
      });
      return false;
    } catch (error) {
      if (this.isCurrent(active.key, revision) && !this.handleConfirmedEnd(error, active.key))
        this.errorState.set({
          key: active.key,
          message:
            'Die Eingabe ist nicht sicher bestätigt. Prüfe zuerst das Browserbild, bevor Du es erneut versuchst.',
        });
      return false;
    } finally {
      if (this.isCurrent(active.key, revision)) this.busyState.set(null);
    }
  }

  async verifyCode(code: string): Promise<void> {
    const active = this.session();
    if (
      !active ||
      this.manualLogin() ||
      !this.awaitingVerification() ||
      this.busy() ||
      !/^[0-9]{4,8}$/.test(code)
    )
      return;
    if (Date.now() >= this.loginDeadline) {
      await this.checkLogin();
      return;
    }
    const revision = ++this.revision;
    this.busyState.set(active.key);
    this.errorState.set(null);
    try {
      const result = await this.api.verify(active.scope, active.id, code, this.currentToken());
      if (!this.isCurrent(active.key, revision)) return;
      if (result === 'interaction_required') {
        await this.pauseForInteraction(active, revision);
        return;
      }
      if (result === 'form_unavailable') {
        this.errorState.set({
          key: active.key,
          message:
            'Das Vinted-Codeformular konnte nicht sicher bedient werden. Dein Code wurde nicht gesendet. Prüfe die offene Anmeldung oder beende sie und starte neu.',
        });
        return;
      }
      if (result === 'submission_unconfirmed') {
        this.loginKey.set(null);
        this.loginNeedsClose.set(active.key);
        this.errorState.set({
          key: active.key,
          message:
            'Ob Vinted den Code angenommen hat, ist unklar. Beende den Versuch und starte ihn bei Bedarf neu.',
        });
        return;
      }
      this.verificationKey.set(null);
      this.loginDeadline = Date.now() + 60_000;
      this.progressState.set({
        key: active.key,
        message: active.frameUrl
          ? 'Code gesendet. Klicke nach der Vinted-Bestätigung auf „Anmeldung prüfen & verbinden“.'
          : 'Code gesendet. Die Anmeldung wird geprüft …',
      });
    } catch (error) {
      if (this.isCurrent(active.key, revision) && !this.handleConfirmedEnd(error, active.key)) {
        this.loginKey.set(null);
        this.loginNeedsClose.set(active.key);
        this.errorState.set({
          key: active.key,
          message:
            'Der Code konnte nicht sicher gesendet werden. Beende den Versuch und melde Dich erneut an.',
        });
      }
    } finally {
      if (this.isCurrent(active.key, revision)) this.busyState.set(null);
    }
  }

  async confirmAccount(allowPending = false): Promise<void> {
    const active = this.session();
    if (!active || this.busy() || this.readOnly() || (allowPending && this.manualLogin())) return;
    const revision = ++this.revision;
    this.busyState.set(active.key);
    this.errorState.set(null);
    try {
      const token = this.currentToken();
      const identity = allowPending
        ? await this.api.identify(active.scope, active.id, token, true)
        : await this.api.identify(active.scope, active.id, token);
      if (!this.isCurrent(active.key, revision)) return;
      if (!identity) {
        this.loginPagePendingKey.set(null);
        return;
      }
      await this.completeConfirmedAccount(active, revision, token);
    } catch (error) {
      if (this.isCurrent(active.key, revision) && error instanceof VintedInteractionRequiredError) {
        if (allowPending && this.interactionRequired()) return;
        await this.pauseForInteraction(active, revision);
        return;
      }
      if (this.isCurrent(active.key, revision) && error instanceof VintedLoginPendingError) {
        if (this.manualLogin()) {
          this.errorState.set({
            key: active.key,
            message:
              'Die Anmeldung ist noch nicht abgeschlossen. Melde Dich direkt in der Browseransicht an und prüfe das Konto anschließend erneut.',
          });
          return;
        }
        if (allowPending) {
          this.loginPagePendingKey.set(active.key);
          this.progressState.set({
            key: active.key,
            message:
              'Vinted zeigt noch das Anmeldeformular. Falls eine SMS-Bestätigung erscheint, kannst Du den Code gleich hier eingeben. Du kannst den Versuch jederzeit beenden.',
          });
          return;
        }
        this.loginKey.set(null);
        this.loginNeedsClose.set(active.key);
        this.errorState.set({ key: active.key, message: error.message });
        return;
      }
      if (
        this.isCurrent(active.key, revision) &&
        error instanceof VintedVerificationRequiredError
      ) {
        if (this.manualLogin()) {
          this.errorState.set({
            key: active.key,
            message:
              'Vinted benötigt noch Deinen Bestätigungscode. Gib ihn direkt in der Browseransicht ein und prüfe das Konto anschließend erneut.',
          });
          return;
        }
        if (this.verificationKey() !== active.key) this.loginDeadline = Date.now() + 120_000;
        this.interactionRequiredKey.set(null);
        this.loginKey.set(active.key);
        this.verificationKey.set(active.key);
        this.progressState.set(null);
        this.releaseFrame(active.frameUrl);
        this.state.set({ ...active, frameUrl: null });
        return;
      }
      if (this.isCurrent(active.key, revision)) this.loginKey.set(null);
      if (this.isCurrent(active.key, revision) && error instanceof VintedLoginRejectedError) {
        this.loginKey.set(null);
        this.errorState.set({ key: active.key, message: error.message });
        return;
      }
      if (this.isCurrent(active.key, revision) && !this.handleConfirmedEnd(error, active.key)) {
        this.loginNeedsClose.set(active.key);
        this.errorState.set({
          key: active.key,
          message:
            'Die Vinted-Anmeldung konnte nicht sicher bestätigt oder beendet werden. Beende den Versuch und melde Dich anschließend erneut an.',
        });
      }
    } finally {
      if (this.isCurrent(active.key, revision)) this.busyState.set(null);
    }
  }

  async close(): Promise<void> {
    this.cloudPresence?.abort();
    this.cloudPresence = null;
    this.cloudPresenceKey = null;
    const active = this.session();
    if (!active) {
      this.revision++;
      this.busyState.set(null);
      this.progressState.set(null);
      return;
    }
    const revision = ++this.revision;
    this.loginKey.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.progressState.set(null);
    this.busyState.set(active.key);
    this.errorState.set(null);
    try {
      await this.api.close(active.scope, active.id, this.currentToken());
      if (this.isCurrent(active.key, revision)) {
        this.releaseFrame(active.frameUrl);
        this.state.set(null);
        if (active.scope.cloudSetupId) {
          this.cloudVerifiedKey.set(null);
          this.cloudCancelledState.set(true);
          await this.accounts.reloadConnections(active.scope.connectionId);
        }
        this.loginNeedsClose.set(null);
      }
    } catch {
      if (this.isCurrent(active.key, revision)) {
        this.loginNeedsClose.set(active.key);
        this.errorState.set({
          key: active.key,
          message: this.accountPage()
            ? 'Die Kontositzung konnte nicht geschlossen werden. Versuche es erneut.'
            : 'Das Beenden der Anmeldung ist nicht bestätigt. Versuche das Beenden erneut.',
        });
      }
    } finally {
      if (this.isCurrent(active.key, revision)) this.busyState.set(null);
    }
  }

  /**
   * Der Cloud-Browser zeichnet die Seite nach einer Eingabe oft erst kurz danach neu.
   * Deshalb wird das Bild zweimal nachgeladen, solange keine neuere Aktion begonnen hat.
   */
  private reloadFrameAfterInput(active: BrowserTestSession, revision: number, token: string): void {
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

  private async loadFrame(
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

  private async completeConfirmedAccount(
    active: BrowserTestSession,
    revision: number,
    token: string,
  ): Promise<void> {
    if (active.scope.cloudSetupId) {
      this.cloudVerifiedKey.set(active.key);
      this.loginKey.set(null);
      this.verificationKey.set(null);
      this.interactionRequiredKey.set(null);
      this.progressState.set(null);
      if (this.isNewCloudAccount) {
        try {
          await this.finishCloudSetup(active, revision, token);
        } catch {
          if (this.isCurrent(active.key, revision))
            this.errorState.set({
              key: active.key,
              message: 'Die Cloud-Einrichtung ist noch ausstehend. Versuche den Abschluss erneut.',
            });
        }
      }
      return;
    }
    await this.api.close(active.scope, active.id, token);
    if (!this.isCurrent(active.key, revision)) return;
    this.releaseFrame(active.frameUrl);
    this.state.set(null);
    this.loginKey.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.progressState.set(null);
    try {
      await this.accounts.reloadConnections(active.scope.connectionId);
      await this.synchronizeConfirmedAccount(active);
    } catch {
      this.errorState.set({
        key: active.key,
        message:
          'Dein Vinted-Konto wurde bestätigt. Lade die Kontoliste erneut, um den Status zu sehen.',
      });
    }
  }

  private async finishCloudSetup(
    active: BrowserTestSession,
    revision: number,
    token: string,
  ): Promise<void> {
    await this.api.completeCloud(active.scope, token);
    if (!this.isCurrent(active.key, revision)) return;
    this.cloudCompletedState.set(true);
    this.cloudVerifiedKey.set(null);
    this.releaseFrame(active.frameUrl);
    this.state.set(null);
    await this.accounts.reloadConnections(active.scope.connectionId);
    await this.synchronizeConfirmedAccount(active);
  }

  closeSynchronization(): void {
    this.syncContext.set(null);
  }

  private async synchronizeConfirmedAccount(active: BrowserTestSession): Promise<void> {
    const account = this.accounts.selectedConnection();
    const key = this.contextKey();
    if (
      !key ||
      this.destroyed ||
      this.readOnly() ||
      this.accounts.busy() ||
      this.auth.currentUser()?.id !== active.userId ||
      this.workspace.currentWorkspace()?.id !== active.scope.workspaceId ||
      account?.workspaceId !== active.scope.workspaceId ||
      account.connectionId !== active.scope.connectionId ||
      account.executionMode !== 'cloud' ||
      account.status !== 'connected'
    )
      return;
    // Erst nach bestätigtem Browserstopp; der vorhandene Abruf prüft erneut Konto und Rechte.
    this.syncContext.set(key);
    await this.accounts.syncSelectedConnection();
  }

  private currentToken(): string {
    const token = this.auth.session()?.access_token;
    if (!token) throw new Error('Anmeldung fehlt');
    return token;
  }

  private async pauseForInteraction(active: BrowserTestSession, revision: number): Promise<void> {
    this.loginKey.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.progressState.set(null);
    this.interactionRequiredKey.set(active.key);
    try {
      await this.loadFrame(active.key, revision, active.scope, active.id, this.currentToken());
    } catch (error) {
      if (this.isCurrent(active.key, revision) && !this.handleConfirmedEnd(error, active.key))
        this.errorState.set({
          key: active.key,
          message:
            'Das Browserbild konnte nicht geladen werden. Klicke auf „Bild laden“, um die Prüfung zu öffnen.',
        });
    }
  }

  private cleanupToken(active: BrowserTestSession): string {
    return this.auth.currentUser()?.id === active.userId
      ? (this.auth.session()?.access_token ?? active.accessToken)
      : active.accessToken;
  }

  private isCurrent(key: string, revision: number): boolean {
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

  private handleConfirmedEnd(error: unknown, key: string): boolean {
    if (!(error instanceof BrowserTestSessionEndedError)) return false;
    const active = this.session();
    if (active) this.releaseFrame(active.frameUrl);
    this.state.set(null);
    this.loginNeedsClose.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.errorState.set({
      key,
      message: 'Die Browsersitzung wurde beendet. Du kannst die Anmeldung erneut öffnen.',
    });
    return true;
  }

  private releaseFrame(url: string | null): void {
    if (url) URL.revokeObjectURL(url);
  }
}
