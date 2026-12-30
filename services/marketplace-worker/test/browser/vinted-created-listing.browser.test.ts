import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { firefox, type Browser } from 'playwright';
import { readVintedListingPublicationState } from '../../src/vinted-browser-listing-state.ts';
import { findVintedCreatedListing } from '../../src/vinted-browser-created-listing.ts';

const folders = ['a', 'b'].map((letter) => letter.repeat(33));
const photo = (folder: string) => ({
  url: `https://images1.vinted.net/t/${folder}/f800/abcd0123.jpeg?s=${'0'.repeat(40)}`,
});
const listing = (changes: Record<string, unknown> = {}) => ({
  id: 456,
  user_id: 123,
  title: 'Schlaghose',
  price: { amount: '19.99', currency_code: 'EUR' },
  photos: folders.map(photo),
  is_draft: false,
  is_closed: false,
  is_reserved: false,
  is_hidden: false,
  is_processing: false,
  item_alert_type: null,
  ...changes,
});
const older = listing({ id: 99, photos: [photo('z'.repeat(33)), photo('y'.repeat(33))] });

let browser: Browser;
before(async () => {
  browser = await firefox.launch();
});
after(async () => {
  await browser.close();
});

/** Jede Antwort gehört zu einem Abruf; die letzte wiederholt sich. */
async function find(
  answer: (number: number, read: number) => { status?: number; items?: unknown[]; pages?: number },
  delaysMs: readonly number[] = [0, 20, 20],
  externalId?: string,
) {
  const context = await browser.newContext();
  const methods: string[] = [];
  let reads = 0;
  let reason: string | undefined;
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/v2/wardrobe/123/items')
      return route.fulfill({ contentType: 'text/html', body: '<h1>Profil</h1>' });
    methods.push(route.request().method());
    const {
      status = 200,
      items = [],
      pages = 1,
    } = answer(Number(url.searchParams.get('page')), ++reads);
    return route.fulfill({ status, json: { items, pagination: { total_pages: pages } } });
  });
  try {
    const page = await context.newPage();
    await page.goto('https://www.vinted.de/member/123');
    const result = await findVintedCreatedListing(
      page,
      {
        accountId: '123',
        externalId,
        photoFolders: folders,
        title: 'Schlaghose',
        priceCents: 1999,
        currency: 'EUR',
        previousExternalId: '98765',
      },
      async () => undefined,
      delaysMs,
      (field) => {
        reason = field;
      },
    );
    assert.ok(methods.every((method) => method === 'GET'));
    return { result, reads, address: page.url(), ...(reason ? { reason } : {}) };
  } finally {
    await context.close();
  }
}

test('erkennt das neue Inserat mit einem Abruf an seinen Fotos und verlässt die Seite nicht', async () => {
  const found = await find(() => ({ items: [older, listing()] }));
  assert.deepEqual(found, {
    result: { externalId: '456', providerState: 'active' },
    reads: 1,
    address: 'https://www.vinted.de/member/123',
  });
  const processing = await find(() => ({
    items: [listing({ is_hidden: true, item_alert_type: 'delayed_publication' })],
  }));
  assert.deepEqual(processing.result, { externalId: '456', providerState: 'processing' });
  const delayed = await find(() => ({
    items: [listing({ is_hidden: true, item_alert: { item_alert_type: 'delayed_publication' } })],
  }));
  assert.deepEqual(delayed.result, processing.result);
});

test('prüft nach einer verzögerten Veröffentlichung auch in Firefox nur den eigenen Kleiderschrank', async () => {
  const page = await browser.newPage();
  const requests: string[] = [];
  try {
    await page.route('**/*', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/member/123')
        return route.fulfill({ contentType: 'text/html', body: '<h1>Profil</h1>' });
      requests.push(path);
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'testkonto' } } });
      if (path === '/api/v2/wardrobe/123/items')
        return route.fulfill({ json: { items: [listing()], pagination: { total_pages: 1 } } });
      return route.abort();
    });
    await page.goto('https://www.vinted.de/member/123');
    assert.equal(
      await readVintedListingPublicationState(
        page,
        '123',
        '456',
        'Schlaghose',
        async () => undefined,
      ),
      'active',
    );
    assert.deepEqual(requests, ['/api/v2/users/current', '/api/v2/wardrobe/123/items']);
  } finally {
    await page.close();
  }
});

test('fragt bei verzögerter Anzeige nach und sieht dann auch auf späteren Seiten nach', async () => {
  const delayed = await find((_, read) => ({ items: read < 2 ? [older] : [older, listing()] }));
  assert.deepEqual(delayed.result, { externalId: '456', providerState: 'active' });
  assert.equal(delayed.reads, 2);
  const later = await find((number) => ({
    items: number === 2 ? [listing()] : [older],
    pages: 5,
  }));
  assert.deepEqual(later.result, { externalId: '456', providerState: 'active' });
  assert.equal(later.reads, 3);
});

