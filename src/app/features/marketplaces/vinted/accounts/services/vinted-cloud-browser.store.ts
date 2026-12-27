import { Injectable, computed, inject, signal } from '@angular/core';
import { AppErrorReportService } from '../../../../../core/services/app-error-report.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { MarketplaceAccountStore } from './marketplace-account.store';
import {
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
  VintedInteractionRequiredError,
  CloudSetupPresenceRequiredError,
  VintedCloudBrowserApiService,
  type CloudBrowserInput,
  type VintedLoginCredentials,
  type VintedRegistrationDetails,
  type VintedRegistrationStep,
} from './vinted-cloud-browser-api.service';
import { MarketplaceBrowserSession, type CloudBrowserSession } from './marketplace-browser-session';
export { frameReloadDelaysAfterInputMs } from './marketplace-browser-session';

@Injectable()
export class VintedCloudBrowserStore {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly auth = inject(AuthService);
  private readonly errorReports = inject(AppErrorReportService);
  private readonly workspace = inject(WorkspaceService);
  private readonly api = inject(VintedCloudBrowserApiService);
  private readonly browser: MarketplaceBrowserSession = new MarketplaceBrowserSession(
    () => {
      this.loginNeedsClose.set(null);
      this.loginPagePendingKey.set(null);
      this.verificationKey.set(null);
      this.interactionRequiredKey.set(null);
      this.interactionPollPausedKey.set(null);
      this.smsSessionDeadline = null;
    },
    (): number | null => {
      const active = this.session();
      const sms = this.smsSessionDeadline;
      return this.awaitingLogin() && active?.key === sms?.key && active?.id === sms?.sessionId
        ? (sms?.expiresAt ?? null)
        : null;
    },
  );

  readonly cloudCancelled = this.browser.cloudCancelled;
  readonly cloudVerified = this.browser.cloudVerified;
  readonly cloudCompleted = this.browser.cloudCompleted;
  readonly cloudSetup = this.browser.cloudSetup;
  readonly manualLogin = this.browser.manualLogin;
  readonly accountPage = this.browser.accountPage;
  readonly connection = this.browser.connection;
  readonly session = this.browser.session;
  readonly available = this.browser.available;
  readonly outdated = this.browser.outdated;
  readonly availabilityChecked = this.browser.availabilityChecked;
  readonly readOnly = this.browser.readOnly;
  readonly dragSupported = this.browser.dragSupported;
  readonly busy = this.browser.busy;
  readonly presenceLost = this.browser.presenceLost;
  readonly error = this.browser.error;
  readonly canStart = this.browser.canStart;
  readonly canAct = this.browser.canAct;
  readonly configureCloudSetup = this.browser.configureCloudSetup.bind(this.browser);
  readonly checkAvailability = this.browser.checkAvailability.bind(this.browser);
  readonly start = this.browser.start.bind(this.browser);
  readonly startManualLogin = this.browser.startManualLogin.bind(this.browser);
  readonly startAccountPage = this.browser.startAccountPage.bind(this.browser);
  readonly refresh = this.browser.refresh.bind(this.browser);

  async input(input: CloudBrowserInput): Promise<void> {
    this.interactionPollPausedKey.set(null);
    await this.browser.input(input);
  }

