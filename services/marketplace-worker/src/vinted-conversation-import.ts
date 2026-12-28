import {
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
export function isUnavailableItemNotice(body: Record<string, unknown>): boolean {
  return (
    ['status_message', 'action_message', 'payment_message'].includes(String(body['messageType'])) &&
    (isUnavailableItemText(body['title']) || isUnavailableItemText(body['text']))
  );
}
export const maxInitialConversationPages = 5;
