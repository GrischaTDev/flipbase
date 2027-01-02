import type { Page, Response } from 'playwright';
import {
  parseBuyerRequest,
  parseBuyerResponse,
  type VintedBuyerRequest,
  type VintedBuyerResponse,
  type VintedBuyerItem,
  type VintedOfferOptions,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { parseVintedAccountIdentity, readVintedIdentityStatus } from './vinted-browser-reader.ts';
import { parseVintedAccountBan } from './vinted-account-ban.ts';
import { readVintedCsrfToken } from './vinted-browser-messages.ts';
import {
  buyerOptionsUrl,
  buyerPricingBody,
  buyerPricingHeaders,
  buyerPricingUrl,
} from './vinted-direct-allowed-addresses.ts';
import { VintedDirectReader } from './vinted-direct-reader.ts';
import { VintedImportRequestError } from './vinted-account-import-errors.ts';
import { readVintedJson } from './vinted-source-read.ts';
import { readVintedListingDocument } from './vinted-sold-listing-source.ts';
import {
  parseVintedItemPagePublicationAgeLabel,
  vintedPublicationAgeLabel,
} from './vinted-publication-age.ts';
import {
  countOrNull,
  dateOrFallback,
  identifierOrNull as id,
  pastTimestampOrNull,
  recordOrNull as record,
  textOrNull as text,
} from './vinted-response-values.ts';

const ordersUrl = 'https://api.vinted.de/escrow-orders/api/v2/';

function invalid(): never {
  throw new Error('Vinted-Käuferdaten stimmen nicht überein');
}

function cents(value: unknown, currency: string | null): number | null {
  const price = record(value);
  if (!currency || price?.['currency_code'] !== currency) return null;
  const amount = price['amount'];
  if (typeof amount !== 'string' && typeof amount !== 'number') return null;
  const parts = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(String(amount));
  if (!parts) return null;
  return Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
}
export { cents as buyerPriceCents };

function date(value: unknown) {
  return dateOrFallback(value, '') || null;
}
function photo(value: unknown) {
  const href = text(value);
  return href && /^https:\/\/images\d*\.vinted\.net\//i.test(href) ? href : null;
}

export function buyerOrders(payload: unknown, page: number): VintedBuyerResponse {
  const body = record(payload),
    rows = body?.['my_orders'],
    pagination = record(body?.['pagination']);
  const pages = countOrNull(pagination?.['total_pages']);
  if (!Array.isArray(rows) || pages === null || pagination?.['current_page'] !== page)
    return invalid();
  return parseBuyerResponse({
    kind: 'orders',
    hasMore: page < pages,
    orders: rows.map((input) => {
      const row = record(input) ?? invalid();
      const price = record(row['price']);
      const currency = text(price?.['currency_code']);
      return {
        orderId: id(row['escrow_order_id']),
        orderUuid: row['escrow_order_uuid'],
        conversationUuid: row['conversation_id'],
        transactionId: id(row['transaction_id']),
        title: text(row['title']),
        imageUrl: photo(row['photo_url']),
        priceCents: cents(price, currency),
        currency,
        date: date(row['date']),
        status: text(row['transaction_user_status']) ?? 'unknown',
        statusLabel: text(row['status']) ?? 'Unbekannt',
        kind: text(row['kind']) ?? 'unknown',
      };
    }),
  });
}

export function buyerOrder(
  payload: unknown,
  orderId: string,
  buyerId: string,
): VintedBuyerResponse {
  const data = record(record(payload)?.['escrow_order']) ?? invalid();
  const sellerId = id(data['seller_id']),
    seller = record(data['seller']);
  if (
    id(data['id']) !== orderId ||
    data['current_user_side'] !== 'buyer' ||
    id(data['buyer_id']) !== buyerId ||
    !sellerId ||
    sellerId === buyerId ||
    (seller?.['id'] != null && id(seller['id']) !== sellerId)
  )
    return invalid();
  const payment = record(data['payment_data']),
    items = data['items'];
  if (!Array.isArray(items)) return invalid();
  const total = record(payment?.['total_price']),
    currency = text(total?.['currency_code']);
  const observedAt = new Date().toISOString();
  const canceledAt = pastTimestampOrNull(data['canceled_at'], observedAt);
  if (data['canceled_at'] != null && !canceledAt) return invalid();
  const transaction = record(data['transaction']);
  const transactionId = id(data['transaction_id'] ?? transaction?.['id']);
  if (
    (data['transaction_id'] != null && !transactionId) ||
    (transaction && id(transaction['id']) !== transactionId) ||
    (transaction?.['escrow_order_id'] != null && id(transaction['escrow_order_id']) !== orderId) ||
    [transaction?.['buyer_id'], record(transaction?.['buyer'])?.['id']].some(
      (value) => value != null && id(value) !== buyerId,
    ) ||
    [transaction?.['seller_id'], record(transaction?.['seller'])?.['id']].some(
      (value) => value != null && id(value) !== sellerId,
    ) ||
    [transaction?.['current_user_side'], transaction?.['user_side']].some(
      (side) => side != null && side !== 'buyer',
    )
  )
    return invalid();
  // Ein Betrag oder eine Nachricht allein belegt keine Abbuchung.
  const debits = [transaction?.['debit_processed_at'], data['debit_processed_at']]
    .filter((value) => value != null)
    .map((value) => (typeof value === 'string' ? pastTimestampOrNull(value, observedAt) : null));
  const paidAt =
    transactionId &&
    !canceledAt &&
    data['is_suspended'] === false &&
    debits.every((value) => value === debits[0])
      ? (debits[0] ?? null)
      : null;
  return parseBuyerResponse({
    kind: 'order',
    order: {
      orderId,
      transactionId,
      paidAt,
      orderUuid: data['uuid'],
      conversationUuid: data['conversation_id'],
      buyerId,
      sellerId,
      sellerName: text(seller?.['login']),
      items: items.map((input) => {
        const row = record(input) ?? invalid();
        return {
          itemId: id(row['item_id']),
          title:
            text(row['title']) ??
            (items.length === 1 ? text(data['title']) : null) ??
            'Vinted-Artikel',
          priceCents: cents(row['price'], currency),
        };
      }),
      itemsCents: cents(payment?.['items_price'], currency),
      shippingCents: cents(payment?.['shipment_price'], currency),
      feeCents: cents(payment?.['service_fee_price'], currency),
      totalCents: cents(total, currency),
      currency,
      completedAt: pastTimestampOrNull(data['completed_at'], observedAt),
      canceledAt,
      suspended: data['is_suspended'] !== false,
    },
  });
}

export function buyerOfferOptions(payload: unknown, currency: string): VintedOfferOptions | null {
  const data = record(record(payload)?.['request_options']);
  if (!data) return null;
  const minCents = cents(data['min_price'], currency),
    maxCents = cents(data['max_price'], currency);
  const limit = countOrNull(data['max_offer_count']),
    remaining = countOrNull(data['remaining_offer_count']);
  if (
    !minCents ||
    !maxCents ||
    minCents > maxCents ||
    limit === null ||
    remaining === null ||
    remaining > limit
  )
    return null;
  const suggestions: VintedOfferOptions['suggestions'] = [];
  if (Array.isArray(data['offer_suggestions'])) {
    for (const entry of data['offer_suggestions']) {
      const row = record(entry),
        label = text(row?.['label']),
        priceCents = cents(row?.['price'], currency);
      if (
        label &&
        label.length <= 60 &&
        priceCents !== null &&
        priceCents >= minCents &&
        priceCents <= maxCents
      )
        suggestions.push({ label, priceCents });
      if (suggestions.length === 2) break;
    }
  }
  return { minCents, maxCents, limit, remaining, suggestions };
}

function sellerProfile(name: unknown, data: Record<string, unknown>, picture: unknown) {
  const avatar = record(picture);
  const sellerReviews = countOrNull(data['feedback_count']);
  const score = data['feedback_reputation'];
  return {
    sellerName: text(name),
    sellerAvatarUrl:
      avatar && avatar['is_hidden'] !== true && avatar['hidden_at'] == null
        ? photo(avatar['url'])
        : null,
    sellerReviews,
    sellerRating:
      sellerReviews && typeof score === 'number' && score >= 0 && score <= 1
        ? Math.round(score * 50) / 10
        : null,
  };
}

export function buyerListing(scripts: string[], itemId: string) {
  const { candidates, resolve } = readVintedListingDocument(scripts, itemId);
  const item = candidates[0] ?? invalid();
  const sellerId = id(item['seller_id']);
  if (!sellerId || candidates.some((candidate) => id(candidate['seller_id']) !== sellerId))
    return invalid();
  const plugins = resolve(item['plugins']),
    photos = resolve(item['photos']);
  const price = record(resolve(item['price'])),
    currency = text(price?.['currency_code']);
  const title = text(resolve(item['title'])),
    priceCents = cents(price, currency);
  if (
    !title ||
    !currency ||
    !priceCents ||
    candidates.some((candidate) => cents(resolve(candidate['price']), currency) !== priceCents) ||
    !Array.isArray(plugins) ||
    !Array.isArray(photos)
  )
    return invalid();
  const images = photos.flatMap((ref) => {
    const value = record(resolve(ref));
    if (!value || value['is_hidden'] === true) return [];
    const url = photo(value['full_size_url']) ?? photo(value['url']);
    return url ? [url] : [];
  });
  let description: string | null = null;
  let canOffer = false;
  let profile: ReturnType<typeof sellerProfile> | undefined;
  for (const entry of plugins) {
    const plugin = record(resolve(entry));
    if (!plugin) continue;
    const type = plugin['type'] ?? plugin['name'];
    if (type !== 'description' && type !== 'user_info_header' && type !== 'make_offer') continue;
    const data = record(resolve(plugin['data']));
    if (!data || id(data['item_id']) !== itemId) continue;
    if (type === 'make_offer') canOffer = true;
    else if (type === 'description') description = text(resolve(data['description']));
    else if (id(data['seller_id']) === sellerId)
      profile = sellerProfile(resolve(data['name']), data, resolve(data['photo']));
  }
  // Artikel- und Fotoerstellung können vor der tatsächlichen Veröffentlichung liegen.
  const observedAt = new Date().toISOString();
  const publishedAt =
    pastTimestampOrNull(resolve(item['published_at']), observedAt) ??
    pastTimestampOrNull(resolve(item['published_at_ts']), observedAt);
  return {
    sellerId,
    profile,
    canOffer,
    canBuy:
      typeof item['can_buy'] !== 'boolean'
        ? null
        : candidates.every(
            (candidate) =>
              candidate['can_buy'] === true &&
              candidate['is_hidden'] !== true &&
              candidate['is_reserved'] !== true,
          ),
    priceCents,
    currency,
    title,
    description,
    images: [...new Set(images)],
    publishedAt,
  };
}

export function offerRetryAt(value: string | null, now = Date.now()): string | null {
  if (!value) return null;
  const time = /^\d{1,6}$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return time > now && time <= now + 7 * 86400000 ? new Date(time).toISOString() : null;
}

export function requestForItem(response: Response, itemId: string) {
  if (response.url() !== buyerOptionsUrl || response.request().method() !== 'POST') return null;
  try {
    const body = record(response.request().postDataJSON()),
      items = body?.['item_ids'];
    return Array.isArray(items) && items.length === 1 && id(items[0]) === itemId ? body : null;
  } catch {
    return null;
  }
}

function buyerItem(
  listing: ReturnType<typeof buyerListing>,
  itemId: string,
  age: string | null,
  available: boolean,
  shippingLabel: string | null,
): VintedBuyerItem {
  const { profile } = listing;
  return {
    ...listing,
    itemId,
    sellerAvatarUrl: profile?.sellerAvatarUrl ?? null,
    publicationAgeLabel: vintedPublicationAgeLabel(age, new Date().toISOString()) ? age : null,
    sellerName: profile?.sellerName ?? null,
    sellerRating: profile?.sellerRating ?? null,
    sellerReviews: profile?.sellerReviews ?? null,
    available,
    shippingLabel,
    options: null,
    rateLimited: false,
    retryAt: null,
  };
}

export async function readVintedBuyerItemPage(
  page: Page,
  itemId: string,
  accountId: string,
  includeProfile: boolean,
): Promise<VintedBuyerResponse> {
  if (!id(itemId) || !id(accountId)) return invalid();
  // Die Artikelseite lädt die Optionen selbst. Keinen Chat anlegen und kein Probeangebot senden.
  const offerResponse = page
    .waitForResponse((r) => !!requestForItem(r, itemId), { timeout: 12_000 })
    .catch(() => null);
  const navigation = await page.goto('https://www.vinted.de/items/' + itemId, {
    waitUntil: 'domcontentloaded',
    timeout: 20_000,
  });
  if (navigation?.status() === 429)
    return {
      kind: 'rate_limited',
      retryAt: offerRetryAt(await navigation.headerValue('retry-after')),
    };
  if (!navigation?.ok()) return invalid();
  await page
    .locator('[data-testid="item-page-summary-plugin"]')
    .waitFor({ state: 'visible', timeout: 10_000 });
  const address = new URL(page.url());
  if (
    address.origin !== 'https://www.vinted.de' ||
    /^\/items\/(\d+)(?:-|\/?$)/.exec(address.pathname)?.[1] !== itemId
  )
    return invalid();
  const listing = buyerListing(await page.locator('script:not([src])').allTextContents(), itemId);
  const { sellerId } = listing;
  const labels = await page
    .locator('[data-testid="item-attributes-upload_date"] [itemprop="upload_date"]')
    .allTextContents();
  const age = labels.length === 1 ? text(labels[0]) : null;
  // Vinted kann die Aktionen erst mit den Preisoptionen aktivieren.
  const possible = sellerId !== accountId && listing.canBuy !== false;
  const response = possible ? await offerResponse : null;
  const item = buyerItem(
    listing,
    itemId,
    age,
    possible &&
      response?.status() !== 429 &&
      (await page
        .getByRole('button', { name: 'Kaufen', exact: true })
        .isEnabled({ timeout: 1800 })),
    text(
      await page
        .getByText(/^ab \d+,\d{2}\s*€$/i)
        .first()
        .textContent({ timeout: 700 })
        .catch(() => null),
    ),
  );
  const requested = response?.ok() ? requestForItem(response, itemId) : null;
  if (response?.status() === 429) {
    item.rateLimited = true;
    item.retryAt = offerRetryAt(await response.headerValue('retry-after'));
  } else if (
    response &&
    sellerId !== accountId &&
    requested &&
    id(requested['seller_id']) === sellerId &&
    cents(requested['price'], listing.currency) === listing.priceCents
  ) {
    item.options = buyerOfferOptions(await response.json().catch(() => null), listing.currency);
  }
  return finishBuyerItem(page, item, includeProfile);
}

async function finishBuyerItem(
  page: Page | VintedDirectReader,
  item: VintedBuyerItem,
  includeProfile: boolean,
) {
  const { sellerId } = item;
  if (
    includeProfile &&
    sellerId &&
    !item.rateLimited &&
    (!item.sellerName || item.sellerReviews === null)
  ) {
    const result = await readVintedJson(page, '/api/v2/users/' + sellerId).catch(
      (error: unknown) => {
        if (error instanceof VintedImportRequestError && error.reason === 'rate_limited')
          throw error;
        return null;
      },
    );
    const seller = record(record(result)?.['user']);
    if (seller && id(seller['id']) === sellerId) {
      const current = sellerProfile(seller['login'], seller, seller['photo']);
      item.sellerName ??= current.sellerName;
      item.sellerAvatarUrl ??= current.sellerAvatarUrl;
      if (item.sellerReviews === null) {
        item.sellerReviews = current.sellerReviews;
        item.sellerRating = current.sellerRating;
      }
    }
  }
  return parseBuyerResponse({ kind: 'item', item });
}

export class VintedBuyerIdentityError extends Error {}

async function readBuyerPricing(
  source: Page | VintedDirectReader,
  item: VintedBuyerItem,
  offerCents: number,
): Promise<VintedBuyerResponse> {
  const { itemId, sellerId, currency, priceCents } = item;
  if (!item.available || !sellerId || currency !== 'EUR' || !Number.isSafeInteger(Number(itemId)))
    return invalid();
  let payload: unknown;
  if (source instanceof VintedDirectReader) {
    const response = await source.read(buyerPricingUrl, {
      offer: { itemId, sellerId, priceCents, currency, offerCents },
    });
    if (response.status === 429)
      return { kind: 'rate_limited', retryAt: offerRetryAt(response.retryAfter) };
    if (response.status !== 200 || !response.isJson) return invalid();
    payload = JSON.parse(response.body);
  } else {
    const token = await readVintedCsrfToken(source);
    if (!token) return invalid();
    const response = await source.evaluate(
      async ({ url, body, token, headers }) => {
        if (location.origin !== 'https://www.vinted.de') return null;
        const result = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          redirect: 'error',
          headers: {
            ...headers,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-Token': token,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(6000),
        });
        if (result.url !== url) return null;
        return {
          status: result.status,
          retry: result.headers.get('retry-after'),
          payload: result.status === 200 ? ((await result.json()) as unknown) : null,
        };
      },
      {
        url: buyerPricingUrl,
        headers: buyerPricingHeaders,
        body: buyerPricingBody(itemId, priceCents, offerCents),
        token,
      },
    );
    if (response?.status === 429)
      return { kind: 'rate_limited', retryAt: offerRetryAt(response.retry) };
    payload = response?.payload;
  }
  const totalCents = cents(record(payload)?.['total_price'], currency);
  return parseBuyerResponse({
    kind: 'pricing',
    itemId,
    originalPriceCents: priceCents,
    currency,
    offerCents,
    totalCents,
  });
}

