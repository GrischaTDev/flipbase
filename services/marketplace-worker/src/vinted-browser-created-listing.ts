import type { Page } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import { withBrowserStepLimit } from './browser-step-limit.ts';
import { vintedWardrobePageSize } from './vinted-publication-import-limits.ts';
import type { VintedListingMismatch } from './vinted-browser-listing-result.ts';

type WardrobeMismatch = VintedListingMismatch | 'multiple' | 'previous';

export interface VintedCreatedListing {
  readonly externalId: string;
  readonly providerState: 'active' | 'processing';
}

/** Vinted zeigt ein neues Inserat meist sofort; danach kurz nachfragen, dann den Gesamtabruf nutzen. */
const retryDelaysMs = [0, 400];
/** Die Reihenfolge der Liste ist nicht zugesichert; ab dem zweiten Versuch zählen weitere Seiten. */
const maximumPages = 3;

/**
 * Sucht das gerade abgesendete Inserat im eigenen Kleiderschrank, ohne die Seite zu verlassen.
 * Die von Vinted für diesen Versuch vergebenen Fotokennungen belegen die Neuanlage eindeutig.
 * Nur ein vollständiger Abruf ohne Treffer ist „missing“. Das Inserat kann später erscheinen.
 */
export async function findVintedCreatedListing(
  page: Page,
  expected: {
    readonly accountId: string;
    readonly externalId?: string | null;
    readonly photoFolders: readonly string[] | null;
    readonly photoCount?: number;
    readonly title: string;
    readonly priceCents: number | null;
    readonly currency: string;
    /** Das gelöschte alte Inserat eines Relists kann nie die Neuanlage sein. */
    readonly previousExternalId: string | null;
  },
  authorize: () => Promise<void>,
  delaysMs: readonly number[] = retryDelaysMs,
  onMismatch?: (field: WardrobeMismatch) => void,
): Promise<VintedCreatedListing | 'missing' | 'unavailable' | 'mismatch' | 'unverified'> {
  const photoCount = expected.photoCount ?? expected.photoFolders?.length ?? 0;
  if (
    !/^[1-9][0-9]{0,31}$/.test(expected.accountId) ||
    (!expected.externalId && (!expected.photoFolders || expected.photoFolders.length === 0)) ||
    photoCount < 1 ||
    expected.priceCents === null
  )
    return 'unavailable';
  let outcome: 'missing' | 'unavailable' = 'unavailable';
  const mismatch = (field: WardrobeMismatch) => {
    onMismatch?.(field);
    return 'mismatch' as const;
  };
  let conflict: { id: string; field: WardrobeMismatch | 'incomplete' } | undefined;
  for (let attempt = 0; attempt < delaysMs.length || conflict; attempt++) {
    const delayMs = conflict ? 300 : delaysMs[attempt];
    if (delayMs) await wait(delayMs);
    await authorize();
    let answer: Awaited<ReturnType<typeof readWardrobe>>;
    try {
      answer = await withBrowserStepLimit(
        readWardrobe(
          page,
          expected.accountId,
          expected.photoFolders,
          photoCount,
          attempt ? maximumPages : 1,
          conflict?.id ?? expected.externalId,
        ),
        3_000,
      );
    } catch {
      // Die Weiterleitung nach dem Speichern kann das Dokument gerade wechseln.
      if (conflict) return 'unverified';
      outcome = 'unavailable';
      continue;
    }
    await authorize();
    if (answer === 'unavailable') return conflict ? 'unverified' : answer;
    if (answer === 'account') return mismatch('account');
    if (typeof answer === 'string') {
      if (conflict)
        return answer === conflict.field && answer !== 'incomplete'
          ? mismatch(answer)
          : 'unverified';
      if (!expected.externalId) return 'unavailable';
      conflict = { id: expected.externalId, field: answer };
      continue;
    }
    if (answer.matches.length === 0) {
      if (conflict) return 'unverified';
      outcome = answer.complete ? 'missing' : 'unavailable';
      continue;
    }
    const [listing] = answer.matches;
    if (answer.matches.length > 1) return mismatch('multiple');
    if (!listing || !/^[1-9][0-9]{0,31}$/.test(listing.id)) return 'unverified';
    if (listing.id === expected.previousExternalId) return mismatch('previous');
    const knownId = conflict?.id ?? expected.externalId;
    if (knownId && listing.id !== knownId) return mismatch('item');
    let field: WardrobeMismatch | 'incomplete';
    if (
      typeof listing.title !== 'string' ||
      !Number.isFinite(listing.amount) ||
      typeof listing.currency !== 'string'
    )
      field = 'incomplete';
    else if (listing.title !== expected.title) field = 'title';
    else if (Math.round(listing.amount * 100) !== expected.priceCents) field = 'price';
    else if (listing.currency !== expected.currency) field = 'currency';
    else if (listing.state === 'mismatch') field = 'status';
    else if (listing.state) return { externalId: listing.id, providerState: listing.state };
    else return conflict ? 'unverified' : 'unavailable';
    if (conflict)
      return field === conflict.field && field !== 'incomplete' ? mismatch(field) : 'unverified';
    conflict = { id: listing.id, field };
  }
  return outcome;
}

