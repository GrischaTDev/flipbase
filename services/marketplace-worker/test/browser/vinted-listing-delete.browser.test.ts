import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { deleteVintedListing } from '../../src/vinted-browser-listing-delete.ts';

type DirectAnswer = 200 | 403 | 'abort' | 'none';
interface WardrobeItem {
  id: number;
  is_draft: boolean;
  is_closed: boolean;
  is_reserved: boolean;
}
const ownItem: WardrobeItem = {
  id: 98765,
  is_draft: false,
  is_closed: false,
  is_reserved: false,
};

/** Eigene aktive Inseratseite wie bei Vinted, mit Löschdialog und optionalem CSRF-Token. */
async function listingFixture(
  context: BrowserContext,
  direct: DirectAnswer,
  wardrobe: WardrobeItem[][],
) {
  let removed = false;
  const calls = { direct: 0, formDeletes: 0, itemPages: 0, directHeaders: [] as string[] };
  await context.route('https://www.vinted.de/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/v2/users/current')
      return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
    if (url.pathname === '/items/new')
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<html><head>${direct === 'none' ? '' : '<meta name="csrf-token" content="fixture-csrf">'}</head><body></body></html>`,
      });
    if (url.pathname === '/api/v2/wardrobe/123/items')
      return route.fulfill({
        json: {
          items: wardrobe[Number(url.searchParams.get('page')) - 1] ?? [],
          pagination: { total_pages: wardrobe.length },
        },
      });
    if (url.pathname === '/api/v2/item_upload/items/98765')
      return route.fulfill(
        removed
          ? { status: 404, json: { code: 100 } }
          : { json: { item: { id: 98765, is_draft: false } } },
      );
    if (url.pathname === '/api/v2/items/98765/delete' && request.method() === 'POST') {
      calls.direct++;
      calls.directHeaders.push(request.headers()['x-csrf-token'] ?? '');
      if (direct === 'abort') {
        // Vinted hat gelöscht, die Antwort geht aber unterwegs verloren.
        removed = true;
        return route.abort('connectionreset');
      }
      if (direct === 200) removed = true;
      return route.fulfill({ status: direct === 'none' ? 404 : direct, json: {} });
    }
    if (url.pathname === '/fixture/delete/98765') {
      calls.formDeletes++;
      removed = true;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === '/member/123')
      return route.fulfill({ contentType: 'text/html', body: '<h1>Profil</h1>' });
    if (url.pathname === '/items/98765') {
      calls.itemPages++;
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<html><head>${direct === 'none' ? '' : '<meta name="csrf-token" content="fixture-csrf">'}</head><body>
          <main id="content"><a href="/member/123">Verkäufer</a>
          <a href="/member/items/close">Als verkauft markieren</a>
          <a href="/member/items/reservation">Als reserviert markieren</a>
          <button data-testid="item-edit-button">Angebot bearbeiten</button>
          <button data-testid="item-delete-button" onclick="document.querySelector('[data-testid=item-delete-modal]').hidden=false">Löschen</button></main>
          <div hidden data-testid="item-delete-modal"><h2>Artikel löschen?</h2>
          <button data-testid="item-delete-confirmation-button" onclick="fetch('/fixture/delete/98765', {method:'DELETE'}).then(()=>{location.href='/member/123'})">Löschen</button></div>
          </body></html>`,
      });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  return calls;
}

async function run(
  direct: DirectAnswer,
  setup?: (context: BrowserContext) => void,
  options: {
    wardrobe?: WardrobeItem[][];
    stepLimitMs?: number;
    preparePage?: (page: Page) => void;
  } = {},
) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const calls = await listingFixture(context, direct, options.wardrobe ?? [[ownItem]]);
    setup?.(context);
    let acknowledgements = 0;
    const authorize = Object.assign(async () => undefined, {
      beforeWrite: async () => {
        acknowledgements++;
      },
    });
    const result = await deleteVintedListing(
      async () => {
        const page = await context.newPage();
        options.preparePage?.(page);
        return page;
      },
      '98765',
      '123',
      authorize,
      { verifyTimeoutMs: 3_000, stepLimitMs: options.stepLimitMs },
    );
    return { result, calls, acknowledgements };
  } finally {
    await browser.close();
  }
}