export function buyerListingFromHtml(html: string, itemId: string) {
  const scripts = Array.from(
    html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi),
    (match) => match[1]!,
  );
  return buyerListing(scripts, itemId);
}

async function readDirectBuyerItem(
  source: VintedDirectReader,
  itemId: string,
  accountId: string,
  offerCents?: number,
): Promise<VintedBuyerResponse> {
  const article = await source.read('/items/' + itemId);
  if (article.status === 429)
    return { kind: 'rate_limited', retryAt: offerRetryAt(article.retryAfter) };
  if (article.status !== 200 || !article.isHtml) return invalid();
  const listing = buyerListingFromHtml(article.body, itemId);
  const { sellerId, priceCents, currency, canBuy } = listing;
  if (canBuy === null) return invalid();
  const age = parseVintedItemPagePublicationAgeLabel(article.body, itemId);
  const shipping = article.body.match(
    /data-testid=["']item-shipping-banner-price["'][^>]{0,300}>\s*(ab \d+,\d{2}\s*€)\s*</i,
  )?.[1];
  const item = buyerItem(listing, itemId, age, canBuy && sellerId !== accountId, shipping ?? null);
  if (offerCents !== undefined) return readBuyerPricing(source, item, offerCents);
  if (item.available && listing.canOffer && currency === 'EUR') {
    const response = await source.read(buyerOptionsUrl, {
      offer: { itemId, sellerId, priceCents, currency },
    });
    if (response.status === 429)
      return { kind: 'rate_limited', retryAt: offerRetryAt(response.retryAfter) };
    if (response.status !== 200 || !response.isJson) return invalid();
    item.options = buyerOfferOptions(JSON.parse(response.body), currency);
    if (!item.options) return invalid();
  }
  return finishBuyerItem(source, item, true);
}

export function matchesBuyerAccount(current: unknown, accountId: string) {
  return (
    parseVintedAccountIdentity(current)?.id === accountId && !parseVintedAccountBan(current)?.banned
  );
}

export async function readVintedBuyer(
  page: Page | VintedDirectReader,
  accountId: string,
  query: VintedBuyerRequest,
): Promise<VintedBuyerResponse> {
  const request = parseBuyerRequest(query);
  async function checkAccount() {
    if (page instanceof VintedDirectReader) {
      const current = await readVintedJson(page, '/api/v2/users/current');
      if (!matchesBuyerAccount(current, accountId))
        throw new VintedBuyerIdentityError('Das gewählte Konto ist nicht verfügbar.');
      return;
    }
    const identity = await readVintedIdentityStatus(page, 'identify', (status) => {
      if (status === 429) throw new VintedImportRequestError('rate_limited');
    });
    if (!identity || identity === 'forbidden' || identity.id !== accountId) return invalid();
  }
  if (
    !id(accountId) ||
    (page instanceof VintedDirectReader && request.kind !== 'item' && request.kind !== 'pricing')
  )
    return invalid();
  let result: VintedBuyerResponse;
  try {
    await checkAccount();
    if (request.kind === 'item' || request.kind === 'pricing') {
      const offerCents = request.kind === 'pricing' ? request.offerCents : undefined;
      if (page instanceof VintedDirectReader) {
        result = await readDirectBuyerItem(page, request.itemId, accountId, offerCents);
      } else {
        result = await readVintedBuyerItemPage(page, request.itemId, accountId, !offerCents);
        if (result.kind === 'item' && !result.item.rateLimited && offerCents !== undefined)
          result = await readBuyerPricing(page, result.item, offerCents);
      }
    } else if (request.kind === 'orders') {
      const path =
        ordersUrl +
        'current-user/escrow-orders?page=' +
        request.page +
        '&per_page=20&type=purchased';
      result = buyerOrders(await readVintedJson(page, path), request.page);
    } else {
      const payload = await readVintedJson(page, ordersUrl + 'escrow-orders/' + request.orderId);
      result = buyerOrder(payload, request.orderId, accountId);
    }
    if (result.kind === 'rate_limited') return result;
    if (result.kind === 'item' && result.item.rateLimited)
      return { kind: 'rate_limited', retryAt: result.item.retryAt };
    await checkAccount();
  } catch (error) {
    if (error instanceof VintedImportRequestError && error.reason === 'rate_limited')
      return { kind: 'rate_limited', retryAt: error.retryAfter ?? null };
    throw error;
  }
  return result;
}
