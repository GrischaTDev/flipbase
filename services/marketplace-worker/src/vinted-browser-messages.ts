import type { Page } from 'playwright';
import type {
  MarketplaceMessageCommand,
  MarketplaceMessageResult,
} from '../../../supabase/functions/_shared/marketplace-message-contracts.d.ts';
import { findMessagingConversation, isMessagingId } from './vinted-inbox-events.ts';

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

function record(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function identifier(input: unknown): string | null {
  const text = typeof input === 'number' && Number.isSafeInteger(input) ? String(input) : input;
  return typeof text === 'string' && /^[1-9][0-9]{0,31}$/.test(text) ? text : null;
}

export function isValidVintedMessageCommand(command: MarketplaceMessageCommand): boolean {
  if (
    !identifier(command.externalConversationId) ||
    (command.messagingId !== undefined && !isMessagingId(command.messagingId)) ||
    typeof command.text !== 'string' ||
    command.text.length > 5000 ||
    [...command.text].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 && code !== 9 && code !== 10 && code !== 13;
    }) ||
    (!command.text.trim() && !command.attachment)
  )
    return false;
  const attachment = command.attachment;
  if (!attachment) return true;
  if (
    typeof attachment.name !== 'string' ||
    !attachment.name.trim() ||
    attachment.name.length > 120 ||
    /[/\\]/.test(attachment.name) ||
    [...attachment.name].some((character) => character.charCodeAt(0) < 32) ||
    !['image/jpeg', 'image/png'].includes(attachment.mimeType) ||
    typeof attachment.base64 !== 'string' ||
    attachment.base64.length > 349_528 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.base64)
  )
    return false;
  const bytes = Buffer.from(attachment.base64, 'base64');
  if (!bytes.length || bytes.length > 262_144 || bytes.toString('base64') !== attachment.base64)
    return false;
  return attachment.mimeType === 'image/png'
    ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
    : bytes[0] === 255 &&
        bytes[1] === 216 &&
        bytes[2] === 255 &&
        bytes.at(-2) === 255 &&
        bytes.at(-1) === 217;
}

export async function readVintedCsrfToken(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const valid = (token: unknown): token is string =>
      typeof token === 'string' && !!token.trim() && token.length <= 512;
    const metadata = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content;
    if (valid(metadata)) return metadata;
    for (const script of document.scripts) {
      if (script.src) continue;
      const frame = script.textContent?.trim().match(/^self\.__next_f\.push\(([\s\S]*)\);?$/);
      if (!frame) continue;
      try {
        // Nur JSON-Frames lesen, niemals ausgelieferte Skripte ausführen.
        const payload: unknown = JSON.parse(frame[1] ?? '');
        const match =
          Array.isArray(payload) && typeof payload[1] === 'string'
            ? payload[1].match(/"CSRF_TOKEN"\s*:\s*("(?:[^"\\]|\\.)*")/)
            : null;
        const token: unknown = match ? JSON.parse(match[1] ?? 'null') : null;
        if (valid(token)) return token;
      } catch {
        /* Andere oder unvollständige Frames bestätigen keine Freigabe. */
      }
    }
    return null;
  });
}

