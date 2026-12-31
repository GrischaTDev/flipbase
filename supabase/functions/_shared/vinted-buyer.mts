export type VintedBuyerRequest =
  | { kind: 'item'; itemId: string }
  | { kind: 'orders'; page: number }
  | { kind: 'order'; orderId: string };

export type VintedBuyerCommand = {
  itemId: string;
  sellerId: string;
  conversationId: string | null;
  originalPriceCents: number;
  currency: 'EUR';
} & ({ kind: 'offer'; priceCents: number } | { kind: 'message'; text: string });

export type VintedBuyerReceipt =
  | {
      outcome: 'sent';
      conversationId: string;
      messagingId: string;
      transactionId: string;
      externalMessageId: string;
    }
  | {
      outcome: 'unknown' | 'failed';
      errorCode:
        | 'rate_limited'
        | 'price_changed'
        | 'unavailable'
        | 'unconfirmed'
        | 'invalid_target'
        | 'forbidden';
      retryAt?: string | null;
    };

export interface VintedOfferOptions {
  minCents: number;
  maxCents: number;
  remaining: number;
  limit: number;
  suggestions: { label: string; priceCents: number }[];
}

export interface VintedBuyerItem {
  itemId: string;
  publishedAt?: string | null;
  publicationAgeLabel?: string | null;
  sellerId?: string | null;
  sellerAvatarUrl?: string | null;
  title: string;
  description: string | null;
  images: string[];
  sellerName: string | null;
  sellerRating: number | null;
  sellerReviews: number | null;
  priceCents: number;
  currency: string;
  available: boolean;
  shippingLabel: string | null;
  options: VintedOfferOptions | null;
  rateLimited: boolean;
  retryAt: string | null;
}

export interface VintedBuyerOrder {
  orderId: string;
  orderUuid: string;
  conversationUuid: string;
  transactionId: string | null;
  title: string;
  imageUrl: string | null;
  date: string | null;
  priceCents: number | null;
  currency: string | null;
  status: string;
  statusLabel: string;
  kind: string;
}

export interface VintedBuyerOrderDetail {
  orderId: string;
  transactionId?: string | null;
  paidAt?: string | null;
  orderUuid: string;
  conversationUuid: string;
  buyerId: string;
  sellerId: string;
  sellerName: string | null;
  items: { itemId: string; title: string; priceCents: number | null }[];
  itemsCents: number | null;
  shippingCents: number | null;
  feeCents: number | null;
  totalCents: number | null;
  currency: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  suspended: boolean;
}

export type VintedBuyerResponse =
  | { kind: 'item'; item: VintedBuyerItem }
  | { kind: 'orders'; orders: VintedBuyerOrder[]; hasMore: boolean }
  | { kind: 'order'; order: VintedBuyerOrderDetail }
  | { kind: 'rate_limited'; retryAt: string | null };

function invalid(): never {
  throw new Error('Ungültige Vinted-Käuferdaten.');
}
function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  return input as Record<string, unknown>;
}
function list(input: unknown, max: number): unknown[] {
  return Array.isArray(input) && input.length <= max ? input : invalid();
}
function text(input: unknown, max = 300): string {
  return typeof input === 'string' && input.trim() && input.length <= max ? input : invalid();
}
function bool(input: unknown): boolean {
  return typeof input === 'boolean' ? input : invalid();
}
function count(input: unknown): number {
  return typeof input === 'number' &&
    Number.isSafeInteger(input) &&
    input >= 0 &&
    input <= 1_000_000_000
    ? input
    : invalid();
}
function id(input: unknown): string {
  return typeof input === 'string' && /^[1-9]\d{0,31}$/.test(input) ? input : invalid();
}
function uuid(input: unknown): string {
  return typeof input === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input)
    ? input
    : invalid();
}
function date(input: unknown): string | null {
  if (input === null) return null;
  const value = text(input, 40);
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
    ? value
    : invalid();
}
function pastDate(input: unknown): string | null {
  const value = date(input ?? null);
  if (value && Date.parse(value) > Date.now()) return invalid();
  return value;
}
function currency(input: unknown): string {
  return typeof input === 'string' && /^[A-Z]{3}$/.test(input) ? input : invalid();
}
function image(input: unknown): string {
  const url = new URL(text(input, 2048));
  return url.protocol === 'https:' &&
    url.hostname.endsWith('.vinted.net') &&
    !url.username &&
    !url.password &&
    !url.port
    ? url.href
    : invalid();
}

