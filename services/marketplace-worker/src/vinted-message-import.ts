import { decimalOrNull, recordOrNull, textOrNull } from './vinted-response-values.ts';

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

export function messageText(entity: Record<string, unknown> | null): string | null {
  return (
    textOrNull(entity?.['body']) ??
    textOrNull(entity?.['text']) ??
    textOrNull(entity?.['message']) ??
    textOrNull(recordOrNull(entity?.['message'])?.['body'])
  );
}

export function offerPriceLabel(entity: Record<string, unknown> | null): string | null {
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
