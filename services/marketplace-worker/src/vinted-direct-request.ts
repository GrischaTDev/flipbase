import { createDecipheriv, pbkdf2Sync, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { ShippingOrder, ShippingTarget } from './chromium-broker-client.ts';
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

interface LabelWrite {
  token: string;
  body: ShippingOrder;
}
function success(response: VintedDirectResponse) {
  return (
    !response.isChallenge && !response.failure && response.status >= 200 && response.status < 300
  );
}

// Wie in der Seite nur Metadaten und JSON lesen, keine fremden Skripte ausführen.
function shippingCsrfToken(html: string): string | null {
  const valid = (value: unknown): value is string =>
    typeof value === 'string' && /^[\x21-\x7e]{1,512}$/.test(value);
  const meta = html.match(
    /<meta\b(?=[^>]*\bname=["']csrf-token["'])[^>]*\bcontent=["']([^"']+)["']/i,
  )?.[1];
  if (valid(meta)) return meta;
  for (const frame of html.matchAll(
    /<script\b[^>]*>\s*self\.__next_f\.push\(([^<]+?)\);?\s*<\/script>/g,
  )) {
    try {
      const payload: unknown = JSON.parse(frame[1] ?? '');
      if (!Array.isArray(payload) || typeof payload[1] !== 'string') continue;
      const match = payload[1].match(/"CSRF_TOKEN"\s*:\s*("(?:[^"\\]|\\.)*")/);
      const token: unknown = match && JSON.parse(match[1] ?? 'null');
      if (valid(token)) return token;
    } catch {
      /* Unvollständige Frames enthalten keine bestätigte Freigabe. */
    }
  }
  return null;
}

export type DirectRequest = (
  url: string,
  headers: Record<string, string>,
  proxy: DirectReadProxy,
  browser?: DirectReadBrowser,
  order?: LabelWrite,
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

/** Ablauf der angemeldeten Sitzung in Millisekunden oder null (auch bei Gast-Tokens `scope: "public"`). */
export function vintedAccessExpiresAt(cookies: readonly DirectReadCookie[]): number | null {
  try {
    const token = cookies.find((cookie) => cookie.name === 'access_token_web')?.value;
    const payload: unknown = JSON.parse(
      Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString('utf8'),
    );
    const claims = payload as { exp?: unknown; scope?: unknown } | null;
    if (typeof claims?.scope === 'string' && claims.scope !== 'user') return null;
    const expiry = claims?.exp;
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

/** Nur die freigegebene Versandscheinanforderung schreibt. Weiterleitungen sind gesperrt. */
export const requestThroughProxy: DirectRequest = async (
  url,
  headers,
  proxy,
  browser = 'chrome',
  order,
) => {
  try {
    const impit = new Impit({
      browser,
      proxyUrl: proxyUrl(proxy),
    });
    const response = await impit.fetch(url, {
      method: order ? 'PUT' : 'GET',
      headers: order
        ? {
            ...headers,
            Origin: 'https://www.vinted.de',
            'Content-Type': 'application/json',
            'X-CSRF-Token': order.token,
          }
        : headers,
      ...(order ? { body: JSON.stringify(order.body) } : {}),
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
  shipping?: ShippingTarget & {
    shipmentId?: string;
    prepared?: { token: string; addresses: string[] };
    ordered?: boolean;
  };
  id: string;
  expiresAt: number;
  cookies: DirectReadCookie[];
  proxy: DirectReadProxy;
  browser: DirectReadBrowser;
}

/** Kurzlebiger Direktzugriff. Nur ein gebundener Versandauftrag darf einmalig einen Schein anfordern. */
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
    shipping?: ShippingTarget,
  ): { session: string; accessExpiresAt: number | null } {
    const browser = detectVintedProfileBrowser(profileDirectory);
    const cookies = readVintedProfileCookies(profileDirectory);
    const id = randomUUID();
    this.sessions.set(profileId, {
      id,
      ...(shipping ? { shipping: { ...shipping } } : {}),
      expiresAt: Date.now() + sessionLifetimeMs,
      cookies,
      proxy,
      browser,
    });
    return { session: id, accessExpiresAt: vintedAccessExpiresAt(cookies) };
  }

  private session(profileId: string, sessionId: string) {
    const session = this.sessions.get(profileId);
    if (!session || session.id !== sessionId || session.expiresAt <= Date.now())
      throw new Error('Direktsitzung abgelaufen');
    return session;
  }

  async read(profileId: string, sessionId: string, path: unknown): Promise<VintedDirectResponse> {
    const session = this.session(profileId, sessionId);
    const target = session.shipping;
    if (!target) {
      if (!isVintedDirectReadPath(path)) throw new Error('Nicht erlaubte Leseadresse');
      return this.send(session, path);
    }
    if (path === '/api/v2/users/current') return this.send(session, path);
    if (path === '/api/v2/transactions/' + target.transactionId) {
      delete target.prepared;
      delete target.shipmentId;
      const response = await this.send(session, path);
      if (success(response) && response.isJson) {
        const transaction = JSON.parse(response.body)?.transaction;
        if (String(transaction?.id) !== target.transactionId) throw new Error('Andere Transaktion');
        const id = String(transaction?.shipment?.id);
        if (
          !Array.isArray(transaction.available_actions) ||
          !transaction.available_actions.includes('order_shipping_label')
        )
          target.readOnly = true;
        if (/^[1-9][0-9]{0,31}$/.test(id)) target.shipmentId = id;
      }
      return response;
    }
    if (target.shipmentId) {
      const prefix = '/api/v2/shipments/' + target.shipmentId;
      if (path === prefix + '/label_url' || path === prefix + '/label_options')
        return this.send(session, path);
      if (path === '/api/v2/user_addresses' && !target.readOnly && !target.ordered) {
        delete target.prepared;
        const response = await this.send(session, path);
        if (!success(response) || !response.isJson) return { ...response, body: '' };
        const addresses: unknown = JSON.parse(response.body)?.user_addresses;
        if (!Array.isArray(addresses)) throw new Error('Absenderdaten fehlen');
        const choices = addresses.map((address) => ({
          id: address?.id,
          entry_type: address?.entry_type,
        }));
        if (choices.length) {
          // Die Freigabe der angemeldeten Seite bleibt auf dem Host und gilt nur für diese Bestellung.
          const page = await this.send(session, '/');
          if (!success(page)) return { ...page, body: '' };
          const token = shippingCsrfToken(page.body);
          if (!token) throw new Error('Versandfreigabe fehlt');
          target.prepared = { token, addresses: choices.map((a) => String(a.id)) };
        }
        return { ...response, body: JSON.stringify({ user_addresses: choices }) };
      }
    }
    throw new Error('Nicht erlaubte Versandadresse');
  }

  async orderShippingLabel(
    profileId: string,
    sessionId: string,
    input: unknown,
  ): Promise<VintedDirectResponse> {
    const session = this.session(profileId, sessionId);
    const target = session.shipping;
    const order = input as Partial<ShippingOrder> | null;
    if (
      !target?.prepared ||
      target.readOnly ||
      target.ordered ||
      !order ||
      !Number.isSafeInteger(order.seller_address_id) ||
      !order.seller_address_id ||
      order.seller_address_id < 1 ||
      !target.prepared.addresses.includes(String(order.seller_address_id)) ||
      order.drop_off_type !== null ||
      (order.label_type !== 'printable' && order.label_type !== 'digital') ||
      Object.keys(order).length !== 3
    )
      throw new Error('Ungültige Versandscheinanforderung');
    target.ordered = true;
    const { token } = target.prepared;
    delete target.prepared;
    return this.send(session, '/api/v2/transactions/' + target.transactionId + '/shipment/order', {
      token,
      body: {
        seller_address_id: order.seller_address_id,
        drop_off_type: null,
        label_type: order.label_type,
      },
    });
  }

  private send(
    session: DirectReadSession,
    path: string,
    order?: LabelWrite,
  ): Promise<VintedDirectResponse> {
    const isMessaging = path.startsWith('https://');
    const isDocument = path === '/' || path.startsWith('/items/');
    const cookies = isMessaging
      ? session.cookies.filter((cookie) => cookie.host === '.vinted.de')
      : session.cookies;
    return this.request(
      isMessaging ? path : `https://www.vinted.de${path}`,
      {
        Accept: isDocument
          ? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          : 'application/json, text/plain, */*',
        'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        'Sec-Fetch-Dest': isDocument ? 'document' : 'empty',
        'Sec-Fetch-Mode': isDocument ? 'navigate' : 'cors',
        'Sec-Fetch-Site': isMessaging ? 'same-site' : 'same-origin',
        Referer: 'https://www.vinted.de/',
        Cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
      },
      session.proxy,
      session.browser,
      order,
    );
  }

  close(profileId: string): void {
    this.sessions.delete(profileId);
  }
}