export function parseBuyerCommand(input: unknown): VintedBuyerCommand {
  const value = record(input);
  const originalPriceCents = count(value['originalPriceCents']);
  if (Object.keys(value).length !== 7 || !originalPriceCents || value['currency'] !== 'EUR')
    return invalid();
  const target = {
    itemId: id(value['itemId']),
    sellerId: id(value['sellerId']),
    conversationId: value['conversationId'] === null ? null : id(value['conversationId']),
    originalPriceCents,
    currency: 'EUR' as const,
  };
  if (value['kind'] === 'offer') {
    const priceCents = count(value['priceCents']);
    return priceCents ? { ...target, kind: 'offer', priceCents } : invalid();
  }
  if (value['kind'] !== 'message') return invalid();
  const message = text(value['text'], 2000).trim();
  if ([...message].some((c) => c.charCodeAt(0) < 32 && !'\t\n\r'.includes(c))) return invalid();
  return { ...target, kind: 'message', text: message };
}

export function parseBuyerReceipt(input: unknown): VintedBuyerReceipt {
  const value = record(input);
  const outcome = value['outcome'];
  if (outcome === 'sent') {
    const message = text(value['externalMessageId'], 36);
    return {
      outcome,
      conversationId: id(value['conversationId']),
      messagingId: uuid(value['messagingId']),
      transactionId: id(value['transactionId']),
      externalMessageId: message.includes('-') ? uuid(message) : id(message),
    };
  }
  if (outcome !== 'unknown' && outcome !== 'failed') return invalid();
  const errorCode = value['errorCode'];
  if (
    errorCode !== 'unconfirmed' &&
    errorCode !== 'rate_limited' &&
    errorCode !== 'unavailable' &&
    errorCode !== 'price_changed' &&
    errorCode !== 'invalid_target' &&
    errorCode !== 'forbidden'
  )
    return invalid();
  return { outcome, errorCode, retryAt: date(value['retryAt'] ?? null) };
}

export function parseBuyerRequest(input: unknown): VintedBuyerRequest {
  const value = record(input);
  if (Object.keys(value).length !== 2) return invalid();
  switch (value['kind']) {
    case 'item':
      return { kind: 'item', itemId: id(value['itemId']) };
    case 'order':
      return { kind: 'order', orderId: id(value['orderId']) };
    case 'orders': {
      const page = count(value['page']);
      return page > 0 && page <= 1000 ? { kind: 'orders', page } : invalid();
    }
    default:
      return invalid();
  }
}

function options(input: unknown): VintedOfferOptions | null {
  if (input === null) return null;
  const value = record(input);
  const minCents = count(value['minCents']),
    maxCents = count(value['maxCents']),
    remaining = count(value['remaining']),
    limit = count(value['limit']);
  if (!minCents || minCents > maxCents || remaining > limit) return invalid();
  const suggestions = list(value['suggestions'], 2).map((entry) => {
    const row = record(entry);
    const priceCents = count(row['priceCents']);
    if (priceCents < minCents || priceCents > maxCents) return invalid();
    return { priceCents, label: text(row['label'], 60) };
  });
  return { minCents, maxCents, remaining, limit, suggestions };
}

