import type { Page } from 'playwright';
import { detectVisibleVintedChallenge, vintedChallengeKinds } from './vinted-browser-challenge.ts';

const views = ['home', 'login', 'verification', 'other', 'unknown'] as const;
const checks = ['none', ...vintedChallengeKinds, 'unknown'] as const;
const chromeVersion = /^\d{1,3}(?:\.\d{1,6}){3}$/;

export interface LoginObservation {
  version: string | null;
  view: (typeof views)[number];
  check: (typeof checks)[number];
}

export function parseLoginObservation(input: unknown): LoginObservation {
  if (!input || typeof input !== 'object') throw new Error('Ungültige Anmeldediagnose');
  const { version, view, check } = input as Record<string, unknown>;
  const knownView = views.find((value) => value === view);
  const knownCheck = checks.find((value) => value === check);
  if (
    !knownView ||
    !knownCheck ||
    Object.keys(input).length !== 3 ||
    (version !== null && (typeof version !== 'string' || !chromeVersion.test(version)))
  )
    throw new Error('Ungültige Anmeldediagnose');
  return { version, view: knownView, check: knownCheck };
}

export async function observeLoginPage(page: Page, version: string): Promise<LoginObservation> {
  const result: LoginObservation = {
    version: chromeVersion.test(version) ? version : null,
    view: 'unknown',
    check: 'unknown',
  };
  try {
    const url = new URL(page.url());
    if (url.origin !== 'https://www.vinted.de') return result;
    result.view =
      url.pathname === '/'
        ? 'home'
        : url.pathname === '/member/login/2fa'
          ? 'verification'
          : url.pathname.startsWith('/member/login')
            ? 'login'
            : 'other';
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
