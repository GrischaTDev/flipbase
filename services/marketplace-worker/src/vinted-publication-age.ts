/** Gerundete Anbieterangabe, getrennt von einem genauen Veröffentlichungszeitpunkt. */
export interface VintedPublicationAge {
  value: number;
  unit: 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';
  observedAt: string;
}
export interface VintedPublicationVersion {
  externalId: string;
  description?: string;
  descriptionReadAt?: string | null;
  descriptionAttemptedAt?: string | null;
  descriptionSourceUpdatedAt?: string | null;
  listingContent?: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingContent;
  listingDetailsReadAt?: string | null;
  listingDetailsSourceUpdatedAt?: string | null;
  listingDetailsAttemptedAt?: string | null;
  publicationState?: VintedPublicationState;
  createdAt?: string | null;
  occurredAt: string | null;
  publicationAge: VintedPublicationAge | null;
  checkedAt: string | null;
}

export type VintedPublicationState =
  'active' | 'reserved' | 'draft' | 'hidden' | 'processing' | 'ended' | 'unknown';

export function parseVintedPublicationState(value: unknown): VintedPublicationState {
  return typeof value === 'string' &&
    ['active', 'reserved', 'draft', 'hidden', 'processing', 'ended', 'unknown'].includes(value)
    ? (value as VintedPublicationState)
    : 'unknown';
}

export function parseVintedPublicationAge(value: unknown): VintedPublicationAge | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const age = value as Record<string, unknown>;
  if (
    Object.keys(age).some((key) => !['value', 'unit', 'observedAt'].includes(key)) ||
    typeof age['value'] !== 'number' ||
    !Number.isSafeInteger(age['value']) ||
    age['value'] < 0 ||
    age['value'] > 10000 ||
    !['minute', 'hour', 'day', 'week', 'month', 'year'].includes(String(age['unit'])) ||
    typeof age['observedAt'] !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T/.test(age['observedAt']) ||
    !Number.isFinite(Date.parse(age['observedAt']))
  )
    return null;
  return {
    value: age['value'],
    unit: age['unit'] as VintedPublicationAge['unit'],
    observedAt: age['observedAt'],
  };
}

export function vintedPublicationAgeLabel(
  label: unknown,
  observedAt: string,
): VintedPublicationAge | null {
  if (typeof label !== 'string' || label.length > 80) return null;
  const match =
    /^(?:vor\s+)?(\d+|ein(?:e[rnm]?)?|an?|one)\s+(min\.|minuten?|minutes?|stunden?|hours?|h|tagen?|tage?|days?|wochen?|weeks?|monaten?|monate?|months?|jahren?|jahre?|years?)(?:\s+ago)?$/i.exec(
      label.trim(),
    );
  if (!match) return null;
  const value = /^\d+$/.test(match[1]!) ? Number(match[1]) : 1;
  const sourceUnit = match[2]!.toLowerCase();
  const unit = /^(min)/.test(sourceUnit)
    ? 'minute'
    : /^(stund|hour|h$)/.test(sourceUnit)
      ? 'hour'
      : /^(tag|day)/.test(sourceUnit)
        ? 'day'
        : /^(woch|week)/.test(sourceUnit)
          ? 'week'
          : /^(monat|month)/.test(sourceUnit)
            ? 'month'
            : 'year';
  return parseVintedPublicationAge({ value, unit, observedAt });
}

function readTagAttribute(tag: string, name: string): string | null {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = pattern.exec(tag);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

/**
 * Liest Vinteds gerundete Hochgeladen-Angabe aus dem statischen HTML einer Artikelseite
 * und prüft zuerst über link[rel="canonical"], dass die Antwort zum angefragten Artikel gehört.
 */
export function parseVintedItemPagePublicationAgeLabel(
  html: unknown,
  expectedId: string,
): string | null {
  if (
    typeof html !== 'string' ||
    html.length === 0 ||
    html.length > 4 * 1024 * 1024 ||
    !/^[1-9][0-9]{0,31}$/.test(expectedId)
  )
    return null;
  let canonicalMatched = false;
  for (const match of html.matchAll(/<link\b[^>]{1,1000}>/gi)) {
    const rel = readTagAttribute(match[0], 'rel');
    if (!rel || !rel.toLowerCase().split(/\s+/).includes('canonical')) continue;
    const href = readTagAttribute(match[0], 'href');
    if (!href) continue;
    try {
      const address = new URL(href, 'https://www.vinted.de');
      if (
        address.origin === 'https://www.vinted.de' &&
        new RegExp(`^/items/${expectedId}(?:-|$)`).test(address.pathname)
      ) {
        canonicalMatched = true;
        break;
      }
    } catch {
      return null;
    }
  }
  if (!canonicalMatched) return null;

  const containerMatches = Array.from(
    html.matchAll(
      /data-testid\s*=\s*(?:"item-attributes-upload_date"|'item-attributes-upload_date')/gi,
    ),
  );
  if (containerMatches.length !== 1) return null;
  const containerStart = containerMatches[0]!.index;
  if (containerStart === undefined) return null;

  const windowSlice = html.slice(containerStart, containerStart + 2_000);
  const propMatches = Array.from(
    windowSlice.matchAll(
      /<([a-z][a-z0-9-]*)\b[^>]{0,600}\bitemprop\s*=\s*(?:"upload_date"|'upload_date')[^>]{0,600}>/gi,
    ),
  );
  if (propMatches.length !== 1) return null;
  const opening = propMatches[0]!;
  const tagName = opening[1]!.toLowerCase();
  const contentStart = opening.index! + opening[0].length;
  const tagScanner = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  tagScanner.lastIndex = contentStart;
  let depth = 1;
  let contentEnd = -1;
  for (let next = tagScanner.exec(windowSlice); next; next = tagScanner.exec(windowSlice)) {
    if (next[1]) depth--;
    else if (!next[0].endsWith('/>')) depth++;
    if (depth === 0) {
      contentEnd = next.index;
      break;
    }
  }
  if (contentEnd < contentStart) return null;
  const text = windowSlice
    .slice(contentStart, contentEnd)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 0 && text.length <= 80 ? text : null;
}
