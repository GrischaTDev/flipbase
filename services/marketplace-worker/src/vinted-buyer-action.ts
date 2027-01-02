import type { Page, Response } from 'playwright';
import {
  parseBuyerCommand,
  parseBuyerReceipt,
  type VintedBuyerCommand,
  type VintedBuyerReceipt,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import { readVintedCsrfToken } from './vinted-browser-messages.ts';
import { readVintedIdentityStatus } from './vinted-browser-reader.ts';
import { buyerPriceCents, offerRetryAt, readVintedBuyerItemPage } from './vinted-buyer-read.ts';
import { isMessagingId } from './vinted-inbox-events.ts';
import {
  checkoutBuildBody,
  checkoutBuildUrl,
  checkoutDraftFromResponse,
  type CheckoutPreparation,
} from './vinted-checkout-draft.ts';
import { identifierOrNull as id, recordOrNull as record } from './vinted-response-values.ts';
import { beforeVintedWrite, type VintedWriteAuthorization } from './vinted-write-authorization.ts';

const messaging = 'https://api.vinted.de/messaging/main/';
const inquiryUrl = messaging + 'inquiries';
type OfferCommand = Extract<VintedBuyerCommand, { kind: 'offer' }>;
type FailureCode = Exclude<VintedBuyerReceipt, { outcome: 'sent' }>['errorCode'];

class BuyerActionError extends Error {
  readonly code: FailureCode;
  readonly retryAt: string | null;
  constructor(code: FailureCode, retryAt: string | null = null) {
    super(code);
    this.code = code;
    this.retryAt = retryAt;
  }
}

function checkedToken(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && value.length <= 512 && !/[\r\n]/.test(value)
    ? value.trim()
    : undefined;
}

function checkStatus(status: number, retryAfter: string | null) {
  if (status === 429) throw new BuyerActionError('rate_limited', offerRetryAt(retryAfter));
  if (status === 401 || status === 403) throw new BuyerActionError('forbidden');
  if (status < 200 || status >= 300) throw new BuyerActionError('unconfirmed');
}

async function buyerRequest(
  page: Page,
  url: string,
  options: { write?: { csrf: string; body: Record<string, unknown> }; readToken?: string },
) {
  const result = await page.evaluate(
    async ({ url, write, readToken }) => {
      if (location.origin !== 'https://www.vinted.de') return null;
      const response = await fetch(url, {
        method: write ? 'POST' : 'GET',
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          ...(readToken ? { 'Read-After-Write-Token': readToken } : {}),
          ...(write ? { 'Content-Type': 'application/json', 'X-CSRF-Token': write.csrf } : {}),
        },
        ...(write ? { body: JSON.stringify(write.body) } : {}),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.url !== url) return null;
      return {
        status: response.status,
        retry: response.headers.get('retry-after'),
        readToken: response.headers.get('read-after-write-token'),
        payload: response.headers.get('content-type')?.includes('application/json')
          ? ((await response.json().catch(() => null)) as unknown)
          : null,
      };
    },
    { url, ...options },
  );
  if (!result) throw new BuyerActionError('invalid_target');
  checkStatus(result.status, result.retry);
  const payload = record(result.payload);
  if (!payload) throw new BuyerActionError('unconfirmed');
  return {
    payload,
    readToken: checkedToken(payload['read_after_write_token'] ?? result.readToken),
  };
}

/** Nur bei ausdrücklich abgelehntem Entwurfsaufbau und mit bereits bekannter Transaktion. */
export async function buildVintedCheckout(
  page: Page,
  target: CheckoutPreparation,
  transactionId: string,
  authorize: () => Promise<void>,
) {
  const csrf = checkedToken(await readVintedCsrfToken(page));
  const identity = await readVintedIdentityStatus(page, 'identify');
  if (!csrf || !identity || identity === 'forbidden' || identity.id !== target.accountId)
    throw new BuyerActionError('forbidden');
  await beforeVintedWrite(authorize);
  const { payload } = await buyerRequest(page, checkoutBuildUrl, {
    write: { csrf, body: checkoutBuildBody(transactionId) },
  });
  return checkoutDraftFromResponse(payload, transactionId, target).draft;
}

async function openOffer(page: Page, command: OfferCommand) {
  const open = page.getByRole('button', { name: 'Verhandeln', exact: true });
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === inquiryUrl && r.request().method() === 'POST', {
      timeout: 8_000,
    }),
    open.click({ timeout: 3_000 }),
  ]);
  checkStatus(response.status(), await response.headerValue('retry-after'));
  const request = record(response.request().postDataJSON());
  const items = request?.['item_ids'];
  if (
    !Array.isArray(items) ||
    items.length !== 1 ||
    id(items[0]) !== command.itemId ||
    id(request?.['receiver_id']) !== command.sellerId
  )
    throw new BuyerActionError('invalid_target');
  const payload = record(await response.json());
  if (!payload) throw new BuyerActionError('unconfirmed');
  return {
    payload,
    readToken: checkedToken(
      payload['read_after_write_token'] ?? (await response.headerValue('read-after-write-token')),
    ),
  };
}

