import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import {
  readVintedListingActiveState,
  readVintedPublishedListing,
  verifyVintedListingSavedContent,
  type VintedListingMismatch,
} from '../../src/vinted-browser-listing-result.ts';
import { hasVintedActiveListingEvidence } from '../../src/vinted-listing-contracts.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';

test('Direktabruf bestätigt nur ein frisch gelesenes eigenes Inserat mit gleichem Inhalt und allen Fotos', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const source = listingClaimFixture.snapshot;
    const snapshot = { ...source, images: [source.images[0]!, { ...source.images[0]!, id: '2' }] };
    const uploaded = snapshot.images.map(({ id }, index) => ({
      sourceImageId: id,
      directImageId: 'a'.repeat(32) + index,
      previewUrl: 'blob:preview-' + index,
    }));
    const full = {
      id: 98765,
      user_id: 123,
      title: 'Jacke',
      description: 'Gebraucht',
      price: { amount: '12.00', currency_code: 'EUR' },
      catalog_id: 1223,
      package_size_id: 2,
      item_attributes: [
        { code: 'condition', ids: [2] },
        { code: 'size', ids: [208] },
      ],
      photos: uploaded.map(({ directImageId }, index) => ({
        id: index + 10,
        url: 'https://images1.vinted.net/tc/' + directImageId + '/f800/1788288106.webp',
      })),
      is_draft: false,
      is_closed: false,
      is_reserved: false,
      is_hidden: false,
      is_processing: false,
    };
    let response: unknown = full;
    const pending: unknown[] = [];
    const mismatches: VintedListingMismatch[] = [];
    const report = (field: VintedListingMismatch) => mismatches.push(field);
    let identity = 123;
    let reads = 0;
    let redirect = false;
    const unexpected: string[] = [];
    await page.route('**/*', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'GET') unexpected.push(request.method());
      if (path === '/items/new')
        return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
      if (path === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: identity, login: 'fixture' } } });
      if (path === '/api/v2/item_upload/items/98765') {
        reads++;
        if (redirect) return route.fulfill({ status: 302, headers: { location: '/items/new' } });
        return route.fulfill({ json: { item: pending.length ? pending.shift() : response } });
      }
      unexpected.push(path);
      return route.abort();
    });
    await page.goto('https://www.vinted.de/items/new');
    const read = (createdItem: unknown = { id: 98765 }, input: typeof source = snapshot) =>
      readVintedPublishedListing(
        page,
        '123',
        '98765',
        input,
        uploaded,
        async () => undefined,
        createdItem,
        report,
      );
    assert.equal(await read(), 'active');
    assert.equal(reads, 1);
    response = { ...full, item_alert: { item_alert_type: 'delayed_publication' } };
    assert.equal(await read(), 'processing');
    response = { id: full.id };
    assert.equal(await read(full), null);
    assert.equal(reads, 3);
    response = { ...full, is_hidden: true, is_processing: true };
    assert.equal(await read(), 'processing');
    response = { ...full, user_id: undefined, is_processing: true };
    assert.equal(await read(), 'content');
    response = full;
    for (const receipt of [
      { ...full, photos: [] },
      { id: full.id, is_processing: true },
    ]) {
      assert.equal(await read(receipt), 'active');
      pending.push({ id: full.id }, { ...full, user_id: undefined });
      assert.equal(await read(receipt), 'unverified');
    }
    for (const transient of [
      { is_hidden: true },
      { title: 'Noch nicht aktuell' },
      { photos: [full.photos[0]] },
      { photos: [...full.photos].reverse() },
    ]) {
      const before: number = reads;
      pending.push({ ...full, ...transient });
      assert.equal(await read(), 'active');
      assert.equal(reads - before, 2);
    }
    // Nach einer Abweichung gibt es keinen schwächeren Erfolg ohne vollständigen zweiten Beleg.
    for (const incomplete of [
      { id: full.id },
      { ...full, user_id: undefined },
      { ...full, photos: [{ id: 10 }] },
    ]) {
      const before: number = reads;
      pending.push({ ...full, photos: [] }, incomplete);
      assert.equal(await read(), 'unverified');
      assert.equal(reads - before, 2);
    }
    const verify = () =>
      verifyVintedListingSavedContent(
        page,
        '123',
        '98765',
        snapshot,
        uploaded,
        [5],
        async () => undefined,
        undefined,
        undefined,
        true,
        report,
      );
    pending.push({ ...full, is_hidden: true }, { ...full, is_processing: true });
    assert.equal(await verify(), true);
    pending.push({ ...full, is_hidden: true }, null);
    assert.equal(await verify(), 'unverified');
    assert.deepEqual(mismatches, []);
    response = { ...full, catalog_id: 89 };
    const scarf = {
      ...snapshot.content,
      categoryId: 5555,
      categoryLabel: 'Tücher & Schals',
      attributes: { accessory_department: '576', accessory_department_label: 'Damen' },
    };
    assert.equal(await read(undefined, { ...snapshot, content: scarf }), 'active');
    const mens = { accessory_department: '575', accessory_department_label: 'Herren' };
    for (const attributes of [
      snapshot.content.attributes,
      mens,
      { ...mens, accessory_department: '576' },
    ]) {
      assert.equal(
        await read(undefined, { ...snapshot, content: { ...scarf, attributes } }),
        'mismatch',
      );
      assert.deepEqual(mismatches.splice(0), ['category']);
    }
    response = {
      ...full,
      catalog_id: 89,
      item_attributes: [...full.item_attributes, { code: 'accessory_department', ids: [575] }],
    };
    assert.equal(await read(undefined, { ...snapshot, content: scarf }), 'mismatch');
    assert.deepEqual(mismatches.splice(0), ['category']);
    response = { ...full, catalog_id: 87 };
    assert.equal(
      await read(undefined, { ...snapshot, content: { ...scarf, attributes: mens } }),
      'active',
    );
    assert.equal(await read(undefined, { ...snapshot, content: scarf }), 'mismatch');
    assert.deepEqual(mismatches.splice(0), ['category']);
    response = { ...full, photos: [full.photos[0]] };
    assert.equal(await verify(), false);
    assert.deepEqual(mismatches.splice(0), ['photo_count']);
    response = { id: full.id, photos: [...full.photos].reverse() };
    assert.equal(await read(), 'mismatch');
    assert.deepEqual(mismatches.splice(0), ['photo_order']);
    for (const change of [
      { title: 'Fremder Artikel' },
      { description: 'Andere Beschreibung' },
      { is_hidden: true },
      { is_visible: false },
      { user_id: 456 },
      { photos: [full.photos[0], full.photos[0]] },
    ]) {
      response = { id: full.id, ...change };
      assert.equal(await read(), 'mismatch');
      assert.equal(await read(response, { ...snapshot, aiPhoto: true }), 'mismatch');
    }
    mismatches.length = 0;
    for (const [field, change] of [
      ['item', { id: 98764 }],
      ['account', { user_id: 456 }],
      ['title', { title: 'Fremder Artikel' }],
      ['description', { description: 'Andere Beschreibung' }],
      ['status', { is_reserved: true }],
      ['status', { is_draft: true }],
      ['status', { is_closed: true }],
      ['status', { is_hidden: true }],
      ['status', { is_visible: false }],
      ['bump', { bump: true }],
      ['ai_photo', { ai_photo: true }],
      ['currency', { user_id: undefined, price: { ...full.price, currency_code: 'USD' } }],
      ['price', { user_id: undefined, price: { ...full.price, amount: '11.00' } }],
      ['brand', { brand_id: 34 }],
      ['package', { package_size_id: 3 }],
      ['color', { color1_id: 17 }],
      ['size', { item_attributes: [full.item_attributes[0], { code: 'size', ids: [99] }] }],
      [
        'condition',
        { item_attributes: [full.item_attributes[1], { code: 'condition', ids: [99] }] },
      ],
      [
        'accessory_department',
        {
          item_attributes: [...full.item_attributes, { code: 'accessory_department', ids: [575] }],
        },
      ],
      ['material', { item_attributes: [...full.item_attributes, { code: 'material', ids: [23] }] }],
      ['photo_order', { user_id: undefined, photos: [...full.photos].reverse() }],
      ['photo_count', { photos: [full.photos[0]] }],
      ['photo_order', { photos: [...full.photos].reverse() }],
      [
        'photos',
        {
          photos: [
            full.photos[0],
            { ...full.photos[1], url: full.photos[1]!.url.replace('a'.repeat(32), 'b'.repeat(32)) },
          ],
        },
      ],
    ] as const) {
      const before: number = reads;
      response = { ...full, ...change };
      assert.equal(await read(), 'mismatch', JSON.stringify(change));
      assert.equal(reads - before, field === 'item' || field === 'account' ? 1 : 2);
      assert.deepEqual(mismatches.splice(0), [field]);
    }
    response = { ...full, is_processing: undefined };
    assert.equal(await read(), 'content');
    response = { ...full, user_id: undefined };
    assert.equal(await read(), 'content');
    response = full;
    const previousReads = reads;
    assert.equal(await read({ id: 98765, user_id: 456 }), 'mismatch');
    assert.equal(await read({ ...full, photos: [...full.photos].reverse() }), 'mismatch');
    assert.equal(
      await read({ ...full, is_processing: true, photos: [...full.photos].reverse() }),
      'mismatch',
    );
    assert.equal(
      await read({ ...full, is_processing: true, photos: [], title: 'Fremder Artikel' }),
      'mismatch',
    );
    assert.deepEqual(mismatches.splice(0), ['account', 'photo_order', 'photo_order', 'title']);
    assert.equal(await read(full, { ...snapshot, aiPhoto: true }), null);
    assert.equal(
      await read(full, {
        ...snapshot,
        content: { ...snapshot.content, attributes: { text_height: '61' } },
      }),
      null,
    );
    identity = 456;
    assert.equal(await read(), 'mismatch');
    assert.equal(reads, previousReads);
    identity = 123;
    redirect = true;
    assert.equal(await read(), null);
    assert.equal(reads, previousReads + 1);
    redirect = false;
    let checks = 0;
    assert.equal(
      await readVintedPublishedListing(page, '123', '98765', snapshot, uploaded, async () => {
        if (++checks === 3) await page.reload();
      }),
      null,
    );
    await assert.rejects(
      readVintedPublishedListing(page, '123', '98765', snapshot, uploaded, async () => {
        throw new Error('Zugriff widerrufen');
      }),
      /Zugriff widerrufen/,
    );
    assert.deepEqual(unexpected, []);
  } finally {
    await browser.close();
  }
});

