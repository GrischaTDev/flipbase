import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { ShippingOrder, ShippingTarget } from './chromium-broker-client.ts';
import { Impit } from 'impit';
import {
  checkoutPreparation,
  inquiryUrl,
  type PreparationStep,
  type CheckoutPayload,
} from './vinted-direct-checkout.ts';
import {
  checkoutBuildUrl,
  parseCheckoutPreparation,
  type CheckoutPreparation,
} from './vinted-checkout-draft.ts';
import {
  buyerOptionsUrl,
  buyerPricingBody,
  buyerPricingHeaders,
  buyerPricingUrl,
  isVintedDirectReadPath,
  type BuyerOptionsRead,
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

export type DirectReadBrowser = 'firefox';

interface VintedRequestBody {
  token: string;
  body:
    | CheckoutPayload['body']
    | ShippingOrder
    | ReturnType<typeof buyerPricingBody>
    | {
        item_ids: [number];
        seller_id: number;
        price: { amount: string; currency_code: string };
      };
}
function success(response: VintedDirectResponse) {
  return (
    !response.isChallenge && !response.failure && response.status >= 200 && response.status < 300
  );
}

// Wie in der Seite nur Metadaten und JSON lesen, keine fremden Skripte ausführen.
function pageCsrfToken(html: string): string | null {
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
  payload?: VintedRequestBody,
) => Promise<VintedDirectResponse>;

const sessionLifetimeMs = 5 * 60_000;
const requestTimeoutMs = 12_000;
const maxBodyBytes = 3 * 1024 * 1024;
// Browsernachweise und Erneuerungstoken bleiben ausschließlich bei Camoucat.
const browserOnlyCookies = new Set(['cf_clearance', '__cf_bm', 'datadome', 'refresh_token_web']);

/** Liest nur die Anmeldung eines beendeten Camoucat-Profils. Ohne sie ist die reguläre Anmeldung nötig. */
export function readVintedProfileCookies(profileDirectory: string): DirectReadCookie[] {
  const directory = join(profileDirectory, 'camoucat');
  const profile = lstatSync(directory, { throwIfNoEntry: false });
  if (!profile) return [];
  if (!profile.isDirectory()) throw new Error('Ungültiger Camoucat-Profilpfad');
  const cookieFile = join(directory, 'cookies.sqlite');
  const file = lstatSync(cookieFile, { throwIfNoEntry: false });
  if (!file) return [];
  if (!file.isFile()) throw new Error('Ungültige Camoucat-Cookiedatei');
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

/** Nur die freigegebene Versandscheinanforderung schreibt. */
export const requestThroughProxy: DirectRequest = async (
  url,
  headers,
  proxy,
  browser = 'firefox',
  payload,
) => {
  try {
    const impit = new Impit({
      browser,
      proxyUrl: proxyUrl(proxy),
    });
    const request = (address: string) =>
      impit.fetch(address, {
        method: payload
          ? url === buyerOptionsUrl ||
            url === buyerPricingUrl ||
            url === inquiryUrl ||
            url === checkoutBuildUrl
            ? 'POST'
            : 'PUT'
          : 'GET',
        headers: payload
          ? {
              ...headers,
              Origin: 'https://www.vinted.de',
              'Content-Type': 'application/json',
              'X-CSRF-Token': payload.token,
              ...(url === buyerPricingUrl ? buyerPricingHeaders : {}),
            }
          : headers,
        ...(payload ? { body: JSON.stringify(payload.body) } : {}),
        redirect: 'manual',
        timeout: requestTimeoutMs,
      });

    let response = await request(url);
    // Vinted ergänzt bei einer reinen Artikel-ID einmal den Titel. Kein anderes Ziel zulassen.
    const item = !payload && /^https:\/\/www\.vinted\.de(\/items\/[1-9]\d{0,31})$/.exec(url)?.[1];
    if (item && response.status === 307 && response.headers.get('cf-mitigated') === null) {
      const location = response.headers.get('location')?.replace(/^https:\/\/www\.vinted\.de/, '');
      if (isVintedDirectReadPath(location) && location.startsWith(item + '-'))
        response = await request('https://www.vinted.de' + location);
    }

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
  checkout?: ReturnType<typeof checkoutPreparation>;
  preview?: { itemId: string; token: string };
  shipping?: ShippingTarget & {
    shipmentId?: string;
    prepared?: { token: string; addresses: string[] };
    ordered?: boolean;
  };
  id: string;
  expiresAt: number;
  cookies: DirectReadCookie[];
  proxy: DirectReadProxy;
  accessExpiresAt: number | null;
}

/** Schreibzugriffe sind ausschließlich an den jeweiligen Versand- oder Kassenauftrag gebunden. */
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
    checkout?: CheckoutPreparation,
  ): { session: string; accessExpiresAt: number | null } {
    if (shipping && checkout) throw new Error('Uneindeutiger Direktauftrag');
    this.close(profileId);
    const cookies = readVintedProfileCookies(profileDirectory);
    const accessExpiresAt = vintedAccessExpiresAt(cookies);
    const id = randomUUID();
    const session: DirectReadSession = {
      id,
      ...(shipping ? { shipping: { ...shipping } } : {}),
      expiresAt: Date.now() + sessionLifetimeMs,
      cookies,
      proxy,
      accessExpiresAt,
    };
    if (checkout)
      session.checkout = checkoutPreparation(
        parseCheckoutPreparation(checkout),
        (path, payload) => this.send(session, path, payload),
        pageCsrfToken,
      );
    this.sessions.set(profileId, session);
    return { session: id, accessExpiresAt };
  }

  private session(profileId: string, sessionId: string) {
    const session = this.sessions.get(profileId);
    if (!session || session.id !== sessionId || session.expiresAt <= Date.now())
      throw new Error('Direktsitzung abgelaufen');
    if (session.accessExpiresAt === null || session.accessExpiresAt <= Date.now())
      throw new Error('Bitte zuerst bei Vinted anmelden');
    return session;
  }

  async prepareCheckout(profileId: string, sessionId: string, step: PreparationStep) {
    const prepare = this.session(profileId, sessionId).checkout;
    if (!prepare) throw new Error('Kassenauftrag fehlt');
    return prepare(step);
  }

  async read(
    profileId: string,
    sessionId: string,
    path: unknown,
    offer?: unknown,
  ): Promise<VintedDirectResponse> {
    const session = this.session(profileId, sessionId);
    if (session.checkout) throw new Error('Kassenauftrag erlaubt keine freien Abrufe');
    const target = session.shipping;
    if (offer !== undefined) {
      const input = offer as BuyerOptionsRead | null;
      const preview = session.preview;
      const pricing = path === buyerPricingUrl;
      if (
        target ||
        (!pricing && path !== buyerOptionsUrl) ||
        !preview ||
        !input ||
        Object.keys(input).length !== (pricing ? 5 : 4) ||
        input.itemId !== preview.itemId ||
        !Number.isSafeInteger(Number(input.itemId)) ||
        typeof input.sellerId !== 'string' ||
        !/^[1-9]\d{0,15}$/.test(input.sellerId) ||
        !Number.isSafeInteger(Number(input.sellerId)) ||
        input.currency !== 'EUR' ||
        !Number.isSafeInteger(input.priceCents) ||
        input.priceCents < 1 ||
        input.priceCents > 999999999
      )
        throw new Error('Ungültiger Abruf der Preisvorschläge');
      if (pricing) {
        const { offerCents } = input;
        if (
          offerCents === undefined ||
          !Number.isSafeInteger(offerCents) ||
          offerCents < 1 ||
          offerCents > 999999999
        )
          throw new Error('Ungültiger Angebotspreis');
        delete session.preview;
        return this.send(session, buyerPricingUrl, {
          token: preview.token,
          body: buyerPricingBody(input.itemId, input.priceCents, offerCents),
        });
      }
      delete session.preview;
      return this.send(session, buyerOptionsUrl, {
        token: preview.token,
        body: {
          item_ids: [Number(input.itemId)],
          seller_id: Number(input.sellerId),
          price: { amount: (input.priceCents / 100).toFixed(2), currency_code: input.currency },
        },
      });
    }
    if (!target) {
      if (!isVintedDirectReadPath(path)) throw new Error('Nicht erlaubte Leseadresse');
      delete session.preview;
      const itemId = /^\/items\/([1-9]\d{0,31})$/.exec(path)?.[1];
      const response = await this.send(session, path);
      if (itemId && success(response) && response.isHtml) {
        const token = pageCsrfToken(response.body);
        if (token) session.preview = { itemId, token };
      }
      return response;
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
          const token = pageCsrfToken(page.body);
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
    payload?: VintedRequestBody,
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
      'firefox',
      payload,
    );
  }

  close(profileId: string): void {
    this.sessions.delete(profileId);
  }
}
