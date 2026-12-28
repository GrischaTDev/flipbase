import {
  parseVintedPublicationAge,
  type VintedPublicationState,
} from './vinted-publication-age.ts';
import { vintedWardrobePageSize } from './vinted-publication-import-limits.ts';
import { decimalOrNull, pastTimestampOrNull, recordOrNull } from './vinted-response-values.ts';

/** Vollständigen Anbietertext erhalten; fehlende oder ungültige Angaben bleiben unbekannt. */
export function publicationDescription(value: unknown): string | null {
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

/** Artikel-Erstellung ist getrennt von einer bestätigten Veröffentlichung. */
export function itemCreationTime(item: Record<string, unknown>, observedAt: string): string | null {
  return (
    pastTimestampOrNull(item['created_at_ts'], observedAt) ??
    pastTimestampOrNull(item['created_at'], observedAt)
  );
}

export function publicationState(item: Record<string, unknown>): VintedPublicationState {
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

export function wardrobePath(accountId: string, page: number): string {
  return `/api/v2/wardrobe/${accountId}/items?page=${page}&per_page=${vintedWardrobePageSize}`;
}

export function publicationSortTime(body: Record<string, unknown>, observedAt: string): string {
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

export function publicationPrice(value: unknown): { amount: number | null; currency: string } {
  const money = recordOrNull(value);
  return {
    amount: decimalOrNull(money?.['amount']),
    currency:
      typeof money?.['currency_code'] === 'string' && /^[A-Z]{3}$/.test(money['currency_code'])
        ? money['currency_code']
        : 'EUR',
  };
}
