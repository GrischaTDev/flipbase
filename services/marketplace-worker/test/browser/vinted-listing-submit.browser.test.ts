import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';
import { collectVintedListingFormValues } from '../../src/vinted-listing-contracts.ts';

/** Nur diese lokale Maske zeigt Zusatzfelder erst bei der ersten Dateiauswahl. */
async function deferPhotoMetadata(page: Page, missing?: 'ai_photo' | 'bump'): Promise<void> {
  await page.addInitScript((missing) => {
    document.addEventListener('DOMContentLoaded', () => {
      if (/^\/items\/[0-9]+\/edit$/.test(location.pathname) && missing === 'ai_photo') {
        document.querySelector('#ai_photo')?.remove();
        return;
      }
      if (location.pathname !== '/items/new') return;
      const fields = [...document.querySelectorAll<HTMLInputElement>('#ai_photo,#bump')];
      fields.forEach((field) => field.remove());
      document.querySelector('input[name="photos"]')!.addEventListener('change', () => {
        for (const field of fields) {
          if (field.id !== missing && !field.isConnected)
            document.querySelector('#content')!.append(field);
        }
      });
    });
  }, missing);
}

test('optional AI metadata requires explicit opt-in and never permits ambiguous or missing paid options', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await createVintedListingFormFixture(page, { publishing: true });
    await page.goto('https://www.vinted.de/items/new');
    await page.locator('#ai_photo').evaluate((field) => field.remove());
    assert.equal(await page.evaluate(collectVintedListingFormValues), null);
    const optional = await page.evaluate(collectVintedListingFormValues, {
      allowMissingAiPhoto: true,
    });
    assert.equal(optional?.ai_photo, false);
    assert.equal(optional?.bump, false);
    // Der alte Bereich kann bereits innerhalb des neuen Hauptbereichs liegen.
    await page.evaluate(() => {
      const content = document.querySelector('#content');
      if (!content) throw new Error('Fixture content missing');
      const main = document.createElement('main');
      content.replaceWith(main);
      main.append(content);
    });
    assert.deepEqual(
      await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
      optional,
    );
    await page.evaluate(() => document.body.append(document.createElement('main')));
    assert.equal(
      await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
      null,
    );
    await page.evaluate(() => document.body.lastElementChild?.remove());
    await page.evaluate(() => {
      const bump = document.querySelector('#bump')!;
      bump.parentElement!.append(bump.cloneNode());
    });
    assert.equal(
      await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
      null,
    );
    await page.evaluate(() =>
      document.querySelectorAll('#bump').forEach((field) => field.remove()),
    );
    assert.equal(
      await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
      null,
    );
    await page.evaluate(() => {
      const bump = document.createElement('input');
      bump.type = 'checkbox';
      bump.id = 'bump';
      document.querySelector('#content')!.append(bump);
      for (let i = 0; i < 2; i++) {
        const field = document.createElement('input');
        field.type = 'checkbox';
        field.id = 'ai_photo';
        document.querySelector('#content')!.append(field);
      }
    });
    assert.equal(
      await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
      null,
    );
  } finally {
    await browser.close();
  }
});

test('publishing writes once after Begin and confirms only the saved content, photos and active ID', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const options of [
      { modernControls: true, savedMain: true },
      { modernControls: true },
      {},
      { photoMetadataAfterSelection: true },
      { photoMetadataAfterSelection: true, missingAiPhoto: true },
      { localForm: true },
      {
        localForm: true,
        categoryLoadingDelayMs: 200,
        brandLoadingDelayMs: 400,
        brandChoicesDelayMs: 6000,
        nativePackage: true,
      },
      { brandSearch: 'matching' as const, brandSearchStartsEmpty: true, brandSearchPortal: true },
      { savedPrice: '11,00' },
      { active: false },
      { noSaveNavigation: true },
    ]) {
      const page = await browser.newPage(),
        f = await createVintedListingFormFixture(page, { publishing: true, ...options });
      if (options.photoMetadataAfterSelection)
        await deferPhotoMetadata(page, options.missingAiPhoto ? 'ai_photo' : undefined);
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      let identityReads = 0;
      let identityReadsBeforePublication = 0;
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/v2/users/current') identityReads++;
      });
      await page.goto('about:blank');
      let begin = 0;
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        options.brandSearch
          ? {
              ...listingClaimFixture.snapshot,
              content: {
                ...listingClaimFixture.snapshot.content,
                brandId: 254956,
                brandLabel: 'Jako',
              },
            }
          : options.localForm
            ? {
                ...listingClaimFixture.snapshot,
                content: {
                  ...listingClaimFixture.snapshot.content,
                  sizeId: 5,
                  conditionId: 3,
                  attributes: { flipbaseListingForm: '1' },
                },
              }
            : listingClaimFixture.snapshot,
        () => {
          begin++;
          identityReadsBeforePublication = identityReads;
          assert.equal(f.saves(), 0);
          assert.equal(f.uploads(), 1);
          return Promise.resolve();
        },
        () => Promise.resolve(),
        (id) =>
          Promise.resolve({
            id,
            fileName: 'jacke.jpg',
            mimeType: 'image/jpeg',
            bytes: new Uint8Array(123),
          }),
        [5],
        { saveTimeoutMs: 400 },
      );
      assert.equal(begin, 1);
      assert.ok(
        identityReadsBeforePublication <= 50,
        `Account lookup budget before publication: ${identityReadsBeforePublication}`,
      );
      assert.equal(f.uploads(), 1);
      assert.equal(f.saves(), 1);
      assert.deepEqual(pageErrors, [], JSON.stringify(options));
      assert.equal(
        result.outcome,
        options.savedPrice || options.active === false || options.noSaveNavigation
          ? 'outcome_unknown'
          : 'confirmed',
      );
      if (options.brandSearch) assert.deepEqual(f.brandQueries(), ['Jako', 'Jako']);
      if (result.outcome === 'confirmed') {
        assert.equal(result.externalId, '456');
        assert.equal(result.externalAccountId, '123');
        assert.equal(result.providerState, 'active');
      }
      assert.equal(page.isClosed(), true);
    }
  } finally {
    await browser.close();
  }
});