class MessageRequestError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, status?: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export async function sendVintedMessage(
  page: Page,
  accountId: string,
  command: MarketplaceMessageCommand,
  authorize: () => Promise<void>,
  options: {
    /** Zusätzliche Prüfung unmittelbar vor jedem Schreibzugriff, zum Beispiel der Angebotsstand. */
    readonly authorizeWrite?: () => Promise<void>;
    readonly wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<MarketplaceMessageResult> {
  const wait = options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (!identifier(accountId) || !isValidVintedMessageCommand(command))
    return { outcome: 'failed', errorCode: 'invalid_command' };
  let replyAttempted = false;
  let replyAccepted = false;
  async function assertAuthorized(isWrite = false): Promise<void> {
    try {
      await authorize();
      if (isWrite) await options.authorizeWrite?.();
    } catch {
      throw new MessageRequestError('authorization_expired');
    }
    if (new URL(page.url()).origin !== 'https://www.vinted.de')
      throw new MessageRequestError('login_required');
  }
  async function requestWithMeta(
    path: string,
    options?: {
      write?: { csrf: string; upload?: boolean };
      readAfterWriteToken?: string;
    },
  ): Promise<{ payload: unknown; readAfterWriteToken?: string }> {
    const write = options?.write;
    const readToken = options?.readAfterWriteToken;
    await assertAuthorized(!!write);
    // Ab hier kann ein Reply trotz verlorener Browserantwort bereits übermittelt worden sein.
    if (write && !write.upload) replyAttempted = true;
    const response = await page.evaluate(
      async ({ path, write, readToken, command }) => {
        if (location.origin !== 'https://www.vinted.de')
          return {
            status: 401,
            isJson: false,
            payload: null,
            origin: null as string | null,
            readAfterWriteToken: undefined as string | undefined,
          };
        let body: string | FormData | undefined;
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (readToken) headers['Read-After-Write-Token'] = readToken;
        if (write) {
          headers['X-CSRF-Token'] = write.csrf;
          if (write.upload && command.attachment) {
            const bytes = Uint8Array.from(atob(command.attachment.base64), (character) =>
              character.charCodeAt(0),
            );
            body = new FormData();
            body.append('photo[type]', 'user_msg');
            body.append(
              'photo[file]',
              new Blob([bytes], { type: command.attachment.mimeType }),
              command.attachment.name,
            );
          } else {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify({
              content: command.text,
              is_personal_data_sharing_check_skipped: false,
              photo_temp_uuids: write.temporaryPhotos ?? [],
            });
          }
        }
        const response = await fetch(path, {
          method: write ? 'POST' : 'GET',
          credentials: 'include',
          headers,
          ...(body === undefined ? {} : { body }),
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        let origin: string | null = null;
        try {
          if (typeof response.url === 'string' && response.url)
            origin = new URL(response.url).origin;
        } catch {
          origin = null;
        }
        const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
        return {
          status: response.status,
          origin,
          isJson,
          payload: isJson ? await response.json().catch(() => null) : null,
          readAfterWriteToken: response.headers.get('read-after-write-token') ?? undefined,
        };
      },
      { path, write: write ? { ...write, temporaryPhotos } : null, readToken, command },
    );
    if (response.status < 200 || response.status >= 300) {
      const forbiddenRejection =
        response.status === 403 &&
        path.startsWith(`${messagingUrl}/`) &&
        response.isJson &&
        record(response.payload)['code'] === 'FORBIDDEN';
      const code =
        response.status === 429
          ? 'rate_limited'
          : response.status === 401
            ? 'login_required'
            : response.status === 403
              ? forbiddenRejection
                ? 'provider_rejected'
                : 'challenge_required'
              : 'provider_unavailable';
      throw new MessageRequestError(code, response.status);
    }
    const expectedOrigin = path.startsWith('https://api.vinted.de/')
      ? 'https://api.vinted.de'
      : 'https://www.vinted.de';
    if (
      (response.origin !== null && response.origin !== expectedOrigin) ||
      !response.isJson ||
      response.payload === null
    )
      throw new MessageRequestError('challenge_required');
    return {
      payload: response.payload as unknown,
      readAfterWriteToken: nonEmptyToken(response.readAfterWriteToken),
    };
  }
  async function request(
    path: string,
    write?: { csrf: string; upload?: boolean },
    readAfterWriteToken?: string,
  ): Promise<unknown> {
    return (await requestWithMeta(path, { write, readAfterWriteToken })).payload;
  }
  async function identity(): Promise<void> {
    if (identifier(record(record(await request('/api/v2/users/current')).user).id) !== accountId)
      throw new MessageRequestError('identity_changed');
  }
  function conversationDetail(body: unknown) {
    const detail = record(body);
    const messagingId = detail['id'];
    const list = detail['messages'];
    if (
      identifier(detail['core_id_deprecated']) !== command.externalConversationId ||
      !isMessagingId(messagingId) ||
      !Array.isArray(list) ||
      list.some((message: unknown) => record(message)['conversation_id'] !== messagingId)
    )
      throw new MessageRequestError('reply_unconfirmed');
    return { messagingId, allowReply: detail['allow_reply'], messages: list as unknown[] };
  }
  async function readMessagesAfterReply(messagingId: string, readToken?: string) {
    const detail = conversationDetail(
      await request(`${messagingUrl}/conversations/${messagingId}`, undefined, readToken),
    );
    if (detail.messagingId !== messagingId) throw new MessageRequestError('reply_unconfirmed');
    return detail.messages.map(record);
  }
  function messagingMessageIds(list: unknown[]): Set<string> {
    return new Set(
      list.flatMap((raw) => {
        const message = record(raw);
        const data = record(message['data']);
        const entity = record(data['entity']);
        const id = identifier(data['id']) ?? identifier(entity['id']);
        return id ? [id] : [];
      }),
    );
  }
  function hasVisiblePhoto(value: unknown): boolean {
    return (
      Array.isArray(value) &&
      value.some((raw) => {
        const photo = record(raw);
        return (
          typeof photo['url'] === 'string' &&
          photo['url'].startsWith('https://') &&
          photo['is_hidden'] !== true &&
          photo['hidden_at'] == null
        );
      })
    );
  }
  /** Eigene neue Bildnachricht mit dem gesendeten Text; liefert deren Vinted-Nummer. */
  function newPhotoMessageId(
    message: Record<string, unknown>,
    expectedText: string | null,
    baseline: Set<string>,
  ): string | null {
    const data = record(message['data']);
    const entity = record(data['entity']);
    const id = identifier(data['id']) ?? identifier(entity['id']);
    const sender = identifier(message['sender_id']) ?? identifier(entity['user_id']);
    return id &&
      !baseline.has(id) &&
      sender === accountId &&
      normalizeLineEndings(entity['body'] ?? data['content'] ?? '') === expectedText &&
      entity['is_hidden'] !== true &&
      data['is_message_content_hidden'] !== true &&
      (hasVisiblePhoto(entity['photos']) || hasVisiblePhoto(data['photos']))
      ? id
      : null;
  }
  let temporaryPhotos: string[] | null = null;
  async function uploadAttachment(csrf: string): Promise<void> {
    const uploaded = record(await request('/api/v2/photos', { csrf, upload: true }));
    const temporaryId = uploaded.photo_temp_uuid ?? uploaded.temp_uuid;
    if (
      typeof temporaryId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(temporaryId)
    )
      throw new MessageRequestError('attachment_unconfirmed');
    temporaryPhotos = [temporaryId];
  }
  try {
    await assertAuthorized();
    const csrf = await readVintedCsrfToken(page);
    if (!csrf) throw new MessageRequestError('login_required');
    await identity();
    const found = await findMessagingConversation(
      (url) => request(url),
      accountId,
      command.externalConversationId,
      command.messagingId,
    );
    if (!found) throw new MessageRequestError('conversation_unconfirmed');
    const conversation = conversationDetail(found);
    if (conversation.allowReply === false) throw new MessageRequestError('provider_rejected', 403);
    const baseline = messagingMessageIds(conversation.messages);
    if (command.attachment) await uploadAttachment(csrf);
    // Das Gespräch gehört dem eben geprüften Konto; ein anderes Konto lehnt Vinted hier ab.
    const replyResponse = await requestWithMeta(
      `${messagingUrl}/conversations/${conversation.messagingId}/replies`,
      { write: { csrf } },
    );
    replyAccepted = true;
    const reply = record(replyResponse.payload);
    const replyId = reply['id'];
    const replyData = record(reply['data']);
    const replyEntity = record(replyData['entity']);
    const expectedText = normalizeLineEndings(command.text);
    const replyReadToken =
      nonEmptyToken(reply['read_after_write_token']) ?? replyResponse.readAfterWriteToken;
    const retryDelays = [500, 1200, 2500];
    if (command.attachment) {
      const directId = newPhotoMessageId(reply, expectedText, baseline);
      if (
        isMessagingId(replyId) &&
        reply['conversation_id'] === conversation.messagingId &&
        identifier(reply['sender_id']) === accountId &&
        directId
      )
        return { outcome: 'sent', externalMessageId: directId };
      const replySender = identifier(reply['sender_id']) ?? identifier(replyEntity['user_id']);
      if (
        (replySender && replySender !== accountId) ||
        (reply['conversation_id'] != null && reply['conversation_id'] !== conversation.messagingId)
      )
        return { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
      // Die direkte Antwort enthält das Bild nicht immer vollständig. Der Verlauf belegt den Versand,
      // wenn dort seit dem Ausgangsstand genau eine eigene Bildnachricht mit diesem Text neu ist.
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        const after = await readMessagesAfterReply(conversation.messagingId, replyReadToken);
        const added = after.flatMap((message) => {
          const id = newPhotoMessageId(message, expectedText, baseline);
          return id ? [{ id, isReply: message['id'] === replyId }] : [];
        });
        const confirmed =
          added.find((message) => message.isReply) ?? (added.length === 1 ? added[0] : undefined);
        if (confirmed) return { outcome: 'sent', externalMessageId: confirmed.id };
        if (added.length > 1 || attempt === retryDelays.length) break;
        await wait(retryDelays[attempt]!);
      }
      return { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
    }
    const replyType = reply['message_type'];
    if (
      !isMessagingId(replyId) ||
      identifier(reply['sender_id']) !== accountId ||
      (reply['conversation_id'] != null && reply['conversation_id'] !== conversation.messagingId) ||
      (replyType != null && replyType !== 'reply_plain') ||
      normalizeLineEndings(replyData['content']) !== expectedText
    )
      return { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
    const directExternalMessageId = identifier(replyData['id']);
    if (
      directExternalMessageId &&
      !baseline.has(directExternalMessageId) &&
      reply['conversation_id'] === conversation.messagingId
    )
      return { outcome: 'sent', externalMessageId: directExternalMessageId };
    let matches: Record<string, unknown>[] = [];
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      const after = await readMessagesAfterReply(conversation.messagingId, replyReadToken);
      matches = after.filter((message) => message['id'] === replyId);
      if (matches.length > 0 || attempt === retryDelays.length) break;
      await wait(retryDelays[attempt]!);
    }
    const confirmed = matches[0] ?? {};
    const data = record(confirmed['data']);
    const entity = record(data['entity']);
    const isPlainReply = confirmed['message_type'] === 'reply_plain';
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
    return matches.length === 1 &&
      externalMessageId &&
      !baseline.has(externalMessageId) &&
      identifier(confirmed['sender_id']) === accountId &&
      (confirmedPlain || confirmedEntity)
      ? { outcome: 'sent', externalMessageId }
      : { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
  } catch (error) {
    const rejected =
      error instanceof MessageRequestError &&
      error.status !== undefined &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408;
    return {
      outcome: !replyAttempted || (!replyAccepted && rejected) ? 'failed' : 'outcome_unknown',
      errorCode: error instanceof MessageRequestError ? error.code : 'provider_unavailable',
    };
  }
}
