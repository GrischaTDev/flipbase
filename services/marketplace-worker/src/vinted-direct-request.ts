import { createDecipheriv, pbkdf2Sync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { Impit } from 'impit';
import {
  isVintedDirectReadPath,
  type VintedDirectResponse,
} from './vinted-direct-allowed-addresses.ts';

export interface DirectReadProxy {
  server: string;
  username?: string;
  password?: string;
}

export interface DirectReadCookie {
  host: string;
  name: string;
  value: string;
}

export type DirectReadBrowser = 'chrome' | 'firefox';

export type DirectRequest = (
  url: string,
  headers: Record<string, string>,
  proxy: DirectReadProxy,
  browser?: DirectReadBrowser,
) => Promise<VintedDirectResponse>;

const sessionLifetimeMs = 5 * 60_000;
const requestTimeoutMs = 12_000;
const maxBodyBytes = 3 * 1024 * 1024;
// Nachweise einer von Chrome bestandenen Browserprüfung bleiben in Chrome. Das Erneuerungstoken
// ebenso: Die Anmeldung erneuert ausschließlich Chrome.
const browserOnlyCookies = new Set(['cf_clearance', '__cf_bm', 'datadome', 'refresh_token_web']);

/** Erkennt anhand der vorhandenen Cookie-Datenbank, ob das Profil Firefox/Camoucat oder Chrome nutzt. */
export function detectVintedProfileBrowser(profileDirectory: string): DirectReadBrowser {
  return existsSync(join(profileDirectory, 'camoucat', 'cookies.sqlite')) ? 'firefox' : 'chrome';
}

function readFirefoxProfileCookies(cookieFile: string): DirectReadCookie[] {
  const location = pathToFileURL(cookieFile);
  // Unveränderlich geöffnet: keine Sperr- oder Journaldateien im Profil.
  location.search = '?immutable=1';
  const database = new DatabaseSync(location, { readOnly: true });
  try {
    const cookies: DirectReadCookie[] = [];
    for (const row of database
      .prepare(
        "select host, name, value from moz_cookies where host in ('.vinted.de', '.www.vinted.de', 'www.vinted.de')",
      )
      .all()) {
      const name = String(row['name']);
      const value = String(row['value']);
      if (browserOnlyCookies.has(name) || !/^[\x20-\x7e]*$/.test(value)) continue;
      cookies.push({ host: String(row['host']), name, value });
    }
    return cookies;
  } finally {
    database.close();
  }
}

/** Liest die Vinted-Anmeldung eines beendeten Chrome- oder Camoucat-Profils; schreibt nichts. */
export function readVintedProfileCookies(profileDirectory: string): DirectReadCookie[] {
  const firefoxCookies = join(profileDirectory, 'camoucat', 'cookies.sqlite');
  if (existsSync(firefoxCookies)) return readFirefoxProfileCookies(firefoxCookies);
  const location = pathToFileURL(join(profileDirectory, 'Default', 'Cookies'));
  // Unveränderlich geöffnet: keine Sperr- oder Journaldateien im Chrome-Profil.
  location.search = '?immutable=1';
  const database = new DatabaseSync(location, { readOnly: true });
  try {
    const version = Number(
      database.prepare("select value from meta where key = 'version'").get()?.['value'] ?? 0,
    );
    const key = pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1');
    const cookies: DirectReadCookie[] = [];
    for (const row of database
      .prepare(
        "select host_key, name, encrypted_value from cookies where host_key in ('.vinted.de', '.www.vinted.de', 'www.vinted.de')",
      )
      .all()) {
      const name = String(row['name']);
      const encrypted = Buffer.from(row['encrypted_value'] as Uint8Array);
      if (browserOnlyCookies.has(name) || encrypted.subarray(0, 3).toString('latin1') !== 'v10')
        continue;
      const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
      const plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
      // Ab Version 24 steht vor dem Wert eine 32 Byte lange Prüfsumme der Adresse.
      const value = plain.subarray(version >= 24 ? 32 : 0).toString('utf8');
      if (/^[\x20-\x7e]*$/.test(value))
        cookies.push({ host: String(row['host_key']), name, value });
    }
    return cookies;
  } finally {
    database.close();
  }
}

/** Ablauf der Anmeldung in Millisekunden oder null, wenn keine lesbare Anmeldung vorliegt. */
export function vintedAccessExpiresAt(cookies: readonly DirectReadCookie[]): number | null {
  try {
    const token = cookies.find((cookie) => cookie.name === 'access_token_web')?.value;
    const payload: unknown = JSON.parse(
      Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString('utf8'),
    );
    const expiry = (payload as { exp?: unknown } | null)?.exp;
    return typeof expiry === 'number' && Number.isFinite(expiry) ? expiry * 1000 : null;
  } catch {
    return null;
  }
}

function proxyUrl(proxy: DirectReadProxy): string {
  const address = new URL(proxy.server);
  if (proxy.username) address.username = encodeURIComponent(proxy.username);
  if (proxy.password) address.password = encodeURIComponent(proxy.password);
  return address.href;
}

/** Ein GET über die feste IP des Kontos mit passendem Browser-TLS-Fingerabdruck. Weiterleitungen werden nicht verfolgt. */
export const requestThroughProxy: DirectRequest = async (
  url,
  headers,
  proxy,
  browser = 'chrome',
) => {
  try {
    const impit = new Impit({
      browser,
      proxyUrl: proxyUrl(proxy),
    });
    const response = await impit.fetch(url, {
      method: 'GET',
      headers,
      redirect: 'manual',
      timeout: requestTimeoutMs,
    });

    const decoder = new TextDecoder('utf-8', { fatal: true });
    let length = 0;
    let body = '';
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > maxBodyBytes) throw new Error('Antwort zu groß');
      body += decoder.decode(chunk, { stream: true });
    }
    body += decoder.decode();

    const contentType = response.headers.get('content-type') ?? '';
    const retryAfter = response.headers.get('retry-after');

    return {
      status: response.status,
      isJson: contentType.includes('json'),
      ...(contentType.includes('text/html') ? { isHtml: true } : {}),
      isChallenge: response.headers.get('cf-mitigated') !== null,
      retryAfter: retryAfter ? retryAfter.slice(0, 100) : null,
      failure: null,
      body,
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === 'TimeoutError' ||
        error.name.endsWith('Timeout') ||
        error.message.toLowerCase().includes('timeout'));

    return {
      status: 0,
      isJson: false,
      isChallenge: false,
      retryAfter: null,
      failure: isTimeout ? 'timeout' : 'network',
      body: '',
    };
  }
};

