import type { Page } from 'playwright';
import { hasVisibleVintedChallenge } from './vinted-browser-challenge.ts';

export interface VintedAccountIdentity {
  id: string;
  username: string;
}

export class VintedLoginRejectedError extends Error {
  constructor() {
    super('Vinted hat die Zugangsdaten abgelehnt');
  }
}

export class VintedLoginPendingError extends Error {
  constructor() {
    super('Vinted zeigt weiterhin das Anmeldeformular');
    this.name = 'VintedLoginPendingError';
  }
}

export class VintedVerificationRequiredError extends Error {
  constructor() {
    super('Vinted verlangt einen Bestätigungscode');
    this.name = 'VintedVerificationRequiredError';
  }
}

export class VintedInteractionRequiredError extends Error {
  constructor() {
    super('Vinted verlangt eine manuelle Mensch-Prüfung');
    this.name = 'VintedInteractionRequiredError';
  }
}

const accountIdPattern = /^[1-9][0-9]{0,31}$/;
const usernamePattern = /^[^\p{Cc}]{1,120}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Nur bestätigte Identitätsfelder verlassen den Cloudbrowser. */
export function parseVintedAccountIdentity(value: unknown): VintedAccountIdentity | null {
  if (!isRecord(value) || !isRecord(value['user'])) return null;
  const user = value['user'];
  const id =
    typeof user['id'] === 'number' && Number.isSafeInteger(user['id'])
      ? String(user['id'])
      : user['id'];
  const username = user['login'] ?? user['username'];
  if (
    typeof id !== 'string' ||
    !accountIdPattern.test(id) ||
    typeof username !== 'string' ||
    !usernamePattern.test(username) ||
    username.trim().length === 0
  )
    return null;
  return { id, username: username.trim() };
}

export async function readVintedAccountIdentity(
  page: Pick<Page, 'url' | 'evaluate'>,
): Promise<VintedAccountIdentity | null> {
  const result = await readVintedIdentityStatus(page, 'identify');
  return result === 'forbidden' ? null : result;
}

/** Bei Einrichtung und Inseraten eine verweigerte Kontoauskunft von einem Lesefehler unterscheiden. */
export async function readVintedIdentityStatus(
  page: Pick<Page, 'url' | 'evaluate'>,
  purpose: 'setup_input' | 'identify' = 'setup_input',
  onHttpError?: (status: number) => void,
): Promise<VintedAccountIdentity | 'forbidden' | null> {
  try {
    const address = new URL(page.url());
    if (address.origin !== 'https://www.vinted.de') return null;
    // Während Vinted die Anmeldung erneuert, ist sie weder bestätigt noch abgelehnt.
    if (address.pathname === '/session-refresh') return null;
  } catch {
    return null;
  }
  let challengeDetected: boolean;
  try {
    challengeDetected = await hasVisibleVintedChallenge(page);
  } catch {
    // Ein laufender Seitenwechsel bestätigt weder Identität noch Prüfzustand.
    return null;
  }
  if (challengeDetected) throw new VintedInteractionRequiredError();
  if (new URL(page.url()).pathname === '/member/login/2fa')
    throw new VintedVerificationRequiredError();
  let response: unknown;
  try {
    response = await page.evaluate(async (purpose) => {
      const result = await fetch('/api/v2/users/current', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
      if (new URL(result.url).origin !== 'https://www.vinted.de') return null;
      if (result.status === 401 || (result.status === 403 && !result.redirected)) {
        // Ein alter Login-Tab kann trotz gültiger Anmeldung in einem anderen Tab
        // sein Formular behalten. Nur eine abgelehnte Kontoprüfung wertet es aus.
        const loginPage = /^\/member\/login(?:\/email)?\/?$/.test(location.pathname);
        const text = loginPage ? document.body.innerText.replace(/\s+/g, ' ') : '';
        const rejected =
          /ungültiger (?:mitgliedsname|benutzername) oder passwort/i.test(text) ||
          /(?:mitgliedsname|benutzername|e-mail(?:-adresse)?) oder passwort (?:ist |sind )?(?:falsch|ungültig|nicht korrekt)/i.test(
            text,
          ) ||
          /(?:invalid|incorrect) (?:username|email) or password/i.test(text) ||
          /\b(?:falsches passwort|incorrect password)\b(?!\?)/i.test(text);
        if (result.status === 401)
          return rejected ? { loginRejected: true } : { loginPending: true };
        // Gastantworten dürfen die Eingabefreigabe nicht ändern. Code 106 allein belegt kein falsches Passwort.
        if (purpose === 'identify' && rejected) {
          const reason: unknown = await result.json().catch(() => null);
          if (reason && typeof reason === 'object' && 'code' in reason && reason.code === 106)
            return { loginRejected: true };
        }
        return 'forbidden';
      }
      if (!result.ok) return { httpError: result.status };
      if (!result.headers.get('content-type')?.includes('application/json')) return null;
      const value: unknown = await result.json();
      if (typeof value !== 'object' || value === null || !('user' in value)) return null;
      const user = value.user;
      if (typeof user !== 'object' || user === null || !('id' in user)) return null;
      return {
        user: {
          id: user.id,
          login: 'login' in user ? user.login : null,
          username: 'username' in user ? user.username : null,
        },
      };
    }, purpose);
  } catch {
    return null;
  }
  if (response === 'forbidden') return response;
  if (isRecord(response) && typeof response['httpError'] === 'number') {
    onHttpError?.(response['httpError']);
    return null;
  }
  if (isRecord(response) && response['loginRejected'] === true)
    throw new VintedLoginRejectedError();
  if (isRecord(response) && response['loginPending'] === true) throw new VintedLoginPendingError();
  return parseVintedAccountIdentity(response);
}
