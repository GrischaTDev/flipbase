import {
  vintedWardrobeMaxPages,
  vintedWardrobePageSize,
} from './vinted-publication-import-limits.ts';
import {
  readVintedNegotiationOffer,
  readVintedNegotiationPurchase,
  negotiationProviderTime,
} from './vinted-negotiation-contracts.ts';
import type { Page } from 'playwright';
import type { VintedListingReadStep } from './vinted-listing-read-error.ts';
import { VintedDirectReadRejectedError, VintedDirectReader } from './vinted-direct-reader.ts';
import {
  parseVintedItemPagePublicationAgeLabel,
  parseVintedPublicationAge,
  vintedPublicationAgeLabel,
  type VintedPublicationAge,
  type VintedPublicationState,
  type VintedPublicationVersion,
} from './vinted-publication-age.ts';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import {
  isVintedSessionRenewal,
  recordVintedGuestDenial,
  vintedSessionRenewalWaitMs,
  waitForVintedSessionRenewal,
} from './vinted-session-renewal.ts';
import { parseVintedAccountIdentity, type VintedAccountIdentity } from './vinted-browser-reader.ts';
import {
  isVintedAccountBanSignal,
  readVintedAccountRestrictionFields,
  readVintedForbiddenProfileResponse,
  vintedAccountBanSignal,
  type VintedAccountBanSignal,
  type VintedAccountRestrictionProbe,
} from './vinted-account-restriction-probe.ts';
import {
  createInboxReader,
  parseVintedInboxEvents,
  isMessagingId,
  readMessagingConversation,
} from './vinted-inbox-events.ts';
import type { MarketplaceInboxEventBatch } from '../../../supabase/functions/_shared/marketplace-inbox-event-contracts.d.ts';
import type { VintedFavoriteEvent } from './vinted-browser-favorites.ts';
import {
  readVintedSale,
  readVintedShippingLabelState,
  vintedShipmentInTransit,
} from './vinted-sales.ts';
import {
  parseVintedShippingCarrier,
  vintedCarrierName,
  vintedShippingCarrierName,
} from './vinted-shipping-label-contracts.ts';
import {
  isVintedConversationSaleTransaction,
  isVintedSellerOrder,
  vintedConversationSaleRead,
} from './vinted-conversation-sale-read.ts';
import {
  parseVintedWalletBalance,
  vintedWalletBalancePath,
  type VintedWalletBalance,
} from './vinted-wallet-balance.ts';

export type VintedImportKind = 'profile' | 'publication' | 'conversation' | 'message' | 'sale';

export type VintedImportArea =
  'profile' | 'publications' | 'conversations' | 'messages' | 'sales' | 'feedback';
export interface VintedImportAreaResult {
  status: 'complete' | 'partial' | 'failed';
  failure?: VintedRequestFailure;
  retryAfter?: string;
}
export type VintedImportAreas = Record<VintedImportArea, VintedImportAreaResult>;

export interface VintedImportEntry {
  kind: VintedImportKind;
  externalId: string;
  parentExternalId?: string;
  sortAt: string;
  body: Record<string, unknown>;
}

export interface VintedAccountBanState {
  readonly banned: boolean;
  /** Sperrende bei befristeter Sperre; `null` bei dauerhafter Sperre oder ohne Sperre. */
  readonly banDate: string | null;
  /** Rohsignal für die interne Codeliste, nur bei auffälligen Kontofeldern. */
  readonly signal?: VintedAccountBanSignal;
}

export interface VintedAccountImport {
  sellingCategories?: import('../../../supabase/functions/_shared/vinted-selling-tree.mjs').VintedSellingTreeNode[];
  /** Echte Auswahlwerte je Kategorie aus den Detailabrufen dieses Abgleichs. */
  categoryFields?: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingCategoryFields[];
  identity: VintedAccountIdentity;
  observedAt: string;
  entries: VintedImportEntry[];
  areas: VintedImportAreas;
  /** Direkt von Vinteds `/api/v2/users/current` gelesener Sperrstatus (`is_account_banned`). */
  accountBan?: VintedAccountBanState;
  /** Sperrbezogene Profilfelder als Messwert; wird nur protokolliert, nie gespeichert. */
  accountRestrictionProbe?: VintedAccountRestrictionProbe;
  rejectedSaleIds?: string[];
  sourceRequestCount?: number;
  /** Nur Feldnamen des ersten Inserats aus Vinteds Liste, keine Werte; dient der Einordnung. */
  publicationFieldNames?: string[];
  browserReadFailures?: VintedBrowserReadFailure[];
  sourceReadFailures?: VintedSourceReadFailure[];
  /** Feste Schritte, an denen das Einlesen vollständiger Artikelangaben scheiterte; nur Protokoll. */
  listingReadFailures?: VintedListingReadStep[];
  inboxEvents?: MarketplaceInboxEventBatch & { readonly version: 1 };
  favoriteEvents?: VintedFavoriteEvent[];
  /** Ausschließlich für die Glocke; löst keine Favoritennachrichten aus. */
  nativeFavoriteEvents?: VintedFavoriteEvent[];
  /** Fehlt, wenn der Geldbeutel nicht gelesen wurde; kein Abrufbereich, damit er den Abgleich nie bremst. */
  wallet?: VintedWalletBalance;
}

/**
 * Aktueller Stand eines Angebots, wie ihn Vinted an der Angebotsnachricht selbst führt.
 * Gleiche Zuordnung wie in der lokalen Erweiterung, damit beide Abrufwege dasselbe anzeigen.
 */
export function vintedOfferStatus(
  messageType: string | null,
  entity: Record<string, unknown> | null,
): { offerStatus?: string } {
  if (messageType !== 'offer_request_message' && messageType !== 'offer_message') return {};
  const status = entity?.['status'];
  const known: Record<number, string> = {
    10: 'pending',
    20: 'accepted',
    30: 'rejected',
    40: 'cancelled',
  };
  const offerStatus =
    typeof status === 'number' && Number.isSafeInteger(status)
      ? (known[status] ?? textOrNull(entity?.['status_title']) ?? String(status))
      : (textOrNull(status) ?? textOrNull(entity?.['status_title']));
  return offerStatus ? { offerStatus } : {};
}

export interface VintedConversationVersion {
  messagingId?: string;
  externalId: string;
  sourceUpdatedAt: string;
  detailCheckedAt: string | null;
  detailAttemptedAt?: string | null;
  text: string | null;
  occurredAt: string | null;
  itemId?: string | null;
  itemTitle?: string | null;
  itemImageUrl?: string | null;
  itemPrice?: number | null;
  itemCurrency?: string | null;
  transactionStatus?: string | null;
  /** Version 3 bestätigt die getrennte Bewertung von Zahlung und Bestellabschluss. */
  saleTrackingVersion?: 1 | 2 | 3;
  saleTransactionId?: string;
  saleSellerId?: string;
  shippingCarrier?: NonNullable<ReturnType<typeof parseVintedShippingCarrier>>;
}

export interface VintedConversationReadTarget {
  externalId: string;
  accountId: string;
}

export type VintedImportStage =
  | 'navigation'
  | 'identity'
  | 'profile'
  | 'publications'
  | 'conversations'
  | 'messages'
  | 'transaction'
  | 'parse';

export class VintedImportReadError extends Error {
  readonly stage: VintedImportStage;

  constructor(stage: VintedImportStage, cause?: unknown) {
    super('Vinted-Datenabruf fehlgeschlagen', { cause });
    this.stage = stage;
  }
}

export type VintedRequestFailure =
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'invalid_response'
  | 'timeout'
  | 'network'
  | 'browser_context';

export type VintedBrowserReadFailure =
  | 'navigation'
  | 'navigation_interrupted'
  | 'navigation_aborted'
  | 'timeout'
  | 'network'
  | 'closed'
  | 'script'
  | 'unknown';

export interface VintedSourceReadFailure {
  area: 'messages' | 'sales' | 'inbox';
  issue:
    | 'http_status'
    | 'response_origin'
    | 'content_type'
    | 'invalid_json'
    | 'inbox_shape'
    | 'conversation_shape'
    | 'inbox_changed'
    | 'detail_read'
    | 'partner_changed'
    | 'transaction_shape';
  status?: number;
}

/** Nur feste Fehlermerkmale dürfen die isolierte Browsersitzung verlassen. */
export function isVintedSourceReadFailure(value: unknown): value is VintedSourceReadFailure {
  const item = recordOrNull(value);
  return (
    !!item &&
    Object.keys(item).every((key) => ['area', 'issue', 'status'].includes(key)) &&
    typeof item['area'] === 'string' &&
    ['messages', 'sales', 'inbox'].includes(item['area']) &&
    typeof item['issue'] === 'string' &&
    [
      'http_status',
      'response_origin',
      'content_type',
      'invalid_json',
      'inbox_shape',
      'conversation_shape',
      'inbox_changed',
      'detail_read',
      'partner_changed',
      'transaction_shape',
    ].includes(item['issue']) &&
    (item['status'] === undefined ||
      (typeof item['status'] === 'number' &&
        Number.isInteger(item['status']) &&
        item['status'] >= 100 &&
        item['status'] <= 599))
  );
}

function classifyBrowserReadFailure(error: unknown): VintedBrowserReadFailure {
  const message = error instanceof Error ? error.message : '';
  if (
    message.includes('Execution context was destroyed') ||
    message.includes('Cannot find context with specified id')
  )
    return 'navigation';
  if (message.includes('Target page, context or browser has been closed')) return 'closed';
  if (message.includes('interrupted by another navigation')) return 'navigation_interrupted';
  if (message.includes('net::ERR_ABORTED') || message.includes('NS_ERROR_ABORT'))
    return 'navigation_aborted';
  if (message.includes('net::ERR_')) return 'network';
  if (/Timeout(?:Error| \d+ms exceeded)/.test(message)) return 'timeout';
  if (message.includes('ReferenceError') || message.includes('TypeError')) return 'script';
  return 'unknown';
}

export class VintedImportRequestError extends Error {
  readonly reason: VintedRequestFailure;
  readonly retryAfter?: string;
  readonly browserReadFailure?: VintedBrowserReadFailure;
  readonly sourceReadFailure?: VintedSourceReadFailure;
  /** Messwert aus einer von Vinted abgelehnten Profilabfrage; fürs Protokoll und die Sperrmeldung. */
  readonly restrictionProbe?: VintedAccountRestrictionProbe;

  constructor(
    reason: VintedRequestFailure,
    retryAfter?: string,
    browserFailure?: VintedBrowserReadFailure,
    sourceFailure?: VintedSourceReadFailure,
    restrictionProbe?: VintedAccountRestrictionProbe,
  ) {
    super('Vinted-Datenantwort nicht verfügbar');
    this.reason = reason;
    this.retryAfter = retryAfter;
    this.browserReadFailure = browserFailure;
    this.sourceReadFailure = sourceFailure;
    this.restrictionProbe = restrictionProbe;
  }
}

async function atImportStage<T>(stage: VintedImportStage, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw new VintedImportReadError(stage, error);
  }
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Vollständigen Anbietertext erhalten; fehlende oder ungültige Angaben bleiben unbekannt. */
function publicationDescription(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length > 2000 ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code === 127 || (code < 32 && ![9, 10, 13].includes(code));
    })
  )
    return null;
  return value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function identifierOrNull(value: unknown): string | null {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === 'string' && /^[1-9][0-9]{0,31}$/.test(id) ? id : null;
}

function countOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function decimalOrNull(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function dateOrFallback(value: unknown, fallback: string): string {
  if (typeof value === 'string' && /^[0-9]{10,13}$/.test(value))
    return dateOrFallback(Number(value), fallback);
  if (typeof value === 'string' && Number.isFinite(Date.parse(value)))
    return new Date(value).toISOString();
  if (typeof value === 'number' && Number.isFinite(value) && value > 0)
    return new Date(value < 10_000_000_000 ? value * 1000 : value).toISOString();
  return fallback;
}

function imageUrlOrNull(value: unknown): string | null {
  const url = textOrNull(value);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** Nur gültige Anbieterzeitpunkte bis zum Zeitpunkt der Beobachtung übernehmen. */
function pastTimestampOrNull(value: unknown, observedAt: string): string | null {
  let milliseconds: number;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value))) {
    const numeric = Number(value);
    milliseconds = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  } else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const [year = 0, month = 0, day = 0] = value.slice(0, 10).split('-').map(Number);
    if (day < 1 || month < 1 || month > 12 || day > new Date(Date.UTC(year, month, 0)).getUTCDate())
      return null;
    milliseconds = Date.parse(value);
  } else return null;
  if (Number.isFinite(milliseconds) && milliseconds > 0 && milliseconds <= Date.parse(observedAt))
    return new Date(milliseconds).toISOString();
  return null;
}