test('rejects ambiguous photo options before Begin and the first upload', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const name of ['ai_photo', 'bump'] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, { publishing: true });
      await page.addInitScript((name) => {
        document.addEventListener('DOMContentLoaded', () => {
          if (location.pathname !== '/items/new') return;
          const duplicate = document.createElement('input');
          duplicate.type = 'checkbox';
          duplicate.id = name;
          duplicate.checked = true;
          document.querySelector('#content')!.append(duplicate);
        });
      }, name);
      await page.goto('about:blank');
      let begins = 0;
      await assert.rejects(
        submitVintedListing(
          page,
          '123',
          'publish',
          listingClaimFixture.snapshot,
          async () => {
            begins++;
          },
          async () => undefined,
          async (id) => ({
            id,
            fileName: 'jacke.jpg',
            mimeType: 'image/jpeg',
            bytes: new Uint8Array(123),
          }),
          [5],
        ),
        (error: unknown) => error instanceof VintedListingReadError && error.step === 'metadata',
      );
      assert.equal(begins, 0);
      assert.equal(form.uploads(), 0);
      assert.equal(form.saves(), 0);
    }
  } finally {
    await browser.close();
  }
});

test('does not save or confirm when photo metadata stays absent after upload', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const missing of ['ai_photo', 'bump'] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, { publishing: true });
      await deferPhotoMetadata(page, missing);
      await page.goto('about:blank');
      let begins = 0;
      const outcome = await submitVintedListing(
        page,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, aiPhoto: missing === 'ai_photo' },
        async () => {
          begins++;
        },
        async () => undefined,
        async (id) => ({
          id,
          fileName: 'jacke.jpg',
          mimeType: 'image/jpeg',
          bytes: new Uint8Array(123),
        }),
        [5],
      ).then(
        (result) => result.outcome,
        () => 'failed',
      );
      assert.notEqual(outcome, 'confirmed');
      assert.equal(begins, 0);
      assert.equal(form.uploads(), 1);
      assert.equal(form.saves(), 0);
    }
  } finally {
    await browser.close();
  }
});

for (const photoCount of [10, 13])
  test(`publishes ${photoCount} original photos in order without account lookups between uploads`, async () => {
    const browser = await firefox.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, { publishing: true });
      const original = listingClaimFixture.snapshot.images[0];
      assert.ok(original);
      const images = Array.from({ length: photoCount }, (_, index) => ({
        ...original,
        id: (BigInt(original.id) + BigInt(index)).toString(),
        storagePath: `20000000-0000-4000-8000-000000000001/12/20000000-0000-4000-8000-${String(index + 9).padStart(12, '0')}.jpg`,
        fileName: `photo-${index + 1}.jpg`,
      }));
      let accountLookups = 0;
      const lookupsAtUpload: number[] = [];
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (path === '/api/v2/users/current') accountLookups++;
        if (path === '/fixture/photo') lookupsAtUpload.push(accountLookups);
      });
      await page.goto('about:blank');
      let begins = 0;
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, images },
        async () => {
          begins++;
          assert.equal(form.uploads(), photoCount);
          assert.equal(form.saves(), 0);
        },
        async () => undefined,
        async (id) => {
          const image = images.find((image) => image.id === id);
          assert.ok(image);
          return {
            id,
            fileName: image.fileName,
            mimeType: image.mimeType,
            bytes: new Uint8Array(image.byteSize),
          };
        },
        [5],
        { saveTimeoutMs: 400 },
      );
      assert.equal(result.outcome, 'confirmed');
      assert.equal(begins, 1);
      assert.equal(form.uploads(), photoCount);
      assert.equal(form.saves(), 1);
      const uploadedNames = form.uploadedFileNames();
      assert.equal(uploadedNames.length, photoCount);
      assert.equal(new Set(uploadedNames).size, photoCount);
      for (const name of uploadedNames) {
        assert.match(name, /^\d{16}\.jpg$/);
        assert.ok(!images.some((image) => image.fileName === name));
      }
      assert.equal(lookupsAtUpload.length, photoCount);
      for (let index = 1; index < lookupsAtUpload.length; index++) {
        const current = lookupsAtUpload[index],
          previous = lookupsAtUpload[index - 1];
        assert.ok(current !== undefined && previous !== undefined);
        assert.ok(
          current - previous === 0,
          `Account lookups between uploads: ${current - previous}`,
        );
      }
    } finally {
      await browser.close();
    }
  });

