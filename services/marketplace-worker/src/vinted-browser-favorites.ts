import type { Page } from 'playwright';
import type {
  MarketplaceFavoriteMessageCommand,
  MarketplaceFavoriteMessageResult,
  MarketplaceFavoriteOfferCommand,
  MarketplaceFavoriteOfferResult,
} from '../../../supabase/functions/_shared/marketplace-message-contracts.d.ts';
import { readVintedCsrfToken } from './vinted-browser-messages.ts';
import { isVintedSessionRenewal } from './vinted-session-renewal.ts';
import { hasLoggedOutVintedAccessCookie } from './vinted-profile-import.ts';
import { VintedImportRequestError } from './vinted-account-import-errors.ts';
import type { VintedReadSource } from './vinted-source-read.ts';
import { VintedDirectReader } from './vinted-direct-reader.ts';
import {
  createInboxReader,
  isMessagingId,
  readMessagingConversation,
} from './vinted-inbox-events.ts';
export interface VintedFavoriteEvent {
  readonly externalId: string;
  readonly actorId: string;
  readonly itemId: string;
  readonly eventAt: string;
  readonly actorName?: string;
  readonly actorAvatarUrl?: string;
  readonly actorLastActiveAt?: string;
  readonly actorFeedbackCount?: number;
  readonly actorFeedbackReputation?: number;
}
export interface VintedFavoriteReadOptions {
  readonly knownActorIds?: readonly string[];
}
export async function readVintedFavoriteEvents(
  page: VintedReadSource,
  accountId: string,
  authorize: () => Promise<void>,
  options?: VintedFavoriteReadOptions,
): Promise<VintedFavoriteEvent[]> {
  try {
    return await readFavoriteEvents(page, accountId, authorize, options);
  } catch (error) {
    if (!(error instanceof FavoriteRequestError)) throw error;
    const reason =
      error.code === 'login_required' || error.code === 'identity_changed'
        ? 'unauthorized'
        : error.code === 'rate_limited'
          ? 'rate_limited'
          : error.code === 'challenge_required' || error.code === 'provider_rejected'
            ? 'forbidden'
            : error.code === 'authorization_expired'
              ? 'browser_context'
              : error.code === 'timeout'
                ? 'timeout'
                : error.code === 'provider_unavailable'
                  ? 'provider_unavailable'
                  : 'invalid_response';
    throw new VintedImportRequestError(reason, error.retryAfter);
  }
}

interface FavoriteActorProfile {
  readonly actorName?: string;
  readonly actorAvatarUrl?: string;
  readonly actorLastActiveAt?: string;
  readonly actorFeedbackCount?: number;
  readonly actorFeedbackReputation?: number;
}

const maxFavoriteProfilesPerSync = 8;
const maxFavoriteProfileAgeMs = 30 * 24 * 60 * 60 * 1000;

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function parseActorName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120 || hasControlCharacters(trimmed)) return undefined;
  return trimmed;
}

function parseActorAvatarUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || hasControlCharacters(value))
    return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}

function parseActorTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

function parseActorProfile(
  actorId: string,
  payload: Record<string, unknown>,
): FavoriteActorProfile | null {
  const user = record(payload['user']);
  if (identifier(user['id']) !== actorId) return null;
  const actorName = parseActorName(user['login']);
  const actorAvatarUrl = parseActorAvatarUrl(record(user['photo'])['url']);
  const actorLastActiveAt = parseActorTimestamp(user['last_loged_on_ts']);
  const rawCount = user['feedback_count'];
  const actorFeedbackCount =
    typeof rawCount === 'number' &&
    Number.isSafeInteger(rawCount) &&
    rawCount >= 0 &&
    rawCount <= 10_000_000
      ? rawCount
      : undefined;
  const rawReputation = user['feedback_reputation'];
  const actorFeedbackReputation =
    typeof rawReputation === 'number' &&
    Number.isFinite(rawReputation) &&
    rawReputation >= 0 &&
    rawReputation <= 1
      ? Math.round(rawReputation * 10000) / 10000
      : undefined;
  if (
    actorName === undefined &&
    actorAvatarUrl === undefined &&
    actorLastActiveAt === undefined &&
    actorFeedbackCount === undefined &&
    actorFeedbackReputation === undefined
  )
    return null;
  return {
    ...(actorName !== undefined ? { actorName } : {}),
    ...(actorAvatarUrl !== undefined ? { actorAvatarUrl } : {}),
    ...(actorLastActiveAt !== undefined ? { actorLastActiveAt } : {}),
    ...(actorFeedbackCount !== undefined ? { actorFeedbackCount } : {}),
    ...(actorFeedbackReputation !== undefined ? { actorFeedbackReputation } : {}),
  };
}

