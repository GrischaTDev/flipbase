import type { VintedImportEntry, VintedStageProgress } from './vinted-account-import-contracts.ts';
import {
  parseVintedPublicationAge,
  type VintedPublicationState,
} from './vinted-publication-age.ts';
import {
  vintedWardrobeMaxPages,
  vintedWardrobePageSize,
} from './vinted-publication-import-limits.ts';
import {
  countOrNull,
  decimalOrNull,
  identifierOrNull,
  imageUrlOrNull,
  pastTimestampOrNull,
  recordOrNull,
  textOrNull,
} from './vinted-response-values.ts';
import {
  readListPages,
  type SourceReadContext,
  type VintedListRead,
  type VintedReadSource,
} from './vinted-source-read.ts';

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

/** Eigene Inserate seitenweise; eine fremde oder fehlende Zuordnung bleibt ein Teilstand. */
export async function readVintedWardrobe(
  source: VintedReadSource,
  accountId: string,
  reads: SourceReadContext,
  onProgress: (progress: VintedStageProgress) => Promise<void>,
): Promise<VintedListRead> {
  const items = await readListPages(
    source,
    (number) => wardrobePath(accountId, number),
    'items',
    reads.authorize,
    'publications',
    reads,
    undefined,
    { maxPages: vintedWardrobeMaxPages, onProgress },
  );
  if (items.values.some((item) => identifierOrNull(recordOrNull(item)?.['user_id']) !== accountId))
    items.result = { status: 'partial', failure: 'invalid_response' };
  return items;
}

/** Offene eigene Inserate; beendete und fremde Artikel zählen nicht zum Bestand. */
export function vintedPublicationEntries(
  accountId: string,
  itemValues: unknown[],
  observedAt: string,
): VintedImportEntry[] {
  const entries: VintedImportEntry[] = [];
  const publications = new Set<string>();
  for (const raw of itemValues) {
    const item = recordOrNull(raw);
    const id = identifierOrNull(item?.['id']);
    if (!id || publications.has(id) || identifierOrNull(item?.['user_id']) !== accountId) continue;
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
  return entries;
}
