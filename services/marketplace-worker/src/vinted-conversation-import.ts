import type {
  VintedConversationVersion,
  VintedImportEntry,
} from './vinted-account-import-contracts.ts';
import { isMessagingId, partnerMetadata, vintedNotificationKind } from './vinted-inbox-events.ts';
import {
  dateOrFallback,
  decimalOrNull,
  identifierOrNull,
  imageUrlOrNull,
  recordOrNull,
  textOrNull,
} from './vinted-response-values.ts';

export function parseConversationItem(conversation: Record<string, unknown> | null) {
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
        item?.['inventory_item_id'] ??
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

// Vinteds Verfügbarkeitsstatus gehört in den Verlauf, ist aber keine neue Chataktivität.
export function isSalePreview(value: unknown): boolean {
  return /^Verkauft(?:!| \(vor dem [^()]{3,40} verschicken\))?$/u.test(textOrNull(value) ?? '');
}

export function isUnavailableItemText(value: unknown): boolean {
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

const inactiveStates = new Set([
  'sold',
  'paid',
  'completed',
  'transaction_completed',
  'shipped',
  'cancelled',
  'canceled',
  'Verkauft',
  'Gekauft',
  'Gekauft!',
  'Bezahlt',
  'Versendet',
  'Zahlung abgeschlossen!',
  'Transaktion erfolgreich beendet.',
]);

function isInactiveStatus(value: unknown): boolean {
  const status = textOrNull(value);
  return (
    !!status &&
    (inactiveStates.has(status) || isSalePreview(status) || isUnavailableItemText(status))
  );
}

function hasPurchaseNotice(raw: unknown): boolean {
  const message = recordOrNull(raw);
  if (
    !message ||
    !['status_message', 'action_message', 'payment_message'].includes(
      String(message['entity_type']),
    )
  )
    return false;
  const entity = recordOrNull(message['entity']) ?? {};
  return (
    vintedNotificationKind(message, entity) !== 'other_status' ||
    ['title', 'body', 'status_title'].some((key) => isInactiveStatus(entity[key]))
  );
}

function matchesItem(item: Record<string, unknown> | null, itemId: string): boolean {
  return (
    !!item &&
    identifierOrNull(item['inventory_item_id'] ?? item['id']) === itemId &&
    (item['id'] == null || identifierOrNull(item['id']) === itemId)
  );
}

function matchesSingleItem(source: Record<string, unknown>, itemId: string): boolean {
  const ids = source['item_ids'];
  const items = source['items'];
  return (
    source['is_bundle'] !== true &&
    ['item_count', 'items_count', 'quantity'].every(
      (key) => source[key] == null || source[key] === 1,
    ) &&
    (source['item_id'] == null || identifierOrNull(source['item_id']) === itemId) &&
    (source['item'] == null || matchesItem(recordOrNull(source['item']), itemId)) &&
    (ids == null ||
      (Array.isArray(ids) && ids.length === 1 && identifierOrNull(ids[0]) === itemId)) &&
    (items == null ||
      (Array.isArray(items) && items.length === 1 && matchesItem(recordOrNull(items[0]), itemId)))
  );
}

function matchesBuyerSide(
  source: Record<string, unknown>,
  accountId: string,
  partnerId: string,
): boolean {
  return (
    [source['current_user_side'], source['user_side']].every(
      (side) => side == null || side === 'buyer',
    ) &&
    [source['seller_id'], recordOrNull(source['seller'])?.['id']].every(
      (id) => id == null || identifierOrNull(id) === partnerId,
    ) &&
    [source['buyer_id'], recordOrNull(source['buyer'])?.['id']].every(
      (id) => id == null || identifierOrNull(id) === accountId,
    )
  );
}

/** Die Messaging-Antwort belegt die Rolle. Zusätzliche Transaktionsdaten dürfen ihr nicht widersprechen. */
function isBuyerConversation(
  row: Record<string, unknown>,
  detail: Record<string, unknown> | null | undefined,
  previous: VintedConversationVersion | undefined,
  accountId: string,
  externalId: string,
  reusable: boolean,
): boolean {
  const partnerId = identifierOrNull(recordOrNull(row['opposite_user'])?.['id']);
  if (
    !partnerId ||
    partnerId === accountId ||
    previous?.saleTransactionId ||
    previous?.saleSellerId ||
    (reusable && isInactiveStatus(previous?.transactionStatus))
  )
    return false;
  const conversation = recordOrNull(detail?.['conversation']);
  const relation = recordOrNull(conversation?.['transaction']);
  const transaction = recordOrNull(recordOrNull(detail?.['transaction'])?.['transaction']);
  const transactionId = identifierOrNull(relation?.['id']);
  const listedTransaction = recordOrNull(row['transaction']);
  const item = recordOrNull(conversation?.['item'] ?? row['item']);
  const itemId = identifierOrNull(item?.['inventory_item_id'] ?? item?.['id']);
  if (!itemId || !matchesItem(item, itemId)) return false;
  if (detail === undefined) {
    if (
      !reusable ||
      previous?.buyerConversationId !== externalId ||
      previous.messagingId !== row['messagingId'] ||
      previous.partnerId !== partnerId ||
      previous.itemId !== itemId ||
      isInactiveStatus(row['description'])
    )
      return false;
  } else if (
    !conversation ||
    !conversation['item'] ||
    !transactionId ||
    relation?.['current_user_side'] !== 'buyer' ||
    identifierOrNull(recordOrNull(conversation['opposite_user'])?.['id']) !== partnerId ||
    (listedTransaction?.['id'] != null &&
      identifierOrNull(listedTransaction['id']) !== transactionId) ||
    (transaction && identifierOrNull(transaction['id']) !== transactionId) ||
    (Array.isArray(conversation['messages']) && conversation['messages'].some(hasPurchaseNotice))
  )
    return false;

  for (const source of [
    row,
    recordOrNull(row['item']),
    listedTransaction,
    conversation,
    item,
    relation,
    recordOrNull(relation?.['order']),
    transaction,
    recordOrNull(transaction?.['order']),
  ]) {
    if (!source) continue;
    // Vinted nennt je nach Ebene die alte Gesprächsnummer oder die Messaging-UUID.
    const thread = source['user_msg_thread_id'];
    if (
      !matchesBuyerSide(source, accountId, partnerId) ||
      !matchesSingleItem(source, itemId) ||
      (thread != null &&
        identifierOrNull(thread) !== externalId &&
        (!isMessagingId(thread) || thread !== row['messagingId'])) ||
      (source['transaction_id'] != null &&
        identifierOrNull(source['transaction_id']) !== transactionId) ||
      source['is_sold'] === true ||
      source['is_paid'] === true ||
      source['debit_processed_at'] != null ||
      source['paid_at'] != null ||
      source['escrowOrderId'] != null ||
      isInactiveStatus(source['status_title']) ||
      isInactiveStatus(source['status'])
    )
      return false;
  }
  return true;
}

/** Gespräche aus dem Postfach; unveränderte behalten ihren bereits geprüften Stand. */
export function vintedConversationEntries(
  conversationValues: unknown[],
  previousById: ReadonlyMap<string, VintedConversationVersion>,
  observedAt: string,
  accountId: string,
  detailValues: unknown[],
): VintedImportEntry[] {
  const entries: VintedImportEntry[] = [];
  const conversations = new Set<string>();
  const details = new Map<string, Record<string, unknown> | null>();
  for (const raw of detailValues) {
    const detail = recordOrNull(raw);
    const id = identifierOrNull(recordOrNull(detail?.['conversation'])?.['id']);
    if (id) details.set(id, details.has(id) ? null : detail);
  }
  for (const raw of conversationValues) {
    const conversation = recordOrNull(raw);
    const id = identifierOrNull(conversation?.['id']);
    if (!conversation || !id || conversations.has(id)) continue;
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
        ...(isBuyerConversation(
          conversation,
          details.get(id),
          previous,
          accountId,
          id,
          !!sourceVersion && reusable,
        )
          ? { buyerConversationId: id }
          : {}),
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
        ...partnerMetadata(other),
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
  return entries;
}

/** Ergänzt ein Gespräch um die Angaben aus seinem Einzelabruf. */
export function applyConversationDetail(
  conversationEntry: VintedImportEntry,
  conversation: Record<string, unknown> | null,
  observedAt: string,
): void {
  conversationEntry.body['partnerId'] =
    identifierOrNull(recordOrNull(conversation?.['opposite_user'])?.['id']) ??
    conversationEntry.body['partnerId'];
  conversationEntry.body['detailCheckedAt'] = observedAt;
  Object.assign(conversationEntry.body, partnerMetadata(conversation?.['opposite_user']));
  for (const [field, value] of Object.entries(parseConversationItem(conversation))) {
    if (value !== null) conversationEntry.body[field] = value;
  }
}

/** Die jüngste echte Nachricht bestimmt Vorschau und Reihenfolge des Gesprächs. */
export function applyLatestMessage(
  conversationEntry: VintedImportEntry,
  messageEntries: readonly VintedImportEntry[],
  previous: VintedConversationVersion | undefined,
): void {
  let latestMessageAt: string | null = null;
  for (const entry of messageEntries) {
    if (isUnavailableItemNotice(entry.body)) {
      if (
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
      typeof entry.body['text'] === 'string' &&
      (latestMessageAt === null || entry.sortAt >= latestMessageAt)
    ) {
      conversationEntry.body['text'] = entry.body['text'];
      conversationEntry.body['occurredAt'] = entry.sortAt;
      conversationEntry.sortAt = entry.sortAt;
      latestMessageAt = entry.sortAt;
    }
  }
}