function checkProvidedId(actual: unknown, expected: string) {
  if (actual != null && id(actual) !== expected) throw new BuyerActionError('invalid_target');
}

function buyerConversation(
  detail: Record<string, unknown>,
  accountId: string,
  command: VintedBuyerCommand,
  messagingId: string,
  transactionId: string,
) {
  const conversationId = id(detail['core_id_deprecated']);
  const partners = detail['opposite_users'];
  const partner = Array.isArray(partners) && partners.length === 1 ? record(partners[0]) : null;
  const data = record(detail['data']);
  const items = data?.['items'];
  const item = Array.isArray(items) && items.length === 1 ? record(items[0]) : null;
  const messages = detail['messages'];
  if (
    !conversationId ||
    (command.conversationId !== null && conversationId !== command.conversationId) ||
    detail['id'] !== messagingId ||
    detail['conversation_type'] !== 'inquiry' ||
    (partner?.['type'] != null && partner['type'] !== 'member') ||
    id(record(partner?.['data'])?.['id']) !== command.sellerId ||
    data?.['current_user_side'] !== 'buyer' ||
    id(data['transaction_id']) !== transactionId ||
    id(item?.['inventory_item_id']) !== command.itemId ||
    (item?.['is_deleted'] != null && item['is_deleted'] !== false) ||
    !Array.isArray(messages)
  )
    throw new BuyerActionError('invalid_target');
  checkProvidedId(data['buyer_id'], accountId);
  checkProvidedId(data['seller_id'], command.sellerId);
  checkProvidedId(item?.['seller_id'], command.sellerId);
  checkProvidedId(item?.['item_id'], command.itemId);
  if (
    item?.['price'] != null &&
    buyerPriceCents(item['price'], command.currency) !== command.originalPriceCents
  )
    throw new BuyerActionError('price_changed');
  const entries = messages.map((input: unknown) => {
    const message = record(input);
    const data = record(message?.['data']);
    if (!message || message['conversation_id'] !== messagingId || !data)
      throw new BuyerActionError('invalid_target');
    return { message, data, entity: record(data['entity']) };
  });
  return { conversationId, entries, canReply: detail['allow_reply'] === true };
}
type Chat = ReturnType<typeof buyerConversation>;

function confirmedOffer(
  command: OfferCommand,
  accountId: string,
  transactionId: string,
  before: Chat,
  after: Chat,
): string | null {
  if (before.conversationId !== after.conversationId) return null;
  const previous = new Set(
    before.entries.flatMap(({ data, entity }) => [
      id(data['id']),
      id(entity?.['offer_request_id']),
    ]),
  );
  const matches = after.entries.flatMap(({ message, data, entity }) => {
    const offerId = id(entity?.['offer_request_id']);
    const messageId = id(data['id']);
    if (
      !offerId ||
      !messageId ||
      previous.has(offerId) ||
      previous.has(messageId) ||
      data['entity_type'] !== 'offer_request_message' ||
      data['is_message_content_hidden'] === true ||
      !entity ||
      entity['is_hidden'] === true ||
      id(entity['user_id']) !== accountId ||
      (entity['sender_id'] != null && id(entity['sender_id']) !== accountId) ||
      (entity['item_id'] != null && id(entity['item_id']) !== command.itemId) ||
      (message['sender_id'] != null && id(message['sender_id']) !== accountId) ||
      id(entity['transaction_id']) !== transactionId ||
      (entity['currency'] != null && entity['currency'] !== command.currency) ||
      buyerPriceCents(entity['original_price'], command.currency) !== command.originalPriceCents ||
      buyerPriceCents(entity['price'], command.currency) !== command.priceCents
    )
      return [];
    return [messageId];
  });
  return matches.length === 1 ? matches[0]! : null;
}