  private readonly syncContext = signal<string | null>(null);
  readonly synchronizationOpen = computed(
    () => this.syncContext() !== null && this.syncContext() === this.browser.contextKey(),
  );
  private readonly loginKey = signal<string | null>(null);
  private readonly loginNeedsClose = signal<string | null>(null);
  private readonly loginPagePendingKey = signal<string | null>(null);
  private readonly verificationKey = signal<string | null>(null);
  private readonly interactionRequiredKey = signal<string | null>(null);
  /** Pausiert Hintergrundabfragen nach unveränderter Sperr-/Prüfseite bis zur nächsten Nutzereingabe. */
  private readonly interactionPollPausedKey = signal<string | null>(null);
  private readonly registrationKey = signal<string | null>(null);
  private loginDeadline = 0;
  private smsSessionDeadline: { key: string; sessionId: string; expiresAt: number } | null = null;
  private readonly registrationStepState = signal<{ key: string; message: string } | null>(null);
  /** Ergebnis des zuletzt gesendeten Codes oder der Handynummer nach einer Registrierung. */
  readonly registrationStepStatus = computed(() => {
    const state = this.registrationStepState();
    return state?.key === this.browser.contextKey() && !this.error() ? state.message : null;
  });
  readonly progress = computed(() => {
    const state = this.browser.progressState();
    return state?.key === this.browser.contextKey() &&
      !this.error() &&
      (this.busy() || this.awaitingLogin())
      ? state.message
      : null;
  });
  readonly awaitingLogin = computed(
    () => this.session() !== null && this.loginKey() === this.browser.contextKey(),
  );
  readonly awaitingVerification = computed(
    () => this.awaitingLogin() && this.verificationKey() === this.browser.contextKey(),
  );
  readonly interactionRequired = computed(
    () => this.session() !== null && this.interactionRequiredKey() === this.browser.contextKey(),
  );
  /** Die Browseransicht zeigt Vinteds Registrierung nach dem automatischen Ausfüllen. */
  readonly registration = computed(
    () => this.interactionRequired() && this.registrationKey() === this.browser.contextKey(),
  );
  readonly canLogin = computed(
    () =>
      !this.readOnly() &&
      !this.manualLogin() &&
      !this.awaitingLogin() &&
      !this.interactionRequired() &&
      this.loginNeedsClose() !== this.browser.contextKey() &&
      (this.canStart() || this.canAct()),
  );

  async completeCloud(): Promise<void> {
    const active = this.session();
    if (!active || !this.cloudVerified() || this.busy()) return;
    const revision = this.browser.beginAction(active.key);
    try {
      await this.finishCloudSetup(active, revision, this.browser.currentToken());
    } catch {
      if (this.browser.isCurrent(active.key, revision))
        this.browser.errorState.set({
          key: active.key,
          message: this.browser.completeCloudAutomatically
            ? 'Die Cloud-Einrichtung ist noch ausstehend. Versuche den Abschluss erneut.'
            : 'Der Cloud-Wechsel ist noch ausstehend. Beende laufende lokale Aktionen und versuche den Abschluss erneut.',
        });
    } finally {
      this.browser.finishCloudAction(active.key);
    }
  }

  async finishAccountPage(): Promise<boolean> {
    const key = this.browser.contextKey();
    if (!this.accountPage()) return false;
    await this.close();
    if (this.session() || key !== this.browser.contextKey()) return false;
    this.browser.clearAccountPage();
    void this.accounts.syncSelectedConnection();
    return true;
  }

