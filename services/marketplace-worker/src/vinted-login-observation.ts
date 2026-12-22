import type { Page, Request } from 'playwright';
import { detectVisibleVintedChallenge, vintedChallengeKinds } from './vinted-browser-challenge.ts';

const views = [
  'home',
  'register_choice',
  'login_choice',
  'login',
  'verification',
  'other',
  'unknown',
] as const;
const checks = ['none', ...vintedChallengeKinds, 'unknown'] as const;
// Firefox liefert z. B. „153.0“, ältere Diagnoseeinträge enthalten vier Komponenten.
const browserVersion = /^\d{1,3}(?:\.\d{1,6}){1,3}$/;

interface LoginFailures {
  transport: number;
  http4xx: number;
  http5xx: number;
  accountForbidden: boolean;
}

/** Nur Zähler für Vinted-Seiten und Datenabrufe. Keine URLs, Eingaben oder Fehlertexte. */
export function createLoginFailureMonitor() {
  const pages = new WeakSet<Page>();
  const failures: LoginFailures = { transport: 0, http4xx: 0, http5xx: 0, accountForbidden: false };
  function record(request: Request, status: number) {
    if (!['document', 'xhr', 'fetch'].includes(request.resourceType())) return;
    const url = URL.parse(request.url());
    if (url?.origin !== 'https://www.vinted.de') return;
    // Die Kontoprüfung kann bereits auf einer öffentlichen Seite 401 oder 403 liefern.
    if (url.pathname === '/api/v2/users/current' && (status === 401 || status === 403)) {
      if (status === 403) failures.accountForbidden = true;
      return;
    }
    const key = status === 0 ? 'transport' : status >= 500 ? 'http5xx' : 'http4xx';
    failures[key] = Math.min(999, failures[key] + 1);
  }
  return (page: Page) => {
    if (!pages.has(page)) {
      pages.add(page);
      page.on('requestfailed', (request) => {
        if (request.failure()?.errorText !== 'net::ERR_ABORTED') record(request, 0);
      });
      page.on('response', (response) => {
        if (response.status() >= 400) record(response.request(), response.status());
      });
    }
    return { ...failures };
  };
}

export interface LoginObservation {
  version: string | null;
  view: (typeof views)[number];
  check: (typeof checks)[number];
  failures?: LoginFailures;
}

export function parseLoginObservation(input: unknown): LoginObservation {
  if (!input || typeof input !== 'object') throw new Error('Ungültige Anmeldediagnose');
  const { version, view, check, failures } = input as Record<string, unknown>;
  const knownView = views.find((value) => value === view);
  const knownCheck = checks.find((value) => value === check);
  if (
    !knownView ||
    !knownCheck ||
    Object.keys(input).length !== (failures === undefined ? 3 : 4) ||
    (version !== null && (typeof version !== 'string' || !browserVersion.test(version)))
  )
    throw new Error('Ungültige Anmeldediagnose');
  const observation: LoginObservation = { version, view: knownView, check: knownCheck };
  if (failures !== undefined) {
    if (!failures || typeof failures !== 'object' || Object.keys(failures).length !== 4)
      throw new Error('Ungültige Fehlerzähler');
    const { transport, http4xx, http5xx, accountForbidden } = failures as LoginFailures;
    if (
      typeof accountForbidden !== 'boolean' ||
      ![transport, http4xx, http5xx].every((n) => Number.isInteger(n) && n >= 0 && n <= 999)
    )
      throw new Error('Ungültige Fehlerzähler');
    observation.failures = { transport, http4xx, http5xx, accountForbidden };
  }
  return observation;
}

export async function observeLoginPage(page: Page, version: string): Promise<LoginObservation> {
  const result: LoginObservation = {
    version: browserVersion.test(version) ? version : null,
    view: 'unknown',
    check: 'unknown',
  };
  try {
    const url = new URL(page.url());
    if (url.origin !== 'https://www.vinted.de') return result;
    const path = url.pathname;
    if (path === '/') result.view = 'home';
    else if (path === '/member/register/select_type' || path === '/member/signup/select_type')
      result.view = 'register_choice';
    else if (path === '/member/login/select_type') result.view = 'login_choice';
    else if (path === '/member/login/2fa') result.view = 'verification';
    else result.view = path.startsWith('/member/login') ? 'login' : 'other';
    result.check = (await page.evaluate(detectVisibleVintedChallenge)) || 'none';
    // Ein sichtbarer Prüfrahmen kann erst die Geräteprüfung und später die Sperre anzeigen.
    if (result.check === 'challenge_frame') {
      for (const frame of page.mainFrame().childFrames().slice(0, 32)) {
        if (!/^https:\/\/(?:[a-z0-9-]+\.)*captcha-delivery\.com\//i.test(frame.url())) continue;
        const element = await frame.frameElement();
        try {
          if (!(await element.isVisible())) continue;
          const check = await frame.evaluate(detectVisibleVintedChallenge);
          if (check) result.check = check;
          if (check === 'blocked') break;
        } finally {
          await element.dispose();
        }
      }
    }
  } catch {
    // Ein Seitenwechsel während der Messung darf die Bedienung nicht unterbrechen.
  }
  return result;
}