/** Artikel-Erstellung ist getrennt von einer bestätigten Veröffentlichung. */
function itemCreationTime(item: Record<string, unknown>, observedAt: string): string | null {
  return (
    pastTimestampOrNull(item['created_at_ts'], observedAt) ??
    pastTimestampOrNull(item['created_at'], observedAt)
  );
}

function publicationState(item: Record<string, unknown>): VintedPublicationState {
  if (item['is_draft'] === true) return 'draft';
  if (item['is_closed'] === true) return 'ended';
  if (item['item_alert_type'] === 'delayed_publication' || item['is_processing'] === true)
    return 'processing';
  if (item['is_hidden'] === true) return 'hidden';
  if (
    ['is_draft', 'is_hidden', 'is_closed', 'is_reserved', 'is_visible', 'is_processing'].some(
      (field) => item[field] != null && typeof item[field] !== 'boolean',
    )
  )
    return 'unknown';
  if (item['is_reserved'] === true) return 'reserved';
  // Die aktuelle eigene Kleiderschrankliste liefert diese fünf Flags, aber kein is_visible.
  if (
    item['is_visible'] !== false &&
    ['is_draft', 'is_hidden', 'is_closed', 'is_reserved', 'is_processing'].every(
      (field) => item[field] === false,
    )
  )
    return 'active';
  return item['is_visible'] === true ? 'active' : 'unknown';
}

/** Gleiche Quelle und Statusregeln wie beim Kontoabgleich, begrenzt auf ein neues Inserat. */
export async function readVintedWardrobeListingState(
  source: VintedDirectReader,
  accountId: string,
  externalId: string,
  title: string,
  authorize: () => Promise<void>,
): Promise<'active' | 'processing' | 'unknown'> {
  if (!identifierOrNull(accountId) || !identifierOrNull(externalId) || !title.trim())
    return 'unknown';
  await authorize();
  const profile = await readVintedJson(source, '/api/v2/users/current');
  if (
    parseVintedAccountIdentity(profile)?.id !== accountId ||
    parseVintedAccountBan(profile)?.banned
  )
    return 'unknown';
  return (
    (await findVintedWardrobeListingState(source, accountId, externalId, title, authorize)) ??
    'unknown'
  );
}

/** Das angemeldete Konto ist bereits geprüft. Nur bei fehlender Kennung bleibt der Artikelfilter als Ausweichweg. */
export async function findVintedWardrobeListingState(
  source: VintedReadSource,
  accountId: string,
  externalId: string,
  title: string,
  authorize: () => Promise<void>,
): Promise<'active' | 'processing' | 'unknown' | null> {
  // Frische Inserate stehen meist auf der ersten Seite. Nie das gesamte Konto einlesen.
  for (let number = 1; number <= 3; number++) {
    await authorize();
    const page = recordOrNull(await readVintedJson(source, wardrobePath(accountId, number)));
    const items = page?.['items'];
    if (!Array.isArray(items)) return 'unknown';
    const matches = items
      .map(recordOrNull)
      .filter((item) => identifierOrNull(item?.['id']) === externalId);
    const item = matches[0];
    if (item) {
      if (
        matches.length !== 1 ||
        identifierOrNull(item['user_id']) !== accountId ||
        item['title'] !== title
      )
        return 'unknown';
      const state = publicationState(item);
      return state === 'active' || state === 'processing' ? state : 'unknown';
    }
    const pages = countOrNull(recordOrNull(page?.['pagination'])?.['total_pages']);
    if (!pages || number >= pages) break;
  }
  return null;
}

function wardrobePath(accountId: string, page: number): string {
  return `/api/v2/wardrobe/${accountId}/items?page=${page}&per_page=${vintedWardrobePageSize}`;
}

function publicationSortTime(body: Record<string, unknown>, observedAt: string): string {
  const published = ['active', 'reserved', 'ended'].includes(String(body['publicationState']));
  const occurredAt = published ? pastTimestampOrNull(body['occurredAt'], observedAt) : null;
  const createdAt = pastTimestampOrNull(body['createdAt'], observedAt);
  if (occurredAt) return occurredAt;
  const age =
    published || body['publicationState'] === 'unknown'
      ? parseVintedPublicationAge(body['publicationAge'])
      : null;
  const anchor = age ? pastTimestampOrNull(age.observedAt, observedAt) : null;
  if (age && anchor) {
    const seconds = {
      minute: 60,
      hour: 3600,
      day: 86400,
      week: 604800,
      month: 2592000,
      year: 31536000,
    };
    return new Date(
      Math.max(0, Date.parse(anchor) - age.value * seconds[age.unit] * 1000),
    ).toISOString();
  }
  return createdAt ?? '1970-01-01T00:00:00.000Z';
}

function publicationPrice(value: unknown): { amount: number | null; currency: string } {
  const money = recordOrNull(value);
  return {
    amount: decimalOrNull(money?.['amount']),
    currency:
      typeof money?.['currency_code'] === 'string' && /^[A-Z]{3}$/.test(money['currency_code'])
        ? money['currency_code']
        : 'EUR',
  };
}

function messageText(entity: Record<string, unknown> | null): string | null {
  return (
    textOrNull(entity?.['body']) ??
    textOrNull(entity?.['text']) ??
    textOrNull(entity?.['message']) ??
    textOrNull(recordOrNull(entity?.['message'])?.['body'])
  );
}

function offerPriceLabel(entity: Record<string, unknown> | null): string | null {
  const offered = recordOrNull(entity?.['price']);
  const original = recordOrNull(entity?.['original_price']);
  const amount = decimalOrNull(offered?.['amount'] ?? entity?.['price']);
  const originalAmount = decimalOrNull(original?.['amount'] ?? entity?.['original_price']);
  const currency = textOrNull(offered?.['currency_code'] ?? original?.['currency_code']);
  if (amount === null || !currency || !/^[A-Z]{3}$/.test(currency))
    return textOrNull(entity?.['price_label']);
  const formatter = new Intl.NumberFormat('de-DE', { style: 'currency', currency });
  return (
    formatter.format(amount) +
    (originalAmount !== null &&
    originalAmount > amount &&
    (!original?.['currency_code'] || original['currency_code'] === currency)
      ? ` statt ${formatter.format(originalAmount)}`
      : '')
  );
}

function parseConversationItem(conversation: Record<string, unknown> | null) {
  const item = recordOrNull(conversation?.['item']);
  const transaction = recordOrNull(conversation?.['transaction']);
  // Ein privates Angebot ist kein Artikelpreis.
  const rawPrice = item?.['price'];
  const money = recordOrNull(rawPrice);
  const photos = item?.['photos'] ?? conversation?.['item_photos'];
  const photo = recordOrNull(Array.isArray(photos) ? photos[0] : null);
  const thumbnails = photo?.['thumbnails'];
  const thumbnail = Array.isArray(thumbnails)
    ? recordOrNull(
        thumbnails.find((candidate) => recordOrNull(candidate)?.['type'] === 'thumb310x430'),
      )
    : null;
  const currency = textOrNull(money?.['currency_code']);
  return {
    itemId: identifierOrNull(
      conversation?.['item_id'] ??
        item?.['id'] ??
        transaction?.['item_id'] ??
        (Array.isArray(transaction?.['item_ids']) && transaction['item_ids'].length === 1
          ? transaction['item_ids'][0]
          : null),
    ),
    itemTitle: textOrNull(
      conversation?.['item_title'] ?? item?.['title'] ?? transaction?.['item_title'],
    ),
    itemImageUrl: imageUrlOrNull(
      thumbnail?.['url'] ??
        photo?.['url'] ??
        recordOrNull(conversation?.['item_photo'])?.['url'] ??
        recordOrNull(item?.['photo'])?.['url'] ??
        recordOrNull(transaction?.['item_photo'])?.['url'],
    ),
    itemPrice: decimalOrNull(money?.['amount'] ?? rawPrice),
    itemCurrency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    transactionStatus: textOrNull(transaction?.['status_title']),
  };
}

function parseFeedbacks(rawFeedbacks: unknown[], fallbackDate: string): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];
  const ids = new Set<string>();
  for (const raw of rawFeedbacks) {
    const item = recordOrNull(raw);
    const id =
      identifierOrNull(item?.['id']) ?? (item?.['id'] !== undefined ? String(item['id']) : null);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const author =
      recordOrNull(item?.['author']) ??
      recordOrNull(item?.['user']) ??
      recordOrNull(item?.['opposite_user']);
    const authorName =
      textOrNull(author?.['login']) ??
      textOrNull(author?.['username']) ??
      textOrNull(author?.['name']);
    const isAutoFlag =
      item?.['system_feedback'] === true ||
      item?.['is_automatic'] === true ||
      textOrNull(item?.['feedback_type']) === 'automatic';
    const textStr =
      textOrNull(item?.['feedback']) ??
      textOrNull(item?.['body']) ??
      textOrNull(item?.['comment']) ??
      '';
    const isAutomatic = isAutoFlag
      ? true
      : item?.['system_feedback'] === false || item?.['is_automatic'] === false
        ? false
        : null;
    const rawRating = countOrNull(item?.['rating']);
    const ratingNum = rawRating !== null && rawRating <= 5 ? rawRating : null;
    const itemObj = recordOrNull(item?.['item']) ?? recordOrNull(item?.['transaction']);
    const itemTitle = textOrNull(itemObj?.['title']) ?? textOrNull(itemObj?.['item_title']);
    const occurredAt =
      negotiationProviderTime(item?.['created_at_ts'], fallbackDate) ??
      negotiationProviderTime(item?.['created_at'], fallbackDate) ??
      negotiationProviderTime(item?.['updated_at'], fallbackDate);
    list.push({
      id,
      authorName: authorName ?? (isAutomatic ? 'Vinted System' : null),
      authorImageUrl: imageUrlOrNull(recordOrNull(author?.['photo'])?.['url']),
      rating: ratingNum,
      text: textStr,
      occurredAt: occurredAt ?? fallbackDate,
      occurredAtVerified: occurredAt !== null,
      isAutomatic,
      itemTitle,
    });
  }
  return list;
}

// Vinteds Verfügbarkeitsstatus gehört in den Verlauf, ist aber keine neue Chataktivität.
function isSalePreview(value: unknown): boolean {
  return /^Verkauft(?:!| \(vor dem [^()]{3,40} verschicken\))?$/u.test(textOrNull(value) ?? '');
}

function isUnavailableItemText(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^(?:(?:(?:dieser|der) )?artikel(?: ist)? nicht(?: mehr)? verfügbar|(?:this )?item (?:is )?(?:no longer available|not available|unavailable))[.!…]*$/u.test(
      value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de'),
    )
  );
}
function isUnavailableItemNotice(body: Record<string, unknown>): boolean {
  return (
    ['status_message', 'action_message', 'payment_message'].includes(String(body['messageType'])) &&
    (isUnavailableItemText(body['title']) || isUnavailableItemText(body['text']))
  );
}