  async login(credentials: VintedLoginCredentials): Promise<void> {
    const key = this.browser.contextKey();
    if (
      !key ||
      this.readOnly() ||
      this.busy() ||
      !credentials.username.trim() ||
      !credentials.password
    )
      return;
    if (!this.canLogin()) return;
    this.browser.progressState.set({ key, message: 'Deine Kontoverbindung wird vorbereitet …' });
    if (!this.session()) await this.start(false);
    const active = this.session();
    if (!active || active.key !== key || this.busy()) return;
    const revision = this.browser.beginAction(key);
    this.loginKey.set(key);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.smsSessionDeadline = null;
    this.interactionRequiredKey.set(null);
    this.interactionPollPausedKey.set(null);
    this.registrationKey.set(null);
    this.browser.progressState.set({
      key,
      message: 'Die Anmeldung bei Vinted läuft im Hintergrund …',
    });
    let confirmedByWorker = false;
    try {
      const result = await this.api.login(
        active.scope,
        active.id,
        credentials,
        this.browser.currentToken(),
      );
      if (!this.browser.isCurrent(key, revision)) return;
      if (result === 'already_authenticated') {
        confirmedByWorker = true;
        await this.completeConfirmedAccount(active, revision, this.browser.currentToken());
        return;
      }
      if (result === 'verification_required') {
        this.markVerificationRequired(active);
        this.browser.progressState.set(null);
        return;
      }
      if (result === 'interaction_required') {
        await this.pauseForInteraction(active, revision);
        return;
      }
      if (result === 'form_unavailable') {
        this.loginKey.set(null);
        await this.browser
          .loadFrame(key, revision, active.scope, active.id, this.browser.currentToken())
          .catch(() => undefined);
        const message =
          'Das Vinted-Anmeldeformular konnte nicht automatisch bedient werden. Möglicherweise verlangt Vinted eine zusätzliche Prüfung. In der Browser-Ansicht unten kannst Du die Prüfung direkt bedienen.';
        this.browser.errorState.set({ key, message });
        this.errorReports.reportReadDiagnostic(
          'vinted_account_login_failed',
          message,
          null,
          'reason=form_unavailable',
        );
        return;
      }
      this.loginDeadline = Date.now() + 60_000;
      if (result === 'submission_unconfirmed') {
        await this.browser
          .loadFrame(key, revision, active.scope, active.id, this.browser.currentToken())
          .catch(() => undefined);
        if (!this.browser.isCurrent(key, revision)) return;
        this.browser.progressState.set({
          key,
          message:
            'Das Absenden bei Vinted wurde nicht eindeutig bestätigt. Prüfe das Browserbild unten oder schließe die Anmeldung dort ab.',
        });
        return;
      }
      this.browser.progressState.set({
        key,
        message: active.frameUrl
          ? 'Die Anmeldung wurde gesendet. Klicke nach der Vinted-Bestätigung auf „Anmeldung prüfen & verbinden“.'
          : 'Anmeldung wird geprüft. Dein Konto wird nach bestätigter Anmeldung automatisch verbunden …',
      });
    } catch (error) {
      if (!this.browser.isCurrent(key, revision)) return;
      this.loginKey.set(null);
      if (!confirmedByWorker && error instanceof VintedLoginRejectedError) {
        this.browser.errorState.set({ key, message: error.message });
        return;
      }
      if (!this.browser.handleConfirmedEnd(error, key)) {
        this.loginNeedsClose.set(key);
        const message = confirmedByWorker
          ? 'Dein Vinted-Konto wurde bestätigt, aber die Browsersitzung konnte nicht sicher beendet werden. Beende den Versuch.'
          : 'Die Anmeldung ist nicht bestätigt. Deine Eingaben werden nicht automatisch erneut gesendet. Beende den Versuch, bevor Du Dich erneut anmeldest.';
        this.browser.errorState.set({ key, message });
        this.errorReports.reportReadDiagnostic(
          'vinted_account_login_failed',
          message,
          error,
          confirmedByWorker ? 'stage=session_close' : 'stage=login_submit',
        );
      }
    } finally {
      this.browser.finishAction(key, revision);
    }
  }