interface DirectReadSession {
  id: string;
  expiresAt: number;
  cookies: DirectReadCookie[];
  proxy: DirectReadProxy;
  browser: DirectReadBrowser;
}

/** Kurzlebige Lesesitzungen im Browserdienst. Anmeldedaten verlassen diesen Dienst nicht. */
export class VintedDirectRequests {
  private readonly sessions = new Map<string, DirectReadSession>();
  private readonly request: DirectRequest;

  constructor(request: DirectRequest = requestThroughProxy) {
    this.request = request;
  }

  open(
    profileId: string,
    profileDirectory: string,
    proxy: DirectReadProxy,
  ): { session: string; accessExpiresAt: number | null } {
    const browser = detectVintedProfileBrowser(profileDirectory);
    const cookies = readVintedProfileCookies(profileDirectory);
    const id = randomUUID();
    this.sessions.set(profileId, {
      id,
      expiresAt: Date.now() + sessionLifetimeMs,
      cookies,
      proxy,
      browser,
    });
    return { session: id, accessExpiresAt: vintedAccessExpiresAt(cookies) };
  }

  async read(profileId: string, sessionId: string, path: unknown): Promise<VintedDirectResponse> {
    const session = this.sessions.get(profileId);
    if (!session || session.id !== sessionId || session.expiresAt <= Date.now()) {
      this.sessions.delete(profileId);
      throw new Error('Lesesitzung abgelaufen');
    }
    if (!isVintedDirectReadPath(path)) throw new Error('Nicht erlaubte Leseadresse');
    const isMessaging = path.startsWith('https://');
    const isItemPage = path.startsWith('/items/');
    const cookies = isMessaging
      ? session.cookies.filter((cookie) => cookie.host === '.vinted.de')
      : session.cookies;
    return this.request(
      isMessaging ? path : `https://www.vinted.de${path}`,
      {
        Accept: isItemPage
          ? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          : 'application/json, text/plain, */*',
        'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        'Sec-Fetch-Dest': isItemPage ? 'document' : 'empty',
        'Sec-Fetch-Mode': isItemPage ? 'navigate' : 'cors',
        'Sec-Fetch-Site': isMessaging ? 'same-site' : 'same-origin',
        Referer: 'https://www.vinted.de/',
        Cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
      },
      session.proxy,
      session.browser,
    );
  }

  close(profileId: string): void {
    this.sessions.delete(profileId);
  }
}