function vintedBanTime(rawDate: unknown): string | null {
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const text = rawDate.trim();
    // Ein reines Datum (z. B. Ablauf einer befristeten Einschränkung) gilt ab Tagesbeginn UTC.
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text)
      ? Date.parse(text + 'T00:00:00.000Z')
      : /^\d{10,13}$/.test(text)
        ? Number(text) < 10_000_000_000
          ? Number(text) * 1000
          : Number(text)
        : Date.parse(text);
    return Number.isFinite(parsed) && parsed > 0 ? new Date(parsed).toISOString() : null;
  }
  if (typeof rawDate === 'number' && Number.isFinite(rawDate) && rawDate > 0) {
    const ms = rawDate < 10_000_000_000 ? rawDate * 1000 : rawDate;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

/** Auffällige Sperr- und Kontofelder als Rohsignal für die interne Codeliste. */
function vintedProfileBanSignal(user: Record<string, unknown>): VintedAccountBanSignal | undefined {
  const restriction = user['action_restriction'];
  const status = user['account_status'];
  const noticeable =
    user['is_account_banned'] === true ||
    (restriction !== null && restriction !== undefined) ||
    (typeof status === 'number' && status !== 0) ||
    user['soft_restricted_by_terms'] === true;
  if (!noticeable) return undefined;
  const fields: Record<string, unknown> = {
    is_account_banned: user['is_account_banned'],
    account_ban_date: user['account_ban_date'] ?? null,
    account_status: status ?? null,
    soft_restricted_by_terms: user['soft_restricted_by_terms'] ?? null,
  };
  const details = recordOrNull(restriction);
  if (details)
    for (const [key, value] of Object.entries(details)) fields['action_restriction.' + key] = value;
  else if (restriction !== null && restriction !== undefined)
    fields['action_restriction'] = restriction;
  return vintedAccountBanSignal('profile', fields);
}

/**
 * Liest den Vinted-Sperrstatus aus `/api/v2/users/current`: `is_account_banned` für eine
 * Kontosperre, `action_restriction` mit `expiration_date` für eine befristete Einschränkung
 * (belegt: `action: 6` bei einer 5-Tage-Sperre, 17.12.2026).
 */
export function parseVintedAccountBan(profileValue: unknown): VintedAccountBanState | null {
  const user = recordOrNull(recordOrNull(profileValue)?.['user']);
  if (typeof user?.['is_account_banned'] !== 'boolean') return null;
  const signal = vintedProfileBanSignal(user);
  const withSignal = (state: VintedAccountBanState): VintedAccountBanState =>
    signal ? { ...state, signal } : state;
  if (user['is_account_banned'])
    return withSignal({ banned: true, banDate: vintedBanTime(user['account_ban_date']) });
  // Eine Einschränkung ohne lesbares Ende wird nur notiert: Ohne Ende würde sie wie eine
  // dauerhafte Sperre den automatischen Abruf anhalten.
  const restrictionEnd = vintedBanTime(
    recordOrNull(user['action_restriction'])?.['expiration_date'],
  );
  if (restrictionEnd) return withSignal({ banned: true, banDate: restrictionEnd });
  return withSignal({ banned: false, banDate: null });
}

/** Prüft einen bereits geparsten Kontosperrstatus an Prozessgrenzen erneut, ohne Zusatzfelder. */
export function isVintedAccountBanState(value: unknown): value is VintedAccountBanState {
  const ban = recordOrNull(value);
  return (
    ban !== null &&
    Object.keys(ban).every((key) => ['banned', 'banDate', 'signal'].includes(key)) &&
    Object.hasOwn(ban, 'banned') &&
    Object.hasOwn(ban, 'banDate') &&
    typeof ban['banned'] === 'boolean' &&
    (!Object.hasOwn(ban, 'signal') || isVintedAccountBanSignal(ban['signal'])) &&
    (ban['banDate'] === null ||
      (ban['banned'] === true &&
        typeof ban['banDate'] === 'string' &&
        /^\d{4}-\d{2}-\d{2}T/.test(ban['banDate']) &&
        Number.isFinite(Date.parse(ban['banDate']))))
  );
}

/** Nur Felder aus den beobachteten Vinted-Antworten verlassen den Browser. */
export function parseVintedAccountImport(
  identity: VintedAccountIdentity,
  profileValue: unknown,
  itemValues: unknown[],
  conversationValues: unknown[],
  detailValues: unknown[],
  observedAt: string,
  previousConversations: VintedConversationVersion[] = [],
  feedbackValues: unknown[] = [],
  areas: VintedImportAreas = {
    profile: { status: 'complete' },
    publications: { status: 'complete' },
    conversations: { status: 'complete' },
    messages: { status: 'partial' },
    sales: { status: 'partial' },
    feedback: { status: 'complete' },
  },
): VintedAccountImport {
  const user = recordOrNull(recordOrNull(profileValue)?.['user']);
  if (identifierOrNull(user?.['id']) !== identity.id)
    throw new Error('Vinted-Konto stimmt nicht überein');
  const entries: VintedImportEntry[] = [
    {
      kind: 'profile',
      externalId: identity.id,
      sortAt: observedAt,
      body: {
        username: identity.username,
        displayName: textOrNull(user?.['name']) ?? identity.username,
        location: textOrNull(user?.['city']),
        bio:
          typeof (user?.['about'] ?? user?.['bio']) === 'string'
            ? (user?.['about'] ?? user?.['bio'])
            : null,
        bioState: typeof (user?.['about'] ?? user?.['bio']) === 'string' ? 'loaded' : 'not_loaded',
        imageUrl: imageUrlOrNull(recordOrNull(user?.['photo'])?.['url']),
        feedbackCount: countOrNull(user?.['feedback_count']),
        feedbackReputation: decimalOrNull(user?.['feedback_reputation']),
        positiveFeedbackCount: countOrNull(user?.['positive_feedback_count']),
        neutralFeedbackCount: countOrNull(user?.['neutral_feedback_count']),
        negativeFeedbackCount: countOrNull(user?.['negative_feedback_count']),
        itemCount: countOrNull(user?.['item_count']),
        feedbacks: parseFeedbacks(feedbackValues, observedAt),
        observedAt,
      },
    },
  ];
  const publications = new Set<string>();
  for (const raw of itemValues) {
    const item = recordOrNull(raw);
    const id = identifierOrNull(item?.['id']);
    if (!id || publications.has(id) || identifierOrNull(item?.['user_id']) !== identity.id)
      continue;
    const state = publicationState(item!);
    if (state === 'ended') continue;
    publications.add(id);
    const createdAt = itemCreationTime(item!, observedAt);
    const money = publicationPrice(item?.['price']);
    const description = publicationDescription(item?.['description']);
    const photos = Array.isArray(item?.['photos']) ? item['photos'] : [];
    const firstPhoto = recordOrNull(photos[0]);
    const imageUrls = photos
      .slice(0, 20)
      .map((photo) => imageUrlOrNull(recordOrNull(photo)?.['url']))
      .filter((url): url is string => url !== null);
    entries.push({
      kind: 'publication',
      externalId: id,
      sortAt: createdAt ?? '1970-01-01T00:00:00.000Z',
      body: {
        title: textOrNull(item?.['title']) ?? 'Inserat',
        publicationState: state,
        createdAt,
        occurredAt: null,
        text: description,
        textState: description === null ? 'not_loaded' : 'loaded',
        listingSourceUpdatedAt:
          pastTimestampOrNull(item?.['updated_at_ts'], observedAt) ??
          pastTimestampOrNull(item?.['updated_at'], observedAt),
        price: money.amount,
        currency: money.currency,
        status: textOrNull(item?.['status']),
        imageUrl: imageUrlOrNull(firstPhoto?.['url']),
        imageUrls,
        promoted: typeof item?.['promoted'] === 'boolean' ? item['promoted'] : null,
        isClosed: typeof item?.['is_closed'] === 'boolean' ? item['is_closed'] : null,
        isReserved: typeof item?.['is_reserved'] === 'boolean' ? item['is_reserved'] : null,
        brand: textOrNull(item?.['brand']),
        size: textOrNull(item?.['size']),
        metrics: {
          views: countOrNull(item?.['view_count']),
          favorites: countOrNull(item?.['favourite_count']),
          observedAt,
        },
      },
    });
  }
  const conversations = new Set<string>();
  const previousById = new Map(previousConversations.map((entry) => [entry.externalId, entry]));
  for (const raw of conversationValues) {
    const conversation = recordOrNull(raw);
    const id = identifierOrNull(conversation?.['id']);
    if (!id || conversations.has(id)) continue;
    conversations.add(id);
    const other = recordOrNull(conversation?.['opposite_user']);
    const sourceVersion = dateOrFallback(conversation?.['updated_at'], '');
    const sourceUpdatedAt = sourceVersion || observedAt;
    const previous = previousById.get(id);
    const detailAttemptedAt =
      (!sourceVersion || previous?.sourceUpdatedAt === sourceVersion) &&
      typeof previous?.detailAttemptedAt === 'string' &&
      Number.isFinite(Date.parse(previous.detailAttemptedAt))
        ? previous.detailAttemptedAt
        : undefined;
    const reusable =
      previous?.sourceUpdatedAt === sourceUpdatedAt &&
      Number.isFinite(Date.parse(previous.detailCheckedAt ?? ''));
    const keepActivity =
      reusable ||
      (isUnavailableItemText(conversation?.['description']) &&
        previous !== undefined &&
        Number.isFinite(Date.parse(previous.occurredAt ?? '')));
    const activityAt = keepActivity ? (previous?.occurredAt ?? sourceUpdatedAt) : sourceUpdatedAt;
    const item = parseConversationItem(conversation);
    entries.push({
      kind: 'conversation',
      externalId: id,
      sortAt: activityAt,
      body: {
        ...(isMessagingId(conversation?.['messagingId'])
          ? { messagingId: conversation['messagingId'] }
          : {}),
        title: textOrNull(other?.['login']) ?? 'Gespräch',
        text: keepActivity ? (previous?.text ?? null) : textOrNull(conversation?.['description']),
        occurredAt: keepActivity ? (previous?.occurredAt ?? null) : sourceUpdatedAt,
        sourceUpdatedAt,
        detailCheckedAt: reusable ? previous.detailCheckedAt : null,
        ...(detailAttemptedAt === undefined ? {} : { detailAttemptedAt }),
        unread: typeof conversation?.['unread'] === 'boolean' ? conversation['unread'] : null,
        imageUrl: imageUrlOrNull(recordOrNull(other?.['photo'])?.['url']),
        partnerId: identifierOrNull(other?.['id']),
        itemId: item.itemId ?? (reusable ? identifierOrNull(previous.itemId) : null),
        itemTitle: item.itemTitle ?? (reusable ? textOrNull(previous.itemTitle) : null),
        itemImageUrl:
          item.itemImageUrl ?? (reusable ? imageUrlOrNull(previous.itemImageUrl) : null),
        itemPrice: item.itemPrice ?? (reusable ? decimalOrNull(previous.itemPrice) : null),
        itemCurrency:
          item.itemCurrency ??
          (reusable && /^[A-Z]{3}$/.test(previous.itemCurrency ?? '')
            ? previous.itemCurrency
            : null),
        transactionStatus:
          item.transactionStatus ?? (reusable ? textOrNull(previous.transactionStatus) : null),
        ...(reusable && previous?.saleTrackingVersion
          ? { saleTrackingVersion: previous.saleTrackingVersion }
          : {}),
        ...(previous?.saleTransactionId && previous.saleSellerId
          ? { saleTransactionId: previous.saleTransactionId, saleSellerId: previous.saleSellerId }
          : {}),
        ...(previous?.shippingCarrier ? { shippingCarrier: previous.shippingCarrier } : {}),
      },
    });
  }
  const sales = new Set<string>();
  const rejectedSaleIds = new Set<string>();
  const messageIds = new Set<string>();
  for (const raw of detailValues) {
    const detail = recordOrNull(raw);
    const conversation = recordOrNull(detail?.['conversation']);
    const conversationId = identifierOrNull(conversation?.['id']);
    if (!conversationId || !conversations.has(conversationId)) continue;
    const conversationEntry = entries.find(
      (entry) => entry.kind === 'conversation' && entry.externalId === conversationId,
    );
    if (conversationEntry) {
      conversationEntry.body['partnerId'] =
        identifierOrNull(recordOrNull(conversation?.['opposite_user'])?.['id']) ??
        conversationEntry.body['partnerId'];
      conversationEntry.body['detailCheckedAt'] = observedAt;
      for (const [field, value] of Object.entries(parseConversationItem(conversation))) {
        if (value !== null) conversationEntry.body[field] = value;
      }
    }
    let latestMessageAt: string | null = null;
    const messages = Array.isArray(conversation?.['messages']) ? conversation['messages'] : [];
    const previous = previousById.get(conversationId);
    for (const rawMessage of messages) {
      const message = recordOrNull(rawMessage);
      const entity = recordOrNull(message?.['entity']);
      const providerTime = negotiationProviderTime(message?.['created_at_ts'], observedAt);
      const sentAt = providerTime ?? dateOrFallback(message?.['created_at_ts'], observedAt);
      const sourceType = textOrNull(message?.['entity_type']);
      const sourceTitle = textOrNull(entity?.['title']) ?? sourceType ?? 'Nachricht';
      const sourceText =
        messageText(entity) ??
        textOrNull(entity?.['title']) ??
        textOrNull(entity?.['status_title']);
      const isDeliveryNotice =
        (sourceType === 'status_message' || sourceType === 'action_message') &&
        ['Geliefert', 'Sendung zugestellt'].includes(sourceTitle) &&
        sourceText === sourceTitle;
      const messageType = isDeliveryNotice ? 'status_message' : sourceType;
      const title = isDeliveryNotice ? 'Geliefert' : sourceTitle;
      const text = isDeliveryNotice ? 'Geliefert' : sourceText;
      const eventGroup = isDeliveryNotice ? null : textOrNull(message?.['event_group']);
      const eventType = isDeliveryNotice ? null : textOrNull(message?.['event_type']);
      const isSystemMessage = ['status_message', 'action_message', 'payment_message'].includes(
        messageType ?? '',
      );
      const senderId =
        identifierOrNull(entity?.['user_id']) ?? identifierOrNull(entity?.['sender_id']);
      const direction = senderId ? (senderId === identity.id ? 'outbound' : 'inbound') : 'unknown';
      const priceLabel = ['offer_request_message', 'offer_message'].includes(messageType ?? '')
        ? offerPriceLabel(entity)
        : textOrNull(entity?.['price_label']);
      const photos = entity?.['photos'];
      const imageUrls = [
        ...new Set(
          entity?.['is_hidden'] !== true && Array.isArray(photos)
            ? photos.slice(0, 20).flatMap((rawPhoto) => {
                const photo = recordOrNull(rawPhoto);
                if (!photo || photo['is_hidden'] === true || photo['hidden_at'] != null) return [];
                const url = imageUrlOrNull(photo['url']);
                return url ? [url] : [];
              })
            : [],
        ),
      ];
      const id =
        identifierOrNull(message?.['id']) ??
        identifierOrNull(entity?.['id']) ??
        (message
          ? `event:${createHash('sha256')
              .update(
                JSON.stringify({
                  conversationId,
                  // Templates und Schaltflächen ändern sich, ohne ein neues Ereignis zu erzeugen.
                  ...(isSystemMessage
                    ? {
                        type: messageType,
                        createdAt: sentAt,
                        eventGroup,
                        eventType,
                        title,
                        text,
                        priceLabel,
                        direction,
                        imageUrls,
                      }
                    : {
                        type: message['entity_type'],
                        createdAt: message['created_at_ts'],
                        eventGroup: message['event_group'],
                        eventType: message['event_type'],
                        entity,
                      }),
                }),
              )
              .digest('hex')}`
          : null);
      if (!id || messageIds.has(id)) continue;
      messageIds.add(id);
      const entry: VintedImportEntry = {
        kind: 'message',
        externalId: id,
        parentExternalId: conversationId,
        sortAt: sentAt,
        body: {
          title,
          text,
          occurredAt: sentAt,
          direction,
          messageType,
          eventType,
          eventGroup,
          priceLabel,
          ...vintedOfferStatus(textOrNull(message?.['entity_type']), entity),
          ...(providerTime !== null
            ? (() => {
                const offer = readVintedNegotiationOffer(message, conversation, identity.id);
                return offer ? { negotiationOffer: offer } : {};
              })()
            : {}),
          ...(imageUrls.length ? { imageUrls } : {}),
        },
      };
      entries.push(entry);
      if (isUnavailableItemNotice(entry.body)) {
        if (
          conversationEntry &&
          latestMessageAt === null &&
          previous &&
          typeof previous.occurredAt === 'string' &&
          Number.isFinite(Date.parse(previous.occurredAt))
        ) {
          conversationEntry.body['text'] = previous.text;
          conversationEntry.body['occurredAt'] = previous.occurredAt;
          conversationEntry.sortAt = previous.occurredAt;
        }
        continue;
      }
      if (
        conversationEntry &&
        typeof entry.body['text'] === 'string' &&
        (latestMessageAt === null || sentAt >= latestMessageAt)
      ) {
        conversationEntry.body['text'] = entry.body['text'];
        conversationEntry.body['occurredAt'] = sentAt;
        conversationEntry.sortAt = sentAt;
        latestMessageAt = sentAt;
      }
    }
    const relation = recordOrNull(conversation?.['transaction']);
    const transaction = recordOrNull(recordOrNull(detail?.['transaction'])?.['transaction']);
    const saleId = identifierOrNull(transaction?.['id']);
    const purchase = readVintedNegotiationPurchase(
      transaction,
      conversation,
      identity.id,
      observedAt,
    );
    if (purchase)
      entries.push({
        kind: 'message',
        externalId: `event:${createHash('sha256')
          .update('purchase:' + purchase.event.transactionId)
          .digest('hex')}`,
        parentExternalId: conversationId,
        sortAt: purchase.occurredAt,
        body: {
          title: 'Kauf',
          text: null,
          occurredAt: purchase.occurredAt,
          direction: 'unknown',
          messageType: 'purchase',
          priceLabel: null,
          negotiationEvent: purchase.event,
        },
      });
    if (
      saleId &&
      identifierOrNull(relation?.['id']) === saleId &&
      identifierOrNull(transaction?.['seller_id']) === identity.id &&
      textOrNull(transaction?.['status_title']) === 'Angebot'
    )
      rejectedSaleIds.add(saleId);
    const sale = readVintedSale(
      {
        ...conversation,
        item_title: conversation?.['item_title'] ?? conversationEntry?.body['itemTitle'],
        item_id: conversation?.['item_id'] ?? conversationEntry?.body['itemId'],
      },
      transaction,
      identity.id,
      observedAt,
      previous?.saleTransactionId && previous.saleSellerId
        ? { transactionId: previous.saleTransactionId, sellerId: previous.saleSellerId }
        : undefined,
    );
    if (conversationEntry) {
      if (detail?.['saleTrackingChecked'] === true)
        conversationEntry.body['saleTrackingVersion'] = sale ? 3 : 2;
      else if (detail?.['saleTrackingChecked'] === false)
        delete conversationEntry.body['saleTrackingVersion'];
    }
    if (sale && !sales.has(sale.externalId)) {
      sales.add(sale.externalId);
      const shippingCarrier = parseVintedShippingCarrier({
        shipmentId: sale.body.shipmentId,
        name: detail?.['shippingCarrierName'],
      });
      const publication =
        !sale.body.isBundle && sale.body.itemCount === 1 && sale.body.itemIds.length === 1
          ? entries.find(
              (entry) => entry.kind === 'publication' && entry.externalId === sale.body.itemIds[0],
            )
          : undefined;
      entries.push({
        kind: 'sale',
        ...sale,
        body: {
          ...sale.body,
          imageUrl:
            sale.body.imageUrl ??
            (sale.body.itemIds.length === 1 &&
            sale.body.itemIds[0] === conversationEntry?.body['itemId']
              ? (conversationEntry?.body['itemImageUrl'] ?? null)
              : null),
          ...(shippingCarrier ? { shippingCarrierName: shippingCarrier.name } : {}),
          brand: publication?.body['brand'] ?? null,
          size: publication?.body['size'] ?? null,
        },
      });
      if (conversationEntry) {
        const sameSale =
          conversationEntry.body['saleTransactionId'] === sale.externalId &&
          conversationEntry.body['saleSellerId'] === identity.id;
        conversationEntry.body['saleTransactionId'] = sale.externalId;
        conversationEntry.body['saleSellerId'] = identity.id;
        if (shippingCarrier) conversationEntry.body['shippingCarrier'] = shippingCarrier;
        else if (!sameSale || sale.body.shipmentId)
          delete conversationEntry.body['shippingCarrier'];
      }
    }
  }
  if (areas.feedback.status === 'failed') delete entries[0]?.body['feedbacks'];
  const publicationFieldNames = vintedFieldNames(
    itemValues.map(recordOrNull).find(Boolean) ?? null,
  );
  return {
    identity,
    observedAt,
    entries,
    areas,
    rejectedSaleIds: [...rejectedSaleIds],
    ...(publicationFieldNames.length ? { publicationFieldNames } : {}),
  };
}

/** Feldnamen einer Anbieterantwort bis zur zweiten Ebene; niemals Werte. */
export function vintedFieldNames(value: Record<string, unknown> | null): string[] {
  const names = new Set<string>();
  const valid = (name: string) => /^[a-z0-9_]{1,40}$/.test(name);
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (!valid(key)) continue;
    names.add(key);
    const nested = recordOrNull(Array.isArray(entry) ? entry[0] : entry);
    for (const inner of Object.keys(nested ?? {})) if (valid(inner)) names.add(key + '.' + inner);
  }
  return [...names].sort().slice(0, 400);
}