  /**
   * Füllt Vinteds Registrierung im Cloud-Profil dieses Kontos aus. Danach bleibt die
   * Browseransicht offen: Bestätigungen von Vinted erledigt die Person dort selbst, und
   * Flipbase verbindet das Konto, sobald Vinted es angemeldet zeigt.
   */
  async register(registration: VintedRegistrationDetails): Promise<void> {
    const key = this.browser.contextKey();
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
    this.browser.progressState.set({ key, message: 'Deine Kontoverbindung wird vorbereitet …' });
    if (!this.session()) await this.start(false);
    const active = this.session();
    if (!active || active.key !== key || this.busy()) return;
    const revision = this.browser.beginAction(key);
    this.loginKey.set(key);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.registrationKey.set(key);
    this.browser.progressState.set({
      key,
      message: 'Die Registrierung bei Vinted wird ausgefüllt …',
    });
    let confirmedByWorker = false;
    try {
      const result = await this.api.register(
        active.scope,
        active.id,
        registration,
        this.browser.currentToken(),
      );
      if (!this.browser.isCurrent(key, revision)) return;
      if (result === 'already_authenticated') {
        confirmedByWorker = true;
        this.registrationKey.set(null);
        await this.completeConfirmedAccount(active, revision, this.browser.currentToken());
        return;
      }
      if (result === 'submitted' || result === 'interaction_required') {
        await this.pauseForInteraction(active, revision);
        return;
      }
      this.loginKey.set(null);
      this.registrationKey.set(null);
      await this.browser
        .loadFrame(key, revision, active.scope, active.id, this.browser.currentToken())
        .catch(() => undefined);
      // Ohne Absenden ist bei Vinted nichts entstanden; ein neuer Versuch bleibt im selben Fenster.
      if (result !== 'form_unavailable') this.loginNeedsClose.set(key);
      this.browser.errorState.set({
        key,
        message:
          result === 'form_unavailable'
            ? 'Das Vinted-Registrierungsformular konnte nicht automatisch ausgefüllt werden. Es wurde nichts an Vinted gesendet. Gib Dein Passwort erneut ein und versuche es noch einmal.'
            : 'Die Registrierung wurde abgeschickt, aber nicht bestätigt. Prüfe das Ergebnis in der Browseransicht. Deine Angaben werden nicht automatisch erneut gesendet.',
      });
    } catch (error) {
      if (this.browser.isCurrent(key, revision)) {
        this.loginKey.set(null);
        this.registrationKey.set(null);
      }
      if (this.browser.isCurrent(key, revision) && !this.browser.handleConfirmedEnd(error, key)) {
        this.loginNeedsClose.set(key);
        this.browser.errorState.set({
          key,
          message: confirmedByWorker
            ? 'Dein Vinted-Konto wurde bestätigt, aber die Browsersitzung konnte nicht sicher beendet werden. Beende den Versuch.'
            : 'Die Registrierung ist nicht bestätigt. Deine Angaben werden nicht automatisch erneut gesendet. Beende den Versuch, bevor Du es erneut versuchst.',
        });
      }
    } finally {
      this.browser.finishAction(key, revision);
    }
  }