test('query or hash changes during preparation stop before article texts are entered', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const suffix of ['?other-form=1', '#other-form']) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, { publishing: true });
      await page.goto('about:blank');
      let hasChangedRoute = false;
      let hasEnteredTitle = false;
      let begins = 0;
      await assert.rejects(
        submitVintedListing(
          page,
          '123',
          'publish',
          listingClaimFixture.snapshot,
          async () => {
            begins++;
          },
          async () => {
            if (!page.url().startsWith('https://www.vinted.de/items/new')) return;
            hasEnteredTitle ||= !!(await page.locator('#title').inputValue());
            if (!hasChangedRoute && (await page.locator('#category').inputValue())) {
              hasChangedRoute = true;
              await page.evaluate(
                (suffix) => history.replaceState(null, '', location.pathname + suffix),
                suffix,
              );
            }
          },
          async () => {
            throw new Error('Unexpected photo request');
          },
          [5],
        ),
      );
      assert.equal(hasChangedRoute, true);
      assert.equal(hasEnteredTitle, false);
      assert.equal(begins, 0);
      assert.equal(form.uploads(), 0);
      assert.equal(form.saves(), 0);
    }
  } finally {
    await browser.close();
  }
});

test('native draft, existing user page, missing Begin acknowledgment and foreign account cannot publish', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const mode of ['draft', 'existing', 'begin', 'account'] as const) {
      const page = await browser.newPage(),
        f = await createVintedListingFormFixture(page, { publishing: true });
      if (mode !== 'existing') await page.goto('about:blank');
      const operation = () =>
        submitVintedListing(
          page,
          mode === 'account' ? '124' : '123',
          mode === 'draft' ? 'vinted_draft' : 'publish',
          listingClaimFixture.snapshot,
          () => (mode === 'begin' ? Promise.reject(new Error('ACK fehlt')) : Promise.resolve()),
          () => Promise.resolve(),
          (id) =>
            Promise.resolve({
              id,
              fileName: 'jacke.jpg',
              mimeType: 'image/jpeg',
              bytes: new Uint8Array(123),
            }),
          [5],
        );
      if (mode === 'draft')
        assert.deepEqual(await operation(), { outcome: 'failed', errorCode: 'unsupported' });
      else await assert.rejects(operation());
      assert.equal(f.saves(), 0);
      assert.equal(f.uploads(), mode === 'begin' ? 1 : 0);
      if (mode === 'existing') {
        assert.equal(page.isClosed(), false);
        assert.equal(await page.locator('#title').inputValue(), '');
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('ein während des Uploads gewechseltes Konto verhindert Beginn und Veröffentlichung', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const form = await createVintedListingFormFixture(page, { publishing: true });
    await page.goto('about:blank');
    let begins = 0;
    await assert.rejects(
      submitVintedListing(
        page,
        '123',
        'publish',
        listingClaimFixture.snapshot,
        async () => {
          begins++;
        },
        async () => undefined,
        async (id) => {
          form.changeAccount();
          return {
            id,
            fileName: 'jacke.jpg',
            mimeType: 'image/jpeg',
            bytes: new Uint8Array(123),
          };
        },
        [5],
      ),
    );
    assert.equal(begins, 0);
    assert.equal(form.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('revoked authority after uploading prevents save and the native AI option is checked again', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const revoke of [false, true]) {
      const page = await browser.newPage(),
        f = await createVintedListingFormFixture(page, { publishing: true });
      await page.goto('about:blank');
      const operation = submitVintedListing(
        page,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, aiPhoto: true },
        () => Promise.resolve(),
        () =>
          revoke && f.uploads()
            ? Promise.reject(new Error('Freigabe entzogen'))
            : Promise.resolve(),
        (id) =>
          Promise.resolve({
            id,
            fileName: 'jacke.jpg',
            mimeType: 'image/jpeg',
            bytes: new Uint8Array(123),
          }),
        [5],
      );
      if (revoke) {
        await assert.rejects(
          operation,
          (error: unknown) => error instanceof VintedListingReadError && error.step === 'authorize',
        );
        assert.equal(f.saves(), 0);
      } else assert.equal((await operation).outcome, 'confirmed');
      assert.equal(f.uploads(), 1);
      assert.equal(page.isClosed(), true);
    }
  } finally {
    await browser.close();
  }
});

