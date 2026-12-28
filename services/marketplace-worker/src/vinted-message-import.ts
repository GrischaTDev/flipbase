import { createHash } from 'node:crypto';
import type { VintedImportEntry } from './vinted-account-import-contracts.ts';
import {
  negotiationProviderTime,
  readVintedNegotiationOffer,
} from './vinted-negotiation-contracts.ts';
import {
  dateOrFallback,
  decimalOrNull,
  identifierOrNull,
  imageUrlOrNull,
  recordOrNull,
  textOrNull,
} from './vinted-response-values.ts';

/**
 * Aktueller Stand eines Angebots, wie ihn Vinted an der Angebotsnachricht selbst führt.
 * Gleiche Zuordnung wie in der lokalen Erweiterung, damit beide Abrufwege dasselbe anzeigen.
 */
function vintedOfferStatus(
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

/** Chatnachrichten und Systemmeldungen eines Gesprächs; bereits bekannte Kennungen entfallen. */
export function vintedMessageEntries(
  conversation: Record<string, unknown> | null,
  conversationId: string,
  accountId: string,
  observedAt: string,
  messageIds: Set<string>,
): VintedImportEntry[] {
  const entries: VintedImportEntry[] = [];
  const messages = Array.isArray(conversation?.['messages']) ? conversation['messages'] : [];
  for (const rawMessage of messages) {
    const message = recordOrNull(rawMessage);
    const entity = recordOrNull(message?.['entity']);
    const providerTime = negotiationProviderTime(message?.['created_at_ts'], observedAt);
    const sentAt = providerTime ?? dateOrFallback(message?.['created_at_ts'], observedAt);
    const sourceType = textOrNull(message?.['entity_type']);
    const sourceTitle = textOrNull(entity?.['title']) ?? sourceType ?? 'Nachricht';
    const sourceText =
      messageText(entity) ?? textOrNull(entity?.['title']) ?? textOrNull(entity?.['status_title']);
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
    const direction = senderId ? (senderId === accountId ? 'outbound' : 'inbound') : 'unknown';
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
    entries.push({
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
              const offer = readVintedNegotiationOffer(message, conversation, accountId);
              return offer ? { negotiationOffer: offer } : {};
            })()
          : {}),
        ...(imageUrls.length ? { imageUrls } : {}),
      },
    });
  }
  return entries;
}