async function readFavoriteEvents(
  page: VintedReadSource,
  accountId: string,
  authorize: () => Promise<void>,
  options?: VintedFavoriteReadOptions,
): Promise<VintedFavoriteEvent[]> {
  const source = requestsFor(page, accountId, authorize);
  await source.identify();
  const events = new Map<string, VintedFavoriteEvent>();
  for (let pageNumber = 1; pageNumber <= 2; pageNumber++) {
    const response = await source.request(
      `/web/api/notifications/notifications?page=${pageNumber}&per_page=100&mark_as_read=false`,
    );
    const notifications = response['notifications'];
    if (!Array.isArray(notifications) || notifications.length > 100)
      throw new FavoriteRequestError('invalid_response');
    for (const input of notifications) {
      const notification = record(input);
      if (notification['entry_type'] !== 20) continue;
      const link = typeof notification['link'] === 'string' ? notification['link'] : '';
      const actorId = identifier(
          link.match(/(?:[?&])(?:offering_id|user_id)=([1-9][0-9]{0,31})(?:&|$)/)?.[1],
        ),
        itemId = identifier(notification['subject_id']);
      if (!actorId || !itemId || !/\/(?:want_it|messaging)(?:\/|\?|$)/.test(link)) continue;
      const externalId = notification['id'],
        updatedAt = notification['updated_at'];
      if (
        typeof externalId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(externalId) ||
        typeof updatedAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T/.test(updatedAt) ||
        !Number.isFinite(Date.parse(updatedAt)) ||
        Date.parse(updatedAt) > Date.now() + 60000
      )
        throw new FavoriteRequestError('invalid_response');
      if (actorId !== accountId) {
        const event = { externalId, actorId, itemId, eventAt: new Date(updatedAt).toISOString() };
        const previous = events.get(externalId);
        if (previous && JSON.stringify(previous) !== JSON.stringify(event))
          throw new FavoriteRequestError('invalid_response');
        events.set(externalId, event);
      }
    }
    if (
      notifications.length < 100 ||
      Number(record(response['pagination'])['total_pages']) <= pageNumber
    )
      break;
  }
  await source.identify();
  const sorted = [...events.values()].sort((left, right) =>
    left.eventAt.localeCompare(right.eventAt),
  );
  // Nutzerdaten der neuesten, noch unbekannten Favoriten direkt mitlesen; einzelne Profilfehler brechen den Abruf nicht ab.
  const knownActors = new Set(options?.knownActorIds ?? []);
  const cutoffMs = Date.now() - maxFavoriteProfileAgeMs;
  const targetActorIds: string[] = [];
  const seenActors = new Set<string>();
  for (
    let index = sorted.length - 1;
    index >= 0 && targetActorIds.length < maxFavoriteProfilesPerSync;
    index--
  ) {
    const candidate = sorted[index];
    if (
      !candidate ||
      knownActors.has(candidate.actorId) ||
      seenActors.has(candidate.actorId) ||
      Date.parse(candidate.eventAt) < cutoffMs
    )
      continue;
    seenActors.add(candidate.actorId);
    targetActorIds.push(candidate.actorId);
  }
  if (!targetActorIds.length) return sorted;
  const profiles = new Map<string, FavoriteActorProfile>();
  for (const actorId of targetActorIds) {
    if (page instanceof VintedDirectReader && (page.rejection || page.isRateLimited)) break;
    try {
      const payload = await source.readOptional(`/api/v2/users/${actorId}`);
      if (!payload) continue;
      const profile = parseActorProfile(actorId, payload);
      if (profile) profiles.set(actorId, profile);
    } catch (error) {
      if (
        error instanceof FavoriteRequestError &&
        ['rate_limited', 'authorization_expired', 'login_required', 'challenge_required'].includes(
          error.code,
        )
      )
        break;
    }
  }
  if (!profiles.size) return sorted;
  return sorted.map((event) => {
    const profile = profiles.get(event.actorId);
    return profile ? { ...event, ...profile } : event;
  });
}