test('defers package choices until photos exist and never saves without the complete choice', async () => {
  const browser = await firefox.launch();
  try {
    for (const mode of ['native', 'local', 'missing', 'disabled'] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        nativePackage: true,
      });
      await page.addInitScript((mode) => {
        document.addEventListener('DOMContentLoaded', () => {
          if (location.pathname !== '/items/new') return;
          const cells = [...document.querySelectorAll<HTMLElement>('[id^="package-size-"]')];
          cells.forEach((cell) => cell.remove());
          document.querySelector('input[name="photos"]')?.addEventListener('change', () => {
            if (mode === 'missing') return;
            setTimeout(() => {
              if (mode === 'disabled')
                cells.forEach((cell) => {
                  const radio = cell.querySelector('input');
                  if (radio) radio.disabled = true;
                });
              cells.forEach((cell) => document.querySelector('#content')?.append(cell));
            }, 75);
          });
        });
      }, mode);
      await page.goto('about:blank');
      let begins = 0;
      let result: Awaited<ReturnType<typeof submitVintedListing>> | undefined;
      try {
        result = await submitVintedListing(
          page,
          '123',
          'publish',
          {
            ...listingClaimFixture.snapshot,
            content: {
              ...listingClaimFixture.snapshot.content,
              attributes: mode === 'local' ? { flipbaseListingForm: '1' } : {},
            },
          },
          async () => {
            begins++;
          },
          async () => undefined,
          async (id) => ({
            id,
            fileName: 'jacke.jpg',
            mimeType: 'image/jpeg',
            bytes: new Uint8Array(123),
          }),
          [5],
          { saveTimeoutMs: 400 },
        );
      } catch (error) {
        if (mode !== 'missing' && mode !== 'disabled') throw error;
        if (mode === 'missing')
          assert.ok(error instanceof VintedListingReadError && error.step === 'package');
      }
      // Ohne vollständige Paketwahl beginnt keine Veröffentlichung.
      assert.equal(begins, mode === 'native' || mode === 'local' ? 1 : 0);
      assert.equal(form.uploads(), 1);
      assert.equal(form.saves(), mode === 'native' || mode === 'local' ? 1 : 0);
      if (mode === 'native' || mode === 'local')
        assert.equal(result?.outcome, 'confirmed', JSON.stringify(result));
      assert.equal(page.isClosed(), true);
    }
  } finally {
    await browser.close();
  }
});

test('clears a color auto-selected by Vinted after photo upload when draft leaves colors empty', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const form = await createVintedListingFormFixture(
      { route: context.route.bind(context), goto: page.goto.bind(page) },
      { publishing: true },
    );
    const colorlessSnapshot = {
      ...listingClaimFixture.snapshot,
      content: {
        ...listingClaimFixture.snapshot.content,
        colorIds: [],
        colorLabels: [],
      },
    };
    let injectedAutoColor = false;
    page.on('response', async (response) => {
      if (
        injectedAutoColor ||
        response.request().method() !== 'POST' ||
        !response.url().includes('photo')
      )
        return;
      injectedAutoColor = true;
      // Simuliert Vinteds automatische Farberkennung unmittelbar nach dem Fotoupload.
      await page.evaluate(() => {
        const input = document.querySelector<HTMLInputElement>(
          '#color,[data-testid="color-select-dropdown-input"]',
        );
        if (!input) return;
        input.click();
        const black = document.querySelector<HTMLElement>('[role="checkbox"]#color-1');
        if (black && black.getAttribute('aria-checked') !== 'true') black.click();
        input.click();
      });
    });
    await page.goto('about:blank');
    const result = await submitVintedListing(
      page,
      '123',
      'publish',
      colorlessSnapshot,
      async () => undefined,
      async () => undefined,
      async (id) => ({
        id,
        fileName: 'jacke.jpg',
        mimeType: 'image/jpeg',
        bytes: new Uint8Array(123),
      }),
      [5],
      { saveTimeoutMs: 1000 },
    );
    assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
    assert.equal(injectedAutoColor, true);
    assert.equal(form.saves(), 1);
    await context.close();
  } finally {
    await browser.close();
  }
});