interface SourceReadContext {
  count: number;
  blocked?: VintedImportRequestError;
  authorize: () => Promise<void>;
  browserFailures: VintedBrowserReadFailure[];
  sourceFailures: VintedSourceReadFailure[];
}

/** Angemeldete Vinted-Seite im Browser oder direkter Abruf ohne Browser. */
export type VintedReadSource = Page | VintedDirectReader;

function directItemPagePath(item: Record<string, unknown>, id: string): string {
  const validPath = new RegExp(`^/items/${id}(?:-[A-Za-z0-9._~%-]{1,200})?$`, 'i');
  const rawPath = item['path'];
  if (typeof rawPath === 'string' && validPath.test(rawPath)) return rawPath;
  const rawUrl = item['url'];
  if (typeof rawUrl === 'string') {
    try {
      const address = new URL(rawUrl);
      if (address.origin === 'https://www.vinted.de' && validPath.test(address.pathname))
        return address.pathname;
    } catch {
      // Ungültige Adressen fallen auf die numerische Artikelkennung zurück.
    }
  }
  return `/items/${id}`;
}

async function readDirectPublicationAge(
  source: VintedDirectReader,
  path: string,
  expectedId: string,
  context?: SourceReadContext,
): Promise<{ publicationAgeLabel: string | null; stop: boolean }> {
  if (context) context.count++;
  const response = await source.read(path, { optional: true });
  if (response.status === 429 || response.status === 403 || response.failure)
    return { publicationAgeLabel: null, stop: response.status === 429 || response.status === 403 };
  if (response.status !== 200 || response.isHtml !== true)
    return { publicationAgeLabel: null, stop: false };
  return {
    publicationAgeLabel: parseVintedItemPagePublicationAgeLabel(response.body, expectedId),
    stop: false,
  };
}

/** Übersetzt eine direkte Antwort in dieselbe Fehlerform wie der Abruf in der Vinted-Seite. */
async function readDirectJson(source: VintedDirectReader, path: string): Promise<unknown> {
  const response = await source.read(path);
  const area = /\/messaging\/main\/inbox/.test(path)
    ? 'inbox'
    : /\/conversations\//.test(path)
      ? 'messages'
      : path.startsWith('/api/v2/transactions/')
        ? 'sales'
        : undefined;
  const failure = (
    reason: VintedRequestFailure,
    issue?: VintedSourceReadFailure['issue'],
    retryAfter?: string,
  ) => ({
    flipbaseRequestFailure: reason,
    ...(retryAfter ? { retryAfter } : {}),
    ...(area && issue ? { sourceReadFailure: { area, issue, status: response.status } } : {}),
  });
  if (response.failure) return failure(response.failure);
  if (response.status === 429) {
    const raw = response.retryAfter?.trim() ?? '';
    const requested = /^\d{1,6}$/.test(raw) ? Date.now() + Number(raw) * 1000 : Date.parse(raw);
    return failure(
      'rate_limited',
      undefined,
      Number.isFinite(requested) ? new Date(requested).toISOString() : undefined,
    );
  }
  if (response.status >= 500) return failure('provider_unavailable');
  // Weiterleitungen folgt der direkte Abruf nicht; sie gelten wie jede andere Absage.
  if (response.status < 200 || response.status >= 300)
    return failure('invalid_response', 'http_status');
  if (!response.isJson) return failure('invalid_response', 'content_type');
  try {
    return JSON.parse(response.body);
  } catch {
    return failure('invalid_response', 'invalid_json');
  }
}