function parseOrder(input: unknown): VintedBuyerOrder {
  const row = record(input);
  return {
    orderId: id(row['orderId']),
    orderUuid: uuid(row['orderUuid']),
    conversationUuid: uuid(row['conversationUuid']),
    transactionId: row['transactionId'] === null ? null : id(row['transactionId']),
    title: text(row['title']),
    imageUrl: row['imageUrl'] === null ? null : image(row['imageUrl']),
    date: date(row['date']),
    priceCents: row['priceCents'] === null ? null : count(row['priceCents']),
    currency: row['currency'] === null ? null : currency(row['currency']),
    status: text(row['status'], 60),
    statusLabel: text(row['statusLabel']),
    kind: text(row['kind'], 60),
  };
}

/** Nur geprüfte Felder verlassen die Sitzung. Keine Adress- oder Zahlungsdaten durchreichen. */
export function parseBuyerResponse(input: unknown): VintedBuyerResponse {
  const value = record(input);
  switch (value['kind']) {
    case 'rate_limited':
      return { kind: 'rate_limited', retryAt: date(value['retryAt']) };
    case 'orders':
      return {
        kind: 'orders',
        orders: list(value['orders'], 20).map(parseOrder),
        hasMore: bool(value['hasMore']),
      };
    case 'item': {
      const item = record(value['item']);
      const rating = item['sellerRating'];
      if (
        rating !== null &&
        (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 0 || rating > 5)
      )
        return invalid();
      return {
        kind: 'item',
        item: {
          itemId: id(item['itemId']),
          sellerId: item['sellerId'] == null ? null : id(item['sellerId']),
          sellerAvatarUrl: item['sellerAvatarUrl'] == null ? null : image(item['sellerAvatarUrl']),
          publishedAt: pastDate(item['publishedAt']),
          publicationAgeLabel:
            item['publicationAgeLabel'] == null ? null : text(item['publicationAgeLabel'], 80),
          title: text(item['title']),
          description: item['description'] === null ? null : text(item['description'], 10000),
          images: list(item['images'], 50).map(image),
          sellerName: item['sellerName'] === null ? null : text(item['sellerName'], 120),
          sellerRating: rating,
          sellerReviews: item['sellerReviews'] === null ? null : count(item['sellerReviews']),
          priceCents: count(item['priceCents']),
          currency: currency(item['currency']),
          available: bool(item['available']),
          shippingLabel: item['shippingLabel'] === null ? null : text(item['shippingLabel'], 100),
          options: options(item['options']),
          rateLimited: bool(item['rateLimited']),
          retryAt: date(item['retryAt']),
        },
      };
    }
    case 'order': {
      const order = record(value['order']);
      const money = (key: string) => (order[key] === null ? null : count(order[key]));
      const transactionId = order['transactionId'] == null ? null : id(order['transactionId']);
      const paidAt = pastDate(order['paidAt']);
      if (paidAt && (!transactionId || order['canceledAt'] || order['suspended'])) return invalid();
      return {
        kind: 'order',
        order: {
          orderId: id(order['orderId']),
          transactionId,
          paidAt,
          orderUuid: uuid(order['orderUuid']),
          conversationUuid: uuid(order['conversationUuid']),
          buyerId: id(order['buyerId']),
          sellerId: id(order['sellerId']),
          sellerName: order['sellerName'] === null ? null : text(order['sellerName'], 120),
          currency: order['currency'] === null ? null : currency(order['currency']),
          itemsCents: money('itemsCents'),
          shippingCents: money('shippingCents'),
          feeCents: money('feeCents'),
          totalCents: money('totalCents'),
          completedAt: date(order['completedAt']),
          canceledAt: date(order['canceledAt']),
          suspended: bool(order['suspended']),
          items: list(order['items'], 100).map((input) => {
            const row = record(input);
            return {
              itemId: id(row['itemId']),
              title: text(row['title']),
              priceCents: row['priceCents'] === null ? null : count(row['priceCents']),
            };
          }),
        },
      };
    }
    default:
      return invalid();
  }
}
