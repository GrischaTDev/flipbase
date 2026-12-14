import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import { hasVisibleVintedChallenge } from './vinted-browser-challenge.ts';
import { VintedInteractionRequiredError } from './vinted-browser-reader.ts';

export interface VintedLoginCredentials {
  username: string;
  password: string;
}

export type VintedLoginResult =
  | 'submitted'
  | 'interaction_required'
  | 'form_unavailable'
  | 'submission_unconfirmed'
  | 'verification_required';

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
}

export type VintedLoginDiagnosticSink = (event: VintedLoginDiagnosticEvent) => void;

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

interface LoginDiagnosticContext {
  attemptId: string;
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
): Promise<VintedLoginResult> {
  const diagnostic: LoginDiagnosticContext = {
    attemptId: randomUUID(),
    startedAt: performance.now(),
    sink: onDiagnostic,
  };
  const first = await submitVintedLoginOnce(page, credentials, authorize, diagnostic);
  if (first !== 'form_unavailable') return first;
  try {
    // Vinted leitet teils erst nach dem Laden weiter; kurz auf die Erneuerungsseite warten.
    await page
      .waitForURL((url) => url.pathname === '/session-refresh', { timeout: 3_000 })
      .catch(() => undefined);
    const url = new URL(page.url());
    if (url.origin !== 'https://www.vinted.de' || url.pathname !== '/session-refresh') return first;
    await authorize();
    for (const name of ['access_token_web', 'refresh_token_web'])
      await page.context().clearCookies({ name, domain: /(^|\.)vinted\.de$/ });
  } catch {
    return first;
  }
  writeVintedLoginDiagnostic(
    {
      event: 'marketplace_login_diagnostic',
      attemptId: diagnostic.attemptId,
      elapsedMs: Math.max(0, Math.round(performance.now() - diagnostic.startedAt)),
      phase: 'session_refresh_retry',
      submissionAttempts: 0,
      submissionStarted: false,
      responseConfirmed: false,
      challengeDetected: false,
      outcome: 'form_unavailable',
      abortKind: 'none',
    },
    diagnostic.sink,
  );
  return submitVintedLoginOnce(page, credentials, authorize, diagnostic);
}