function matchingReplyId(
  message: Record<string, unknown>,
  accountId: string,
  text: string,
  before: Chat,
): string | null {
  const data = record(message['data']);
  const entity = record(data?.['entity']);
  const messageId = message['id'];
  const externalId = id(data?.['id'] ?? entity?.['id']);
  const body = data?.['content'] ?? entity?.['body'];
  if (
    !isMessagingId(messageId) ||
    id(message['sender_id']) !== accountId ||
    !data ||
    data['is_message_content_hidden'] === true ||
    (message['message_type'] !== 'reply_plain' && data['entity_type'] !== 'message') ||
    (data['entity_type'] != null && data['entity_type'] !== 'message') ||
    (entity && (entity['is_hidden'] === true || id(entity['user_id']) !== accountId)) ||
    typeof body !== 'string' ||
    body.replace(/\r\n?/g, '\n') !== text.replace(/\r\n?/g, '\n') ||
    before.entries.some(
      (entry) =>
        entry.message['id'] === messageId ||
        (externalId && id(entry.data['id'] ?? entry.entity?.['id']) === externalId),
    )
  )
    return null;
  return externalId ?? messageId;
}

async function prepareOffer(page: Page, command: OfferCommand) {
  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.locator('input#offer[type="number"]') });
  const field = dialog.locator('input#offer[type="number"]');
  const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const original = money.format(command.originalPriceCents / 100);
  const amount = money
    .format(command.priceCents / 100)
    .replaceAll('.', '\\.')
    .replace(/\s/g, '\\s*');
  const submit = dialog.getByRole('button', {
    name: new RegExp('^(?:(?:' + amount + '\\s+)?bieten|Angebot senden|Verhandeln)$', 'i'),
    disabled: false,
  });
  await field.waitFor({ state: 'visible', timeout: 5_000 });
  const checkPrice = async () => {
    if (!(await dialog.getByText('Artikelpreis: ' + original, { exact: true }).isVisible()))
      throw new BuyerActionError('price_changed');
  };
  await checkPrice();
  await field.fill((command.priceCents / 100).toFixed(2), { timeout: 2_000 });
  await submit.waitFor({ state: 'visible', timeout: 2_000 });
  return {
    dialog,
    submit,
    verify: async () => {
      await checkPrice();
      const entered = await field.inputValue({ timeout: 1_500 });
      if (
        !/^\d+(?:\.\d{1,2})?$/.test(entered) ||
        Number(entered) !== command.priceCents / 100 ||
        !(await submit.isVisible()) ||
        !(await submit.isEnabled({ timeout: 1_500 }))
      )
        throw new BuyerActionError('unconfirmed');
    },
  };
}

