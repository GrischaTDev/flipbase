import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';

export type FavoriteChatMessageState =
  | 'queued'
  | 'claimed'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'outcome_unknown'
  | 'skipped'
  | 'cancelled';
export type FavoriteChatOfferState =
  | 'not_requested'
  | 'pending'
  | 'claimed'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'outcome_unknown'
  | 'skipped';

export interface FavoriteChatRequest {
  readonly origin: 'automation' | 'manual';
  readonly state: FavoriteChatMessageState;
  readonly offerState: FavoriteChatOfferState;
  readonly text: string | null;
  readonly offerPriceCents: number | null;
  readonly originalPriceCents: number | null;
  readonly errorCode: string | null;
  readonly offerErrorCode: string | null;
  readonly updatedAt: string;
}

/** Chat-Entwurf zu einem einzelnen Favoriten, bevor auf Vinted ein Gespräch besteht. */
export interface FavoriteChatDraft {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly notificationId: string;
  readonly accountName: string;
  readonly itemId: string;
  readonly actorId: string;
  readonly actorName: string | null;
  readonly actorAvatarUrl: string | null;
  readonly actorLastActiveAt: string | null;
  readonly actorFeedbackCount: number | null;
  readonly actorFeedbackReputation: number | null;
  readonly favoritedAt: string;
  readonly entryId: string;
  readonly title: string;
  readonly imageUrl: string | null;
  readonly priceCents: number | null;
  readonly currency: string | null;
  readonly available: boolean;
  readonly canSend: boolean;
  readonly canStart: boolean;
  readonly conversationId: string | null;
  readonly request: FavoriteChatRequest | null;
}

export interface FavoriteChatDraftScope {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly notificationId: string;
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
const externalId = /^[1-9][0-9]{0,31}$/u;
const messageStates = new Set<string>([
  'queued',
  'claimed',
  'sending',
  'sent',
  'failed',
  'outcome_unknown',
  'skipped',
  'cancelled',
]);
const offerStates = new Set<string>([
  'not_requested',
  'pending',
  'claimed',
  'sending',
  'sent',
  'failed',
  'outcome_unknown',
  'skipped',
]);

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MarketplaceResponseError();
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new MarketplaceResponseError();
  return value;
}
function optionalText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new MarketplaceResponseError();
  return value;
}
function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new MarketplaceResponseError();
  return value;
}
function timestamp(value: unknown): string {
  const result = text(value);
  if (Number.isNaN(Date.parse(result))) throw new MarketplaceResponseError();
  return result;
}
function cents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new MarketplaceResponseError();
  return value;
}
function httpsUrl(value: unknown): string | null {
  const result = optionalText(value);
  if (!result) return null;
  try {
    return new URL(result).protocol === 'https:' ? result : null;
  } catch {
    return null;
  }
}

function parseRequest(value: unknown): FavoriteChatRequest | null {
  if (value === null || value === undefined) return null;
  const request = record(value);
  const origin = request['origin'];
  const state = request['state'];
  const offerState = request['offerState'];
  if (
    (origin !== 'automation' && origin !== 'manual') ||
    typeof state !== 'string' ||
    !messageStates.has(state) ||
    typeof offerState !== 'string' ||
    !offerStates.has(offerState)
  )
    throw new MarketplaceResponseError();
  return {
    origin,
    state: state as FavoriteChatMessageState,
    offerState: offerState as FavoriteChatOfferState,
    text: optionalText(request['text']),
    offerPriceCents: cents(request['offerPriceCents']),
    originalPriceCents: cents(request['originalPriceCents']),
    errorCode: optionalText(request['errorCode']),
    offerErrorCode: optionalText(request['offerErrorCode']),
    updatedAt: timestamp(request['updatedAt']),
  };
}