function readWardrobe(
  page: Page,
  accountId: string,
  photoFolders: readonly string[] | null,
  photoCount: number,
  pageLimit: number,
  externalId?: string | null,
) {
  return page.evaluate(
    async ({ accountId, photoFolders, photoCount, pageLimit, perPage, externalId }) => {
      if (location.origin !== 'https://www.vinted.de') return 'unavailable';
      const signal = AbortSignal.timeout(2_500);
      const matches: {
        id: string;
        title: unknown;
        amount: number;
        currency: unknown;
        state: 'active' | 'processing' | 'mismatch' | null;
      }[] = [];
      for (let number = 1; number <= pageLimit; number++) {
        const path = '/api/v2/wardrobe/' + accountId + '/items';
        const response = await fetch(path + '?page=' + number + '&per_page=' + perPage, {
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal,
          redirect: 'error',
        });
        const url = new URL(response.url);
        if (
          !response.ok ||
          location.origin !== 'https://www.vinted.de' ||
          url.origin !== location.origin ||
          url.pathname !== path
        )
          return 'unavailable';
        const body = await response.json().catch(() => null);
        const totalPages = body?.pagination?.total_pages;
        if (!Array.isArray(body?.items) || !Number.isSafeInteger(totalPages) || totalPages < 0)
          return 'unavailable';
        for (const item of body.items) {
          const photos: unknown[] = Array.isArray(item?.photos) ? item.photos : [];
          const knownItem = !!externalId && String(item?.id) === externalId;
          if (String(item?.user_id) !== accountId) {
            if (knownItem && item?.user_id != null) return 'account';
            continue;
          }
          if (photos.length !== photoCount) {
            if (knownItem) return photos.length ? 'photo_count' : 'incomplete';
            continue;
          }
          const folders = photos.map((photo) => {
            const address = (photo as { url?: unknown } | null)?.url;
            return typeof address === 'string'
              ? /^https:\/\/images[0-9]*\.vinted\.net\/tc?\/([A-Za-z0-9_-]{33})\//.exec(
                  address,
                )?.[1]
              : undefined;
          });
          if (photoFolders) {
            if (!folders.every((folder, index) => folder === photoFolders[index])) {
              if (knownItem) {
                // Bei bekannter Artikelnummer blockieren noch nicht normalisierte CDN-Pfade nicht,
                // solange Konto, Fotoanzahl, Titel, Preis und offener Status übereinstimmen.
                if (!folders.includes(undefined))
                  return photoFolders.every((folder) => folders.includes(folder))
                    ? 'photo_order'
                    : 'photos';
              } else continue;
            }
          } else if (!knownItem) continue;
          const flags = [item.is_draft, item.is_closed, item.is_reserved];
          const processing =
            item.item_alert_type === 'delayed_publication' ||
            item.item_alert?.item_alert_type === 'delayed_publication' ||
            item.is_processing === true;
          const contradicted =
            flags.includes(true) ||
            (!processing && (item.is_hidden === true || item.is_visible === false));
          matches.push({
            id: String(item.id),
            title: item.title,
            amount: item.price?.amount == null ? NaN : Number(item.price.amount),
            currency: item.price?.currency_code,
            state: contradicted
              ? 'mismatch'
              : !flags.every((flag) => flag === false)
                ? null
                : processing
                  ? 'processing'
                  : item.is_hidden === false &&
                      item.is_processing === false &&
                      (item.is_visible === undefined || item.is_visible === true)
                    ? 'active'
                    : null,
          });
        }
        if (matches.length || number >= totalPages)
          return { matches, complete: number >= totalPages };
      }
      return { matches, complete: false };
    },
    { accountId, photoFolders, photoCount, pageLimit, perPage: vintedWardrobePageSize, externalId },
  );
}
