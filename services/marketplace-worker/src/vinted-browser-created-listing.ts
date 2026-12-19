import type { Page } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import { withBrowserStepLimit } from './browser-step-limit.ts';
import { vintedWardrobePageSize } from './vinted-publication-import-limits.ts';

export interface VintedCreatedListing {
  readonly externalId: string;
  readonly providerState: 'active' | 'processing';
}

/** Vinted zeigt ein neues Inserat meist sofort; danach kurz nachfragen, dann den Gesamtabruf nutzen. */
const retryDelaysMs = [0, 400, 800, 1_200, 1_600, 2_000];
/** Die Reihenfolge der Liste ist nicht zugesichert; ab dem zweiten Versuch zählen weitere Seiten. */
const maximumPages = 3;

/**
 * Sucht das gerade abgesendete Inserat im eigenen Kleiderschrank, ohne die Seite zu verlassen.
 * Die von Vinted für diesen Versuch vergebenen Fotokennungen belegen die Neuanlage eindeutig.
 * Liest nur; `null` heißt ungeklärt und niemals „nicht veröffentlicht“.
 */
export async function findVintedCreatedListing(
  page: Page,
  expected: {
    readonly accountId: string;
    readonly photoFolders: readonly string[];
    readonly title: string;
    readonly priceCents: number | null;
    readonly currency: string;
    /** Das gelöschte alte Inserat eines Relists kann nie die Neuanlage sein. */
    readonly previousExternalId: string | null;
  },
  authorize: () => Promise<void>,
  delaysMs: readonly number[] = retryDelaysMs,
): Promise<VintedCreatedListing | null> {
  if (
    !/^[1-9][0-9]{0,31}$/.test(expected.accountId) ||
    expected.photoFolders.length === 0 ||
    expected.priceCents === null
  )
    return null;
  for (const [attempt, delayMs] of delaysMs.entries()) {
    if (delayMs) await wait(delayMs);
    await authorize();
    let answer: Awaited<ReturnType<typeof readWardrobe>>;
    try {
      answer = await withBrowserStepLimit(
        readWardrobe(page, expected.accountId, expected.photoFolders, attempt ? maximumPages : 1),
        6_000,
      );
    } catch {
      // Die Weiterleitung nach dem Speichern kann das Dokument gerade wechseln.
      continue;
    }
    // Eine Ablehnung oder Drosselung nicht durch weitere Abrufe verschärfen.
    if (answer === 'unavailable') return null;
    if (answer.length === 0) continue;
    const [listing] = answer;
    if (
      answer.length > 1 ||
      !listing ||
      !/^[1-9][0-9]{0,31}$/.test(listing.id) ||
      listing.id === expected.previousExternalId ||
      listing.title !== expected.title ||
      Math.round(listing.amount * 100) !== expected.priceCents ||
      listing.currency !== expected.currency
    )
      return null;
    if (listing.state) return { externalId: listing.id, providerState: listing.state };
  }
  return null;
}

function readWardrobe(
  page: Page,
  accountId: string,
  photoFolders: readonly string[],
  pageLimit: number,
) {
  return page.evaluate(
    async ({ accountId, photoFolders, pageLimit, perPage }) => {
      const matches: {
        id: string;
        title: unknown;
        amount: number;
        currency: unknown;
        state: 'active' | 'processing' | null;
      }[] = [];
      for (let number = 1; number <= pageLimit; number++) {
        const path = '/api/v2/wardrobe/' + accountId + '/items';
        const response = await fetch(path + '?page=' + number + '&per_page=' + perPage, {
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4_000),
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
        if (!Array.isArray(body?.items) || !Number.isSafeInteger(totalPages)) return 'unavailable';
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
          )
            continue;
          const isOpen = [item.is_draft, item.is_closed, item.is_reserved].every(
            (flag) => flag === false,
          );
          matches.push({
            id: String(item.id),
            title: item.title,
            amount: Number(item.price?.amount),
            currency: item.price?.currency_code,
            state: !isOpen
              ? null
              : item.item_alert_type === 'delayed_publication' || item.is_processing === true
                ? 'processing'
                : item.is_hidden === false && item.is_processing === false
                  ? 'active'
                  : null,
          });
        }
        if (matches.length || number >= totalPages) break;
      }
      return matches;
    },
    { accountId, photoFolders, pageLimit, perPage: vintedWardrobePageSize },
  );
}
