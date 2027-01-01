import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import type { VintedListingSaveDiagnostic } from '../../src/vinted-browser-listing-save.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { directUploadFixture } from '../fixtures/vinted-direct-upload.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { unrecognizedSaveAddress } from '../fixtures/vinted-listing-submit.ts';

test('Fünf Direktuploads und ein Speicherklick reichen auch ohne Weiterleitung zum Einzelabgleich', async () => {
  const browser = await firefox.launch();
  try {
    const folders = ['a', 'b', 'c', 'd', 'e'].map((letter) => letter.repeat(33));
    for (const mode of [
      'active',
      'dialog',
      'reordered',
      'processing',
      'price',
      'incomplete',
      'blocked',
      'lost',
      'missing',
      'partial',
      'rejected',
      'foreign',
    ] as const) {
      const page = await browser.newPage({ serviceWorkers: 'block' });
      const profile = mode === 'processing' || mode === 'price' || mode === 'incomplete';
      const direct = mode === 'active' || mode === 'dialog' || mode === 'reordered';
      const uploadedPhotoFolders = profile
        ? folders.slice(0, 4)
        : direct
          ? folders
          : folders.slice(0, 1);
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        localPreview: true,
        directUpload: true,
        noSaveNavigation: !profile,
        ...(profile && { saveAddress: unrecognizedSaveAddress }),
        saveRedirect: profile ? 'profile' : undefined,
        uploadedPhotoFolders,
        lostSaveResponse: mode === 'lost',
        saveResponse: mode === 'foreign' ? { item: { user_id: 999 } } : undefined,
        saveStatus: mode === 'rejected' ? 422 : 200,
      });
      const jpeg = Buffer.from(
        await page.evaluate(() => {
          const canvas = document.createElement('canvas');
          canvas.width = 480;
          canvas.height = 640;
          return canvas.toDataURL('image/jpeg').split(',')[1]!;
        }),
        'base64',
      );
      await page.goto('about:blank');
      await page.addInitScript((scenario) => {
        document.addEventListener('DOMContentLoaded', () => {
          const button = document.querySelector<HTMLButtonElement>(
            '[data-testid="upload-form-save-button"]',
          )!;
          if (scenario === 'blocked') button.style.pointerEvents = 'none';
          if (scenario === 'dialog') {
            button.style.cssText = 'position:fixed;right:5px;bottom:5px';
            const dialog = document.createElement('div');
            dialog.role = 'dialog';
            dialog.style.cssText =
              'position:fixed;right:0;bottom:0;width:180px;height:80px;z-index:100';
            const close = document.createElement('button');
            close.textContent = 'Schließen';
            close.onclick = () => dialog.remove();
            dialog.append(close);
            document.body.append(dialog);
          }
          if (scenario === 'missing' || scenario === 'partial')
            button.addEventListener('click', (event) => event.stopImmediatePropagation(), true);
          if (scenario === 'active') {
            button.style.pointerEvents = 'none';
            // Ein sichtbarer Button kann vorübergehend blockiert sein.
            new IntersectionObserver(([entry], observer) => {
              if (!entry?.isIntersecting) return;
              observer.disconnect();
              setTimeout(() => {
                button.style.pointerEvents = 'auto';
              }, 200);
            }).observe(button);
          }
        });
      }, mode);
      const { images, item } = directUploadFixture(uploadedPhotoFolders, jpeg);
      let itemGets = 0,
        wardrobeGets = 0,
        editGets = 0;
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().endsWith('/images/public/api/v2/images'))
          request.postDataBuffer = () => null;
        if (request.url().endsWith('/items/456/edit')) editGets++;
      });
      await page.route('**/api/v2/item_upload/items/456', (route) => {
        itemGets++;
        assert.equal(route.request().method(), 'GET');
        if (mode === 'processing' && itemGets === 1)
          return route.fulfill({
            json: {
              item: {
                ...item,
                is_processing: true,
                is_hidden: true,
                photos: item.photos.slice(0, 1),
              },
            },
          });
        if (mode === 'price')
          return route.fulfill({
            json: { item: { ...item, price: { ...item.price, amount: '13.50' } } },
          });
        return route.fulfill({
          json: {
            item: mode === 'reordered' ? { ...item, photos: [...item.photos].reverse() } : item,
          },
        });
      });
      await page.route('**/api/v2/wardrobe/123/items**', (route) => {
        wardrobeGets++;
        // Der Kleiderschrank widerspricht erst und zeigt das Inserat danach gar nicht mehr.
        const unstable = wardrobeGets === 1 ? [{ ...item, title: 'Anderer Titel' }] : [];
        return route.fulfill({
          json: {
            items:
              mode === 'incomplete'
                ? unstable
                : mode === 'missing' || mode === 'partial'
                  ? []
                  : [item],
            pagination: { total_pages: mode === 'partial' ? 4 : 1 },
          },
        });
      });
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      const submit = submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...listingClaimFixture.snapshot,
          images,
          ...(profile ? { relistExternalId: '321', relistStage: 'publish' as const } : {}),
        },
        async () => undefined,
        async () => undefined,
        async (id) => ({ id, fileName: 'jacke.jpg', mimeType: 'image/jpeg', bytes: jpeg }),
        [5],
        { saveTimeoutMs: 500, onSaveDiagnostic: (value) => diagnostics.push(value) },
      );
      if (mode === 'blocked') await assert.rejects(submit, { step: 'save_button_blocked' });
      else {
        const result = await submit;
        if (mode === 'active' || mode === 'dialog' || mode === 'lost' || mode === 'processing') {
          assert.equal(result.outcome, 'confirmed', JSON.stringify({ mode, result, diagnostics }));
          assert.equal(result.externalId, '456');
          assert.equal(result.providerState, 'active');
          // Ohne erkannte Antwort bleibt das Inserat bestätigt; gemeldet wird nur die Messung.
          assert.deepEqual(
            diagnostics.map(({ confirmed, step, response, writes }) => ({
              confirmed,
              step,
              response,
              writes: writes?.slice(-1),
            })),
            direct
              ? []
              : [
                  {
                    confirmed: true,
                    step: 'save_response_unrecognized',
                    response: mode === 'lost' ? 'failed' : 'none',
                    writes: [
                      mode === 'lost'
                        ? 'POST core/api/v2/item_upload/items'
                        : 'POST www/api/v2/listing_forms/:id/submissions 200',
                    ],
                  },
                ],
            mode,
          );
        } else if (mode === 'price' || mode === 'incomplete') {
          assert.equal(result.outcome, 'outcome_unknown');
          assert.equal(
            result.errorCode,
            mode === 'price'
              ? 'provider_unconfirmed_saved_item_mismatch'
              : 'provider_unconfirmed_save_response',
          );
          assert.equal(
            diagnostics[0]?.step,
            mode === 'price' ? 'save_mismatch_price' : 'save_check_unavailable',
          );
          assert.equal(diagnostics[0]?.requested, false);
          assert.equal(diagnostics[0]?.destination, 'profile');
          assert.equal(diagnostics[0]?.relist, true);
          // Ein wechselnder Zwischenstand ist kein Widerspruch: Der Kontoabgleich braucht den Fotobeleg.
          assert.deepEqual(
            'uploadedPhotoFolders' in result ? result.uploadedPhotoFolders : undefined,
            mode === 'incomplete' ? uploadedPhotoFolders : undefined,
          );
        } else {
          assert.equal(result.outcome, mode === 'rejected' ? 'failed' : 'outcome_unknown', mode);
          const diagnostic = diagnostics[0]!;
          assert.equal(
            diagnostic.step,
            mode === 'reordered'
              ? 'save_mismatch_photo_order'
              : mode === 'foreign'
                ? 'save_mismatch_account'
                : mode === 'rejected'
                  ? 'save_rejected'
                  : mode === 'partial'
                    ? 'save_check_unavailable'
                    : 'save_check_missing',
            mode,
          );
          assert.equal(
            diagnostic.requested,
            mode === 'reordered' || mode === 'rejected' || mode === 'foreign',
          );
          assert.equal(diagnostic.clicked, true);
          assert.deepEqual(
            'uploadedPhotoFolders' in result ? result.uploadedPhotoFolders : undefined,
            mode === 'missing' || mode === 'partial' ? uploadedPhotoFolders : undefined,
          );
        }
      }
      assert.equal(form.uploads(), uploadedPhotoFolders.length, mode);
      assert.equal(
        form.saves(),
        direct || profile || mode === 'lost' || mode === 'rejected' || mode === 'foreign' ? 1 : 0,
        mode,
      );
      assert.equal(
        itemGets,
        mode === 'incomplete'
          ? 0
          : profile || mode === 'reordered'
            ? 2
            : direct || mode === 'lost'
              ? 1
              : 0,
        mode,
      );
      assert.equal(editGets, 0, mode);
      assert.equal(
        wardrobeGets,
        mode === 'missing' || mode === 'incomplete'
          ? 2
          : profile || mode === 'lost' || mode === 'foreign'
            ? 1
            : mode === 'partial'
              ? 4
              : 0,
        mode,
      );
    }
  } finally {
    await browser.close();
  }
});

