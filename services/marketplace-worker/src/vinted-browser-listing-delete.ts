import { beforeVintedWrite } from './vinted-write-authorization.ts';
import { setTimeout as wait } from 'node:timers/promises';
import type { Page } from 'playwright';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { readVintedCsrfToken } from './vinted-browser-messages.ts';
import { withBrowserStepLimit, closeReservedListingPage } from './browser-step-limit.ts';
import {
  vintedWardrobeMaxPages,
  vintedWardrobePageSize,
} from './vinted-publication-import-limits.ts';
import {
  parseVintedWriteRequestShapes,
  observeVintedDeleteRequests,
  type VintedWriteRequestShape,
} from './vinted-write-request-shape.ts';

export async function readVintedListingPresence(
  page: Page,
  accountId: string,
  externalId: string,
  authorize: () => Promise<void>,
): Promise<'present' | 'absent' | 'unknown'> {
  await authorize();
  if (
    !/^[1-9][0-9]{0,31}$/.test(externalId) ||
    (await readVintedAccountIdentity(page))?.id !== accountId
  )
    return 'unknown';
  return page.evaluate(async (id) => {
    if (location.origin !== 'https://www.vinted.de') return 'unknown';
    const response = await fetch('/api/v2/item_upload/items/' + id, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    const url = new URL(response.url);
    if (
      url.origin !== 'https://www.vinted.de' ||
      url.pathname !== '/api/v2/item_upload/items/' + id
    )
      return 'unknown';
    if (response.status === 404) return 'absent';
    if (response.status !== 200) return 'unknown';
    const body: unknown = await response.json();
    return body &&
      typeof body === 'object' &&
      'item' in body &&
      body.item &&
      typeof body.item === 'object' &&
      'id' in body.item &&
      String(body.item.id) === id
      ? 'present'
      : 'unknown';
  }, externalId);
}

export interface VintedListingDeleteResult {
  status: 'confirmed' | 'failed' | 'outcome_unknown';
  step: 'authorize' | 'source' | 'open' | 'confirm' | 'verify';
  /** Aufbau der Löschanfragen, die Vinteds Seite gesendet hat; ohne Werte. */
  requestShapes?: VintedWriteRequestShape[];
  /** Ob direkt über die Schnittstelle oder über die Knöpfe der Seite gelöscht wurde. */
  via?: 'direct' | 'form';
}
export function parseVintedListingDeleteResult(input: unknown): VintedListingDeleteResult {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !['status', 'step', 'requestShapes', 'via'].includes(key)) ||
    !('status' in input) ||
    !('step' in input) ||
    typeof input.status !== 'string' ||
    !['confirmed', 'failed', 'outcome_unknown'].includes(input.status) ||
    typeof input.step !== 'string' ||
    !['authorize', 'source', 'open', 'confirm', 'verify'].includes(input.step) ||
    (input.status === 'confirmed' && input.step !== 'verify')
  )
    throw new Error('Ungültige Löschbestätigung');
  const result: VintedListingDeleteResult = {
    status: input.status as VintedListingDeleteResult['status'],
    step: input.step as VintedListingDeleteResult['step'],
  };
  if ('requestShapes' in input) {
    if (input.status === 'failed' && input.step !== 'verify')
      throw new Error('Ungültige Löschbestätigung');
    result.requestShapes = parseVintedWriteRequestShapes(input.requestShapes);
  }
  if ('via' in input) {
    if ((input.via !== 'direct' && input.via !== 'form') || input.status === 'failed')
      throw new Error('Ungültige Löschbestätigung');
    result.via = input.via;
  }
  return result;
}

/** Nur das eigene, veröffentlichte und weder verkaufte noch reservierte Inserat ist löschbar. */
async function readWardrobeListingState(
  page: Page,
  accountId: string,
  itemId: string,
  authorize: () => Promise<void>,
  stepLimitMs: number,
): Promise<'deletable' | 'locked' | 'absent' | 'unknown'> {
  for (let number = 1; number <= vintedWardrobeMaxPages; number++) {
    await authorize();
    const answer = await withBrowserStepLimit(
      page.evaluate(
        async ({ accountId, itemId, number, perPage }) => {
          const path = '/api/v2/wardrobe/' + accountId + '/items';
          const response = await fetch(path + '?page=' + number + '&per_page=' + perPage, {
            credentials: 'include',
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(8_000),
          });
          const url = new URL(response.url);
          if (
            !response.ok ||
            url.origin !== 'https://www.vinted.de' ||
            url.pathname !== path ||
            location.origin !== url.origin
          )
            return 'unknown';
          const body = await response.json();
          const totalPages = body?.pagination?.total_pages;
          if (!Array.isArray(body?.items) || !Number.isSafeInteger(totalPages)) return 'unknown';
          const item = body.items.find(
            (candidate: { id?: unknown } | null) => String(candidate?.id) === itemId,
          );
          if (item)
            return item.is_draft === false && item.is_closed === false && item.is_reserved === false
              ? 'deletable'
              : 'locked';
          return number < totalPages ? 'next' : 'absent';
        },
        { accountId, itemId, number, perPage: vintedWardrobePageSize },
      ),
      stepLimitMs,
    );
    if (answer !== 'next') return answer;
  }
  return 'unknown';
}

