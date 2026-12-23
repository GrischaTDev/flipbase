import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { vintedBrowserActions } from '../../src/vinted-browser-actions.ts';
import { updateVintedListingContent } from '../../src/vinted-browser-listing-update.ts';
import { isolatedBrowserActions } from '../../src/isolated-browser-actions.ts';
import { BrowserSessionCommands } from '../../src/browser-session-commands.ts';
import {
  createVintedListingEditFormFixture,
  editFormPhotoUrls,
} from '../fixtures/vinted-listing-edit-form.ts';
import { listingCurrentContentFixture } from '../fixtures/vinted-listing-current-content.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';

test('the isolated sold listing reader preserves all content and copies a confirmed single-item package size', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const description = 'Vollständige Beschreibung\nGröße 45 – Weiß';
    const photos = Array.from({ length: 9 }, (_, index) => ({
      id: 200 + index,
      url: `https://images1.vinted.net/tc/${index}.webp`,
      is_hidden: false,
    }));
    const flight =
      ':HL["https://marketplace-web-assets.vinted.com/_next/static/chunks/fixture.css","style"]\n'.repeat(
        2,
      ) +
      '1:' +
      JSON.stringify({
        id: 98765,
        seller_id: 123,
        catalog_id: 1453,
        title: 'Laufschuhe',
        price: { amount: '98.9', currency_code: 'EUR' },
        photos,
        plugins: [
          { type: 'description', data: { item_id: 98765, description } },
          { type: 'attributes', data: { item_id: 98765, attributes: [] } },
        ],
        item_id: 98765,
        breadcrumbs: [{ url: '/catalog/1453-laufschuhe', title: 'Laufschuhe' }],
      }) +
      '\n';
    let writes = 0;
    let transactionReads = 0;
    let transactionMode: 'valid' | 'unavailable' | 'invalid' = 'valid';
    await context.route('**/*', (route) => {
      if (route.request().method() !== 'GET') writes++;
      if (new URL(route.request().url()).pathname === '/api/v2/users/current')
        return route.fulfill({ json: { user: { id: 123, login: 'fixture' } } });
      if (new URL(route.request().url()).pathname === '/api/v2/transactions/456') {
        transactionReads++;
        if (transactionMode === 'unavailable') return route.fulfill({ status: 404, json: {} });
        if (transactionMode === 'invalid')
          return route.fulfill({ contentType: 'application/json', body: '{' });
        return route.fulfill({
          json: {
            transaction: {
              id: 456,
              seller_id: 123,
              user_side: 'seller',
              item_id: 98765,
              items_count: 1,
              order: {
                transaction_id: 456,
                item_ids: [98765],
                item_count: 1,
                items: [{ id: 98765 }],
                package_size_id: 2,
                package_size_selected: true,
                package_size: { id: 2, title: 'Mittel' },
              },
            },
          },
        });
      }
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<main data-testid="item-page-summary-plugin">Verkauft</main><script>self.__next_f.push(${JSON.stringify([1, flight])})</script>`,
      });
    });
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const source = await actions.readSoldListingSource!(
      '123',
      '98765',
      async () => undefined,
      '456',
    );
    assert.equal(source.description, description);
    assert.deepEqual(
      source.photoReferences,
      photos.map((photo) => photo.url),
    );
    assert.equal(source.attributeHints.category, 'Laufschuhe');
    assert.equal(source.attributeHints.package_size_id, '2');
    assert.equal(transactionReads, 1);
    for (const mode of ['unavailable', 'invalid'] as const) {
      transactionMode = mode;
      const withoutPackage = await actions.readSoldListingSource!(
        '123',
        '98765',
        async () => undefined,
        '456',
      );
      assert.equal(withoutPackage.description, description);
      assert.deepEqual(withoutPackage.photoReferences, source.photoReferences);
      assert.equal(withoutPackage.attributeHints.package_size_id, undefined);
    }
    assert.equal(transactionReads, 3);
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
    assert.equal(writes, 0);
  } finally {
    await browser.close();
  }
});

test('the real isolated transport returns the current listing content and preserves user work', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const context = await browser.newContext(),
      original = await context.newPage();
    const f = await createVintedListingEditFormFixture({ route: context.route.bind(context) });
    await original.goto('https://www.vinted.de/items/98765');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    let authorizations = 0;
    const result = await actions.readListingContent!('123', '98765', () => {
      authorizations++;
      return Promise.resolve();
    });
    assert.equal(result.externalId, '98765');
    assert.equal(result.content.title, 'Meine Schuhe');
    assert.equal(result.content.priceCents, 2050);
    assert.deepEqual(result.content.colorIds, [1, 2]);
    assert.ok(authorizations > 5);
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
    assert.equal(f.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('the real isolated content reader supports modern bound buttons and dynamic native text ids', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const fixture = await createVintedListingEditFormFixture(
      { route: context.route.bind(context) },
      { modernControls: true },
    );
    await original.goto('https://www.vinted.de/items/98765/edit');
    assert.equal(await original.locator('#category').count(), 0);
    assert.equal(await original.locator('input[name="category"]').inputValue(), '2738');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const result = await actions.readListingContent!('123', '98765', async () => undefined);
    assert.equal(result.content.categoryId, 2738);
    assert.equal(result.content.categoryLabel, 'Fußballschuhe');
    assert.equal(result.content.brandLabel, 'Jako');
    assert.equal(result.content.sizeLabel, '38');
    assert.deepEqual(result.schema.unknownFields, []);
    assert.equal(result.content.title, 'Meine Schuhe');
    assert.equal(result.content.priceCents, 2050);
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
    assert.equal(fixture.writes(), 0);
    assert.equal(fixture.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('the real isolated content reader preserves a typed choice failure and closes only its own page', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const fixture = await createVintedListingEditFormFixture({
      route: context.route.bind(context),
    });
    await context.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        document.querySelector('#material-149')?.removeAttribute('aria-checked');
      });
    });
    await original.goto('https://www.vinted.de/items/98765');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    await assert.rejects(
      actions.readListingContent!('123', '98765', async () => undefined),
      (error) => error instanceof VintedListingReadError && error.step === 'material_parse',
    );
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
    assert.equal(fixture.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('beide Speicherwege übernehmen den Preis durch den echten isolierten Transport nach dem Fokuswechsel', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const f = await createVintedListingEditFormFixture(
      { route: context.route.bind(context) },
      { formatPriceOnFocus: true },
    );
    await original.goto('https://www.vinted.de/items/98765');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const allow = async () => undefined;
    const base = await actions.readListingContent!('123', '98765', allow);
    assert.equal(
      await actions.updateListingContent!(
        '123',
        '98765',
        base.content,
        { ...base.content, priceCents: 1675 },
        allow,
      ),
      'confirmed',
    );
    assert.equal(
      (await actions.updateListingPrice!('98765', '123', 1675, 1550, allow)).status,
      'confirmed',
    );
    assert.equal(f.saves(), 2);
    assert.equal(f.state().price, '15,50 €');
    assert.equal(f.state().title, 'Meine Schuhe');
    assert.equal(f.state().description, 'Sehr gut erhalten.');
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
  } finally {
    await browser.close();
  }
});

test('liest geordnete Foto-URLs über HTTP nur bei übereinstimmendem Inserat ohne Formularwechsel', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const photos = [editFormPhotoUrls[2], editFormPhotoUrls[0], editFormPhotoUrls[1]];
    const fixture = await createVintedListingEditFormFixture(context, { state: { photos } });
    await original.goto('https://www.vinted.de/items/98765');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const allow = async () => undefined;
    const expected = listingCurrentContentFixture().content;
    assert.deepEqual(await actions.readListingPhotoUrls!('123', '98765', allow, expected), photos);
    assert.equal(
      await actions.readListingPhotoUrls!('123', '98765', allow, { ...expected, priceCents: 1900 }),
      null,
    );
    assert.equal(fixture.itemReads(), 2);
    assert.equal(fixture.formLoads(), 0);
    assert.equal(fixture.writes(), 0);
    assert.deepEqual(context.pages(), [original]);
    assert.equal(original.url(), 'https://www.vinted.de/items/98765');
  } finally {
    await browser.close();
  }
});

for (const swapped of [false, true]) {
  test(
    swapped
      ? 'bestätigt zwei lokale JPEGs bei vertauschter Speicherreihenfolge nicht'
      : 'ersetzt zwei lokale JPEGs über den isolierten Transport ohne erneuten Fotoabruf',
    async (t) => {
      const browser = await firefox.launch();
      try {
        const context = await browser.newContext();
        const original = await context.newPage();
        const folders = ['c'.repeat(33), 'd'.repeat(33)];
        const fixture = await createVintedListingEditFormFixture(context, {
          state: { photos: [...editFormPhotoUrls] },
          directPhotoFolders: swapped ? undefined : folders,
          saveApi: 'saved',
          noSaveNavigation: true,
        });
        if (swapped) {
          await context.route('**/api/v2/item_upload/items/98765', async (route) => {
            if (route.request().method() !== 'PUT') return route.fallback();
            const saved = route.request().postDataJSON();
            saved.photos.reverse();
            return route.fallback({ postData: JSON.stringify(saved) });
          });
        }
        await original.goto('https://www.vinted.de/items/98765');
        const bytes = Buffer.from(
          await original.evaluate(
            () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]!,
          ),
          'base64',
        );
        const download = t.mock.method(globalThis, 'fetch', async () =>
          assert.fail('unerwarteter Abruf eines Originalfotos'),
        );
        const handlers = vintedBrowserActions(browser);
        // Im Negativfall auch die erneute Formularprüfung ausführen, mit kurzer Wartefrist.
        if (swapped) {
          handlers.updateListingContent = async (
            account,
            external,
            base,
            desired,
            authorize,
            photos,
            files,
            onSavedPhotos,
            onPreparedPhotos,
          ) =>
            updateVintedListingContent(
              await context.newPage(),
              account,
              external,
              base,
              desired,
              authorize,
              700,
              photos,
              undefined,
              undefined,
              files,
              onSavedPhotos,
              onPreparedPhotos,
            );
        }
        const commands = new BrowserSessionCommands(handlers);
        const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
        const allow = async () => undefined;
        const base = await actions.readListingContent!('123', '98765', allow);
        const desired = [editFormPhotoUrls[2], editFormPhotoUrls[0], editFormPhotoUrls[1]];
        const prepared: string[][] = [],
          saved: string[][] = [];
        assert.equal(
          await actions.updateListingContent!(
            '123',
            '98765',
            base.content,
            base.content,
            allow,
            { base: base.photoUrls, desired, replacementIndexes: [0, 2] },
            [
              { index: 2, bytes, fileName: 'last.jpg', mimeType: 'image/jpeg' },
              { index: 0, bytes, fileName: 'first.jpg', mimeType: 'image/jpeg' },
            ],
            (urls) => saved.push([...urls]),
            async (urls) => {
              assert.equal(fixture.saves(), 0);
              prepared.push([...urls]);
            },
          ),
          swapped ? 'unconfirmed' : 'confirmed',
        );
        assert.equal(download.mock.callCount(), 0);
        assert.equal(fixture.saves(), 1);
        const expected = swapped
          ? [
              'https://images1.vinted.net/tc/upload1/f800/1788289001.webp',
              editFormPhotoUrls[0],
              'https://images1.vinted.net/tc/upload2/f800/1788289002.webp',
            ]
          : [
              `https://images1.vinted.net/tc/${folders[0]}/f800/1788289001.webp?s=${'a'.repeat(40)}`,
              editFormPhotoUrls[0],
              `https://images1.vinted.net/tc/${folders[1]}/f800/1788289002.webp?s=${'a'.repeat(40)}`,
            ];
        assert.deepEqual(prepared, [
          swapped ? expected : ['id:' + folders[0], editFormPhotoUrls[0], 'id:' + folders[1]],
        ]);
        assert.deepEqual(saved, swapped ? [] : [expected]);
        assert.deepEqual(fixture.state().photos, swapped ? expected.reverse() : expected);
        assert.deepEqual(context.pages(), [original]);
      } finally {
        await browser.close();
      }
    },
  );
}

