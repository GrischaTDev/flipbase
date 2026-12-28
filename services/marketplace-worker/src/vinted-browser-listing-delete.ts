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

/** Liest aus der Bearbeitungsantwort, ob das Inserat veröffentlicht ist oder schon fehlt. */
function readPublishedSource(
  page: Page,
  itemId: string,
): Promise<'published' | 'missing' | 'unknown'> {
  return page.evaluate(async (itemId) => {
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
  }, itemId);
}

/**
 * Derselbe Aufruf wie Vinteds eigener Löschdialog (am 23.11.2026 gemessen:
 * POST /api/v2/items/<id>/delete ohne Inhalt, Antwort 200). Liefert den Status, 0 bei Unklarheit.
 */
function sendDirectDeletion(page: Page, itemId: string, csrf: string): Promise<number> {
  return page.evaluate(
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
    { id: itemId, csrf },
  );
}

/** Nur ein 404 von genau diesem Inserat belegt die Entfernung. */
function isListingRemoved(page: Page, itemId: string): Promise<boolean> {
  return page.evaluate(async (id) => {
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
  }, itemId);
}

interface VintedListingDeleteOptions {
  /** Bereits geladene Vinted-Seite desselben Kontos; sie wird weder verlassen noch geschlossen. */
  sessionPage?: Page;
  /** Ein nachweislich schon fehlendes Inserat gilt als gelöscht, etwa nach einem Abbruch. */
  acceptsMissing?: boolean;
  verifyTimeoutMs?: number;
  stepLimitMs?: number;
}

/** Ein einzelner Löschversuch mit seinen selbst geöffneten Seiten und seinem letzten Schritt. */
class VintedListingDeletion {
  private readonly openPage: () => Promise<Page>;
  private readonly itemId: string;
  private readonly accountId: string;
  private readonly authorize: () => Promise<void>;
  private readonly options: VintedListingDeleteOptions;
  private readonly stepLimitMs: number;
  private step: VintedListingDeleteResult['step'] = 'authorize';
  private via: VintedListingDeleteResult['via'];
  /** Ab hier kann Vinted etwas gelöscht haben; ein Abbruch endet unklar statt fehlgeschlagen. */
  private isAttempted = false;
  private reservedPage: Page | undefined;
  private recorder: ReturnType<typeof observeVintedDeleteRequests> | undefined;

  constructor(
    openPage: () => Promise<Page>,
    itemId: string,
    accountId: string,
    authorize: () => Promise<void>,
    options: VintedListingDeleteOptions,
  ) {
    this.openPage = openPage;
    this.itemId = itemId;
    this.accountId = accountId;
    this.authorize = authorize;
    this.options = options;
    this.stepLimitMs = options.stepLimitMs ?? 20_000;
  }

  async run(): Promise<VintedListingDeleteResult> {
    try {
      if (![this.itemId, this.accountId].every((id) => /^[1-9][0-9]{0,31}$/.test(id)))
        return this.failed();
      await this.authorize();
      const sessionPage = this.options.sessionPage ?? (await this.openSessionPage());
      await this.check(sessionPage);
      this.step = 'source';
      const source = await this.limited(readPublishedSource(sessionPage, this.itemId));
      if (source === 'unknown' || (source === 'missing' && !this.options.acceptsMissing))
        return this.failed();
      // Die Bearbeitungsantwort enthält keine Besitz-/Reservierungsfelder; der Kleiderschrank schon.
      // Er schließt bei einem fehlenden Inserat auch einen Verkauf aus.
      const state = await readWardrobeListingState(
        sessionPage,
        this.accountId,
        this.itemId,
        this.authorize,
        this.stepLimitMs,
      );
      if (source === 'missing' && state === 'absent')
        return { status: 'confirmed', step: 'verify' };
      if (source === 'missing' || state !== 'deletable') return this.failed();
      this.step = 'open';
      if ((await this.deleteDirectly(sessionPage)) !== 'not_deleted')
        return await this.verifyRemoval(sessionPage);
      this.isAttempted = false;
      const itemPage = this.reservedPage ?? (await this.reservePage());
      return (await this.deleteThroughItemPage(itemPage)) ?? (await this.verifyRemoval(itemPage));
    } catch {
      return this.isAttempted
        ? this.measured({ status: 'outcome_unknown', step: this.step })
        : this.failed();
    } finally {
      this.recorder?.close();
      // Eine nicht mehr reagierende Seite darf auch das Ergebnis nicht aufhalten.
      if (this.reservedPage) await closeReservedListingPage(this.reservedPage);
    }
  }

  /**
   * Nur eine eindeutige Ablehnung erlaubt den Weg über die Knöpfe: Dann wurde nichts gelöscht.
   * Bei unklarem Ausgang entscheidet allein das Nachlesen, ohne zweiten Löschversuch.
   */
  private async deleteDirectly(page: Page): Promise<'sent' | 'not_deleted'> {
    const token = await this.limited(readVintedCsrfToken(page)).catch(() => null);
    if (!token) return 'not_deleted';
    this.observe(page);
    await beforeVintedWrite(this.authorize);
    this.isAttempted = true;
    this.via = 'direct';
    const status = await this.limited(sendDirectDeletion(page, this.itemId, token)).catch(() => 0);
    return status >= 400 && status < 500 ? 'not_deleted' : 'sent';
  }