/**
 * Löscht genau einmal; nur ein danach gelesener 404 bestätigt die Entfernung.
 * Der übliche Weg kommt ohne die Artikelseite aus: Auf manchen Konten reagierte sie nicht mehr
 * und hielt den Auftrag bis zum Sitzungsende auf. Sie dient nur noch als Ausweichweg über die
 * Knöpfe, und jeder Schritt hat eine Zeitgrenze.
 */
export async function deleteVintedListing(
  openPage: () => Promise<Page>,
  itemId: string,
  accountId: string,
  authorize: () => Promise<void>,
  options: {
    /** Bereits geladene Vinted-Seite desselben Kontos; sie wird weder verlassen noch geschlossen. */
    sessionPage?: Page;
    /** Ein nachweislich schon fehlendes Inserat gilt als gelöscht, etwa nach einem Abbruch. */
    acceptsMissing?: boolean;
    verifyTimeoutMs?: number;
    stepLimitMs?: number;
  } = {},
): Promise<VintedListingDeleteResult> {
  const verifyTimeoutMs = options.verifyTimeoutMs ?? 15_000;
  const stepLimitMs = options.stepLimitMs ?? 20_000;
  let attempted = false;
  let step: VintedListingDeleteResult['step'] = 'authorize';
  const opened: {
    recorder?: ReturnType<typeof observeVintedDeleteRequests>;
    page?: Page;
  } = {};
  let via: VintedListingDeleteResult['via'];
  const limited = <T>(operation: Promise<T>) => withBrowserStepLimit(operation, stepLimitMs);
  const observe = (page: Page) => {
    // Die Messung bleibt aktiv, damit eine spätere Änderung an Vinteds Aufruf sichtbar wird.
    opened.recorder?.close();
    try {
      opened.recorder = observeVintedDeleteRequests(page);
    } catch {
      // Die optionale Messung darf die Aktion nicht verhindern.
      opened.recorder = undefined;
    }
  };
  const reserve = async (): Promise<Page> => {
    const page = await limited(openPage());
    opened.page = page;
    if (page.url() !== 'about:blank') throw new Error('Die Seite ist nicht neu reserviert.');
    return page;
  };
  const measured = (result: VintedListingDeleteResult): VintedListingDeleteResult => {
    const requestShapes = opened.recorder?.shapes() ?? [];
    return {
      ...result,
      ...(requestShapes.length ? { requestShapes } : {}),
      ...(via && result.status !== 'failed' ? { via } : {}),
    };
  };
  const check = async (page: Page, isExpectedPath: (path: string) => boolean = () => true) => {
    await authorize();
    const url = new URL(page.url());
    if (
      url.origin !== 'https://www.vinted.de' ||
      !isExpectedPath(url.pathname) ||
      (await limited(readVintedAccountIdentity(page)))?.id !== accountId
    )
      throw new Error('Die Kontozuordnung hat sich geändert.');
  };
  try {
    if (![itemId, accountId].every((id) => /^[1-9][0-9]{0,31}$/.test(id)))
      return { status: 'failed', step };
    await authorize();
    let page = options.sessionPage;
    if (!page) {
      page = await reserve();
      await page.goto('https://www.vinted.de/items/new', {
        waitUntil: 'domcontentloaded',
        timeout: 15_000,
      });
    }
    const sessionPage = page;
    await check(sessionPage);
    step = 'source';
    const source = await limited(
      sessionPage.evaluate(async (itemId) => {
        const path = '/api/v2/item_upload/items/' + itemId;
        const response = await fetch(path, {
          credentials: 'include',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        });
        if (response.url !== location.origin + path) return 'unknown';
        if (response.status === 404) return 'missing';
        if (!response.ok) return 'unknown';
        const item = (await response.json())?.item;
        return String(item?.id) === itemId && item?.is_draft === false ? 'published' : 'unknown';
      }, itemId),
    );
    if (source === 'unknown' || (source === 'missing' && !options.acceptsMissing))
      return { status: 'failed', step };
    // Die Bearbeitungsantwort enthält keine Besitz-/Reservierungsfelder; der Kleiderschrank schon.
    // Er schließt bei einem fehlenden Inserat auch einen Verkauf aus.
    const state = await readWardrobeListingState(
      sessionPage,
      accountId,
      itemId,
      authorize,
      stepLimitMs,
    );
    if (source === 'missing' && state === 'absent') return { status: 'confirmed', step: 'verify' };
    if (source === 'missing' || state !== 'deletable') return { status: 'failed', step };
    step = 'open';
    const token = await limited(readVintedCsrfToken(sessionPage)).catch(() => null);
    let direct: 'deleted' | 'rejected' | 'unclear' | null = null;
    if (token) {
      observe(sessionPage);
      // Derselbe Aufruf wie Vinteds eigener Löschdialog (am 23.11.2026 gemessen:
      // POST /api/v2/items/<id>/delete ohne Inhalt, Antwort 200).
      await beforeVintedWrite(authorize);
      attempted = true;
      via = 'direct';
      const status = await limited(
        sessionPage.evaluate(
          async ({ id, csrf }) => {
            try {
              const response = await fetch('/api/v2/items/' + id + '/delete', {
                method: 'POST',
                credentials: 'include',
                cache: 'no-store',
                headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
                signal: AbortSignal.timeout(15_000),
              });
              const url = new URL(response.url);
              return url.origin === 'https://www.vinted.de' &&
                url.pathname === '/api/v2/items/' + id + '/delete'
                ? response.status
                : 0;
            } catch {
              return 0;
            }
          },
          { id: itemId, csrf: token },
        ),
      ).catch(() => 0);
      direct =
        status >= 200 && status < 300
          ? 'deleted'
          : status >= 400 && status < 500
            ? 'rejected'
            : 'unclear';
    }
    // Nur eine eindeutige Ablehnung erlaubt den Weg über die Knöpfe: Dann wurde nichts gelöscht.
    // Bei unklarem Ausgang entscheidet allein das Nachlesen, ohne zweiten Löschversuch.
    if (direct === null || direct === 'rejected') {
      attempted = false;
      const itemPage: Page = opened.page ?? (await reserve());
      const itemPath = '/items/' + itemId;
      const isItemPage = (path: string) => path === itemPath || path.startsWith(itemPath + '-');
      await itemPage.goto('https://www.vinted.de' + itemPath, {
        // Das sichtbare SSR-Markup reagiert vor dem vollständigen Laden noch nicht auf Löschen.
        waitUntil: 'load',
        timeout: 15_000,
      });
      await check(itemPage, isItemPage);
      const open = itemPage.locator('#content').getByTestId('item-delete-button');
      await open.waitFor({ state: 'visible', timeout: 5_000 });
      if ((await limited(open.count())) !== 1) return { status: 'failed', step };
      await check(itemPage, isItemPage);
      observe(itemPage);
      // Schon der erste Löschknopf kann bei verändertem Anbieteraufbau eine Wirkung haben.
      await beforeVintedWrite(authorize);
      attempted = true;
      via = 'form';
      await open.click({ timeout: 5_000 });
      step = 'confirm';
      const confirm = itemPage
        .getByTestId('item-delete-modal')
        .getByTestId('item-delete-confirmation-button');
      await confirm.waitFor({ state: 'visible', timeout: 5_000 });
      if ((await limited(confirm.count())) !== 1 || !(await limited(confirm.isEnabled())))
        return measured({ status: 'outcome_unknown', step });
      await check(itemPage, isItemPage);
      await beforeVintedWrite(authorize);
      await confirm.click({ timeout: 5_000 });
      page = itemPage;
    }
    step = 'verify';
    const verificationPage = page;
    const deadline = Date.now() + verifyTimeoutMs;
    do {
      try {
        const removed = await limited(
          verificationPage.evaluate(async (id) => {
            const response = await fetch('/api/v2/item_upload/items/' + id, {
              credentials: 'include',
              cache: 'no-store',
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(8_000),
            });
            const url = new URL(response.url);
            return (
              response.status === 404 &&
              url.origin === 'https://www.vinted.de' &&
              url.pathname === '/api/v2/item_upload/items/' + id
            );
          }, itemId),
        );
        // Der Beleg zählt nur aus der weiterhin angemeldeten Sitzung dieses Kontos.
        if (removed) {
          await check(verificationPage);
          return measured({ status: 'confirmed', step });
        }
      } catch {
        // Vinted wechselt nach der Löschung ins eigene Profil. Währenddessen ist noch kein Beleg lesbar.
      }
      await wait(300);
    } while (Date.now() < deadline);
    return measured({ status: 'outcome_unknown', step });
  } catch {
    return attempted ? measured({ status: 'outcome_unknown', step }) : { status: 'failed', step };
  } finally {
    opened.recorder?.close();
    // Eine nicht mehr reagierende Seite darf auch das Ergebnis nicht aufhalten.
    if (opened.page) await closeReservedListingPage(opened.page);
  }
}