test('löscht ein Foto in derselben gelesenen Maske und bestätigt eine Antwort mit geordneten Fotos', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const fixture = await createVintedListingEditFormFixture(context, {
      state: { photos: [...editFormPhotoUrls], title: 'Bei Vinted geändert' },
      itemApi: 'reference',
      saveApi: 'photos-only',
      noSaveNavigation: true,
    });
    await original.goto('https://www.vinted.de/items/98765');
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    let starts = 0;
    const authorize = Object.assign(async () => undefined, {
      beforeWrite: async () => {
        starts++;
      },
    });
    await actions.readListingContent!('123', '98765', authorize);
    const readsForOneForm = fixture.listOpens();
    assert.ok(readsForOneForm > 0);
    const desired = editFormPhotoUrls.slice(1);
    const saved = await actions.updateListingPhotos!(
      '123',
      '98765',
      listingCurrentContentFixture().content,
      { base: editFormPhotoUrls, desired },
      authorize,
    );
    assert.equal(saved.status, 'confirmed');
    if (saved.status === 'confirmed') assert.equal(saved.content.title, 'Bei Vinted geändert');
    assert.deepEqual(fixture.state().photos, desired);
    assert.equal(fixture.formLoads(), 2);
    assert.equal(fixture.listOpens(), 2 * readsForOneForm);
    assert.equal(fixture.saves(), 1);
    assert.equal(starts, 1);
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
  } finally {
    await browser.close();
  }
});