/** Ein ausdrücklicher Auftrag. Nach Beginn des Versands ist jede unklare Antwort ein offener Ausgang. */
export async function sendVintedBuyerAction(
  page: Page,
  accountId: string,
  input: VintedBuyerCommand,
  authorize: VintedWriteAuthorization,
): Promise<VintedBuyerReceipt> {
  let command: VintedBuyerCommand;
  try {
    command = parseBuyerCommand(input);
  } catch {
    return { outcome: 'failed', errorCode: 'invalid_target' };
  }
  if (!id(accountId) || command.sellerId === accountId)
    return { outcome: 'failed', errorCode: 'invalid_target' };
  let preparation: FailureCode = command.kind === 'offer' ? 'offer_options' : 'unconfirmed';
  let attempted = false;
  let limited: Promise<string | null> | null = null;
  const onResponse = (response: Response) => {
    if (
      response.status() === 429 &&
      /^https:\/\/(?:www|core|api)\.vinted\.de\//.test(response.url())
    )
      limited ??= response
        .headerValue('retry-after')
        .then(offerRetryAt)
        .catch(() => null);
  };
  const checkLimit = () => {
    if (limited) throw new BuyerActionError('rate_limited');
  };
  const checkItem = () => {
    checkLimit();
    const url = new URL(page.url());
    if (
      url.origin !== 'https://www.vinted.de' ||
      /^\/items\/(\d+)(?:-[^/]+)?\/?$/.exec(url.pathname)?.[1] !== command.itemId
    )
      throw new BuyerActionError('invalid_target');
  };
  const checkAccount = async () => {
    checkLimit();
    const user = await readVintedIdentityStatus(page, 'identify', (status) => {
      if (status === 429) throw new BuyerActionError('rate_limited');
    });
    checkLimit();
    if (!user || user === 'forbidden' || user.id !== accountId)
      throw new BuyerActionError('forbidden');
  };
  const allowWrite = async () => {
    checkItem();
    await checkAccount();
    try {
      await beforeVintedWrite(authorize);
    } catch {
      throw new BuyerActionError('forbidden');
    }
    checkItem();
  };
  page.on('response', onResponse);
  try {
    await checkAccount();
    const source = await readVintedBuyerItemPage(page, command.itemId, accountId, false);
    if (source.kind === 'rate_limited') throw new BuyerActionError('rate_limited', source.retryAt);
    if (source.kind !== 'item') throw new BuyerActionError('invalid_target');
    const { item } = source;
    if (item.rateLimited) throw new BuyerActionError('rate_limited', item.retryAt);
    checkItem();
    if (item.itemId !== command.itemId || item.sellerId !== command.sellerId)
      throw new BuyerActionError('invalid_target');
    if (!item.available) throw new BuyerActionError('unavailable');
    if (item.priceCents !== command.originalPriceCents || item.currency !== command.currency)
      throw new BuyerActionError('price_changed');
    if (command.kind === 'offer') {
      const options = item.options;
      if (!options) throw new BuyerActionError('unconfirmed');
      if (!options.remaining) throw new BuyerActionError('rate_limited');
      if (command.priceCents < options.minCents || command.priceCents > options.maxCents)
        throw new BuyerActionError('price_changed');
    }
    const csrf =
      command.kind === 'message' ? checkedToken(await readVintedCsrfToken(page)) : undefined;
    if (command.kind === 'message' && !csrf) throw new BuyerActionError('forbidden');
    // Schon „Verhandeln“ kann das Gespräch anlegen. Auch davor braucht es die Schreibfreigabe.
    await allowWrite();
    if (command.kind === 'offer') preparation = 'offer_dialog';
    const inquiry =
      command.kind === 'offer'
        ? await openOffer(page, command)
        : await buyerRequest(page, inquiryUrl, {
            write: {
              csrf: csrf!,
              body: { item_ids: [command.itemId], receiver_id: command.sellerId },
            },
          });
    checkItem();
    const messagingId = inquiry.payload['conversation_id'];
    const transactionId = id(inquiry.payload['transaction_id']);
    if (!isMessagingId(messagingId) || !transactionId) throw new BuyerActionError('invalid_target');
    const url = messaging + 'conversations/' + messagingId;
    const readChat = async (readToken?: string) => {
      checkLimit();
      const { payload } = await buyerRequest(page, url, { readToken });
      checkLimit();
      return buyerConversation(payload, accountId, command, messagingId, transactionId);
    };
    if (command.kind === 'offer') preparation = 'offer_chat';
    const before = await readChat(inquiry.readToken);
    if (!before.canReply) throw new BuyerActionError('forbidden');

    let externalMessageId: string | null;
    if (command.kind === 'offer') {
      preparation = 'offer_price';
      const form = await prepareOffer(page, command);
      await allowWrite();
      await form.verify();
      checkItem();
      attempted = true;
      await form.submit.click({ timeout: 3_000 });
      checkLimit();
      await form.dialog.waitFor({ state: 'hidden', timeout: 7_000 }).catch(() => undefined);
      const after = await readChat();
      externalMessageId = confirmedOffer(command, accountId, transactionId, before, after);
    } else {
      await allowWrite();
      attempted = true;
      const reply = await buyerRequest(page, url + '/replies', {
        write: {
          csrf: csrf!,
          body: {
            content: command.text,
            is_personal_data_sharing_check_skipped: false,
            photo_temp_uuids: [],
          },
        },
      });
      checkLimit();
      const replyMessageId = matchingReplyId(reply.payload, accountId, command.text, before);
      externalMessageId = reply.payload['conversation_id'] === messagingId ? replyMessageId : null;
      // Fehlt die Chatkennung in der Schreibantwort, darf nur der identische neue Eintrag sie bestätigen.
      const replyId = reply.payload['id'];
      if (replyMessageId && reply.payload['conversation_id'] == null && isMessagingId(replyId)) {
        const after = await readChat(reply.readToken);
        const matches = after.entries.filter(({ message }) => message['id'] === replyId);
        const replyDataId = id(record(reply.payload['data'])?.['id']);
        if (
          after.conversationId === before.conversationId &&
          matches.length === 1 &&
          (!replyDataId || replyDataId === id(matches[0]?.data['id'] ?? matches[0]?.entity?.['id']))
        )
          externalMessageId = matchingReplyId(matches[0]!.message, accountId, command.text, before);
      }
    }
    if (!externalMessageId) throw new BuyerActionError('unconfirmed');
    await checkAccount();
    return parseBuyerReceipt({
      outcome: 'sent',
      conversationId: before.conversationId,
      messagingId,
      transactionId,
      externalMessageId,
    });
  } catch (error) {
    const failure = error instanceof BuyerActionError ? error : null;
    let code: FailureCode = failure?.code ?? 'unconfirmed';
    if (limited) code = 'rate_limited';
    if (attempted && code !== 'rate_limited') code = 'unconfirmed';
    if (!attempted && code === 'unconfirmed') code = preparation;
    return {
      outcome: attempted ? 'unknown' : 'failed',
      errorCode: code,
      retryAt: failure?.retryAt ?? (await limited),
    };
  } finally {
    page.off('response', onResponse);
  }
}