test('confirms the created item when Vinted redirects the successful publication to the owner profile', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const id of [456, '456']) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        saveResponse: { item: { id }, url: '/member/123' },
      });
      await page.goto('about:blank');
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      let begins = 0;
      const result = await submitVintedListing(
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
        {
          saveTimeoutMs: 400,
          onSaveDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        },
      );
      assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
      if (result.outcome === 'confirmed') {
        assert.equal(result.externalId, '456');
        assert.equal(result.externalAccountId, '123');
        assert.equal(result.providerState, 'active');
      }
      // Ein bestätigtes Neuinserat erzeugt keine Diagnose.
      assert.deepEqual(diagnostics, []);
      assert.equal(begins, 1);
      assert.equal(form.uploads(), 1);
      assert.equal(form.saves(), 1);
      assert.equal(page.isClosed(), true);
    }
  } finally {
    await browser.close();
  }
});

test('a missing or invalid creation response and a foreign landing never confirm or repeat a publication', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    // Die Diagnose nennt nur feste Kategorien: Antwortart, HTTP-Status und Zielseitenart.
    for (const [options, code, response, status, destinations] of [
      [{ lostSaveResponse: true }, 'save_response', 'failed', null, ['other']],
      [
        { saveResponse: { url: '/member/123' } },
        'save_response',
        'no_item_id',
        200,
        ['other', 'profile'],
      ],
      [
        { saveResponse: { item: { id: '0456' }, url: '/member/123' } },
        'save_response',
        'no_item_id',
        200,
        ['other', 'profile'],
      ],
      [
        { saveResponse: { item: { id: 456.5 }, url: '/member/123' } },
        'save_response',
        'no_item_id',
        200,
        ['other', 'profile'],
      ],
      [{ saveStatus: 422, noSaveNavigation: true }, 'save_response', 'rejected', 422, ['other']],
      [{ saveContentType: 'text/html' }, 'save_response', 'no_item_id', 200, ['other', 'item']],
      [{ saveRedirect: 'foreign_profile' }, 'save_navigation', 'item_id', 200, ['other']],
      [{ saveRedirect: 'other_item' }, 'saved_url', 'item_id', 200, ['item']],
    ] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, { publishing: true, ...options });
      await page.goto('about:blank');
      if (status === 422)
        await page.addInitScript(() => {
          document.addEventListener('click', (event) => {
            if (
              event.target instanceof Element &&
              event.target.matches('[data-testid="upload-form-save-button"]')
            )
              document.querySelector('#color')?.setAttribute('aria-invalid', 'true');
          });
        });
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      let begins = 0;
      const result = await submitVintedListing(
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
        {
          saveTimeoutMs: 400,
          onSaveDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        },
      );
      if (status === 422)
        assert.deepEqual(result, { outcome: 'failed', errorCode: 'provider_rejected' });
      else
        assert.deepEqual(
          result,
          {
            outcome: 'outcome_unknown',
            errorCode:
              'provider_unconfirmed_' + (code === 'saved_url' ? 'saved_item_mismatch' : code),
            ...(['save_navigation', 'saved_url'].includes(code)
              ? { externalId: '456', externalAccountId: '123' }
              : {}),
          },
          JSON.stringify(options),
        );
      assert.equal(diagnostics.length, 1, JSON.stringify(options));
      const { invalidFields, destination, ...diagnostic } = diagnostics[0]!;
      assert.deepEqual(
        diagnostic,
        {
          step:
            status === 422
              ? 'invalid_color'
              : response === 'failed'
                ? 'save_response_lost'
                : response === 'no_item_id'
                  ? 'save_missing_id'
                  : code === 'saved_url'
                    ? 'save_mismatch_item'
                    : 'save_check_unavailable',
          relist: false,
          clicked: true,
          requested: true,
          ...(response === 'item_id' && {
            lookup: code === 'saved_url' ? 'mismatch' : 'unavailable',
          }),
          response,
          status,
          writes: [
            'POST core/api/v2/item_upload/items' + (status === null ? '' : ' ' + String(status)),
          ],
        },
        JSON.stringify(options),
      );
      // Die Momentaufnahme kann vor oder nach dem echten Fixture-Seitenwechsel liegen.
      assert.ok(
        destinations.some((expected) => expected === destination),
        JSON.stringify(options),
      );
      if (status === 422) assert.equal(invalidFields, 1, JSON.stringify(options));
      else if ('lostSaveResponse' in options)
        assert.equal(invalidFields, 0, JSON.stringify(options));
      // Ein wechselndes Dokument kann die Feldmessung verhindern; null ist keine gemessene Null.
      else assert.ok(invalidFields === 0 || invalidFields === null, JSON.stringify(options));
      assert.equal(begins, 1);
      assert.equal(form.uploads(), 1);
      assert.equal(form.saves(), 1);
      assert.equal(page.isClosed(), true);
    }
  } finally {
    await browser.close();
  }
});

