/** Antwort eines direkten, rein lesenden Vinted-Abrufs. Enthält nie Cookies oder Antwortkopfzeilen. */
export interface VintedDirectResponse {
  /** 0, wenn keine Antwort ankam. */
  readonly status: number;
  readonly isJson: boolean;
  readonly isHtml?: boolean;
  /** Vinteds Schutz verlangt eine Browserprüfung; nur der Browser darf dann weitermachen. */
  readonly isChallenge: boolean;
  readonly retryAfter: string | null;
  readonly failure: 'timeout' | 'network' | null;
  readonly body: string;
}

export const buyerOptionsUrl = 'https://core.vinted.de/api/v2/offers/request_options';
export const buyerPricingUrl = 'https://api.edge.vinted.de/pricing/public/api/v1/order/services';

export const buyerPricingHeaders = {
  Locale: 'de-DE',
  Platform: 'web',
  'X-Next-App': 'marketplace-web',
};
export function buyerPricingBody(itemId: string, priceCents: number, offerCents: number) {
  const eur = (cents: number) => ({ amount: (cents / 100).toFixed(2), currency_code: 'EUR' });
  return {
    services: ['buyer_protection'],
    item_ids: [Number(itemId)],
    order_value: eur(priceCents),
    offer_value: eur(offerCents),
  };
}

export interface BuyerOptionsRead {
  itemId: string;
  sellerId: string;
  priceCents: number;
  offerCents?: number;
  currency: string;
}

const id = '[1-9][0-9]{0,31}';
const itemSlug = '(?:-[A-Za-z0-9._~%-]{1,200})?';
const messagingId = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const query = '(?:\\?[A-Za-z0-9_=&.%-]{1,300})?';

/** Nur diese lesenden Adressen sind ohne Browser erlaubt; alles andere lehnt der Browserdienst ab. */
const allowedPaths = [
  '/api/v2/users/current',
  `/api/v2/users/${id}`,
  `/api/v2/wardrobe/${id}/items${query}`,
  `/api/v2/item_upload/items/${id}`,
  `/items/${id}${itemSlug}`,
  `/api/v2/transactions/${id}`,
  `/api/v2/shipments/${id}/label_options`,
  `/api/v2/feedbacks${query}`,
  '/api/v2/wallet/invoices/current',
  `/web/api/notifications/notifications${query}`,
  `https://api\\.vinted\\.de/messaging/main/inbox${query}`,
  `https://api\\.vinted\\.de/messaging/main/conversations/${messagingId}`,
].map((path) => new RegExp(`^${path}$`, 'i'));

export function isVintedDirectReadPath(path: unknown): path is string {
  return typeof path === 'string' && allowedPaths.some((allowed) => allowed.test(path));
}

export function parseVintedDirectResponse(value: unknown): VintedDirectResponse {
  const response =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const { status, isJson, isHtml, isChallenge, retryAfter, failure, body } = response;
  if (
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    status < 0 ||
    status > 599 ||
    typeof isJson !== 'boolean' ||
    (isHtml !== undefined && typeof isHtml !== 'boolean') ||
    typeof isChallenge !== 'boolean' ||
    (retryAfter !== null && typeof retryAfter !== 'string') ||
    (failure !== null && failure !== 'timeout' && failure !== 'network') ||
    typeof body !== 'string'
  )
    throw new Error('Ungültige Antwort des direkten Abrufs');
  return {
    status,
    isJson,
    ...(isHtml === true ? { isHtml: true } : {}),
    isChallenge,
    retryAfter,
    failure,
    body,
  };
}