  /** Ausweichweg über die Löschknöpfe der Artikelseite; ein Ergebnis beendet den Versuch. */
  private async deleteThroughItemPage(page: Page): Promise<VintedListingDeleteResult | null> {
    const itemPath = '/items/' + this.itemId;
    const isItemPage = (path: string) => path === itemPath || path.startsWith(itemPath + '-');
    await page.goto('https://www.vinted.de' + itemPath, {
      // Das sichtbare SSR-Markup reagiert vor dem vollständigen Laden noch nicht auf Löschen.
      waitUntil: 'load',
      timeout: 15_000,
    });
    await this.check(page, isItemPage);
    const open = page.locator('#content').getByTestId('item-delete-button');
    await open.waitFor({ state: 'visible', timeout: 5_000 });
    if ((await this.limited(open.count())) !== 1) return this.failed();
    await this.check(page, isItemPage);
    this.observe(page);
    // Schon der erste Löschknopf kann bei verändertem Anbieteraufbau eine Wirkung haben.
    await beforeVintedWrite(this.authorize);
    this.isAttempted = true;
    this.via = 'form';
    await open.click({ timeout: 5_000 });
    this.step = 'confirm';
    const confirm = page
      .getByTestId('item-delete-modal')
      .getByTestId('item-delete-confirmation-button');
    await confirm.waitFor({ state: 'visible', timeout: 5_000 });
    if ((await this.limited(confirm.count())) !== 1 || !(await this.limited(confirm.isEnabled())))
      return this.measured({ status: 'outcome_unknown', step: this.step });
    await this.check(page, isItemPage);
    await beforeVintedWrite(this.authorize);
    await confirm.click({ timeout: 5_000 });
    return null;
  }

  private async verifyRemoval(page: Page): Promise<VintedListingDeleteResult> {
    this.step = 'verify';
    const deadline = Date.now() + (this.options.verifyTimeoutMs ?? 15_000);
    do {
      try {
        // Der Beleg zählt nur aus der weiterhin angemeldeten Sitzung dieses Kontos.
        if (await this.limited(isListingRemoved(page, this.itemId))) {
          await this.check(page);
          return this.measured({ status: 'confirmed', step: this.step });
        }
      } catch {
        // Vinted wechselt nach der Löschung ins eigene Profil. Währenddessen ist noch kein Beleg lesbar.
      }
      await wait(300);
    } while (Date.now() < deadline);
    return this.measured({ status: 'outcome_unknown', step: this.step });
  }

  private async openSessionPage(): Promise<Page> {
    const page = await this.reservePage();
    await page.goto('https://www.vinted.de/items/new', {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    return page;
  }

  private async reservePage(): Promise<Page> {
    const page = await this.limited(this.openPage());
    this.reservedPage = page;
    if (page.url() !== 'about:blank') throw new Error('Die Seite ist nicht neu reserviert.');
    return page;
  }

  private async check(
    page: Page,
    isExpectedPath: (path: string) => boolean = () => true,
  ): Promise<void> {
    await this.authorize();
    const url = new URL(page.url());
    if (
      url.origin !== 'https://www.vinted.de' ||
      !isExpectedPath(url.pathname) ||
      (await this.limited(readVintedAccountIdentity(page)))?.id !== this.accountId
    )
      throw new Error('Die Kontozuordnung hat sich geändert.');
  }

  /** Die Messung bleibt aktiv, damit eine spätere Änderung an Vinteds Aufruf sichtbar wird. */
  private observe(page: Page): void {
    this.recorder?.close();
    try {
      this.recorder = observeVintedDeleteRequests(page);
    } catch {
      // Die optionale Messung darf die Aktion nicht verhindern.
      this.recorder = undefined;
    }
  }

  private failed(): VintedListingDeleteResult {
    return { status: 'failed', step: this.step };
  }

  private measured(result: VintedListingDeleteResult): VintedListingDeleteResult {
    const requestShapes = this.recorder?.shapes() ?? [];
    return {
      ...result,
      ...(requestShapes.length ? { requestShapes } : {}),
      ...(this.via ? { via: this.via } : {}),
    };
  }

  private limited<T>(operation: Promise<T>): Promise<T> {
    return withBrowserStepLimit(operation, this.stepLimitMs);
  }
}

/**
 * Löscht genau einmal; nur ein danach gelesener 404 bestätigt die Entfernung.
 * Der übliche Weg kommt ohne die Artikelseite aus: Auf manchen Konten reagierte sie nicht mehr
 * und hielt den Auftrag bis zum Sitzungsende auf. Sie dient nur noch als Ausweichweg über die
 * Knöpfe, und jeder Schritt hat eine Zeitgrenze.
 */
export function deleteVintedListing(
  openPage: () => Promise<Page>,
  itemId: string,
  accountId: string,
  authorize: () => Promise<void>,
  options: VintedListingDeleteOptions = {},
): Promise<VintedListingDeleteResult> {
  return new VintedListingDeletion(openPage, itemId, accountId, authorize, options).run();
}