test('an unconfirmed publication identifies the failed verification without retrying the write', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const [options, code] of [
      [{ noSaveNavigation: true }, 'provider_unconfirmed_save_navigation'],
      [{ savedPrice: '11,00' }, 'provider_unconfirmed_saved_form_match'],
      [{ savedPhotoChanged: true }, 'provider_unconfirmed_saved_photos_match'],
      [{ active: false }, 'provider_unconfirmed_active_evidence'],
      [{ savedFormUnavailable: true, active: false }, 'provider_unconfirmed_active_evidence'],
      [{ savedFormMissingTitle: true, active: false }, 'provider_unconfirmed_active_evidence'],
    ] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const form = await createVintedListingFormFixture(
        { route: context.route.bind(context), goto: page.goto.bind(page) },
        { publishing: true, ...options },
      );
      if ('savedFormUnavailable' in options)
        await page.route('**/items/456/edit', (route) => route.abort());
      if ('savedFormMissingTitle' in options)
        await page.addInitScript(() => {
          document.addEventListener('DOMContentLoaded', () => {
            if (location.pathname === '/items/456/edit')
              document.querySelector('input[name="title"]')?.remove();
          });
        });
      if ('savedPhotoChanged' in options)
        await page.addInitScript(() => {
          document.addEventListener('DOMContentLoaded', () => {
            if (location.pathname === '/items/456/edit')
              document.querySelector<HTMLImageElement>('[data-testid="image-wrapper-0"] img')!.src =
                'https://images1.vinted.net/tc/otherAsset/f800/1788288106.webp';
          });
        });
      await page.goto('about:blank');
      let begins = 0;
      const result = await submitVintedListing(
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
        { saveTimeoutMs: 400 },
      );
      assert.deepEqual(result, {
        outcome: 'outcome_unknown',
        errorCode: code,
        externalId: '456',
        externalAccountId: '123',
      });
      assert.equal(begins, 1);
      assert.equal(form.uploads(), 1);
      assert.equal(form.saves(), 1);
      assert.equal(page.isClosed(), true);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('confirms the captured new item from native saved values when its edit page is unavailable', async () => {
  const browser = await firefox.launch();
  try {
    for (const mode of [
      'matching',
      'eventual',
      'late_foreign',
      'price',
      'size',
      'department',
      'photos',
      'inactive',
    ] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        active: mode !== 'inactive',
      });
      let editReads = 0,
        itemReads = 0;
      await page.route('**/items/456/edit', async (route) => {
        editReads++;
        await route.abort();
      });
      await page.route('**/api/v2/item_upload/items/456', async (route) => {
        itemReads++;
        if (
          form.saves() !== 1 ||
          (mode === 'eventual' && itemReads < 3) ||
          (mode === 'late_foreign' && itemReads === 1)
        )
          return route.fulfill({ status: 404, json: { code: 100 } });
        await route.fulfill({
          json: {
            item: {
              id: 456,
              user_id: mode === 'late_foreign' ? 999 : undefined,
              title: 'Jacke',
              description: 'Gebraucht',
              price: { amount: mode === 'price' ? '11.00' : '12.00', currency_code: 'EUR' },
              catalog_id: 1223,
              brand_id: null,
              package_size_id: 2,
              color1_id: null,
              color2_id: null,
              item_attributes: [
                { code: 'size', ids: [mode === 'size' ? 209 : 208] },
                { code: 'condition', ids: [2] },
                ...(mode === 'department' ? [{ code: 'accessory_department', ids: [576] }] : []),
              ],
              photos: [
                {
                  id: 12345,
                  url:
                    'https://images1.vinted.net/tc/' +
                    (mode === 'photos' ? 'foreignAsset' : 'fixtureAsset') +
                    '/f800/1788288106.webp',
                },
              ],
            },
          },
        });
      });
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        listingClaimFixture.snapshot,
        async () => undefined,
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
      assert.equal(form.saves(), 1);
      assert.equal(form.uploads(), 1);
      if (mode === 'matching' || mode === 'eventual') {
        assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
        assert.equal(editReads, 0);
        assert.equal(itemReads, mode === 'eventual' ? 3 : 1);
      } else {
        assert.equal(result.outcome, 'outcome_unknown');
        if (mode === 'late_foreign')
          assert.equal(result.errorCode, 'provider_unconfirmed_saved_item_mismatch');
      }
      assert.equal(page.isClosed(), true);
    }
  } finally {
    await browser.close();
  }
});