async function fixture(
  page: Page,
  options: {
    missing?: boolean;
    title?: string;
    stale?: boolean;
    foreign?: boolean;
    emptyInitially?: boolean;
  } = {},
) {
  let writes = 0;
  await page.route('**/*', (route) => {
    if (route.request().method() !== 'GET') writes++;
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/users/current')
      return route.fulfill({
        json: {
          user: {
            id: options.foreign ? '456' : '123',
            login: 'fixture',
          },
        },
      });
    if (path === '/fixture/filter') return route.fulfill({ json: { ok: true } });
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<main id="content">
      <h1>fixture</h1><a href="/settings/profile">Profil bearbeiten</a>
      <button data-testid="closet-seller-filters-active">Aktiv</button>
      <button data-testid="closet-seller-filters-sold">Verkauft</button>
      <div id="loading" role="progressbar" hidden></div>
      <div id="items">${options.emptyInitially ? '' : '<a href="/items/98765" data-testid="product-item-id-98765--overlay-link" title="Jacke">Alter ungefilterter Stand</a>'}</div>
      <script>
        document.querySelector('[data-testid="closet-seller-filters-active"]').onclick = async event => {
          event.target.setAttribute('aria-pressed','true');
          const loading = document.querySelector('#loading'); loading.hidden = false;
          await fetch('/fixture/filter');
          await new Promise(resolve => setTimeout(resolve, 60));
          document.querySelector('#items').innerHTML = ${JSON.stringify(options.missing ? '' : `<a href="/items/98765" data-testid="product-item-id-98765--overlay-link" title="${options.title ?? 'Jacke'}">Neuer gefilterter Stand</a>`)};
          ${options.stale ? '' : 'loading.hidden = true;'}
        };
      </script></main>`,
    });
  });
  await page.goto('https://www.vinted.de/items/98765');
  return () => writes;
}

test('active state requires a fresh selected owner filter and the exact ID and title without writes', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page);
    const proof = await readVintedListingActiveState(page, '123', '98765', 'Jacke', () =>
      Promise.resolve(),
    );
    assert.equal(proof, true);
    assert.equal(new URL(page.url()).pathname, '/member/123');
    assert.equal(
      await page.getByTestId('closet-seller-filters-active').getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(writes(), 0);
  } finally {
    await browser.close();
  }
});

test('an initially empty owner profile is read without waiting for a nonexistent old row', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    await fixture(page, { emptyInitially: true, missing: true });
    page.setDefaultTimeout(300);
    assert.equal(
      await readVintedListingActiveState(page, '123', '98765', 'Jacke', () => Promise.resolve()),
      false,
    );
  } finally {
    await browser.close();
  }
});

test('active state reads the exact article title from the observed Vinted metadata caption', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    for (const condition of ['Sehr gut', 'Neu, ohne Etikett', 'Neu, mit Etikett']) {
      const title = `Jacke, marke: adidas, zustand: ${condition}, größe: L, 19,90 €`;
      const writes = await fixture(page, { title });
      const active = await readVintedListingActiveState(page, '123', '98765', 'Jacke', () =>
        Promise.resolve(),
      );
      assert.equal(
        await page.getByTestId('product-item-id-98765--overlay-link').getAttribute('title'),
        title,
      );
      assert.equal(active, true, condition);
      assert.equal(writes(), 0);
      await page.unrouteAll();
    }
  } finally {
    await browser.close();
  }
});

test('the shared status reader requires visible unique controls, owner scope and the exact filtered row', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.fulfill({ body: '<main id="content"></main>', contentType: 'text/html' }),
    );
    await page.goto('https://www.vinted.de/member/123');
    const active =
      '<button data-testid="closet-seller-filters-active" aria-pressed="true">Aktiv</button>';
    const sold = '<button data-testid="closet-seller-filters-sold">Verkauft</button>';
    const owner = '<a href="/settings/profile">Profil bearbeiten</a>';
    const item =
      '<a data-testid="product-item-id-98765--overlay-link" href="/items/98765" title="Jacke">Artikel</a>';
    const base = active + sold + owner + item;
    for (const [html, expected, title = 'Jacke'] of [
      [base, true],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke, marke: Nike, zustand: Sehr gut, größe: 44,5, 79,90 €"',
        ),
        true,
      ],
      [
        base.replace('title="Jacke"', 'title="Jacke, marke: adidas, zustand: Sehr gut, 19,90 €"'),
        true,
      ],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke, marke: adidas, zustand: Neu, ohne Etikett, 19,90 €"',
        ),
        true,
      ],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke länger, marke: adidas, zustand: Neu, ohne Etikett, größe: L, 19,90 €"',
        ),
        false,
      ],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke, marke: adidas, zustand: Neu, unbekannt, größe: L, 19,90 €"',
        ),
        false,
      ],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke länger, marke: adidas, zustand: Sehr gut, größe: L, 19,90 €"',
        ),
        false,
      ],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke, marke: frei, zustand: Sehr gut, größe: L, marke: adidas, zustand: Sehr gut, größe: L, 19,90 €"',
        ),
        false,
      ],
      [
        base.replace(
          'title="Jacke"',
          'title="Jacke, marke: adidas, zustand: Sehr gut, größe: L, 19,90 €"',
        ),
        true,
        'Jacke, marke: adidas, zustand: Sehr gut, größe: L, 19,90 €',
      ],
      [base.replace('aria-pressed="true"', 'aria-pressed="false"'), false],
      [base.replace(sold, sold.replace('>Verkauft', ' aria-pressed="true">Verkauft')), false],
      [base.replace(owner, ''), false],
      [base + item, false],
      [base + active, false],
      [base.replace('href="/items/98765"', 'href="/items/98766"'), false],
      [base.replace('title="Jacke"', 'title="Extern geändert"'), false],
      [base.replace(item, '<div hidden>' + item + '</div>'), false],
      [base + '<div role="progressbar">Lädt</div>', false],
      [base.replace(item, '') + '</main>' + item + '<main>', false],
    ] as const) {
      await page.setContent('<main id="content">' + html + '</main>');
      assert.equal(
        await page.evaluate(hasVintedActiveListingEvidence, {
          accountId: '123',
          externalId: '98765',
          title,
        }),
        expected,
      );
    }
  } finally {
    await browser.close();
  }
});

test('an old matching row cannot prove success once the selected filter removes it', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page, { missing: true });
    assert.equal(
      await readVintedListingActiveState(page, '123', '98765', 'Jacke', () => Promise.resolve()),
      false,
    );
    assert.equal(writes(), 0);
    await fixture(page, { title: 'Extern geändert' });
    assert.equal(
      await readVintedListingActiveState(page, '123', '98765', 'Jacke', () => Promise.resolve()),
      false,
    );
  } finally {
    await browser.close();
  }
});

test('a different account or revoked authority stops the state read', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    await fixture(page, { foreign: true });
    await assert.rejects(
      readVintedListingActiveState(page, '123', '98765', 'Jacke', () => Promise.resolve()),
    );
    await fixture(page);
    let checks = 0;
    await assert.rejects(
      readVintedListingActiveState(page, '123', '98765', 'Jacke', async () => {
        if (++checks === 3) throw new Error('revoked');
      }),
    );
  } finally {
    await browser.close();
  }
});