async function submitVintedLoginOnce(
  page: Page,
  credentials: VintedLoginCredentials,
  authorize: () => Promise<void> = async () => undefined,
  diagnostic: LoginDiagnosticContext = { attemptId: randomUUID(), startedAt: performance.now() },
): Promise<VintedLoginResult> {
  const isLoginPage = () => {
    const url = new URL(page.url());
    return url.origin === 'https://www.vinted.de' && url.pathname === '/member/login/email';
  };
  const is2FaPage = () => {
    try {
      const url = new URL(page.url());
      return url.origin === 'https://www.vinted.de' && url.pathname === '/member/login/2fa';
    } catch {
      return false;
    }
  };
  const cookieButton = page.locator('#onetrust-reject-all-handler');
  let handlerAdded = false;
  let submissionStarted = false;
  let submissionAttempts = 0;
  let currentStep: VintedLoginDiagnosticPhase = 'authorize_init';
  const emitDiagnostic = (
    outcome: VintedLoginDiagnosticOutcome,
    options: {
      phase?: VintedLoginDiagnosticPhase;
      responseConfirmed: boolean;
      challengeDetected: boolean;
      abortKind: VintedLoginAbortKind;
    },
  ) => {
    writeVintedLoginDiagnostic(
      {
        event: 'marketplace_login_diagnostic',
        attemptId: diagnostic.attemptId,
        elapsedMs: Math.max(0, Math.round(performance.now() - diagnostic.startedAt)),
        phase: options.phase ?? currentStep,
        submissionAttempts,
        submissionStarted,
        responseConfirmed: options.responseConfirmed,
        challengeDetected: options.challengeDetected,
        outcome,
        abortKind: options.abortKind,
      },
      diagnostic.sink,
    );
  };
  const authorizeLoginPage = async () => {
    await authorize();
    if (await hasVisibleVintedChallenge(page)) throw new VintedInteractionRequiredError();
    if (is2FaPage()) return;
    if (!isLoginPage()) throw new Error('Unerwartete Anmeldeseite');
  };
  const dismissCookies = async () => {
    await authorizeLoginPage();
    // Öffentlich am 28.09.2026 geprüft: „Notwendige auswählen“.
    await cookieButton.click({ timeout: 5_000 });
    await cookieButton.waitFor({ state: 'hidden', timeout: 5_000 });
  };
  try {
    currentStep = 'authorize_init';
    await authorize();
    currentStep = 'goto_login';
    await page.goto('https://www.vinted.de/member/login/email', {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    await authorize();
    if (await hasVisibleVintedChallenge(page)) {
      emitDiagnostic('interaction_required', {
        responseConfirmed: true,
        challengeDetected: true,
        abortKind: 'interaction_required',
      });
      return 'interaction_required';
    }
    if (is2FaPage()) {
      emitDiagnostic('verification_required', {
        responseConfirmed: true,
        challengeDetected: false,
        abortKind: 'none',
      });
      return 'verification_required';
    }
    currentStep = 'authorize_page';
    await authorizeLoginPage();
    currentStep = 'dismiss_cookies';
    try {
      if (await cookieButton.isVisible()) {
        await dismissCookies();
      } else {
        await cookieButton.waitFor({ state: 'visible', timeout: 2_000 });
        await dismissCookies();
      }
    } catch {
      // Kein Cookie-Banner erschienen
    }
    await page.addLocatorHandler(cookieButton, dismissCookies);
    handlerAdded = true;
    currentStep = 'wait_controls';
    const username = page.locator('input[name="username"]');
    const password = page.locator('input[name="password"][type="password"]');
    // Der Cloud-Browser zeigt Vinted je nach Profil auf Deutsch oder Englisch.
    const submit = page.locator('form:has(input[name="username"]) button[type="submit"]');
    // Paralleles Warten kann den Cookie-Handler mehrfach gleichzeitig auslösen.
    for (const control of [username, password, submit]) {
      await control.waitFor({ state: 'visible', timeout: 10_000 });
    }
    currentStep = 'fill_username';
    await authorizeLoginPage();
    await username.fill(credentials.username, { timeout: 5_000 });
    currentStep = 'fill_password';
    await authorizeLoginPage();
    await password.fill(credentials.password, { timeout: 5_000 });
    currentStep = 'submit_started';
    await authorizeLoginPage();
    submissionStarted = true;
    submissionAttempts = 1;
    await submit.click({ timeout: 5_000 });
    currentStep = 'post_submit';
    if (await hasVisibleVintedChallenge(page)) {
      emitDiagnostic('interaction_required', {
        responseConfirmed: true,
        challengeDetected: true,
        abortKind: 'interaction_required',
      });
      return 'interaction_required';
    }
    emitDiagnostic('submitted', {
      responseConfirmed: false,
      challengeDetected: false,
      abortKind: 'none',
    });
    return 'submitted';
  } catch (error) {
    let challengeDetected = error instanceof VintedInteractionRequiredError;
    try {
      challengeDetected ||= await hasVisibleVintedChallenge(page);
      if (!challengeDetected && is2FaPage()) {
        emitDiagnostic('verification_required', {
          responseConfirmed: true,
          challengeDetected: false,
          abortKind: 'none',
        });
        return 'verification_required';
      }
    } catch {
      // Fehler bei der Diagnoseabfrage nicht weiterwerfen
    }
    const unexpectedPage = error instanceof Error && error.message === 'Unerwartete Anmeldeseite';
    const outcome: VintedLoginDiagnosticOutcome = challengeDetected
      ? 'interaction_required'
      : submissionStarted
        ? 'unknown'
        : 'form_unavailable';
    emitDiagnostic(outcome, {
      responseConfirmed: challengeDetected,
      challengeDetected,
      abortKind: challengeDetected
        ? 'interaction_required'
        : unexpectedPage
          ? 'unexpected_page'
          : 'error',
    });
    if (challengeDetected) return 'interaction_required';
    return submissionStarted ? 'submission_unconfirmed' : 'form_unavailable';
  } finally {
    if (handlerAdded) await page.removeLocatorHandler(cookieButton).catch(() => undefined);
  }
}