test('löscht direkt über Vinteds Schnittstelle und bestätigt erst über das nachgelesene 404', async () => {
  const { result, calls, acknowledgements } = await run(200);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.step, 'verify');
  assert.equal(result.via, 'direct');
  assert.equal(calls.direct, 1);
  assert.deepEqual(calls.directHeaders, ['fixture-csrf']);
  assert.equal(calls.formDeletes, 0, 'Kein zusätzlicher Klick im Löschdialog');
  assert.equal(calls.itemPages, 0, 'Die Artikelseite wird nicht geöffnet');
  assert.equal(acknowledgements, 1);
  assert.deepEqual(result.requestShapes, [
    {
      method: 'POST',
      path: '/api/v2/items/:id/delete',
      contentType: 'none',
      fields: [],
      status: 200,
    },
  ]);
});

test('eine eindeutige Ablehnung fällt auf die Knöpfe der Seite zurück', async () => {
  const { result, calls } = await run(403);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.via, 'form');
  assert.equal(calls.direct, 1);
  assert.equal(calls.formDeletes, 1);
});

test('ein unklarer direkter Aufruf führt zu keinem zweiten Löschversuch', async () => {
  const { result, calls } = await run('abort');
  assert.equal(result.via, 'direct');
  assert.equal(calls.direct, 1);
  assert.equal(calls.formDeletes, 0, 'Kein zweiter Löschversuch über die Knöpfe');
  // Vinted hatte gelöscht; das Nachlesen belegt es trotz verlorener Antwort.
  assert.equal(result.status, 'confirmed');
});

test('ohne CSRF-Token bleibt es beim bisherigen Weg über die Knöpfe', async () => {
  const { result, calls } = await run('none');
  assert.equal(result.status, 'confirmed');
  assert.equal(result.via, 'form');
  assert.equal(calls.direct, 0);
  assert.equal(calls.formDeletes, 1);
});

test('ein blockierter Diagnosekanal hält die bestätigte Löschung nicht auf', async () => {
  let openedRecorder = 0;
  const { result, calls, acknowledgements } = await run(200, (context) => {
    const originalCDP = context.newCDPSession.bind(context);
    context.newCDPSession = async (target) => {
      openedRecorder++;
      await new Promise<void>((resolve) => setTimeout(resolve, 2_500));
      return originalCDP(target);
    };
  });
  assert.equal(result.status, 'confirmed');
  assert.equal(calls.direct, 1);
  assert.equal(acknowledgements, 1);
  assert.equal(openedRecorder, 0);
  assert.equal(result.requestShapes?.[0]?.status, 200);
});

test('nur das eigene, aktive Inserat wird gelöscht, auch auf einer späteren Schrankseite', async () => {
  const other = { ...ownItem, id: 11 };
  const later = await run(200, undefined, { wardrobe: [[other], [ownItem]] });
  assert.equal(later.result.status, 'confirmed');
  for (const wardrobe of [
    [[other]],
    [[{ ...ownItem, is_reserved: true }]],
    [[{ ...ownItem, is_closed: true }]],
    [[{ ...ownItem, is_draft: true }]],
  ]) {
    const { result, calls, acknowledgements } = await run(200, undefined, { wardrobe });
    assert.deepEqual(result, { status: 'failed', step: 'source' });
    assert.equal(calls.direct + calls.formDeletes, 0);
    assert.equal(acknowledgements, 0);
  }
});

test('eine nicht mehr reagierende Seite beendet den Versuch mit ihrem Schritt statt ihn aufzuhalten', async () => {
  const started = performance.now();
  const { result, calls } = await run(200, undefined, {
    stepLimitMs: 500,
    preparePage: (page) => {
      const evaluate = page.evaluate.bind(page);
      // Wie beobachtet: Der Aufruf kehrt nie zurück, die Seite bleibt offen.
      page.evaluate = ((script: unknown, input: unknown) =>
        input === '98765'
          ? new Promise(() => undefined)
          : evaluate(script as () => unknown, input)) as typeof page.evaluate;
    },
  });
  assert.deepEqual(result, { status: 'failed', step: 'source' });
  assert.equal(calls.direct, 0);
  assert.ok(performance.now() - started < 15_000);
});