function record(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}
function identifier(input: unknown): string | null {
  const candidate =
    typeof input === 'number' && Number.isSafeInteger(input) ? String(input) : input;
  return typeof candidate === 'string' && /^[1-9][0-9]{0,31}$/.test(candidate) ? candidate : null;
}
// Große Konten haben über 1000 Inserate und Gespräche. Die Grenze verhindert nur eine
// endlose Abfrage; erst danach gilt die Quelle als unvollständig (`source_partial`).
const scanPageLimit = 150;
const messagingUrl = 'https://api.vinted.de/messaging/main';
function normalizeLineEndings(value: unknown): string | null {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : null;
}
function nonEmptyToken(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 512 &&
    !/[\r\n]/.test(value)
    ? value.trim()
    : undefined;
}
class FavoriteRequestError extends Error {
  readonly code: string;
  readonly rejected: boolean;
  readonly retryAfter?: string;
  constructor(code: string, rejected = false, retryAfter?: string) {
    super(code);
    this.code = code;
    this.rejected = rejected;
    this.retryAfter = retryAfter;
  }
}
function validCommand(accountId: string, command: MarketplaceFavoriteMessageCommand): boolean {
  return (
    !!identifier(accountId) &&
    !!identifier(command.recipientId) &&
    !!identifier(command.itemId) &&
    command.recipientId !== accountId &&
    typeof command.text === 'string' &&
    command.text.trim().length > 0 &&
    command.text.length <= 2000 &&
    ![...command.text].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 && code !== 9 && code !== 10 && code !== 13;
    })
  );
}
/** Lesender Abruf ohne Browser; Ablehnungen meldet die Quelle selbst für den Wechsel zum Browser. */
async function directPayload(
  source: VintedDirectReader,
  path: string,
  optional = false,
): Promise<Record<string, unknown>> {
  const response = await source.read(path, optional ? { optional: true } : undefined);
  if (response.failure)
    throw new FavoriteRequestError(
      response.failure === 'timeout' ? 'timeout' : 'provider_unavailable',
    );
  if (response.status === 429)
    throw new FavoriteRequestError('rate_limited', true, response.retryAfter ?? undefined);
  if (response.status >= 500) throw new FavoriteRequestError('provider_unavailable');
  if (response.status < 200 || response.status >= 300 || !response.isJson)
    throw new FavoriteRequestError('invalid_response');
  try {
    return record(JSON.parse(response.body));
  } catch {
    throw new FavoriteRequestError('invalid_response');
  }
}
function requestsFor(page: VintedReadSource, accountId: string, authorize: () => Promise<void>) {
  async function assertAuthorized() {
    try {
      await authorize();
    } catch {
      throw new FavoriteRequestError('authorization_expired');
    }
    if (page instanceof VintedDirectReader) return;
    try {
      if (new URL(page.url()).origin === 'https://www.vinted.de') return;
    } catch {
      /* Eine unbestätigte Browserseite besitzt keine Versandfreigabe. */
    }
    throw new FavoriteRequestError('login_required');
  }
  async function csrf() {
    await assertAuthorized();
    // Schreibaktionen brauchen immer den Browser.
    if (page instanceof VintedDirectReader) throw new FavoriteRequestError('login_required');
    if (isVintedSessionRenewal(page)) throw new FavoriteRequestError('provider_unavailable');
    const token = await readVintedCsrfToken(page);
    if (typeof token !== 'string' || !token.trim() || token.length > 512 || /[\r\n]/.test(token))
      throw new FavoriteRequestError('login_required');
    return token;
  }
  async function requestWithMeta(
    path: string,
    body?: Record<string, unknown>,
    token?: string,
    readToken?: string,
    options?: { allowForbiddenRejection?: boolean },
  ): Promise<{ payload: Record<string, unknown>; readAfterWriteToken?: string }> {
    await assertAuthorized();
    if (page instanceof VintedDirectReader) {
      if (body) throw new FavoriteRequestError('login_required');
      return { payload: await directPayload(page, path) };
    }
    let response;
    try {
      response = await page.evaluate(
        async ({ path, body, token, readToken }) => {
          if (location.origin !== 'https://www.vinted.de')
            return { status: 401, json: false, payload: null, origin: null as string | null };
          const result = await fetch(path, {
            method: body ? 'POST' : 'GET',
            credentials: 'include',
            redirect: 'error',
            cache: 'no-store',
            headers: {
              Accept: 'application/json',
              ...(readToken ? { 'Read-After-Write-Token': readToken } : {}),
              ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': token ?? '' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(12000),
          });
          let origin: string | null = null;
          try {
            if (typeof result.url === 'string' && result.url) origin = new URL(result.url).origin;
          } catch {
            origin = null;
          }
          const json = result.headers.get('content-type')?.includes('application/json') ?? false;
          return {
            status: result.status,
            origin,
            json,
            payload: json ? await result.json().catch(() => null) : null,
            retryAfter: result.headers.get('retry-after') ?? undefined,
            readAfterWriteToken: result.headers.get('read-after-write-token') ?? undefined,
          };
        },
        { path, body, token, readToken },
      );
    } catch {
      throw new FavoriteRequestError('provider_unavailable');
    }
    if (response.status < 200 || response.status >= 300) {
      if (
        response.status === 403 &&
        path === '/api/v2/users/current' &&
        (await hasLoggedOutVintedAccessCookie(page))
      )
        throw new FavoriteRequestError('login_required');
      const forbiddenRejection =
        response.status === 403 &&
        options?.allowForbiddenRejection === true &&
        path.startsWith(`${messagingUrl}/`) &&
        response.json &&
        record(response.payload)['code'] === 'FORBIDDEN';
      throw new FavoriteRequestError(
        response.status === 401
          ? 'login_required'
          : response.status === 429
            ? 'rate_limited'
            : response.status === 403
              ? forbiddenRejection
                ? 'provider_rejected'
                : 'challenge_required'
              : response.status === 408
                ? 'timeout'
                : response.status >= 500
                  ? 'provider_unavailable'
                  : 'provider_rejected',
        response.status >= 400 && response.status < 500 && response.status !== 408,
        response.retryAfter,
      );
    }
    const expectedOrigin = path.startsWith('https://api.vinted.de/')
      ? 'https://api.vinted.de'
      : 'https://www.vinted.de';
    if (response.origin !== expectedOrigin || !response.json || response.payload === null)
      throw new FavoriteRequestError('invalid_response');
    return {
      payload: record(response.payload),
      readAfterWriteToken: nonEmptyToken(response.readAfterWriteToken),
    };
  }
  async function request(
    path: string,
    body?: Record<string, unknown>,
    token?: string,
    readToken?: string,
    options?: { allowForbiddenRejection?: boolean },
  ) {
    return (await requestWithMeta(path, body, token, readToken, options)).payload;
  }
  async function readOptional(path: string): Promise<Record<string, unknown> | null> {
    await assertAuthorized();
    if (page instanceof VintedDirectReader) {
      return await directPayload(page, path, true);
    }
    return (await requestWithMeta(path)).payload;
  }
  async function identify() {
    if (identifier(record((await request('/api/v2/users/current'))['user'])['id']) !== accountId)
      throw new FavoriteRequestError('identity_changed');
  }
  async function item(itemId: string) {
    for (let number = 1; number <= scanPageLimit; number++) {
      const response = await request(
        `/api/v2/wardrobe/${accountId}/items?page=${number}&per_page=20`,
      );
      const items = response['items'];
      const totalPages = record(response['pagination'])['total_pages'];
      if (
        !Array.isArray(items) ||
        items.length > 20 ||
        !Number.isSafeInteger(totalPages) ||
        Number(totalPages) < number
      )
        throw new FavoriteRequestError('invalid_response');
      const found = items.map(record).find((candidate) => identifier(candidate['id']) === itemId);
      if (found) return found;
      if (number >= Number(totalPages)) return null;
    }
    throw new FavoriteRequestError('source_partial');
  }
  async function hasConversation(recipientId: string) {
    const readInbox = createInboxReader(request);
    for (let number = 1; number <= scanPageLimit; number++) {
      const response = await readInbox(number);
      if (!response) throw new FavoriteRequestError('invalid_response');
      const conversations = response['conversations'];
      const totalPages = record(response['pagination'])['total_pages'];
      // Vinteds Postfach kündigt bei vollen Seiten stets eine weitere Seite an, auch nach
      // dem Listenende. Erst eine gültige leere Seite schließt die Liste sicher ab.
      if (Array.isArray(conversations) && conversations.length === 0) return false;
      if (
        !Array.isArray(conversations) ||
        !Number.isSafeInteger(totalPages) ||
        Number(totalPages) < number
      )
        throw new FavoriteRequestError('invalid_response');
      for (const candidate of conversations) {
        const row = record(candidate);
        const partner = identifier(record(row['opposite_user'])['id']);
        if (partner === recipientId) return true;
        if (partner) continue;

        // Nur bestätigte Verläufe mit Vinted selbst dürfen bei der Empfängerprüfung entfallen.
        const id = row['id'];
        if (!isMessagingId(id)) throw new FavoriteRequestError('source_partial');
        // Ungelesene Verläufe öffnet nur die Person selbst, sonst gälten sie bei Vinted als gelesen.
        if (row['unread'] !== false) throw new FavoriteRequestError('unread_support_chat');
        const detail = (await readMessagingConversation(request, id))?.conversation;
        if (
          detail?.['read_by_current_user'] !== true ||
          detail['opposite_user'] ||
          detail['transaction'] ||
          !isVintedSupportHistory(detail['messages'], accountId)
        )
          throw new FavoriteRequestError('source_partial');
      }
      if (number >= Number(totalPages)) return false;
    }
    throw new FavoriteRequestError('source_partial');
  }
  return { csrf, request, requestWithMeta, readOptional, identify, item, hasConversation };
}
/** Nachrichten von Vinted, Statusmeldungen und eigene Antworten; kein anderer Absender. */
function isVintedSupportHistory(messages: unknown, accountId: string): boolean {
  if (!Array.isArray(messages)) return false;
  const entries = messages.map(record);
  return (
    entries.some((message) => message['entity_type'] === 'portal_message') &&
    entries.every(
      (message) =>
        ['portal_message', 'action_message', 'status_message'].includes(
          String(message['entity_type']),
        ) ||
        (message['entity_type'] === 'message' &&
          identifier(record(message['entity'])['user_id']) === accountId),
    )
  );
}
// Nur sichere Lesefehler dürfen die Automatik erneut einreihen. Keine Texte oder Kontodaten protokollieren.
function preflightFailure(code: string, step: string): string {
  if (!['invalid_response', 'provider_unavailable', 'timeout'].includes(code)) return code;
  process.stderr.write(
    `${JSON.stringify({ event: 'vinted_favorite_preflight_failed', step, code })}\n`,
  );
  return code === 'invalid_response'
    ? 'favorite_preflight_invalid_response'
    : 'favorite_preflight_unavailable';
}

export async function sendVintedFavoriteMessage(
  page: Page,
  accountId: string,
  command: MarketplaceFavoriteMessageCommand,
  authorize: () => Promise<void>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<MarketplaceFavoriteMessageResult> {
  if (!validCommand(accountId, command)) return { outcome: 'failed', errorCode: 'invalid_command' };
  const requests = requestsFor(page, accountId, authorize);
  let step = 'identity';
  let beforeCreate = true;
  try {
    const token = await requests.csrf();
    await requests.identify();
    step = 'wardrobe';
    const item = await requests.item(command.itemId);
    if (!item || item['is_closed'] !== false || item['is_reserved'] === true)
      return { outcome: 'skipped', errorCode: 'inactive_item' };
    step = 'inbox';
    if (await requests.hasConversation(command.recipientId))
      return { outcome: 'skipped', errorCode: 'existing_conversation' };
    step = 'identity';
    await requests.identify();
    step = 'create';
    beforeCreate = false;
    const created = await requests.requestWithMeta(
      `${messagingUrl}/inquiries`,
      { item_ids: [command.itemId], receiver_id: command.recipientId },
      token,
      undefined,
      { allowForbiddenRejection: true },
    );
    const id = created.payload['conversation_id'];
    if (!isMessagingId(id)) throw new FavoriteRequestError('conversation_unconfirmed');
    const initialReadToken =
      nonEmptyToken(created.payload['read_after_write_token']) ?? created.readAfterWriteToken;
    const readConversation = async (initial: boolean, readToken?: string) => {
      const detail = await requests.request(
        `${messagingUrl}/conversations/${id}`,
        undefined,
        undefined,
        readToken,
        { allowForbiddenRejection: true },
      );
      const conversationId = identifier(detail['core_id_deprecated']);
      const partners = detail['opposite_users'];
      const partner =
        Array.isArray(partners) && partners.length === 1 ? record(record(partners[0])['data']) : {};
      const data = record(detail['data']);
      const items = data['items'];
      const item = Array.isArray(items) && items.length === 1 ? record(items[0]) : {};
      const transactionId = identifier(data['transaction_id']);
      const messages = detail['messages'];
      if (
        !conversationId ||
        detail['id'] !== id ||
        data['current_user_side'] !== 'seller' ||
        identifier(partner['id']) !== command.recipientId ||
        identifier(item['inventory_item_id']) !== command.itemId ||
        (item['is_deleted'] != null && item['is_deleted'] !== false) ||
        (created.payload['transaction_id'] != null &&
          (!transactionId || transactionId !== identifier(created.payload['transaction_id']))) ||
        !Array.isArray(messages) ||
        messages.some((message: unknown) => record(message)['conversation_id'] !== id)
      )
        throw new FavoriteRequestError('conversation_unconfirmed');
      if (initial && messages.length > 0) return { conversationId, transactionId, messages };
      if (detail['conversation_type'] !== 'inquiry')
        throw new FavoriteRequestError('conversation_unconfirmed');
      if (initial && detail['allow_reply'] !== true)
        throw new FavoriteRequestError('reply_not_allowed', true);
      return { conversationId, transactionId, messages };
    };
    step = 'conversation';
    const before = await readConversation(true, initialReadToken);
    if (before.messages.length) return { outcome: 'skipped', errorCode: 'existing_conversation' };
    step = 'identity';
    await requests.identify();
    step = 'reply';
    const reply = await requests.requestWithMeta(
      `${messagingUrl}/conversations/${id}/replies`,
      {
        content: command.text,
        is_personal_data_sharing_check_skipped: false,
        photo_temp_uuids: [],
      },
      token,
      undefined,
      { allowForbiddenRejection: true },
    );
    step = 'confirm';
    const replyId = reply.payload['id'];
    const replyData = record(reply.payload['data']);
    const replyType = reply.payload['message_type'];
    const expectedText = normalizeLineEndings(command.text);
    if (
      !isMessagingId(replyId) ||
      identifier(reply.payload['sender_id']) !== accountId ||
      (reply.payload['conversation_id'] != null && reply.payload['conversation_id'] !== id) ||
      (replyType != null && replyType !== 'reply_plain') ||
      normalizeLineEndings(replyData['content']) !== expectedText
    )
      throw new FavoriteRequestError('reply_unconfirmed');
    // Liefert POST .../replies bereits die numerische data.id samt Gesprächs-UUID,
    // ist der Versand direkt durch die Schreibantwort bestätigt (CORS legt Read-After-Write-Header nicht offen).
    const directExternalMessageId = identifier(replyData['id']);
    if (directExternalMessageId && reply.payload['conversation_id'] === id) {
      return {
        outcome: 'sent',
        externalMessageId: directExternalMessageId,
        conversationId: before.conversationId,
        ...(before.transactionId ? { transactionId: before.transactionId } : {}),
      };
    }
    const replyReadToken =
      nonEmptyToken(reply.payload['read_after_write_token']) ?? reply.readAfterWriteToken;
    // Verzögerte Lesekopien im Messaging-Dienst ohne erneuten POST abwarten.
    const retryDelays = [500, 1200, 2500];
    let after: { conversationId: string; transactionId: string | null; messages: unknown[] } = {
      conversationId: before.conversationId,
      transactionId: before.transactionId,
      messages: [],
    };
    let matches: unknown[] = [];
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      await requests.identify();
      after = await readConversation(false, replyReadToken);
      matches = after.messages.filter((raw: unknown) => record(raw)['id'] === replyId);
      if (matches.length > 0 || attempt === retryDelays.length) break;
      await wait(retryDelays[attempt]!);
    }
    // Nur die UUID dieser Antwort mit der numerischen Nachrichtenkennung im Verlauf verknüpfen.
    const message = record(matches[0]);
    const data = record(message['data']);
    const entity = record(data['entity']);
    const isPlainReply = message['message_type'] === 'reply_plain';
    const externalMessageId = isPlainReply ? identifier(data['id']) : identifier(entity['id']);
    const confirmedPlain =
      isPlainReply &&
      normalizeLineEndings(data['content']) === expectedText &&
      data['is_message_content_hidden'] !== true;
    const confirmedEntity =
      !isPlainReply &&
      data['entity_type'] === 'message' &&
      identifier(entity['user_id']) === accountId &&
      normalizeLineEndings(entity['body']) === expectedText &&
      entity['is_hidden'] !== true &&
      !(Array.isArray(entity['photos']) && entity['photos'].length);
    if (
      before.conversationId !== after.conversationId ||
      matches.length !== 1 ||
      !externalMessageId ||
      identifier(message['sender_id']) !== accountId ||
      (!confirmedPlain && !confirmedEntity)
    )
      throw new FavoriteRequestError('reply_unconfirmed');
    return {
      outcome: 'sent',
      externalMessageId,
      conversationId: after.conversationId,
      ...(after.transactionId ? { transactionId: after.transactionId } : {}),
    };
  } catch (error) {
    const attempted = step === 'create' || step === 'conversation' || step === 'reply';
    const code = error instanceof FavoriteRequestError ? error.code : 'provider_unavailable';
    return {
      outcome:
        step === 'confirm' ||
        (attempted && !(error instanceof FavoriteRequestError && error.rejected))
          ? 'outcome_unknown'
          : 'failed',
      errorCode:
        code === 'provider_rejected'
          ? `favorite_${step}_rejected`
          : beforeCreate
            ? preflightFailure(code, step)
            : code,
    };
  }
}
export function favoriteOfferPriceCents(
  originalPriceCents: number,
  offer: MarketplaceFavoriteOfferCommand['offer'],
): number | null {
  if (
    !Number.isSafeInteger(originalPriceCents) ||
    originalPriceCents < 1 ||
    originalPriceCents > 100_000_000 ||
    !offer ||
    Object.keys(offer).some((key) => !['type', 'value'].includes(key)) ||
    !['amount', 'percentage'].includes(offer.type) ||
    !Number.isFinite(offer.value) ||
    offer.value <= 0 ||
    Math.abs(offer.value * 100 - Math.round(offer.value * 100)) > 0.000001 ||
    (offer.type === 'percentage' ? offer.value < 1 || offer.value > 50 : offer.value > 1_000_000)
  )
    return null;
  const discount = Math.round(offer.value * 100);
  const price =
    offer.type === 'amount'
      ? originalPriceCents - discount
      : Math.round((originalPriceCents * (10000 - discount)) / 10000);
  return price > 0 && price < originalPriceCents && price >= Math.ceil(originalPriceCents / 2)
    ? price
    : null;
}
function checkFavoriteOfferConversation(
  input: unknown,
  accountId: string,
  command: MarketplaceFavoriteOfferCommand,
): string | null {
  const conversation = record(input);
  const transaction = record(conversation['transaction']);
  const itemIds = [
    conversation['item_id'],
    record(conversation['item'])['id'],
    transaction['item_id'],
  ].flatMap((candidate) => {
    const id = identifier(candidate);
    return id ? [id] : [];
  });
  const messages = conversation['messages'];
  if (
    identifier(conversation['id']) !== command.conversationId ||
    identifier(record(conversation['opposite_user'])['id']) !== command.recipientId ||
    identifier(transaction['id']) !== command.transactionId ||
    !itemIds.length ||
    itemIds.some((id) => id !== command.itemId) ||
    !Array.isArray(messages) ||
    !messages.some((raw) => {
      const message = record(raw);
      const entity = record(message['entity']);
      return (
        (identifier(message['id']) ?? identifier(entity['id'])) === command.externalMessageId &&
        identifier(entity['user_id']) === accountId &&
        normalizeLineEndings(entity['body']) === normalizeLineEndings(command.text)
      );
    })
  )
    return 'conversation_unconfirmed';
  return messages.length === 1 ? null : 'existing_conversation';
}
export async function sendVintedFavoriteOffer(
  page: Page,
  accountId: string,
  command: MarketplaceFavoriteOfferCommand,
  authorize: () => Promise<void>,
  confirmPrice: (original: number, offered: number) => Promise<boolean>,
): Promise<MarketplaceFavoriteOfferResult> {
  if (
    !validCommand(accountId, command) ||
    !identifier(command.conversationId) ||
    !identifier(command.transactionId) ||
    !identifier(command.externalMessageId)
  )
    return { outcome: 'failed', errorCode: 'invalid_command' };
  const requests = requestsFor(page, accountId, authorize);
  let attempted = false;
  try {
    const token = await requests.csrf();
    await requests.identify();
    const item = await requests.item(command.itemId);
    if (!item || item['is_closed'] !== false || item['is_reserved'] === true)
      return { outcome: 'skipped', errorCode: 'inactive_item' };
    const price = record(item['price']);
    if (
      price['currency_code'] !== 'EUR' ||
      !/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,2})?$/.test(String(price['amount']))
    )
      return { outcome: 'skipped', errorCode: 'invalid_price' };
    const originalPriceCents = Math.round(Number(price['amount']) * 100);
    const offeredPriceCents = favoriteOfferPriceCents(originalPriceCents, command.offer);
    if (offeredPriceCents === null) return { outcome: 'skipped', errorCode: 'invalid_price' };
    const readOfferConversation = async (): Promise<unknown> => {
      // Das Gespräch zum Empfänger steht als eines der neuesten im Postfach.
      const readInbox = createInboxReader(requests.request);
      let messagingId: string | null = null;
      for (let number = 1; number <= scanPageLimit; number++) {
        const response = await readInbox(number);
        if (!response) throw new FavoriteRequestError('invalid_response');
        const conversations = response['conversations'];
        const totalPages = record(response['pagination'])['total_pages'];
        if (Array.isArray(conversations) && conversations.length === 0) break;
        if (
          !Array.isArray(conversations) ||
          !Number.isSafeInteger(totalPages) ||
          Number(totalPages) < number
        )
          throw new FavoriteRequestError('invalid_response');
        for (const candidate of conversations) {
          const row = record(candidate);
          if (identifier(record(row['opposite_user'])['id']) === command.recipientId) {
            if (isMessagingId(row['id'])) messagingId = row['id'];
            break;
          }
        }
        if (messagingId || number >= Number(totalPages)) break;
      }
      if (!messagingId) return null;
      const detail = await requests.request(
        `${messagingUrl}/conversations/${messagingId}`,
        undefined,
        undefined,
        undefined,
        { allowForbiddenRejection: true },
      );
      if (detail['id'] !== messagingId) return null;
      const partners = detail['opposite_users'];
      const partner =
        Array.isArray(partners) && partners.length === 1 ? record(record(partners[0])['data']) : {};
      const data = record(detail['data']);
      const items = data['items'];
      const itemRow = Array.isArray(items) && items.length === 1 ? record(items[0]) : {};
      const rawMessages = Array.isArray(detail['messages']) ? detail['messages'] : [];
      return {
        id: detail['core_id_deprecated'],
        opposite_user: { id: partner['id'] },
        transaction: {
          id: data['transaction_id'],
          item_id: itemRow['inventory_item_id'],
        },
        messages: rawMessages.map((raw) => {
          const msg = record(raw);
          const msgData = record(msg['data']);
          if (msg['message_type'] === 'reply_plain') {
            return {
              id: msgData['id'],
              entity: {
                id: msgData['id'],
                user_id: msg['sender_id'],
                body: msgData['content'],
              },
            };
          }
          return msgData;
        }),
      };
    };
    const checkConversation = async () =>
      checkFavoriteOfferConversation(await readOfferConversation(), accountId, command);
    const preparationError = await checkConversation();
    if (preparationError) return { outcome: 'skipped', errorCode: preparationError };
    if (!(await confirmPrice(originalPriceCents, offeredPriceCents)))
      return { outcome: 'skipped', errorCode: 'price_unconfirmed' };
    await requests.identify();
    // Die Preisfreigabe kann dauern; neuer Kontakt stoppt auch ein bereits vorbereitetes Angebot.
    const sendingError = await checkConversation();
    if (sendingError) return { outcome: 'skipped', errorCode: sendingError };
    attempted = true;
    const result = await requests.request(
      `/api/v2/transactions/${command.transactionId}/offers`,
      { offer: { currency: 'EUR', price: (offeredPriceCents / 100).toFixed(2) } },
      token,
    );
    const offerId = identifier(record(result['offer'])['id']);
    if (result['code'] === 99 || result['message_code'] === 'validation_error')
      return { outcome: 'failed', errorCode: 'provider_rejected' };
    return offerId && !result['code'] && !result['errors'] && !result['message_code']
      ? { outcome: 'sent', externalOfferId: offerId }
      : { outcome: 'outcome_unknown', errorCode: 'offer_unconfirmed' };
  } catch (error) {
    const code = error instanceof FavoriteRequestError ? error.code : 'provider_unavailable';
    return {
      outcome:
        attempted && !(error instanceof FavoriteRequestError && error.rejected)
          ? 'outcome_unknown'
          : 'failed',
      errorCode: attempted ? code : preflightFailure(code, 'offer'),
    };
  }
}