export function parseFavoriteChatDraft(
  value: unknown,
  scope: FavoriteChatDraftScope,
): FavoriteChatDraft {
  const draft = record(value);
  if (
    draft['workspaceId'] !== scope.workspaceId ||
    draft['connectionId'] !== scope.connectionId ||
    draft['notificationId'] !== scope.notificationId
  )
    throw new MarketplaceResponseError();
  const itemId = text(draft['itemId']);
  const actorId = text(draft['actorId']);
  const entryId = text(draft['entryId']);
  const conversationId = optionalText(draft['conversationId']);
  if (
    !externalId.test(itemId) ||
    !externalId.test(actorId) ||
    !uuid.test(entryId) ||
    (conversationId !== null && !uuid.test(conversationId))
  )
    throw new MarketplaceResponseError();
  const price = draft['price'];
  if (price !== null && price !== undefined && (typeof price !== 'number' || price < 0))
    throw new MarketplaceResponseError();
  const currency = optionalText(draft['currency']);
  const rawActorName = optionalText(draft['actorName'])?.trim() ?? null;
  const actorName =
    rawActorName && rawActorName.length <= 120 && !/\p{Cc}/u.test(rawActorName)
      ? rawActorName
      : null;
  const rawLastActive = optionalText(draft['actorLastActiveAt']);
  const actorLastActiveAt =
    rawLastActive && Number.isFinite(Date.parse(rawLastActive)) ? rawLastActive : null;
  const rawFeedbackCount = draft['actorFeedbackCount'];
  const actorFeedbackCount =
    typeof rawFeedbackCount === 'number' &&
    Number.isSafeInteger(rawFeedbackCount) &&
    rawFeedbackCount >= 0
      ? rawFeedbackCount
      : null;
  const rawReputation = draft['actorFeedbackReputation'];
  const actorFeedbackReputation =
    typeof rawReputation === 'number' &&
    Number.isFinite(rawReputation) &&
    rawReputation >= 0 &&
    rawReputation <= 1
      ? rawReputation
      : null;
  return {
    ...scope,
    accountName: text(draft['accountName']),
    itemId,
    actorId,
    actorName,
    actorAvatarUrl: httpsUrl(draft['actorAvatarUrl']),
    actorLastActiveAt,
    actorFeedbackCount,
    actorFeedbackReputation,
    favoritedAt: timestamp(draft['favoritedAt']),
    entryId,
    title: text(draft['title']),
    imageUrl: httpsUrl(draft['imageUrl']),
    priceCents: typeof price === 'number' ? Math.round(price * 100) : null,
    currency: currency && /^[A-Z]{3}$/u.test(currency) ? currency : null,
    available: bool(draft['available']),
    canSend: bool(draft['canSend']),
    canStart: bool(draft['canStart']),
    conversationId,
    request: parseRequest(draft['request']),
  };
}

/** Gleiche Grenzen wie beim Versand: mindestens die Hälfte, unter dem vollen Preis. */
export function validateFavoriteOfferPrice(price: number | null, original: number): number | null {
  if (
    price === null ||
    !Number.isFinite(price) ||
    Math.abs(price * 100 - Math.round(price * 100)) > 1e-7
  )
    return null;
  const result = Math.round(price * 100);
  return result >= Math.ceil(original / 2) && result < original ? result : null;
}

/** Preis nach Nachlass, auf volle Cent abgerundet wie beim automatischen Angebot. */
export function favoriteOfferPriceAfterDiscount(original: number, percent: number): number {
  return Math.floor((original * (100 - percent)) / 100);
}

export function isFavoriteChatMessagePending(state: FavoriteChatMessageState): boolean {
  return state === 'queued' || state === 'claimed' || state === 'sending';
}
export function isFavoriteChatOfferPending(request: FavoriteChatRequest): boolean {
  return (
    request.offerPriceCents !== null &&
    (isFavoriteChatMessagePending(request.state) ||
      (request.state === 'sent' &&
        (request.offerState === 'not_requested' ||
          request.offerState === 'pending' ||
          request.offerState === 'claimed' ||
          request.offerState === 'sending')))
  );
}

/** Dieselben Zeichen, die der Browser-Versand ablehnt (Steuerzeichen außer Tab, Zeilenumbruch und Wagenrücklauf). */
export function hasForbiddenMessageCharacters(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 1 && code <= 31 && code !== 9 && code !== 10 && code !== 13) return true;
  }
  return false;
}