test('confirms the captured new listing directly when the saved editor is unavailable', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const mode of ['navigation_unavailable', 'form_unavailable', 'foreign_account'] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const form = await createVintedListingFormFixture(
        { route: context.route.bind(context), goto: page.goto.bind(page) },
        { publishing: true },
      );
      if (mode === 'form_unavailable') {
        await page.route('**/items/456/edit', (route) =>
          route.fulfill({
            contentType: 'text/html',
            body: '<main id="content"><a href="/settings/profile">Profil bearbeiten</a></main>',
          }),
        );
      } else
        await page.route('**/items/456/edit', (route) => {
          if (mode === 'foreign_account') form.changeAccount();
          return route.abort();
        });
      let profileReads = 0;
      context.on('request', (request) => {
        if (new URL(request.url()).pathname === '/member/123') profileReads++;
      });
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        listingClaimFixture.snapshot,
        async () => undefined,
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
      assert.equal(
        result.outcome,
        mode === 'foreign_account' ? 'outcome_unknown' : 'confirmed',
        JSON.stringify(result),
      );
      if (mode === 'foreign_account' && result.outcome === 'outcome_unknown')
        assert.ok(result.errorCode.endsWith('_identity'));
      assert.equal(profileReads, 1, 'Gezielter Aktivbeleg statt vollständigem Kontoabruf');
      assert.equal(form.saves(), 1);
      assert.equal(form.uploads(), 1);
      assert.equal(page.isClosed(), true);
      assert.equal(context.pages().length, 0, 'Beide reservierten Prüfseiten werden geschlossen');
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('bestätigt ein neues Inserat trotz Weiterleitung während des ersten Einzelabrufs', async () => {
  const browser = await firefox.launch();
  try {
    const folders = ['a', 'b', 'c'].map((letter) => letter.repeat(33));
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const form = await createVintedListingFormFixture(page, {
      publishing: true,
      localPreview: true,
      directUpload: true,
      noSaveNavigation: true,
      uploadedPhotoFolders: folders,
      saveResponse: { item: { id: 456, user_id: 123, photos: [] } },
    });
    const jpeg = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 640;
        return canvas.toDataURL('image/jpeg').split(',')[1]!;
      }),
      'base64',
    );
    const { images, item } = directUploadFixture(folders, jpeg);
    let itemGets = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/images/public/api/v2/images'))
        request.postDataBuffer = () => null;
    });
    await page.route('**/api/v2/item_upload/items/456', async (route) => {
      itemGets++;
      if (itemGets === 1) {
        // Vinted leitet die Maske häufig erst während des ersten Nachlesens aufs Profil um.
        void page.evaluate(() => {
          location.href = 'https://www.vinted.de/member/123';
        });
        await new Promise((resolve) => setTimeout(resolve, 60));
        return route.abort();
      }
      return route.fulfill({ json: { item } });
    });
    await page.route('**/member/123', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><a href="/member/123">Profil</a>',
      }),
    );
    await page.goto('about:blank');
    const result = await submitVintedListing(
      page,
      '123',
      'publish',
      { ...listingClaimFixture.snapshot, images },
      async () => undefined,
      async () => undefined,
      async (id) => ({ id, fileName: 'jacke.jpg', mimeType: 'image/jpeg', bytes: jpeg }),
      [5],
      { saveTimeoutMs: 1_000 },
    );
    assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
    assert.equal(result.externalId, '456');
    assert.equal(result.providerState, 'active');
    assert.ok(itemGets >= 2, `itemGets=${itemGets}`);
    assert.equal(form.saves(), 1);
  } finally {
    await browser.close();
  }
});
