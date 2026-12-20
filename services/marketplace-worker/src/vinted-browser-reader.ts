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
  const result = await readVintedIdentityStatus(page);
  return result === 'forbidden' ? null : result;
}

/** Nur die manuelle Einrichtung unterscheidet eine verweigerte Kontoauskunft von einem Lesefehler. */
export async function readVintedIdentityStatus(
  page: Pick<Page, 'url' | 'evaluate'>,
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
    response = await page.evaluate(async () => {
      const result = await fetch('/api/v2/users/current', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
      if (new URL(result.url).origin !== 'https://www.vinted.de') return null;
      if (result.status === 403 && !result.redirected) return 'forbidden';
      if (result.status === 401) {
        // Ein alter Login-Tab kann trotz gültiger Anmeldung in einem anderen Tab
        // sein Formular behalten. Nur eine abgelehnte Kontoprüfung wertet es aus.
        if (
          location.pathname === '/member/login/email' &&
          document.body.innerText.includes('Ungültiger Mitgliedsname oder Passwort')
        )
          return { loginRejected: true };
        return { loginPending: true };
      }
      if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
        return null;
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
    });
  } catch {
    return null;
  }
  if (response === 'forbidden') return response;
  if (isRecord(response) && response['loginRejected'] === true)
    throw new VintedLoginRejectedError();
  if (isRecord(response) && response['loginPending'] === true) throw new VintedLoginPendingError();
  return parseVintedAccountIdentity(response);
}