async function readVintedJson(
  page: VintedReadSource,
  path: string,
  context?: SourceReadContext,
  hasRetriedNavigation = false,
): Promise<unknown> {
  if (context?.blocked) throw context.blocked;
  if (context) context.count++;
  if (page instanceof VintedDirectReader)
    return checkedVintedJson(await readDirectJson(page, path), context);
  let result: unknown;
  let failure: VintedBrowserReadFailure | undefined;
  try {
    result = await page.evaluate(async (requestPath) => {
      const failure = (
        reason: VintedRequestFailure,
        issue?: VintedSourceReadFailure['issue'],
        status?: number,
      ) => {
        const area = requestPath.startsWith('https://api.vinted.de/messaging/main/inbox')
          ? 'inbox'
          : requestPath.startsWith('https://api.vinted.de/messaging/main/conversations/')
            ? 'messages'
            : requestPath.startsWith('/api/v2/transactions/')
              ? 'sales'
              : undefined;
        return {
          flipbaseRequestFailure: reason,
          ...(area && issue
            ? { sourceReadFailure: { area, issue, ...(status === undefined ? {} : { status }) } }
            : {}),
        };
      };
      let response: Response;
      try {
        response = await fetch(requestPath, {
          method: 'GET',
          credentials: 'include',
          ...(requestPath.startsWith('https://api.vinted.de/')
            ? { redirect: 'error' as const }
            : {}),
          headers: { Accept: requestPath.startsWith('/items/') ? 'text/html' : 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(requestPath.startsWith('/api/v2/shipments/') ? 2500 : 12_000),
        });
      } catch (error) {
        return failure(
          error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'network',
        );
      }
      if (response.status === 401) return failure('unauthorized');
      if (response.status === 403) {
        // Messpunkt: Bei der Profilabfrage festhalten, womit Vinted die Ablehnung begründet.
        if (requestPath !== '/api/v2/users/current') return failure('forbidden');
        let body: string;
        try {
          body = (await response.text()).slice(0, 65_536);
        } catch {
          body = '';
        }
        return {
          ...failure('forbidden'),
          forbiddenProfileResponse: { contentType: response.headers.get('content-type'), body },
        };
      }
      if (response.status === 429) {
        const raw = response.headers.get('Retry-After');
        const now = Date.now();
        const requested =
          raw && /^\d{1,6}$/.test(raw.trim())
            ? now + Number(raw) * 1000
            : raw
              ? Date.parse(raw)
              : NaN;
        const retryAfter =
          Number.isFinite(requested) &&
          requested > now &&
          requested <= now + 7 * 24 * 60 * 60 * 1000
            ? new Date(requested).toISOString()
            : undefined;
        return { ...failure('rate_limited'), ...(retryAfter ? { retryAfter } : {}) };
      }
      if (response.status >= 500) return failure('provider_unavailable');
      let origin: string;
      try {
        origin = new URL(response.url).origin;
      } catch {
        return failure('invalid_response', 'response_origin', response.status);
      }
      if (!response.ok) return failure('invalid_response', 'http_status', response.status);
      if (
        origin !==
        (requestPath.startsWith('https://api.vinted.de/messaging/main/')
          ? 'https://api.vinted.de'
          : 'https://www.vinted.de')
      )
        return failure('invalid_response', 'response_origin', response.status);
      if (
        !response.headers
          .get('content-type')
          ?.includes(requestPath.startsWith('/items/') ? 'text/html' : 'json')
      )
        return failure('invalid_response', 'content_type', response.status);
      try {
        if (requestPath.startsWith('/items/')) {
          const html = await response.text();
          if (html.length > 4 * 1024 * 1024) return failure('invalid_response');
          const document = new DOMParser().parseFromString(html, 'text/html');
          const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
          const expectedId = requestPath.slice('/items/'.length);
          const matchesItem = (url: string) => {
            const address = new URL(url, 'https://www.vinted.de');
            return (
              address.origin === 'https://www.vinted.de' &&
              new RegExp('^/items/' + expectedId + '(?:-|$)').test(address.pathname)
            );
          };
          if (!matchesItem(response.url) || !canonical || !matchesItem(canonical))
            return failure('invalid_response');
          const labels = document.querySelectorAll(
            '[data-testid="item-attributes-upload_date"] [itemprop="upload_date"]',
          );
          return {
            publicationAgeLabel: labels.length === 1 ? labels[0]?.textContent?.trim() : null,
          };
        }
        return await response.json();
      } catch {
        return failure('invalid_response', 'invalid_json', response.status);
      }
    }, path);
  } catch (error) {
    failure = classifyBrowserReadFailure(error);
  }
  // Firefox kann beim Dokumentwechsel den GET bereits als Netzwerkfehler melden,
  // bevor der alte Kontext endet. Nur ein tatsächlicher Wechsel erlaubt den zweiten Abruf.
  if (!hasRetriedNavigation && recordOrNull(result)?.['flipbaseRequestFailure'] === 'network') {
    const navigation = await page
      .waitForEvent?.('framenavigated', {
        predicate: (frame) => frame === page.mainFrame(),
        timeout: 500,
      })
      .catch(() => undefined);
    if (navigation) failure = 'navigation';
  }
  if (failure) {
    if (context && context.browserFailures.length < 8) context.browserFailures.push(failure);
    // Nur unterbrochene GETs im selben angemeldeten Dokument einmal wiederholen.
    if (failure === 'navigation' && !hasRetriedNavigation && !page.isClosed()) {
      await context?.authorize();
      try {
        // Der alte Ladezustand kann vor dem neuen Navigations-Commit noch "geladen" sein.
        const documentReady = await page.waitForFunction(
          () => document.readyState !== 'loading',
          undefined,
          { timeout: 12_000 },
        );
        await documentReady.dispose();
      } catch (loadError) {
        throw new VintedImportRequestError(
          'browser_context',
          undefined,
          classifyBrowserReadFailure(loadError),
        );
      }
      const address = new URL(page.url());
      if (
        address.origin === 'https://www.vinted.de' &&
        !address.pathname.startsWith('/member/login')
      ) {
        await context?.authorize();
        return readVintedJson(page, path, context, true);
      }
    }
    throw new VintedImportRequestError('browser_context', undefined, failure);
  }
  return checkedVintedJson(result, context);
}

/** Gibt eine gültige Antwort zurück oder wirft die festgehaltene Abrufstörung. */
function checkedVintedJson(result: unknown, context?: SourceReadContext): unknown {
  const reason = recordOrNull(result)?.['flipbaseRequestFailure'];
  if (
    reason === 'unauthorized' ||
    reason === 'forbidden' ||
    reason === 'rate_limited' ||
    reason === 'provider_unavailable' ||
    reason === 'invalid_response' ||
    reason === 'timeout' ||
    reason === 'network' ||
    reason === 'browser_context'
  ) {
    const requested = recordOrNull(result)?.['retryAfter'];
    const retryAfter =
      typeof requested === 'string' &&
      Number.isFinite(Date.parse(requested)) &&
      Date.parse(requested) > Date.now() &&
      Date.parse(requested) <= Date.now() + 7 * 24 * 60 * 60 * 1000
        ? new Date(requested).toISOString()
        : undefined;
    const sourceReadFailure = recordOrNull(result)?.['sourceReadFailure'];
    const forbiddenResponse = recordOrNull(recordOrNull(result)?.['forbiddenProfileResponse']);
    const error = new VintedImportRequestError(
      reason,
      retryAfter,
      undefined,
      isVintedSourceReadFailure(sourceReadFailure) ? sourceReadFailure : undefined,
      reason === 'forbidden' && forbiddenResponse
        ? readVintedForbiddenProfileResponse(
            typeof forbiddenResponse['contentType'] === 'string'
              ? forbiddenResponse['contentType']
              : null,
            typeof forbiddenResponse['body'] === 'string' ? forbiddenResponse['body'] : '',
          )
        : undefined,
    );
    if (
      context &&
      context.sourceFailures.length < 8 &&
      isVintedSourceReadFailure(sourceReadFailure)
    )
      context.sourceFailures.push(sourceReadFailure);
    if (context && (reason === 'rate_limited' || reason === 'forbidden')) context.blocked = error;
    throw error;
  }
  return result;
}

/**
 * Liest den Geldbeutel als letzten Abruf und getrennt vom Abrufkontext: Ein Fehler hier
 * sperrt keine weiteren Abrufe, pausiert keinen Zeitplan und bricht den Abgleich nicht ab.
 */
async function readVintedWallet(
  page: VintedReadSource,
  reads: SourceReadContext,
  observedAt: string,
): Promise<VintedWalletBalance | null> {
  if (reads.blocked) return null;
  // Eine abgelaufene Sitzungsfreigabe beendet den Abgleich wie bei jedem anderen Abruf.
  await atImportStage('profile', reads.authorize);
  reads.count++;
  try {
    return parseVintedWalletBalance(
      await readVintedJson(page, vintedWalletBalancePath),
      observedAt,
    );
  } catch (error) {
    if (error instanceof VintedDirectReadRejectedError) throw error;
    return null;
  }
}

export interface VintedStageProgress {
  readonly current: number;
  readonly total: number | null;
}

const maxPublicationAgeReadsPerSync = 30;
const maxDescriptionReadsPerSync = 30;
const descriptionRetryInterval = 60 * 60 * 1000;
const maxInitialConversationPages = 5;

async function readListPages(
  page: VintedReadSource,
  path: (number: number) => string | Promise<Record<string, unknown> | null>,
  key: string,
  authorize: () => Promise<void>,
  stage: VintedImportStage,
  context?: SourceReadContext,
  untilMessagingId?: string,
  options?: {
    maxPages?: number;
    treatLimitAsPartial?: boolean;
    onProgress?: (progress: VintedStageProgress) => Promise<void>;
  },
): Promise<{ values: unknown[]; result: VintedImportAreaResult }> {
  const values: unknown[] = [];
  const limit = options?.maxPages ?? 20;
  for (let number = 1; number <= limit; number++) {
    await atImportStage(stage, authorize);
    try {
      const request = path(number);
      const response = recordOrNull(
        typeof request === 'string' ? await readVintedJson(page, request, context) : await request,
      );
      const items = response?.[key];
      const pagination = recordOrNull(response?.['pagination']);
      const totalPages = countOrNull(pagination?.['total_pages']);
      const totalEntries = countOrNull(pagination?.['total_entries']);
      if (!Array.isArray(items) || items.length > 100 || totalPages === null)
        throw new VintedImportRequestError('invalid_response');
      if (totalPages < number) {
        // Beim Löschen kann die letzte Seite entfallen; ohne stabilen Listenabschluss nichts bereinigen.
        if (key === 'conversations' && items.length === 0)
          return {
            values,
            result: { status: number === 1 && totalPages === 0 ? 'complete' : 'partial' },
          };
        throw new VintedImportRequestError('invalid_response');
      }
      values.push(...items);
      await options?.onProgress?.({ current: values.length, total: totalEntries });
      // Unbekannte Zeilen bleiben ein Teilstand, selbst wenn die Pagination vollständig ist.
      if (
        items.some(
          (item) =>
            !(key === 'conversations' ? isMessagingId : identifierOrNull)(
              recordOrNull(item)?.['id'],
            ),
        )
      )
        return { values, result: { status: 'partial', failure: 'invalid_response' } };
      // Vinteds Postfach kündigt bei vollen Seiten fortlaufend eine weitere Seite an,
      // auch nach dem Listenende. Eine gültige leere Gesprächsseite beendet den Abruf.
      if (key === 'conversations' && items.length === 0)
        return { values, result: { status: 'complete' } };
      if (number >= totalPages) return { values, result: { status: 'complete' } };
      if (untilMessagingId && items.some((item) => recordOrNull(item)?.['id'] === untilMessagingId))
        return { values, result: { status: 'partial' } };
    } catch (error) {
      return { values, result: areaReadFailure(stage, error, number > 1) };
    }
  }
  return {
    values,
    result: options?.treatLimitAsPartial
      ? { status: 'partial' }
      : { status: 'partial', failure: 'invalid_response' },
  };
}

function isPermanentlyUnavailableConversation(error: VintedImportRequestError): boolean {
  const failure = error.sourceReadFailure;
  return (
    failure?.area === 'messages' &&
    failure.issue === 'http_status' &&
    (failure.status === 404 || failure.status === 410)
  );
}

function areaReadFailure(
  stage: VintedImportStage,
  error: unknown,
  partial: boolean,
): VintedImportAreaResult {
  if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
    throw new VintedImportReadError(stage, error);
  return {
    status: partial ? 'partial' : 'failed',
    failure: error.reason,
    ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
  };
}

function isVintedPortalConversation(relation: Record<string, unknown> | null): boolean {
  const messages = relation?.['messages'];
  return (
    Array.isArray(messages) &&
    messages.some((message) => recordOrNull(message)?.['entity_type'] === 'portal_message')
  );
}

/**
 * Prüft, ob im Browser nach einem HTTP-403-Fehler auf `/api/v2/users/current` gar keine
 * angemeldete Nutzer-Sitzung mehr vorliegt (fehlendes `access_token_web` oder Gast-Token
 * `scope: "public"` nach `/web/api/auth/expire-cookies`).
 */
export async function hasLoggedOutVintedAccessCookie(page: Page): Promise<boolean> {
  try {
    if (typeof page.context !== 'function') return false;
    const context = page.context();
    if (!context || typeof context.cookies !== 'function') return false;
    const cookies = await context.cookies('https://www.vinted.de/api/v2/users/current');
    const token = cookies.find((cookie) => cookie.name === 'access_token_web')?.value;
    if (!token) return true;
    const payload = recordOrNull(
      JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')),
    );
    return typeof payload?.['scope'] === 'string' && payload['scope'] !== 'user';
  } catch {
    return false;
  }
}

/** Liest das angemeldete Konto im Browser und wartet eine laufende Sitzungserneuerung ab. */
async function readBrowserProfile(
  page: Page,
  authorize: () => Promise<void>,
  reads: SourceReadContext,
  sessionRenewalWaitMs: number,
): Promise<unknown> {
  // Solange Vinted erneuert, wird nichts abgefragt: Die Abfrage würde abgelehnt, und die
  // Erneuerung soll ungestört zu Ende laufen.
  if (isVintedSessionRenewal(page)) {
    let isRenewed: boolean;
    try {
      isRenewed = await waitForVintedSessionRenewal(page, authorize, sessionRenewalWaitMs);
    } catch (loadError) {
      throw new VintedImportRequestError(
        'browser_context',
        undefined,
        classifyBrowserReadFailure(loadError),
      );
    }
    if (!isRenewed) throw new VintedImportRequestError('unauthorized');
  }
  try {
    return await readVintedJson(page, '/api/v2/users/current', reads);
  } catch (error) {
    if (error instanceof VintedImportRequestError && error.reason === 'forbidden') {
      // Vinted antwortet bei einer abgemeldeten Gast-Sitzung (`scope: "public"`) mit HTTP 403
      // (`code: 106`) statt 401. Das ist eine abgelaufene Anmeldung, keine Kontosperre.
      if (await hasLoggedOutVintedAccessCookie(page)) {
        recordVintedGuestDenial(page, error.restrictionProbe?.fields['code']);
        throw new VintedImportRequestError('unauthorized');
      }
    }
    if (!(error instanceof VintedImportRequestError) || error.reason !== 'unauthorized')
      throw error;
    // Die gespeicherte Anmeldung kann erst durch die Seiteninitialisierung
    // erneuert werden. Läuft Vinteds Erneuerung bereits, wird sie abgewartet;
    // sonst einmal neu laden. Danach höchstens drei Prüfungen.
    const currentUrl = new URL(page.url());
    if (
      currentUrl.origin !== 'https://www.vinted.de' ||
      currentUrl.pathname.startsWith('/member/login')
    )
      throw error;
    await authorize();
    if (!isVintedSessionRenewal(page)) {
      try {
        await page.goto('https://www.vinted.de/', { waitUntil: 'load', timeout: 20_000 });
      } catch (reloadError) {
        throw new VintedImportRequestError(
          'browser_context',
          undefined,
          classifyBrowserReadFailure(reloadError),
        );
      }
    }
    // Auch das Neuladen kann auf der Erneuerungsseite landen.
    let isRenewed: boolean;
    try {
      isRenewed = await waitForVintedSessionRenewal(page, authorize, sessionRenewalWaitMs);
    } catch (loadError) {
      throw new VintedImportRequestError(
        'browser_context',
        undefined,
        classifyBrowserReadFailure(loadError),
      );
    }
    if (!isRenewed) throw error;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await wait(750 * attempt);
      await authorize();
      if (
        new URL(page.url()).origin !== 'https://www.vinted.de' ||
        new URL(page.url()).pathname.startsWith('/member/login')
      )
        throw error;
      try {
        return await readVintedJson(page, '/api/v2/users/current', reads);
      } catch (retryError) {
        if (
          retryError instanceof VintedImportRequestError &&
          retryError.reason === 'forbidden' &&
          (await hasLoggedOutVintedAccessCookie(page))
        ) {
          recordVintedGuestDenial(page, retryError.restrictionProbe?.fields['code']);
          throw new VintedImportRequestError('unauthorized');
        }
        if (
          !(retryError instanceof VintedImportRequestError) ||
          retryError.reason !== 'unauthorized' ||
          attempt === 2
        )
          throw retryError;
      }
    }
    throw error;
  }
}