  async checkLogin(): Promise<void> {
    if (!this.manualLogin() && this.interactionRequired() && !this.busy() && !this.error()) {
      if (!this.registration() && this.interactionPollPausedKey() === this.browser.contextKey())
        return;
      await this.confirmAccount(true);
      return;
    }
    if (this.manualLogin() || !this.awaitingLogin() || this.busy() || this.error()) return;
    if (Date.now() >= this.loginDeadline) {
      const key = this.browser.contextKey();
      this.loginKey.set(null);
      this.loginNeedsClose.set(key);
      if (key)
        this.browser.errorState.set({
          key,
          message:
            this.verificationKey() === key
              ? 'Der Bestätigungscode wurde nicht rechtzeitig eingegeben. Beende den Versuch und starte die Anmeldung erneut.'
              : this.loginPagePendingKey() === key
                ? 'Vinted zeigt weiterhin das Anmeldeformular. Dein Konto wurde nicht verbunden. Beende den Versuch und prüfe bei der nächsten Anmeldung Deinen Mitgliedsnamen oder Deine E-Mail-Adresse und Dein Passwort.'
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
    if (
      !active ||
      this.readOnly() ||
      this.busy() ||
      this.cloudVerified() ||
      this.presenceLost() ||
      !valid
    )
      return false;
    const revision = this.browser.beginAction(active.key);
    this.registrationStepState.set(null);
    try {
      const token = this.browser.currentToken();
      const result = await this.api.registrationStep(active.scope, active.id, step, value, token);
      if (!this.browser.isCurrent(active.key, revision)) return false;
      await this.browser
        .loadFrame(active.key, revision, active.scope, active.id, token)
        .catch(() => undefined);
      this.browser.reloadFrameAfterInput(active, revision, token);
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
      this.browser.errorState.set({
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
      if (
        this.browser.isCurrent(active.key, revision) &&
        !this.browser.handleConfirmedEnd(error, active.key)
      )
        this.browser.errorState.set({
          key: active.key,
          message:
            'Die Eingabe ist nicht sicher bestätigt. Prüfe zuerst das Browserbild, bevor Du es erneut versuchst.',
        });
      return false;
    } finally {
      this.browser.finishAction(active.key, revision);
    }
  }

  async verifyCode(code: string): Promise<void> {
    const active = this.session();
    if (
      !active ||
      this.manualLogin() ||
      !this.awaitingVerification() ||
      this.presenceLost() ||
      this.busy() ||
      !/^[0-9]{4,8}$/.test(code)
    )
      return;
    if (Date.now() >= this.loginDeadline) {
      await this.checkLogin();
      return;
    }
    const revision = this.browser.beginAction(active.key);
    try {
      const result = await this.api.verify(
        active.scope,
        active.id,
        code,
        this.browser.currentToken(),
      );
      if (!this.browser.isCurrent(active.key, revision)) return;
      if (result === 'interaction_required') {
        await this.pauseForInteraction(active, revision);
        return;
      }
      if (result === 'form_unavailable') {
        this.browser.errorState.set({
          key: active.key,
          message:
            'Das Vinted-Codeformular konnte nicht sicher bedient werden. Dein Code wurde nicht gesendet. Prüfe die offene Anmeldung oder beende sie und starte neu.',
        });
        return;
      }
      if (result === 'submission_unconfirmed' && !active.scope.cloudSetupId) {
        this.loginKey.set(null);
        this.loginNeedsClose.set(active.key);
        this.browser.errorState.set({
          key: active.key,
          message:
            'Ob Vinted den Code angenommen hat, ist unklar. Beende den Versuch und starte ihn bei Bedarf neu.',
        });
        return;
      }
      this.verificationKey.set(null);
      this.loginDeadline = Date.now() + 60_000;
      this.browser.progressState.set({
        key: active.key,
        message:
          result === 'submission_unconfirmed'
            ? 'Ob Vinted den Code angenommen hat, wird geprüft. Der Code wird nicht erneut gesendet …'
            : active.frameUrl
              ? 'Code gesendet. Klicke nach der Vinted-Bestätigung auf „Anmeldung prüfen & verbinden“.'
              : 'Code gesendet. Die Anmeldung wird geprüft …',
      });
    } catch (error) {
      if (this.handleMissingCloudPresence(error, active, revision)) return;
      if (
        this.browser.isCurrent(active.key, revision) &&
        !this.browser.handleConfirmedEnd(error, active.key)
      ) {
        this.loginKey.set(null);
        this.loginNeedsClose.set(active.key);
        this.browser.errorState.set({
          key: active.key,
          message:
            'Der Code konnte nicht sicher gesendet werden. Beende den Versuch und melde Dich erneut an.',
        });
      }
    } finally {
      this.browser.finishAction(active.key, revision);
    }
  }

  async confirmAccount(allowPending = false): Promise<void> {
    const active = this.session();
    if (
      !active ||
      this.busy() ||
      this.readOnly() ||
      this.presenceLost() ||
      (allowPending && this.manualLogin())
    )
      return;
    const revision = this.browser.beginAction(active.key);
    try {
      const token = this.browser.currentToken();
      const identity = allowPending
        ? await this.api.identify(active.scope, active.id, token, true)
        : await this.api.identify(active.scope, active.id, token);
      if (!this.browser.isCurrent(active.key, revision)) return;
      if (!identity) {
        this.loginPagePendingKey.set(null);
        return;
      }
      await this.completeConfirmedAccount(active, revision, token);
    } catch (error) {
      if (this.handleMissingCloudPresence(error, active, revision)) return;
      if (
        this.browser.isCurrent(active.key, revision) &&
        error instanceof VintedInteractionRequiredError
      ) {
        if (allowPending && this.interactionRequired()) {
          if (!this.registration()) this.interactionPollPausedKey.set(active.key);
          return;
        }
        await this.pauseForInteraction(active, revision);
        return;
      }
      if (
        this.browser.isCurrent(active.key, revision) &&
        error instanceof VintedLoginPendingError
      ) {
        if (this.manualLogin()) {
          this.browser.errorState.set({
            key: active.key,
            message:
              'Die Anmeldung ist noch nicht abgeschlossen. Melde Dich direkt in der Browseransicht an und prüfe das Konto anschließend erneut.',
          });
          return;
        }
        if (allowPending) {
          this.loginPagePendingKey.set(active.key);
          this.browser.progressState.set({
            key: active.key,
            message:
              'Vinted zeigt noch das Anmeldeformular. Falls eine SMS-Bestätigung erscheint, kannst Du den Code gleich hier eingeben. Du kannst den Versuch jederzeit beenden.',
          });
          return;
        }
        this.loginKey.set(null);
        this.loginNeedsClose.set(active.key);
        this.browser.errorState.set({ key: active.key, message: error.message });
        return;
      }
      if (
        this.browser.isCurrent(active.key, revision) &&
        error instanceof VintedVerificationRequiredError
      ) {
        if (this.manualLogin()) {
          this.browser.errorState.set({
            key: active.key,
            message:
              'Vinted benötigt noch Deinen Bestätigungscode. Gib ihn direkt in der Browseransicht ein und prüfe das Konto anschließend erneut.',
          });
          return;
        }
        this.interactionRequiredKey.set(null);
        this.interactionPollPausedKey.set(null);
        this.loginKey.set(active.key);
        this.markVerificationRequired(active);
        this.browser.progressState.set(null);
        this.browser.clearFrame(active);
        return;
      }
      if (this.browser.isCurrent(active.key, revision)) this.loginKey.set(null);
      if (
        this.browser.isCurrent(active.key, revision) &&
        error instanceof VintedLoginRejectedError
      ) {
        if (this.interactionRequired() && !this.registration() && !this.manualLogin()) {
          this.interactionRequiredKey.set(null);
          this.interactionPollPausedKey.set(null);
          this.browser.clearFrame(active);
        }
        this.browser.errorState.set({ key: active.key, message: error.message });
        return;
      }
      if (
        this.browser.isCurrent(active.key, revision) &&
        !this.browser.handleConfirmedEnd(error, active.key)
      ) {
        this.loginNeedsClose.set(active.key);
        this.browser.errorState.set({
          key: active.key,
          message:
            'Die Vinted-Anmeldung konnte nicht sicher bestätigt oder beendet werden. Beende den Versuch und melde Dich anschließend erneut an.',
        });
      }
    } finally {
      this.browser.finishAction(active.key, revision);
    }
  }

  async close(): Promise<void> {
    this.browser.stopPresence();
    this.smsSessionDeadline = null;
    const active = this.session();
    if (!active) {
      this.browser.cancelPendingActions();
      return;
    }
    this.loginKey.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.interactionPollPausedKey.set(null);
    this.browser.progressState.set(null);
    const revision = this.browser.beginAction(active.key);
    try {
      await this.api.close(active.scope, active.id, this.browser.currentToken());
      if (this.browser.isCurrent(active.key, revision)) {
        this.browser.endSession(active);
        if (active.scope.cloudSetupId) {
          this.browser.cancelCloud();
          await this.accounts.reloadConnections(active.scope.connectionId);
        }
        this.loginNeedsClose.set(null);
      }
    } catch {
      if (this.browser.isCurrent(active.key, revision)) {
        this.loginNeedsClose.set(active.key);
        this.browser.errorState.set({
          key: active.key,
          message: this.accountPage()
            ? 'Die Kontositzung konnte nicht geschlossen werden. Versuche es erneut.'
            : 'Das Beenden der Anmeldung ist nicht bestätigt. Versuche das Beenden erneut.',
        });
      }
    } finally {
      this.browser.finishAction(active.key, revision);
    }
  }

  private async completeConfirmedAccount(
    active: CloudBrowserSession,
    revision: number,
    token: string,
  ): Promise<void> {
    this.smsSessionDeadline = null;
    if (active.scope.cloudSetupId) {
      this.browser.verifyCloud(active.key);
      this.loginKey.set(null);
      this.verificationKey.set(null);
      this.interactionRequiredKey.set(null);
      this.browser.progressState.set(null);
      if (this.browser.completeCloudAutomatically) {
        try {
          await this.finishCloudSetup(active, revision, token);
        } catch {
          if (this.browser.isCurrent(active.key, revision))
            this.browser.errorState.set({
              key: active.key,
              message: 'Die Cloud-Einrichtung ist noch ausstehend. Versuche den Abschluss erneut.',
            });
        }
      }
      return;
    }
    this.browser.stopPresence();
    await this.api.close(active.scope, active.id, token);
    if (!this.browser.isCurrent(active.key, revision)) return;
    this.browser.endSession(active);
    this.loginKey.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.interactionRequiredKey.set(null);
    this.interactionPollPausedKey.set(null);
    this.browser.progressState.set(null);
    try {
      await this.accounts.reloadConnections(active.scope.connectionId);
      await this.synchronizeConfirmedAccount(active);
    } catch {
      this.browser.errorState.set({
        key: active.key,
        message:
          'Dein Vinted-Konto wurde bestätigt. Lade die Kontoliste erneut, um den Status zu sehen.',
      });
    }
  }

  private markVerificationRequired(active: CloudBrowserSession): void {
    const previous = this.smsSessionDeadline;
    const expiresAt =
      previous?.key === active.key && previous.sessionId === active.id
        ? previous.expiresAt
        : Date.now() + 120_000;
    this.smsSessionDeadline = { key: active.key, sessionId: active.id, expiresAt };
    this.loginDeadline = expiresAt;
    this.verificationKey.set(active.key);
  }

  private handleMissingCloudPresence(
    error: unknown,
    active: CloudBrowserSession,
    revision: number,
  ): boolean {
    if (
      !(error instanceof CloudSetupPresenceRequiredError) ||
      !this.browser.isCurrent(active.key, revision)
    )
      return false;
    if (!this.browser.restoreSmsPresence())
      this.browser.errorState.set({ key: active.key, message: error.message });
    return true;
  }

  private async finishCloudSetup(
    active: CloudBrowserSession,
    revision: number,
    token: string,
  ): Promise<void> {
    await this.api.completeCloud(active.scope, token);
    if (!this.browser.isCurrent(active.key, revision)) return;
    this.browser.completeCloud();
    this.browser.endSession(active);
    await this.accounts.reloadConnections(active.scope.connectionId);
    await this.synchronizeConfirmedAccount(active);
  }

  closeSynchronization(): void {
    this.syncContext.set(null);
  }

  private async synchronizeConfirmedAccount(active: CloudBrowserSession): Promise<void> {
    const account = this.accounts.selectedConnection();
    const key = this.browser.contextKey();
    if (
      !key ||
      this.browser.isDestroyed ||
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

  private async pauseForInteraction(active: CloudBrowserSession, revision: number): Promise<void> {
    this.loginKey.set(null);
    this.loginPagePendingKey.set(null);
    this.verificationKey.set(null);
    this.browser.progressState.set(null);
    this.interactionRequiredKey.set(active.key);
    this.interactionPollPausedKey.set(null);
    try {
      await this.browser.loadFrame(
        active.key,
        revision,
        active.scope,
        active.id,
        this.browser.currentToken(),
      );
    } catch (error) {
      if (
        this.browser.isCurrent(active.key, revision) &&
        !this.browser.handleConfirmedEnd(error, active.key)
      )
        this.browser.errorState.set({
          key: active.key,
          message:
            'Das Browserbild konnte nicht geladen werden. Klicke auf „Bild laden“, um die Prüfung zu öffnen.',
        });
    }
  }
}
