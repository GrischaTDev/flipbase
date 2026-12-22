import { setTimeout as wait } from 'node:timers/promises';
import type { Page, Request, Response } from 'playwright';

/**
 * Vinted erneuert eine abgelaufene Anmeldung auf einer eigenen Zwischenseite und leitet danach
 * zurück. Meist dauert das eine Sekunde, am 11.10.2026 auf dem Server gemessen aber auch 61
 * Sekunden. Wer die Seite vorher verlässt, neu lädt oder den Browser schließt, bricht die
 * Erneuerung ab; das Konto wirkt dann abgemeldet, obwohl Vinted es nicht abgemeldet hat.
 */
export const vintedSessionRenewalWaitMs = 120_000;

export function isVintedSessionRenewal(page: Page): boolean {
  try {
    const address = new URL(page.url());
    return address.origin === 'https://www.vinted.de' && address.pathname === '/session-refresh';
  } catch {
    return false;
  }
}

export interface VintedSessionRefresh {
  refreshStatuses: number[];
  expiredCookies: boolean;
  elapsedMs: number;
  failure?: 'timeout' | 'aborted' | 'network';
  guestProfileStatus?: 403;
  profileCode?: number;
}

const observations = new WeakMap<Page, { outcome: VintedSessionRefresh; stop: () => void }>();

/** Vor der ersten Navigation starten. Eine schnelle Abmeldung kann schon vor dem Import enden. */
export function observeVintedSessionRefresh(page: Page): void {
  if (observations.has(page) || typeof page.on !== 'function' || typeof page.off !== 'function')
    return;
  const outcome: VintedSessionRefresh = {
    refreshStatuses: [],
    expiredCookies: false,
    elapsedMs: 0,
  };
  let startedAt: number | undefined;
  const endpoint = (url: string) => {
    if (!url.startsWith('https://www.vinted.de/')) return;
    const address = URL.parse(url);
    if (
      !address ||
      !['/session-refresh', '/web/api/auth/refresh', '/web/api/auth/expire-cookies'].includes(
        address.pathname,
      )
    )
      return;
    startedAt ??= Date.now();
    outcome.elapsedMs = Date.now() - startedAt;
    return address.pathname;
  };
  const onRequest = (request: Request) => {
    endpoint(request.url());
  };
  const onResponse = (response: Response) => {
    const path = endpoint(response.url());
    if (path === '/web/api/auth/refresh' && outcome.refreshStatuses.length < 8)
      outcome.refreshStatuses.push(response.status());
    if (path === '/web/api/auth/expire-cookies') outcome.expiredCookies = true;
  };
  const onFailed = (request: Request) => {
    if (!endpoint(request.url())) return;
    const failure = request.failure()?.errorText ?? '';
    outcome.failure = /TIMEOUT|TIMED_OUT/i.test(failure)
      ? 'timeout'
      : /ABORT/i.test(failure)
        ? 'aborted'
        : 'network';
  };
  const stop = () => {
    try {
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfailed', onFailed);
    } catch {
      // Eine bereits geschlossene Seite darf den Abruf nicht verändern.
    }
  };
  try {
    page.on('request', onRequest);
    page.on('response', onResponse);
    page.on('requestfailed', onFailed);
    observations.set(page, { outcome, stop });
  } catch {
    stop();
  }
}

/** Gast-Ablehnungen dienen nur der Diagnose und gelangen nie in die Sperrentscheidung. */
export function recordVintedGuestDenial(page: Page, code: unknown): void {
  const outcome = observations.get(page)?.outcome;
  if (!outcome) return;
  outcome.guestProfileStatus = 403;
  if (typeof code === 'number' && Number.isSafeInteger(code) && code >= 0 && code <= 999999)
    outcome.profileCode = code;
}

export function finishVintedSessionRefresh(
  page: Page,
  sink?: (outcome: VintedSessionRefresh) => void,
): void {
  const observation = observations.get(page);
  if (!observation) return;
  observations.delete(page);
  observation.stop();
  reportVintedSessionRefresh(observation.outcome, sink);
}

/** Nur feste Felder vom isolierten Browser übernehmen, auch bei einer fehlerhaften Antwort. */
export function reportVintedSessionRefresh(
  input: unknown,
  sink?: (outcome: VintedSessionRefresh) => void,
): void {
  if (!input || typeof input !== 'object') return;
  const { refreshStatuses, expiredCookies, elapsedMs, failure, guestProfileStatus, profileCode } =
    input as VintedSessionRefresh;
  if (
    !Array.isArray(refreshStatuses) ||
    refreshStatuses.length > 8 ||
    !refreshStatuses.every(
      (status) => Number.isInteger(status) && status >= 100 && status <= 599,
    ) ||
    typeof expiredCookies !== 'boolean' ||
    !Number.isSafeInteger(elapsedMs) ||
    elapsedMs < 0 ||
    (failure !== undefined && !['timeout', 'aborted', 'network'].includes(failure)) ||
    (guestProfileStatus !== undefined && guestProfileStatus !== 403) ||
    (profileCode !== undefined &&
      (guestProfileStatus !== 403 ||
        !Number.isInteger(profileCode) ||
        profileCode < 0 ||
        profileCode > 999999))
  )
    return;
  if (
    !failure &&
    !expiredCookies &&
    !guestProfileStatus &&
    !refreshStatuses.some((status) => status >= 400)
  )
    return;
  const outcome = {
    refreshStatuses,
    expiredCookies,
    elapsedMs,
    failure,
    guestProfileStatus,
    profileCode,
  };
  try {
    if (sink) sink(outcome);
    else logVintedSessionRefresh(outcome);
  } catch {
    // Ein Diagnosefehler verändert den Abruf nicht.
  }
}

export function logVintedSessionRefresh(outcome: VintedSessionRefresh, operationId?: string): void {
  process.stderr.write(
    JSON.stringify({ event: 'vinted_session_refresh_outcome', operationId, ...outcome }) + '\n',
  );
}

/** Wartet auf das Ende der Erneuerung dieser Seite. `false`, wenn sie in der Zeit nicht endet. */
export async function waitForVintedSessionRenewal(
  page: Page,
  authorize: () => Promise<void>,
  maxWaitMs = vintedSessionRenewalWaitMs,
): Promise<boolean> {
  if (!isVintedSessionRenewal(page)) return true;
  const startedAt = Date.now();
  const deadline = startedAt + maxWaitMs;
  while (isVintedSessionRenewal(page)) {
    if (Date.now() >= deadline) {
      const outcome = observations.get(page)?.outcome;
      if (outcome) {
        outcome.failure = 'timeout';
        outcome.elapsedMs = Date.now() - startedAt;
      }
      return false;
    }
    await wait(500);
    await authorize();
  }
  await page.waitForLoadState('load', { timeout: 20_000 });
  return true;
}

/**
 * Vor einer Aktion: Keine Seite des Browsers darf noch erneuern. Eine zweite Seite würde sonst
 * mit derselben abgelaufenen Anmeldung eine zweite Erneuerung auslösen.
 */
export async function waitForOpenVintedSessionRenewals(
  pages: () => Page[],
  maxWaitMs = vintedSessionRenewalWaitMs,
): Promise<void> {
  const renewing = pages().filter(isVintedSessionRenewal);
  if (!renewing.length) return;
  const deadline = Date.now() + maxWaitMs;
  while (renewing.some(isVintedSessionRenewal) && Date.now() < deadline) await wait(500);
  for (const page of renewing)
    if (!isVintedSessionRenewal(page))
      await page.waitForLoadState('load', { timeout: 20_000 }).catch(() => undefined);
}