test('liest nach einem Widerspruch ohne Klickantwort nur denselben Artikel erneut', async () => {
  for (const [second, result] of [
    [listing(), { externalId: '456', providerState: 'active' }],
    [
      listing({ is_hidden: true, is_processing: true }),
      { externalId: '456', providerState: 'processing' },
    ],
    [listing({ id: 457 }), 'mismatch'],
    [listing({ title: 'Anderer Titel' }), 'unverified'],
    [null, 'unverified'],
  ] as const) {
    const found = await find((_, read) => ({
      items: read === 1 ? [listing({ is_hidden: true })] : second ? [second] : [],
    }));
    assert.deepEqual(found.result, result);
    assert.equal(found.reads, 2);
    assert.equal(found.reason, result === 'mismatch' ? 'item' : undefined);
  }
});

test('meldet nur belegte Feldkonflikte und sperrt fremde Konten unmittelbar', async () => {
  for (const [change, field] of [
    [{ title: 'Anderer Titel' }, 'title'],
    [{ price: { amount: '18.99', currency_code: 'EUR' } }, 'price'],
    [{ price: { amount: '19.99', currency_code: 'PLN' } }, 'currency'],
    [{ is_hidden: true }, 'status'],
    [{ photos: [photo(folders[0]!)] }, 'photo_count'],
    [{ photos: [...folders].reverse().map(photo) }, 'photo_order'],
    [{ photos: older.photos }, 'photos'],
    [{ user_id: 999 }, 'account'],
  ] as const) {
    const found = await find(() => ({ items: [listing(change)] }), [0], '456');
    assert.equal(found.result, 'mismatch');
    assert.equal(found.reason, field);
    assert.equal(found.reads, field === 'account' ? 1 : 2);
  }
});

test('bestätigt nur ein eindeutiges, eigenes und offenes Inserat mit passendem Inhalt', async () => {
  for (const items of [
    [],
    [older],
    [listing({ user_id: 999 })],
    [listing({ photos: [photo(folders[1]!), photo(folders[0]!)] })],
    [listing({ photos: [photo(folders[0]!)] })],
    [listing({ id: 98765 })],
    [listing({ title: 'Anderer Titel' })],
    [listing({ price: { amount: '18.99', currency_code: 'EUR' } })],
    [listing({ price: { amount: '19.99', currency_code: 'PLN' } })],
    [listing({ is_draft: true })],
    [listing({ is_closed: true })],
    [listing({ is_hidden: true })],
    [listing(), listing({ id: 457 })],
  ])
    assert.equal(typeof (await find(() => ({ items }))).result, 'string', JSON.stringify(items));
});

test('unterscheidet vollständige Suche, Teilabruf und widersprüchliche Fotoserie', async () => {
  assert.equal((await find(() => ({ items: [older] }))).result, 'missing');
  assert.equal((await find(() => ({ items: [older], pages: 4 }))).result, 'unavailable');
  assert.equal((await find(() => ({ items: [listing({ title: 'Hemd' })] }))).result, 'mismatch');
  for (const flags of [
    { is_hidden: true },
    { is_visible: false },
    { is_closed: true },
    { is_draft: true },
    { is_reserved: true },
  ])
    assert.equal((await find(() => ({ items: [listing(flags)] }))).result, 'mismatch');
  assert.equal(
    (await find(() => ({ items: [listing({ is_draft: undefined })] }))).result,
    'unavailable',
  );
});

test('hört nach einer Ablehnung sofort auf, statt weiter abzurufen', async () => {
  for (const status of [403, 429, 500]) {
    const { result, reads } = await find(() => ({ status, items: [listing()] }));
    assert.equal(result, 'unavailable');
    assert.equal(reads, 1);
  }
});

test('bestätigt eine bekannte Artikelnummer im Kleiderschrank auch ohne Foto-Ordnererkennung', async () => {
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/v2/wardrobe/123/items')
      return route.fulfill({ contentType: 'text/html', body: '<h1>Profil</h1>' });
    return route.fulfill({
      status: 200,
      json: {
        items: [
          older,
          listing({
            photos: [
              { url: 'https://images1.vinted.net/processing/first.jpg' },
              { url: 'https://images1.vinted.net/processing/second.jpg' },
            ],
          }),
        ],
        pagination: { total_pages: 1 },
      },
    });
  });
  try {
    const page = await context.newPage();
    await page.goto('https://www.vinted.de/member/123');
    const withoutFolders = await findVintedCreatedListing(
      page,
      {
        accountId: '123',
        externalId: '456',
        photoFolders: null,
        photoCount: 2,
        title: 'Schlaghose',
        priceCents: 1999,
        currency: 'EUR',
        previousExternalId: '98765',
      },
      async () => undefined,
      [0],
    );
    assert.deepEqual(withoutFolders, { externalId: '456', providerState: 'active' });
    const unparsedCdn = await findVintedCreatedListing(
      page,
      {
        accountId: '123',
        externalId: '456',
        photoFolders: folders,
        photoCount: 2,
        title: 'Schlaghose',
        priceCents: 1999,
        currency: 'EUR',
        previousExternalId: '98765',
      },
      async () => undefined,
      [0],
    );
    assert.deepEqual(unparsedCdn, { externalId: '456', providerState: 'active' });
    const wrongCount = await findVintedCreatedListing(
      page,
      {
        accountId: '123',
        externalId: '456',
        photoFolders: null,
        photoCount: 3,
        title: 'Schlaghose',
        priceCents: 1999,
        currency: 'EUR',
        previousExternalId: '98765',
      },
      async () => undefined,
      [0],
    );
    assert.equal(wrongCount, 'mismatch');
  } finally {
    await context.close();
  }
});