export async function readVintedAccountImport(
  page: VintedReadSource,
  authorize: () => Promise<void>,
  onStage?: (
    stage: 'profile' | 'publications' | 'conversations' | 'sales',
    progress?: VintedStageProgress,
  ) => Promise<void>,
  previousConversations: VintedConversationVersion[] = [],
  requestedConversation?: VintedConversationReadTarget,
  options: {
    sessionRenewalWaitMs?: number;
    previousPublications?: VintedPublicationVersion[];
  } = {},
): Promise<VintedAccountImport> {
  const sessionRenewalWaitMs = options.sessionRenewalWaitMs ?? vintedSessionRenewalWaitMs;
  const reads: SourceReadContext = { count: 0, authorize, browserFailures: [], sourceFailures: [] };
  await atImportStage('navigation', async () => {
    if (page instanceof VintedDirectReader) return;
    try {
      if (new URL(page.url()).origin === 'https://www.vinted.de') return;
    } catch {
      // Ein leerer Starttab benötigt zuerst die Vinted-Seite.
    }
    await page.goto('https://www.vinted.de/', { waitUntil: 'domcontentloaded', timeout: 20_000 });
  });
  const profile = await atImportStage('profile', async () => {
    await onStage?.('profile');
    await authorize();
    // Bei abgelehnter Anmeldung übernimmt der Browser die Erneuerung.
    return page instanceof VintedDirectReader
      ? readVintedJson(page, '/api/v2/users/current', reads)
      : readBrowserProfile(page, authorize, reads, sessionRenewalWaitMs);
  });
  const identity = await atImportStage('identity', async () => {
    const account = parseVintedAccountIdentity(profile);
    if (!account) throw new Error('Vinted-Anmeldung nicht bestätigt');
    if (requestedConversation && account.id !== requestedConversation.accountId)
      throw new Error('Vinted-Konto stimmt nicht überein');
    return account;
  });
  const accountBan = parseVintedAccountBan(profile);
  const accountRestrictionProbe = readVintedAccountRestrictionFields(profile);
  const isAccountBanned = accountBan?.banned === true;
  let observedAt = new Date().toISOString();
  if (!requestedConversation && !isAccountBanned) await onStage?.('publications');
  // Beim Öffnen eines Gesprächs oder bei einer Vinted-Kontosperre bleiben gespeicherte
  // Inserate und Bewertungen als Teilstand erhalten, während Postfach und Geldbeutel weiterlaufen.
  const items =
    requestedConversation || isAccountBanned
      ? { values: [], result: { status: 'partial' as const } }
      : await readListPages(
          page,
          (number) => wardrobePath(identity.id, number),
          'items',
          authorize,
          'publications',
          reads,
          undefined,
          {
            maxPages: vintedWardrobeMaxPages,
            onProgress: (progress) => onStage?.('publications', progress) ?? Promise.resolve(),
          },
        );
  if (
    items.values.some((item) => identifierOrNull(recordOrNull(item)?.['user_id']) !== identity.id)
  )
    items.result = { status: 'partial', failure: 'invalid_response' };
  const previousPublications = new Map(
    (options.previousPublications ?? []).map((entry) => [entry.externalId, entry]),
  );
  const publicationAges = new Map<
    string,
    {
      publicationAge: VintedPublicationAge | null;
      publicationAgeCheckedAt: string | null;
      createdAt: string | null;
      occurredAt: string | null;
    }
  >();
  const candidatesForAge = items.values
    .flatMap((raw) => {
      const item = recordOrNull(raw);
      const id = identifierOrNull(item?.['id']);
      if (!item || !id || identifierOrNull(item['user_id']) !== identity.id) return [];
      const state = publicationState(item);
      if (state === 'ended') return [];
      const previous = previousPublications.get(id);
      const wasDraft = previous?.publicationState === 'draft';
      const unpublished = state === 'draft' || state === 'hidden' || state === 'processing';
      const publicationAge =
        unpublished || wasDraft ? null : parseVintedPublicationAge(previous?.publicationAge);
      const createdAt =
        itemCreationTime(item, observedAt) ?? pastTimestampOrNull(previous?.createdAt, observedAt);
      const occurredAt =
        (state === 'active' || state === 'reserved') && !wasDraft
          ? pastTimestampOrNull(previous?.occurredAt, observedAt)
          : null;
      const checkedAt =
        unpublished || wasDraft ? null : pastTimestampOrNull(previous?.checkedAt, observedAt);
      publicationAges.set(id, {
        publicationAge,
        publicationAgeCheckedAt: checkedAt,
        createdAt,
        occurredAt,
      });
      // Die Erstellung eines Entwurfs belegt keine Veröffentlichung; das Anbieter-Alter ergänzen.
      return unpublished || occurredAt || publicationAge
        ? []
        : [
            {
              id,
              itemPath: directItemPagePath(item, id),
              checkedAt: Date.parse(checkedAt ?? '') || 0,
            },
          ];
    })
    .sort((left, right) => left.checkedAt - right.checkedAt);
  // Fehlende Altersangaben je Lauf begrenzen, damit große Konten (>400 Artikel) nicht in Vinteds
  // 429-Limit laufen; folgende Hintergrund-Abgleiche vervollständigen den Rest automatisch.
  const publicationAgeRetryInterval = 60 * 60 * 1000;
  for (const candidate of candidatesForAge
    .filter((entry) => Date.parse(observedAt) - entry.checkedAt >= publicationAgeRetryInterval)
    .slice(0, maxPublicationAgeReadsPerSync)) {
    if (
      reads.blocked ||
      (page instanceof VintedDirectReader && (page.rejection || page.isRateLimited))
    )
      break;
    await atImportStage('publications', authorize);
    const cached = publicationAges.get(candidate.id)!;
    cached.publicationAgeCheckedAt = observedAt;
    try {
      if (page instanceof VintedDirectReader) {
        const directAge = await readDirectPublicationAge(
          page,
          candidate.itemPath,
          candidate.id,
          reads,
        );
        cached.publicationAge =
          vintedPublicationAgeLabel(directAge.publicationAgeLabel, observedAt) ??
          cached.publicationAge;
        if (directAge.stop) break;
      } else {
        const detail = recordOrNull(await readVintedJson(page, `/items/${candidate.id}`, reads));
        cached.publicationAge =
          vintedPublicationAgeLabel(detail?.['publicationAgeLabel'], observedAt) ??
          cached.publicationAge;
      }
    } catch (error) {
      if (error instanceof VintedDirectReadRejectedError) throw error;
      if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
        throw new VintedImportReadError('publications', error);
      // Ein fehlendes Zusatzfeld macht die vollständige Kleiderschrankliste nicht unvollständig.
      if (reads.blocked) break;
    }
  }
  const descriptions = new Map<
    string,
    {
      text: string;
      textState: 'loaded';
      descriptionReadAt: string | null;
      descriptionSourceUpdatedAt: string | null;
    }
  >();
  const descriptionAttempts = new Map<string, string>();
  const descriptionCandidates: { id: string; updatedAt: string | null; attemptedAt: number }[] = [];
  for (const raw of items.values) {
    const item = recordOrNull(raw);
    const id = identifierOrNull(item?.['id']);
    if (
      !item ||
      !id ||
      identifierOrNull(item['user_id']) !== identity.id ||
      publicationState(item) === 'ended'
    )
      continue;
    const updatedAt =
      pastTimestampOrNull(item['updated_at_ts'], observedAt) ??
      pastTimestampOrNull(item['updated_at'], observedAt);
    const listedText = publicationDescription(item['description']);
    if (listedText !== null) {
      descriptions.set(id, {
        text: listedText,
        textState: 'loaded',
        descriptionReadAt: observedAt,
        descriptionSourceUpdatedAt: updatedAt,
      });
      continue;
    }
    const previous = previousPublications.get(id);
    const lastAttempt = pastTimestampOrNull(previous?.descriptionAttemptedAt, observedAt);
    if (lastAttempt) descriptionAttempts.set(id, lastAttempt);
    const cachedText = publicationDescription(previous?.description);
    const readAt = pastTimestampOrNull(previous?.descriptionReadAt, observedAt);
    const cachedVersion = pastTimestampOrNull(previous?.descriptionSourceUpdatedAt, observedAt);
    if (cachedText !== null)
      descriptions.set(id, {
        text: cachedText,
        textState: 'loaded',
        descriptionReadAt: readAt,
        descriptionSourceUpdatedAt: cachedVersion,
      });
    // Unveränderte Texte nicht mit jedem Intervall erneut laden. Ohne belastbare
    // Änderungsversion einmal täglich abgleichen, damit externe Änderungen sichtbar bleiben.
    const stale = !readAt || Date.parse(observedAt) - Date.parse(readAt) >= 24 * 60 * 60 * 1000;
    const attemptedAt = lastAttempt ? Date.parse(lastAttempt) : 0;
    if (
      (!lastAttempt || Date.parse(observedAt) - attemptedAt >= descriptionRetryInterval) &&
      (cachedText === null || (updatedAt !== null ? cachedVersion !== updatedAt : stale))
    )
      descriptionCandidates.push({ id, updatedAt, attemptedAt });
  }
  // Pro Durchlauf höchstens 30 fehlende Beschreibungen nachladen; der Rest folgt in den nächsten
  // regulären Abgleichen, ohne das Konto in Vinteds Rate-Limit zu treiben.
  for (const candidate of descriptionCandidates
    .sort((left, right) => left.attemptedAt - right.attemptedAt)
    .slice(0, maxDescriptionReadsPerSync)) {
    if (reads.blocked) break;
    await atImportStage('publications', authorize);
    descriptionAttempts.set(candidate.id, observedAt);
    try {
      // Derselbe GET wie in Vinteds eigener Bearbeitungsmaske, ohne Seitennavigation.
      const detail = recordOrNull(
        recordOrNull(
          await readVintedJson(page, `/api/v2/item_upload/items/${candidate.id}`, reads),
        )?.['item'],
      );
      const text = publicationDescription(detail?.['description']);
      if (
        !detail ||
        identifierOrNull(detail['id']) !== candidate.id ||
        (detail['user_id'] != null && identifierOrNull(detail['user_id']) !== identity.id) ||
        text === null
      )
        continue;
      descriptions.set(candidate.id, {
        text,
        textState: 'loaded',
        descriptionReadAt: observedAt,
        descriptionSourceUpdatedAt:
          candidate.updatedAt ??
          pastTimestampOrNull(detail['updated_at_ts'], observedAt) ??
          pastTimestampOrNull(detail['updated_at'], observedAt),
      });
    } catch (error) {
      if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
        throw new VintedImportReadError('publications', error);
      // Ein fehlgeschlagener Zusatzabruf darf den letzten bestätigten Text nicht löschen.
      if (
        reads.blocked ||
        ['timeout', 'network', 'provider_unavailable', 'browser_context'].includes(error.reason)
      )
        break;
    }
  }
  await onStage?.('conversations');
  const readInbox = createInboxReader((url) => readVintedJson(page, url, reads));
  const previousById = new Map(previousConversations.map((entry) => [entry.externalId, entry]));
  const inboxPages = new Map<string, number>();
  const mappedIds = new Map(
    previousConversations.flatMap((v) =>
      v.messagingId ? [[v.messagingId, v.externalId] as const] : [],
    ),
  );
  const messagingIds = new Map<string, string>();
  const preparedDetails = new Map<string, unknown>();
  const needsRequestedMapping =
    !!requestedConversation && !previousById.get(requestedConversation.externalId)?.messagingId;
  const conversations = await readListPages(
    page,
    async (number) => {
      const response = await readInbox(number);
      if (!response && reads.sourceFailures.length < 8)
        reads.sourceFailures.push({ area: 'inbox', issue: 'inbox_shape' });
      const rows = response?.['conversations'];
      if (Array.isArray(rows))
        for (const row of rows) {
          const key = recordOrNull(row)?.['id'];
          if (isMessagingId(key)) inboxPages.set(key, number);
        }
      return response;
    },
    'conversations',
    authorize,
    'conversations',
    reads,
    requestedConversation
      ? previousById.get(requestedConversation.externalId)?.messagingId
      : undefined,
    {
      // Beim Erst-Abgleich großer Postfächer (~2.000 Chats) zuerst die aktuellsten 5 Seiten
      // übernehmen, damit Vinteds 429-Limit nicht ausgelöst wird.
      ...(previousConversations.length === 0 && !requestedConversation
        ? { maxPages: maxInitialConversationPages, treatLimitAsPartial: true }
        : needsRequestedMapping
          ? { maxPages: 5 }
          : {}),
      onProgress: (progress) => onStage?.('conversations', progress) ?? Promise.resolve(),
    },
  );
  // Die Liste enthält nur UUIDs. Die alte Nummer kommt aus dem Detail desselben
  // Gesprächs. Unvollständig zugeordnete Listen dürfen nie den Bestand bereinigen.
  const mappingStarted = Date.now();
  let newLookups = 0;
  const resolved: unknown[] = [];
  const seenIds = new Set<string>();
  for (const raw of conversations.values) {
    const row = recordOrNull(raw);
    const key = row?.['id'];
    if (!isMessagingId(key)) continue;
    let id = mappedIds.get(key);
    if (
      !id &&
      (!requestedConversation || needsRequestedMapping) &&
      !reads.blocked &&
      (needsRequestedMapping ||
        row?.['unread'] === false ||
        identifierOrNull(recordOrNull(row?.['opposite_user'])?.['id'])) &&
      newLookups < 10 &&
      Date.now() - mappingStarted < 45_000
    ) {
      newLookups++;
      await atImportStage('messages', authorize);
      try {
        const detail = await readMessagingConversation(
          (url) => readVintedJson(page, url, reads),
          key,
          (path) => readVintedJson(page, path, reads),
        );
        id = identifierOrNull(detail?.conversation['id']) ?? undefined;
        if (id && detail) {
          const previous = previousById.get(id);
          if (previous?.messagingId && previous.messagingId !== key) id = undefined;
          else if (preparedDetails.has(id)) id = undefined;
          else preparedDetails.set(id, detail);
        }
        if (!id) {
          conversations.result = { status: 'partial', failure: 'invalid_response' };
          if (reads.sourceFailures.length < 8)
            reads.sourceFailures.push({ area: 'messages', issue: 'conversation_shape' });
        }
      } catch (error) {
        conversations.result = areaReadFailure('messages', error, true);
      }
    }
    if (!id || seenIds.has(id)) {
      if (!conversations.result.failure)
        conversations.result = id
          ? { status: 'partial', failure: 'invalid_response' }
          : { status: 'partial' };
      continue;
    }
    seenIds.add(id);
    mappedIds.set(key, id);
    messagingIds.set(id, key);
    inboxPages.set(id, inboxPages.get(key) ?? 1);
    resolved.push({ ...row, id, messagingId: key });
    if (needsRequestedMapping && id === requestedConversation!.externalId) break;
  }
  conversations.values = resolved;
  const areas: VintedImportAreas = {
    profile: { status: 'complete' },
    publications: items.result,
    conversations: conversations.result,
    // Details stammen aus sicher lesbaren Gesprächen, nicht aus einem vollständigen Ereignisfeed.
    messages: {
      status: conversations.result.status === 'failed' ? 'failed' : 'partial',
      ...(conversations.result.failure ? { failure: conversations.result.failure } : {}),
    },
    sales: {
      status: conversations.result.status === 'failed' ? 'failed' : 'partial',
      ...(conversations.result.failure ? { failure: conversations.result.failure } : {}),
    },
    feedback: { status: 'failed' },
  };
  const details: unknown[] = [];
  const eventBatches: MarketplaceInboxEventBatch[] = [];
  const detailAttempts = new Map<string, string>();
  const missingConversations = new Map<string, VintedImportRequestError>();
  const canReadDetail = () =>
    !reads.blocked && (requestedConversation !== undefined || Date.now() - mappingStarted < 45_000);
  let detailReads = newLookups;
  if (
    requestedConversation &&
    !conversations.values.some(
      (conversation) =>
        identifierOrNull(recordOrNull(conversation)?.['id']) === requestedConversation.externalId,
    )
  )
    throw new VintedImportReadError('messages', new VintedImportRequestError('invalid_response'));
  const candidateIds = new Set<string>();
  const candidates = conversations.values
    .flatMap((raw) => {
      const conversation = recordOrNull(raw);
      const id = identifierOrNull(conversation?.['id']);
      const wasUnread = conversation?.['unread'] === true;
      const partnerId = identifierOrNull(recordOrNull(conversation?.['opposite_user'])?.['id']);
      if (
        !id ||
        candidateIds.has(id) ||
        (!requestedConversation && conversation?.['unread'] !== false && (!wasUnread || !partnerId))
      )
        return [];
      candidateIds.add(id);
      const previous = previousById.get(id);
      const sourceUpdatedAt = dateOrFallback(conversation?.['updated_at'], '');
      const sameSource = !!sourceUpdatedAt && previous?.sourceUpdatedAt === sourceUpdatedAt;
      const now = Date.now();
      const pastTime = (value: string | null | undefined) => {
        const timestamp = Date.parse(value ?? '');
        return Number.isFinite(timestamp) && timestamp <= now ? timestamp : 0;
      };
      const checkedAt = sameSource ? pastTime(previous?.detailCheckedAt) : 0;
      // Ohne Anbieterversion zählt nur der Versuch für die Rotation, niemals eine Cachebestätigung.
      const attemptedAt =
        sameSource || !sourceUpdatedAt ? pastTime(previous?.detailAttemptedAt) : 0;
      const unavailablePreview = isUnavailableItemText(previous?.text);
      const salePreview = isSalePreview(conversation?.['description']);
      const needsSaleRecheck =
        previous?.saleTrackingVersion === 2 &&
        ((previous.saleSellerId === identity.id && !!previous.saleTransactionId) ||
          (previous.messagingId && !previous.saleTransactionId)) &&
        (salePreview || isSalePreview(previous.text));
      const freshlyChecked =
        sameSource &&
        (previous?.saleTrackingVersion === 3 ||
          (previous?.saleTrackingVersion === 2 && !needsSaleRecheck)) &&
        !unavailablePreview &&
        checkedAt > 0 &&
        now - checkedAt < 24 * 60 * 60 * 1000;
      // Ein neuer Verkauf nutzt einen vorhandenen Detailplatz. Die Vorschau ist kein Verkaufsbeleg.
      const newSalePreview = salePreview && !checkedAt && !attemptedAt;
      return [
        {
          id,
          wasUnread,
          partnerId,
          previous,
          skipForCache: !wasUnread && freshlyChecked,
          // Ungelesene Chats werden weiter gegengeprüft; eine frische Prüfung ist kein Rückstand.
          needsCatchUp: !freshlyChecked,
          // Fehlversuche derselben Version rotieren mit den alten Prüfungen, ohne Erfolg zu belegen.
          priority: newSalePreview ? -1 : attemptedAt || (checkedAt && !unavailablePreview) ? 1 : 0,
          checkedAt: Math.max(checkedAt, attemptedAt),
        },
      ];
    })
    .sort((left, right) => left.priority - right.priority || left.checkedAt - right.checkedAt);
  const detailReadLimit =
    candidates.filter((candidate) => candidate.needsCatchUp).length > 5 ? 10 : 5;
  let stopUnreadDetailReads = false;
  for (const { id, wasUnread, partnerId, previous, skipForCache } of candidates) {
    if (requestedConversation && id !== requestedConversation.externalId) continue;
    const prepared = preparedDetails.has(id);
    if (!requestedConversation && !prepared && (detailReads >= detailReadLimit || !canReadDetail()))
      continue;
    if (!requestedConversation && skipForCache && !preparedDetails.has(id)) continue;
    if (!requestedConversation && wasUnread && stopUnreadDetailReads) continue;
    await atImportStage('messages', authorize);
    if (!requestedConversation && !prepared && !canReadDetail()) continue;
    if (!prepared) detailReads++;
    detailAttempts.set(id, new Date(Date.now()).toISOString());
    let conversation: unknown;
    try {
      conversation =
        preparedDetails.get(id) ??
        (await readMessagingConversation(
          (url) => readVintedJson(page, url, reads),
          messagingIds.get(id) ?? '',
          (path) => readVintedJson(page, path, reads),
        ));
      const relation = recordOrNull(recordOrNull(conversation)?.['conversation']);
      if (identifierOrNull(relation?.['id']) !== id || !Array.isArray(relation?.['messages'])) {
        const sourceReadFailure = { area: 'messages', issue: 'conversation_shape' } as const;
        if (reads.sourceFailures.length < 8) reads.sourceFailures.push(sourceReadFailure);
        throw new VintedImportRequestError(
          'invalid_response',
          undefined,
          undefined,
          sourceReadFailure,
        );
      }
    } catch (error) {
      if (requestedConversation) throw new VintedImportReadError('messages', error);
      if (error instanceof VintedImportRequestError && error.reason === 'invalid_response') {
        missingConversations.set(id, error);
        continue;
      }
      areas.messages = areaReadFailure('messages', error, true);
      areas.sales = areaReadFailure('transaction', error, true);
      continue;
    }
    const detailObservedAt = new Date().toISOString();
    const relation = recordOrNull(recordOrNull(conversation)?.['conversation']);
    if (!requestedConversation && wasUnread) {
      await atImportStage('messages', authorize);
      let check: Record<string, unknown> | null;
      try {
        check = await readInbox(inboxPages.get(id) ?? 1);
      } catch (error) {
        if (!isAccountBanned) throw error;
        areas.messages = areaReadFailure('messages', error, true);
        stopUnreadDetailReads = true;
        continue;
      }
      const rows = check?.['conversations'];
      const same = Array.isArray(rows)
        ? rows.find((candidate) => recordOrNull(candidate)?.['id'] === messagingIds.get(id))
        : null;
      const inboxStillUnread = recordOrNull(same)?.['unread'] === true;
      const partnerMatches =
        identifierOrNull(recordOrNull(relation?.['opposite_user'])?.['id']) === partnerId;
      const detailPreservedUnread = relation?.['read_by_current_user'] === false;
      const allowPortalUnreadDetail =
        inboxStillUnread && (isAccountBanned || isVintedPortalConversation(relation));
      if (
        !inboxStillUnread ||
        (!allowPortalUnreadDetail && (!detailPreservedUnread || !partnerMatches))
      ) {
        // Liste und Detail können zeitlich auseinanderliegen. Den bisherigen Chat unverändert lassen.
        if (reads.sourceFailures.length < 8)
          reads.sourceFailures.push({
            area: 'messages',
            issue: !inboxStillUnread
              ? 'inbox_changed'
              : !partnerMatches
                ? 'partner_changed'
                : 'detail_read',
          });
        conversations.values = conversations.values.filter(
          (value) => identifierOrNull(recordOrNull(value)?.['id']) !== id,
        );
        conversations.result.status = 'partial';
        if (!areas.messages.failure) areas.messages.failure = 'invalid_response';
        stopUnreadDetailReads = true;
        continue;
      }
    }
    // Während des Abrufs eingegangene Meldungen zählen bereits vor dem Zwischenspeichern
    // des Gesprächs. Die spätere Ungelesen-Prüfung verschiebt die Zeitgrenze nicht.
    const batch = parseVintedInboxEvents(conversation, identity.id, detailObservedAt);
    eventBatches.push(batch);
    if (batch.events.some((event) => event.occurredAt > observedAt)) observedAt = detailObservedAt;
    const previousSale =
      previous?.saleTransactionId && previous.saleSellerId
        ? { transactionId: previous.saleTransactionId, sellerId: previous.saleSellerId }
        : undefined;
    const saleRead = vintedConversationSaleRead(relation, identity.id, observedAt, previousSale);
    const escrowOrderId = identifierOrNull(relation?.['escrowOrderId']);
    const orderSale =
      !!escrowOrderId &&
      (previousSale
        ? previousSale.transactionId === escrowOrderId && previousSale.sellerId === identity.id
        : batch.events.some((event) => event.notificationKind === 'sale_sold'));
    const transactionId = orderSale ? escrowOrderId : saleRead.transactionId;
    let transaction: unknown = null;
    if (
      transactionId &&
      canReadDetail() &&
      (!requestedConversation ||
        orderSale ||
        previousSale?.sellerId === identity.id ||
        readVintedSale(relation, null, identity.id, observedAt) !== null)
    ) {
      await atImportStage('transaction', authorize);
      if (canReadDetail())
        try {
          const response = await readVintedJson(
            page,
            `/api/v2/transactions/${transactionId}`,
            reads,
          );
          const current = recordOrNull(recordOrNull(response)?.['transaction']);
          const buyerId = identifierOrNull(current?.['buyer_id']);
          const valid = orderSale
            ? isVintedSellerOrder(current, transactionId, identity.id, id) &&
              current?.['user_msg_thread_id'] === messagingIds.get(id) &&
              buyerId !== null &&
              buyerId === identifierOrNull(recordOrNull(relation?.['opposite_user'])?.['id'])
            : isVintedConversationSaleTransaction(current, transactionId, identity.id);
          if (!valid) {
            if (reads.sourceFailures.length < 8)
              reads.sourceFailures.push({ area: 'sales', issue: 'transaction_shape' });
            throw new VintedImportRequestError('invalid_response');
          }
          // Der Chat nennt höchstens die Transaktionsnummer; Sendung und Aktionen stehen im Verkauf.
          if (relation && current) {
            const known = recordOrNull(relation['transaction']);
            relation['transaction'] = {
              ...known,
              id: transactionId,
              seller_id: current['seller_id'] ?? known?.['seller_id'],
              shipment_id: recordOrNull(current['shipment'])?.['id'],
              available_actions: current['available_actions'],
            };
          }
          transaction = response;
        } catch (error) {
          areas.sales = areaReadFailure('transaction', error, true);
        }
    }
    const conversationTransaction = recordOrNull(relation?.['transaction']);
    const shipmentId = identifierOrNull(conversationTransaction?.['shipment_id']);
    const shipment = recordOrNull(
      recordOrNull(recordOrNull(transaction)?.['transaction'])?.['shipment'],
    );
    const previousCarrier = previous?.shippingCarrier;
    const cachedCarrierName =
      previousCarrier &&
      previousCarrier.shipmentId === shipmentId &&
      previousSale?.transactionId === transactionId &&
      previousSale?.sellerId === identity.id
        ? previousCarrier.name
        : null;
    let shippingCarrierName = vintedCarrierName(shipment) ?? cachedCarrierName;
    // Im offenen Anforderungsformular kann Vinted den Versanddienst schon vor dem Schein liefern.
    if (
      !shippingCarrierName &&
      transaction &&
      shipmentId &&
      canReadDetail() &&
      (readVintedShippingLabelState(conversationTransaction, relation?.['messages']).action ||
        (requestedConversation && shipment?.['status_title'] === vintedShipmentInTransit))
    ) {
      await atImportStage('transaction', authorize);
      shippingCarrierName = vintedShippingCarrierName(
        await readVintedJson(page, `/api/v2/shipments/${shipmentId}/label_options`, reads).catch(
          () => null,
        ),
      );
    }
    details.push({
      ...recordOrNull(conversation),
      transaction,
      shippingCarrierName,
      saleTrackingChecked: transactionId
        ? transaction !== null
        : saleRead.canConfirmWithoutTransaction,
    });
  }
  if (missingConversations.size) {
    // Eine ungültige Detailantwort belegt keine Löschung; erst die vollständige Liste bestätigt die Entfernung.
    const current = await readListPages(
      page,
      createInboxReader((url) => readVintedJson(page, url, reads)),
      'conversations',
      authorize,
      'conversations',
      reads,
    );
    const currentIds = new Set(
      current.values.map((value) => {
        const key = recordOrNull(value)?.['id'];
        return isMessagingId(key) ? (mappedIds.get(key) ?? null) : null;
      }),
    );
    const removedIds = new Set<string>();
    const listConfirmed =
      current.result.status === 'complete' && !current.result.failure && !currentIds.has(null);
    for (const [id, error] of missingConversations) {
      if (listConfirmed && !currentIds.has(id)) {
        removedIds.add(id);
        reads.sourceFailures = reads.sourceFailures.filter(
          (failure) => failure !== error.sourceReadFailure,
        );
      } else if (listConfirmed && isPermanentlyUnavailableConversation(error)) {
        // Vinted listet das Gespräch weiter, liefert seine Details aber nicht mehr. Nur dieses
        // Gespräch bleibt mit seinen bisherigen Daten stehen; die Diagnose bleibt erhalten.
        continue;
      } else {
        if (!areas.messages.failure) areas.messages = areaReadFailure('messages', error, true);
        if (!areas.sales.failure) areas.sales = areaReadFailure('transaction', error, true);
      }
    }
    conversations.values = conversations.values.filter(
      (value) => !removedIds.has(identifierOrNull(recordOrNull(value)?.['id']) ?? ''),
    );
    if (
      current.result.status === 'complete' &&
      !current.result.failure &&
      (conversations.values.length !== currentIds.size ||
        conversations.values.some(
          (value) => !currentIds.has(identifierOrNull(recordOrNull(value)?.['id'])),
        ))
    )
      conversations.result.status = 'partial';
  }
  const feedbacks =
    requestedConversation || isAccountBanned
      ? { values: [], result: { status: 'partial' as const } }
      : await readListPages(
          page,
          (number) => `/api/v2/feedbacks?user_id=${identity.id}&page=${number}&per_page=20`,
          'user_feedbacks',
          authorize,
          'profile',
          reads,
        );
  areas.feedback = feedbacks.result;
  const wallet = requestedConversation ? null : await readVintedWallet(page, reads, observedAt);
  return atImportStage('parse', async () => {
    await onStage?.('sales');
    const snapshot = parseVintedAccountImport(
      identity,
      profile,
      items.values,
      conversations.values,
      details,
      observedAt,
      previousConversations,
      feedbacks.values,
      areas,
    );
    for (const entry of snapshot.entries) {
      const detailAttemptedAt =
        entry.kind === 'conversation' ? detailAttempts.get(entry.externalId) : undefined;
      if (detailAttemptedAt !== undefined) entry.body['detailAttemptedAt'] = detailAttemptedAt;
      const description =
        entry.kind === 'publication' ? descriptions.get(entry.externalId) : undefined;
      if (description) {
        Object.assign(entry.body, description);
        if (entry.body['listingSourceUpdatedAt'] === null && description.descriptionSourceUpdatedAt)
          entry.body['listingSourceUpdatedAt'] = description.descriptionSourceUpdatedAt;
      }
      const descriptionAttemptedAt =
        entry.kind === 'publication' ? descriptionAttempts.get(entry.externalId) : undefined;
      if (descriptionAttemptedAt !== undefined)
        entry.body['descriptionAttemptedAt'] = descriptionAttemptedAt;
      const age = entry.kind === 'publication' ? publicationAges.get(entry.externalId) : undefined;
      if (age) {
        Object.assign(entry.body, age);
        entry.sortAt = publicationSortTime(entry.body, observedAt);
      }
    }
    return {
      ...snapshot,
      ...(accountBan ? { accountBan } : {}),
      ...(accountRestrictionProbe ? { accountRestrictionProbe } : {}),
      inboxEvents: {
        version: 1,
        observedAt,
        events: eventBatches.flatMap((batch) => batch.events),
        complete:
          conversations.result.status === 'complete' &&
          (eventBatches.length > 0 || conversations.values.length === 0) &&
          eventBatches.every((batch) => batch.complete),
        coveredConversationIds: eventBatches.flatMap((batch) => batch.coveredConversationIds),
      },
      ...(wallet ? { wallet } : {}),
      sourceRequestCount: reads.count,
      ...(reads.browserFailures.length ? { browserReadFailures: reads.browserFailures } : {}),
      ...(reads.sourceFailures.length ? { sourceReadFailures: reads.sourceFailures } : {}),
    };
  });
}
