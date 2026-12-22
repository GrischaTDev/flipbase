import type { Page } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import { withBrowserStepLimit } from './browser-step-limit.ts';
import { vintedWardrobePageSize } from './vinted-publication-import-limits.ts';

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
    readonly photoFolders: readonly string[];
    readonly title: string;
    readonly priceCents: number | null;
    readonly currency: string;
    /** Das gelöschte alte Inserat eines Relists kann nie die Neuanlage sein. */
    readonly previousExternalId: string | null;
  },
  authorize: () => Promise<void>,
  delaysMs: readonly number[] = retryDelaysMs,
): Promise<VintedCreatedListing | 'missing' | 'unavailable' | 'mismatch'> {
  if (
    !/^[1-9][0-9]{0,31}$/.test(expected.accountId) ||
    expected.photoFolders.length === 0 ||
    expected.priceCents === null
  )
    return 'unavailable';
  let outcome: 'missing' | 'unavailable' = 'unavailable';
  for (const [attempt, delayMs] of delaysMs.entries()) {
    if (delayMs) await wait(delayMs);
    await authorize();
    let answer: Awaited<ReturnType<typeof readWardrobe>>;
    try {
      answer = await withBrowserStepLimit(
        readWardrobe(
          page,
          expected.accountId,
          expected.photoFolders,
          attempt ? maximumPages : 1,
          expected.externalId,
        ),
        3_000,
      );
    } catch {
      // Die Weiterleitung nach dem Speichern kann das Dokument gerade wechseln.
      outcome = 'unavailable';
      continue;
    }
    await authorize();
    if (typeof answer === 'string') return answer;
    if (answer.matches.length === 0) {
      outcome = answer.complete ? 'missing' : 'unavailable';
      continue;
    }
    const [listing] = answer.matches;
    if (
      answer.matches.length > 1 ||
      !listing ||
      !/^[1-9][0-9]{0,31}$/.test(listing.id) ||
      listing.id === expected.previousExternalId ||
      listing.title !== expected.title ||
      Math.round(listing.amount * 100) !== expected.priceCents ||
      listing.currency !== expected.currency
    )
      return 'mismatch';
    if (listing.state === 'mismatch') return 'mismatch';
    if (listing.state) return { externalId: listing.id, providerState: listing.state };
    return 'unavailable';
  }
  return outcome;
}

function readWardrobe(
  page: Page,
  accountId: string,
  photoFolders: readonly string[],
  pageLimit: number,
  externalId?: string | null,
) {
  return page.evaluate(
    async ({ accountId, photoFolders, pageLimit, perPage, externalId }) => {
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
          if (
            String(item?.user_id) !== accountId ||
            photos.length !== photoFolders.length ||
            !photos.every((photo, index) => {
              const address = (photo as { url?: unknown } | null)?.url;
              return (
                typeof address === 'string' &&
                /^https:\/\/images[0-9]*\.vinted\.net\/tc?\/([A-Za-z0-9_-]{33})\//.exec(
                  address,
                )?.[1] === photoFolders[index]
              );
            })
          ) {
            if (
              externalId &&
              String(item?.id) === externalId &&
              ((item?.user_id != null && String(item.user_id) !== accountId) ||
                (String(item?.user_id) === accountId && Array.isArray(item?.photos)))
            )
              return 'mismatch';
            continue;
          }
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
            amount: Number(item.price?.amount),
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
    { accountId, photoFolders, pageLimit, perPage: vintedWardrobePageSize, externalId },
  );
}
