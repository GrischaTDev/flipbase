import { randomUUID } from 'node:crypto';
import { errors, type Locator, type Page } from 'playwright';
import {
  hasVisibleVintedChallenge,
  readVisibleVintedChallenge,
} from './vinted-browser-challenge.ts';
import { createVintedDesktopInput, type VintedLoginDesktop } from './vinted-desktop-input.ts';
import {
  VintedInteractionRequiredError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';

export interface VintedLoginCredentials {
  username: string;
  password: string;
}

export type VintedLoginResult =
  // Nur die Formularaktion ist bestätigt; die Kontoidentität wird separat geprüft.
  | 'submitted'
  | 'interaction_required'
  | 'form_unavailable'
  | 'submission_unconfirmed'
  | 'verification_required';

const vintedOrigin = 'https://www.vinted.de';
const loginPath = '/member/login/email';
const verificationPath = '/member/login/2fa';
const refreshPath = '/session-refresh';
const maxCredentialRetypes = 3;
const postSubmitChallengeWindowMs = 2_000;
const postSubmitChallengePollMs = 100;
const postSubmitChallengeFrameSettleMs = 3_000;
const postSubmitDeviceCheckWindowMs = 20_000;
const postSubmitDeviceCheckPollMs = 250;

function isVintedPage(page: Page, pathname: string): boolean {
  try {
    const url = new URL(page.url());
    return url.origin === vintedOrigin && url.pathname === pathname;
  } catch {
    return false;
  }
}

export type VintedLoginDiagnosticPhase =
  | 'precheck'
  | 'authorize_init'
  | 'goto_login'
  | 'authorize_page'
  | 'dismiss_cookies'
  | 'wait_controls'
  | 'fill_username'
  | 'fill_password'
  | 'submit_started'
  | 'post_submit'
  | 'session_refresh_retry'
  | 'form_login'
  | 'post_submit_identify'
  | 'session_close';

export type VintedLoginDiagnosticOutcome =
  | 'already_authenticated'
  | 'submitted'
  | 'verification_required'
  | 'interaction_required'
  | 'form_unavailable'
  | 'login_pending'
  | 'login_rejected'
  | 'authenticated'
  | 'unknown';

export type VintedLoginAbortKind =
  'none' | 'interaction_required' | 'user_close' | 'session_ended' | 'unexpected_page' | 'error';

export type VintedLoginDiagnosticDetail =
  | 'not_reachable'
  | 'not_ready'
  | 'scale_invalid'
  | 'pointer_missed'
  | 'pointer_moved'
  | 'mouse_timeout'
  | 'focus_lost'
  | 'credentials_changed'
  | 'desktop_unavailable'
  | 'desktop_failed'
  | 'timeout'
  | 'other';

function classifyLoginErrorDetail(error: unknown): VintedLoginDiagnosticDetail {
  if (error instanceof errors.TimeoutError) return 'timeout';
  if (!(error instanceof Error)) return 'other';
  switch (error.message) {
    case 'Anmeldefeld ist nicht erreichbar':
      return 'not_reachable';
    case 'Anmeldefeld wurde nicht rechtzeitig bereit':
      return 'not_ready';
    case 'Browserposition konnte nicht zugeordnet werden':
      return 'scale_invalid';
    case 'Anmeldefeld wurde nicht mit der Maus erreicht':
      return 'pointer_missed';
    case 'Mausposition wurde verändert':
      return 'pointer_moved';
    case 'Native Mausbewegung nicht bestätigt':
      return 'mouse_timeout';
    case 'Anmeldefeld hat den Fokus verloren':
    case 'Anmeldefeld hat während der Eingabe den Fokus verloren':
      return 'focus_lost';
    case 'Anmeldefelder wurden während der Eingabe verändert':
    case 'Anmeldefeld enthält nach der Eingabe einen anderen Wert':
    case 'Anmeldefeld wurde vor der Eingabe verändert':
      return 'credentials_changed';
    case 'Native Anmeldebedienung ist nicht verfügbar':
      return 'desktop_unavailable';
    case 'Browserbedienung fehlgeschlagen':
    case 'Ungültige Browserposition':
    case 'Mausposition konnte nicht geprüft werden':
      return 'desktop_failed';
    default:
      return 'other';
  }
}

/**
 * Datensparsame Phasenmeldung für reguläre Anmeldevorgänge: enthält nur kurzlebige
 * Vorgangskennung, relative Zeit, feste Phase, Zähler und Ergebnis ohne URLs, IPs,
 * Seiteninhalte, Cookies oder Eingabewerte.
 */
export interface VintedLoginDiagnosticEvent {
  event: 'marketplace_login_diagnostic';
  attemptId: string;
  elapsedMs: number;
  phase: VintedLoginDiagnosticPhase;
  submissionAttempts: number;
  submissionStarted: boolean;
  responseConfirmed: boolean;
  challengeDetected: boolean;
  outcome: VintedLoginDiagnosticOutcome;
  abortKind: VintedLoginAbortKind;
  detail?: VintedLoginDiagnosticDetail;
}

export type VintedLoginDiagnosticSink = (event: VintedLoginDiagnosticEvent) => void;

/** Die relative Startzeit bleibt auch über die Prozessgrenze erhalten. */
export interface VintedLoginDiagnosticContext {
  attemptId: string;
  elapsedMs: number;
}

export function writeVintedLoginDiagnostic(
  event: VintedLoginDiagnosticEvent,
  sink?: VintedLoginDiagnosticSink,
): void {
  try {
    if (sink) sink(event);
    else process.stderr.write(`${JSON.stringify(event)}\n`);
  } catch {
    // Eine defekte Logausgabe verändert keinen Anmeldestatus.
  }
}

interface LoginDiagnosticContext extends VintedLoginDiagnosticContext {
  startedAt: number;
  sink?: VintedLoginDiagnosticSink;
}

/**
 * Eine ausdrückliche Anmeldung, ohne Speicherung der Zugangsdaten. Hängt Vinted mit einer
 * abgelehnten früheren Anmeldung auf seiner Erneuerungsseite fest, werden genau einmal nur
 * deren Anmeldecookies verworfen und die Anmeldeseite neu geöffnet. Zugangsdaten werden dabei
 * nie ein zweites Mal abgeschickt.
 */
export async function submitVintedLogin(
  page: Page,
  credentials: VintedLoginCredentials,
  authorize: () => Promise<void> = async () => undefined,
  onDiagnostic?: VintedLoginDiagnosticSink,
  context?: VintedLoginDiagnosticContext,
  desktop?: Partial<VintedLoginDesktop>,
): Promise<VintedLoginResult> {
  const diagnostic: LoginDiagnosticContext = {
    attemptId: context?.attemptId ?? randomUUID(),
    elapsedMs: context?.elapsedMs ?? 0,
    startedAt: performance.now(),
    sink: onDiagnostic,
  };
  const first = await submitVintedLoginOnce(page, credentials, authorize, diagnostic, desktop);
  if (first !== 'form_unavailable') return first;
  const emitRecoveryDiagnostic = (
    outcome: VintedLoginDiagnosticOutcome,
    abortKind: VintedLoginAbortKind = 'none',
  ) => {
    writeVintedLoginDiagnostic(
      {
        event: 'marketplace_login_diagnostic',
        attemptId: diagnostic.attemptId,
        elapsedMs: Math.max(
          0,
          Math.round(diagnostic.elapsedMs + performance.now() - diagnostic.startedAt),
        ),
        phase: 'session_refresh_retry',
        submissionAttempts: 0,
        submissionStarted: false,
        responseConfirmed:
          outcome === 'interaction_required' || outcome === 'verification_required',
        challengeDetected: outcome === 'interaction_required',
        outcome,
        abortKind,
      },
      diagnostic.sink,
    );
  };
  try {
    // Vinted leitet teils erst nach dem Laden weiter; kurz auf die Erneuerungsseite warten.
    await page
      .waitForURL((url) => url.origin === vintedOrigin && url.pathname === refreshPath, {
        timeout: 3_000,
      })
      .catch(() => undefined);
    await authorize();
    // Während des Wartens oder der Freigabe kann bereits eine Prüfung erschienen sein.
    if (await hasVisibleVintedChallenge(page)) {
      emitRecoveryDiagnostic('interaction_required', 'interaction_required');
      return 'interaction_required';
    }
    if (isVintedPage(page, verificationPath)) {
      emitRecoveryDiagnostic('verification_required');
      return 'verification_required';
    }
    if (!isVintedPage(page, refreshPath)) return first;
    await page.context().clearCookies({
      name: /^(?:access_token_web|refresh_token_web)$/,
      domain: /(^|\.)vinted\.de$/,
    });
  } catch {
    return first;
  }
  emitRecoveryDiagnostic('form_unavailable');
  return submitVintedLoginOnce(page, credentials, authorize, diagnostic, desktop);
}

async function submitVintedLoginOnce(
  page: Page,
  credentials: VintedLoginCredentials,
  authorize: () => Promise<void>,
  diagnostic: LoginDiagnosticContext,
  desktop?: Partial<VintedLoginDesktop>,
): Promise<VintedLoginResult> {
  const cookieButton = page.locator('#onetrust-reject-all-handler');
  const actionAbort = new AbortController();
  const { signal } = actionAbort;
  // Camoucat kann das Formular auch nach einem Tabwechsel noch als fokussiert melden.
  const abortOnNewTab = () =>
    actionAbort.abort(new Error('Anmeldefeld hat während der Eingabe den Fokus verloren'));
  let cookieHandlerFailure: { error: unknown } | undefined;
  let handlerAdded = false;
  let submissionStarted = false;
  let submissionAttempts = 0;
  let currentStep: VintedLoginDiagnosticPhase = 'authorize_init';
  let desktopInput: ReturnType<typeof createVintedDesktopInput> | undefined;
  let authorizeBeforeSubmit: (() => Promise<void>) | undefined;
  let dismissingCookies = false;
  const clickControl = async (control: Locator) => {
    if (desktopInput) await desktopInput.click(control);
    else await control.click({ timeout: 5_000, signal });
  };
  const emitDiagnostic = (
    outcome: VintedLoginDiagnosticOutcome,
    options: {
      phase?: VintedLoginDiagnosticPhase;
      responseConfirmed: boolean;
      challengeDetected: boolean;
      abortKind: VintedLoginAbortKind;
      detail?: VintedLoginDiagnosticDetail;
    },
  ) => {
    writeVintedLoginDiagnostic(
      {
        event: 'marketplace_login_diagnostic',
        attemptId: diagnostic.attemptId,
        elapsedMs: Math.max(
          0,
          Math.round(diagnostic.elapsedMs + performance.now() - diagnostic.startedAt),
        ),
        phase: options.phase ?? currentStep,
        submissionAttempts,
        submissionStarted,
        responseConfirmed: options.responseConfirmed,
        challengeDetected: options.challengeDetected,
        outcome,
        abortKind: options.abortKind,
        ...(options.detail ? { detail: options.detail } : {}),
      },
      diagnostic.sink,
    );
  };
  const authorizeLoginPage = async () => {
    signal.throwIfAborted();
    await authorize();
    if (await hasVisibleVintedChallenge(page)) throw new VintedInteractionRequiredError();
    if (isVintedPage(page, verificationPath)) throw new VintedVerificationRequiredError();
    if (!isVintedPage(page, loginPath)) throw new Error('Unerwartete Anmeldeseite');
    await authorizeBeforeSubmit?.();
  };
  const dismissCookies = async () => {
    if (dismissingCookies) return;
    dismissingCookies = true;
    try {
      await authorizeLoginPage();
      // Öffentlich am 28.09.2026 geprüft: „Notwendige auswählen“.
      await clickControl(cookieButton);
      await cookieButton.waitFor({ state: 'hidden', timeout: 5_000, signal });
      // Ein spätes Banner kann die Seite wechseln, während eine Formularaktion wartet.
      await authorizeLoginPage();
    } finally {
      dismissingCookies = false;
    }
  };
  const enterCredential = async (control: Locator, value: string) => {
    const editableControl = control.and(page.locator('input:enabled:not([readonly])'));
    if (desktopInput) {
      // Zeichen außerhalb der deutschen Tastaturbelegung kann xdotool unter Last verlieren. Vor
      // dem Feldwechsel und lange vor dem Absenden leeren und höchstens dreimal neu eingeben.
      for (let attempt = 0; ; attempt++) {
        await desktopInput.click(editableControl);
        await desktopInput.clear(editableControl);
        await desktopInput.type(editableControl, value);
        if ((await control.inputValue({ timeout: 5_000, signal })) === value) break;
        if (attempt === maxCredentialRetypes)
          throw new Error('Anmeldefeld enthält nach der Eingabe einen anderen Wert');
      }
      await desktopInput.blur(editableControl);
      return;
    }
    await authorizeLoginPage();
    await editableControl.click({ timeout: 5_000, signal });
    // Jede Tastaturaktion bindet den Fokus erneut an das Feld. Ein Cookie-Handler
    // kann dabei die Auswahl aufheben. Dann einmal vor der Eingabe neu markieren.
    for (let attempt = 0; attempt < 2; attempt++) {
      await authorizeLoginPage();
      await editableControl.press('ControlOrMeta+A', { timeout: 5_000, signal });
      await authorizeLoginPage();
      await editableControl.press('Backspace', { timeout: 5_000, signal });
      if ((await control.inputValue({ timeout: 5_000, signal })) === '') break;
      if (attempt === 1) throw new Error('Anmeldefeld konnte nicht geleert werden');
    }
    await authorizeLoginPage();
    // Auch Seitenlogik für einzelne Tastendrücke und den Feldwechsel auslösen.
    await editableControl.pressSequentially(value, { timeout: 5_000, signal });
    await authorizeLoginPage();
    await control.press('Tab', { timeout: 5_000, signal });
  };
  try {
    currentStep = 'authorize_init';
    await authorize();
    // Ein bereits geöffneter Prüfschritt darf durch die Anmeldung nicht verschwinden.
    if (await hasVisibleVintedChallenge(page)) throw new VintedInteractionRequiredError();
    if (isVintedPage(page, verificationPath)) throw new VintedVerificationRequiredError();
    currentStep = 'goto_login';
    // Das vorhandene Formular einschließlich seines Seitenzustands weiterverwenden.
    if (!isVintedPage(page, loginPath)) {
      await page.goto(`${vintedOrigin}${loginPath}`, {
        waitUntil: 'domcontentloaded',
        timeout: 20_000,
      });
    }
    await authorize();
    if (await hasVisibleVintedChallenge(page)) {
      emitDiagnostic('interaction_required', {
        responseConfirmed: true,
        challengeDetected: true,
        abortKind: 'interaction_required',
      });
      return 'interaction_required';
    }
    if (isVintedPage(page, verificationPath)) {
      emitDiagnostic('verification_required', {
        responseConfirmed: true,
        challengeDetected: false,
        abortKind: 'none',
      });
      return 'verification_required';
    }
    currentStep = 'authorize_page';
    await authorizeLoginPage();
    // Die Cloud verwendet denselben Desktopkanal wie ihre manuelle Browseransicht.
    // Ein Fehler dieses Kanals führt nicht zu einer zweiten Eingabemethode.
    if (desktop) {
      desktopInput = createVintedDesktopInput(page, desktop, {
        authorize: authorizeLoginPage,
        prepare: async () => {
          if (await cookieButton.isVisible()) await dismissCookies();
        },
        signal,
      });
      page.context().on('page', abortOnNewTab);
    }
    currentStep = 'dismiss_cookies';
    let cookieBannerVisible = await cookieButton.isVisible();
    if (!cookieBannerVisible) {
      try {
        await cookieButton.waitFor({ state: 'visible', timeout: 2_000 });
        cookieBannerVisible = true;
      } catch (error) {
        // Nur das Ausbleiben des optionalen Banners ist unproblematisch.
        if (!(error instanceof errors.TimeoutError)) throw error;
      }
    }
    if (cookieBannerVisible) await dismissCookies();
    if (!desktopInput) {
      await page.addLocatorHandler(cookieButton, async () => {
        try {
          await dismissCookies();
        } catch (error) {
          // Handlerfehler laufen über Playwright-Ereignisse. Die wartende Aktion
          // ausdrücklich abbrechen und den Grund nur hier im Speicher behalten.
          cookieHandlerFailure = { error };
          actionAbort.abort();
        }
      });
      handlerAdded = true;
    }
    currentStep = 'wait_controls';
    const username = page.locator('input[name="username"]');
    const password = page.locator('input[name="password"][type="password"]');
    // Der Cloud-Browser zeigt Vinted je nach Profil auf Deutsch oder Englisch.
    const submit = page.locator('form:has(input[name="username"]) button[type="submit"]');
    // Die Bereitschaft vor den unmittelbar anschließenden Freigabeprüfungen feststellen.
    for (const control of [username, password, submit]) {
      await control.waitFor({ state: 'visible', timeout: 10_000, signal });
    }
    currentStep = 'fill_username';
    await enterCredential(username, credentials.username);
    currentStep = 'fill_password';
    await enterCredential(password, credentials.password);
    // Bei gesperrtem Absenden kann Tab im letzten Firefox-Eingabefeld bleiben.
    // Den Feldwechsel abschließen, damit das Formular sein natives change erhält.
    if (!desktopInput) await password.blur({ timeout: 5_000, signal });
    await authorizeLoginPage();
    const verifyCredentialValues = async () => {
      if (
        (await username.inputValue({ timeout: 5_000, signal })) !== credentials.username ||
        (await password.inputValue({ timeout: 5_000, signal })) !== credentials.password
      )
        throw new Error('Anmeldefelder wurden während der Eingabe verändert');
    };
    await verifyCredentialValues();
    // Ein spätes Cookiebanner oder ein Seitenereignis kann auch während der
    // Vorbereitung des Klicks Werte verändern. Direkt vor dem Klick erneut prüfen.
    authorizeBeforeSubmit = verifyCredentialValues;
    currentStep = 'submit_started';
    await authorizeLoginPage();
    submissionStarted = true;
    submissionAttempts = 1;
    emitDiagnostic('unknown', {
      responseConfirmed: false,
      challengeDetected: false,
      abortKind: 'none',
    });
    await clickControl(submit);
    currentStep = 'post_submit';
    // Der native Klick erreicht die Seite asynchron. Eine sofort angezeigte Sperre deshalb
    // kurz nachprüfen, solange das Formular noch offen ist. Es wird nichts erneut gesendet.
    const challengeDeadline = performance.now() + postSubmitChallengeWindowMs;
    let detectedChallenge = await readVisibleVintedChallenge(page);
    while (
      !detectedChallenge &&
      performance.now() < challengeDeadline &&
      isVintedPage(page, loginPath)
    ) {
      await new Promise((resolve) => setTimeout(resolve, postSubmitChallengePollMs));
      // Eine Navigation während der Nachprüfung bleibt ein normaler Versand.
      detectedChallenge = await readVisibleVintedChallenge(page).catch(() => false as const);
      if (!isVintedPage(page, loginPath)) break;
    }
    // Ein frisch eingeblendeter DataDome-Prüfrahmen (captcha-delivery.com) ist in den ersten
    // Millisekunden noch leer, bevor er „Das Gerät wird überprüft“ (device_check) rendert.
    // Kurz abwarten, bis der Rahmen seinen Inhalt zeigt, bevor sofort abgebrochen wird.
    if (detectedChallenge === 'challenge_frame' && isVintedPage(page, loginPath)) {
      const frameSettleDeadline = performance.now() + postSubmitChallengeFrameSettleMs;
      while (
        detectedChallenge === 'challenge_frame' &&
        performance.now() < frameSettleDeadline &&
        isVintedPage(page, loginPath) &&
        !signal.aborted
      ) {
        await new Promise((resolve) => setTimeout(resolve, postSubmitDeviceCheckPollMs));
        if (!isVintedPage(page, loginPath)) {
          detectedChallenge = false;
          break;
        }
        try {
          await authorize();
        } catch {
          break;
        }
        detectedChallenge = await readVisibleVintedChallenge(page).catch(() => false as const);
      }
    }
    // Vinteds automatische Geräteprüfung („Das Gerät wird überprüft“) läuft oft nach wenigen
    // Sekunden von selbst durch. Kurz abwarten, statt sofort in die manuelle Ansicht zu springen.
    if (detectedChallenge === 'device_check' && isVintedPage(page, loginPath)) {
      const deviceCheckDeadline = performance.now() + postSubmitDeviceCheckWindowMs;
      while (
        detectedChallenge === 'device_check' &&
        performance.now() < deviceCheckDeadline &&
        isVintedPage(page, loginPath) &&
        !signal.aborted
      ) {
        await new Promise((resolve) => setTimeout(resolve, postSubmitDeviceCheckPollMs));
        if (!isVintedPage(page, loginPath)) {
          detectedChallenge = false;
          break;
        }
        try {
          await authorize();
        } catch {
          break;
        }
        detectedChallenge = await readVisibleVintedChallenge(page).catch(() => false as const);
      }
    }
    if (detectedChallenge) {
      emitDiagnostic('interaction_required', {
        responseConfirmed: true,
        challengeDetected: true,
        abortKind: 'interaction_required',
      });
      return 'interaction_required';
    }
    if (isVintedPage(page, verificationPath)) {
      emitDiagnostic('verification_required', {
        responseConfirmed: true,
        challengeDetected: false,
        abortKind: 'none',
      });
      return 'verification_required';
    }
    emitDiagnostic('submitted', {
      responseConfirmed: false,
      challengeDetected: false,
      abortKind: 'none',
    });
    return 'submitted';
  } catch (error) {
    const failure = cookieHandlerFailure ? cookieHandlerFailure.error : error;
    let challengeDetected = failure instanceof VintedInteractionRequiredError;
    try {
      challengeDetected ||= await hasVisibleVintedChallenge(page);
    } catch {
      // Fehler bei der Diagnoseabfrage nicht weiterwerfen
    }
    if (
      !challengeDetected &&
      (failure instanceof VintedVerificationRequiredError || isVintedPage(page, verificationPath))
    ) {
      emitDiagnostic('verification_required', {
        responseConfirmed: true,
        challengeDetected: false,
        abortKind: 'none',
      });
      return 'verification_required';
    }
    const unexpectedPage =
      failure instanceof Error && failure.message === 'Unerwartete Anmeldeseite';
    const outcome: VintedLoginDiagnosticOutcome = challengeDetected
      ? 'interaction_required'
      : submissionStarted
        ? 'unknown'
        : 'form_unavailable';
    const abortKind: VintedLoginAbortKind = challengeDetected
      ? 'interaction_required'
      : unexpectedPage
        ? 'unexpected_page'
        : 'error';
    emitDiagnostic(outcome, {
      responseConfirmed: challengeDetected,
      challengeDetected,
      abortKind,
      ...(abortKind === 'error' ? { detail: classifyLoginErrorDetail(failure) } : {}),
    });
    if (challengeDetected) return 'interaction_required';
    return submissionStarted ? 'submission_unconfirmed' : 'form_unavailable';
  } finally {
    if (desktopInput) page.context().off('page', abortOnNewTab);
    actionAbort.abort();
    if (handlerAdded) await page.removeLocatorHandler(cookieButton).catch(() => undefined);
  }
}
