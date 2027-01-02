import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import type { VintedListingSaveDiagnostic } from '../../src/vinted-browser-listing-save.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { directUploadFixture } from '../fixtures/vinted-direct-upload.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import {
  sweaterPhotoLoader,
  sweaterSnapshot,
  unrecognizedSaveAddress,
} from '../fixtures/vinted-listing-submit.ts';

test('Ein sofort aktiver Schal-Relist gilt mit seinen Fotos als veröffentlicht, auch wenn der Einzelabruf noch schwankt', async () => {
  const browser = await firefox.launch();
  try {
    const folders = ['a', 'b', 'c'].map((letter) => letter.repeat(33));
    for (const mode of ['settling', 'silent', 'contradiction'] as const) {
      const page = await browser.newPage({ serviceWorkers: 'block' });
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        localPreview: true,
        directUpload: true,
        saveAddress: unrecognizedSaveAddress,
        saveRedirect: 'profile',
        scarfCategories: 'shared',
        modernControls: true,
        uploadedPhotoFolders: folders,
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
      const content = {
        ...listingClaimFixture.snapshot.content,
        categoryId: 5555,
        categoryLabel: 'Tücher & Schals',
        sizeId: null,
        sizeLabel: '',
        attributes: { accessory_department: '576', accessory_department_label: 'Damen' },
      };
      const scarf = (departmentId: number) => ({
        ...item,
        catalog_id: 5555,
        item_attributes: [
          { code: 'condition', ids: [2] },
          { code: 'accessory_department', ids: [departmentId] },
        ],
      });
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().endsWith('/images/public/api/v2/images'))
          request.postDataBuffer = () => null;
      });
      let itemGets = 0;
      await page.route('**/api/v2/item_upload/items/456', (route) => {
        itemGets++;
        // Direkt nach dem Speichern noch verborgen, danach kurz gar nicht lesbar.
        if (mode !== 'silent' && itemGets === 1)
          return route.fulfill({ json: { item: { ...scarf(576), is_hidden: true } } });
        if (mode === 'contradiction' && itemGets > 2)
          return route.fulfill({ json: { item: scarf(575) } });
        return route.fulfill({ status: 404, json: {} });
      });
      await page.route('**/api/v2/wardrobe/123/items**', (route) =>
        route.fulfill({ json: { items: [item], pagination: { total_pages: 1 } } }),
      );
      await page.goto('about:blank');
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...listingClaimFixture.snapshot,
          content,
          images,
          relistExternalId: '321',
          relistStage: 'publish',
        },
        async () => undefined,
        async () => undefined,
        async (id) => ({ id, fileName: 'jacke.jpg', mimeType: 'image/jpeg', bytes: jpeg }),
        [5496],
        { saveTimeoutMs: 500, onSaveDiagnostic: (value) => diagnostics.push(value) },
      );
      if (mode === 'contradiction') {
        assert.equal(result.outcome, 'outcome_unknown', JSON.stringify({ result, diagnostics }));
        assert.equal(diagnostics[0]?.step, 'save_mismatch_accessory_department');
      } else {
        assert.equal(result.outcome, 'confirmed', JSON.stringify({ mode, result, diagnostics }));
        assert.equal(result.externalId, '456');
        assert.equal(result.providerState, 'active');
        assert.deepEqual(
          diagnostics.map(({ confirmed, response }) => ({ confirmed, response })),
          [{ confirmed: true, response: 'none' }],
        );
      }
      assert.equal(form.saves(), 1, 'Genau ein Speichervorgang');
    }
  } finally {
    await browser.close();
  }
});

test('Relist distinguishes rejected, missing and mismatched account checks before any write', async () => {
  const browser = await firefox.launch();
  try {
    for (const [status, step] of [
      [401, 'identity_login'],
      [403, 'identity_denied'],
      [200, 'identity_mismatch'],
      [503, 'identity'],
    ] as const) {
      const page = await browser.newPage();
      const f = await createVintedListingFormFixture(page);
      await page.goto('about:blank');
      await page.route('**/api/v2/users/current', (route) =>
        route.fulfill({ status, json: { user: { id: '456', login: 'fixture' } } }),
      );
      let writes = 0;
      await assert.rejects(
        submitVintedListing(
          page,
          '123',
          'publish',
          sweaterSnapshot,
          async () => {
            writes++;
          },
          () => Promise.resolve(),
          async () => {
            writes++;
            throw new Error('unexpected photo');
          },
          [5],
        ),
        { step, httpStatus: status === 200 ? undefined : status },
      );
      assert.equal(writes, 0);
      assert.equal(f.writes(), 0);
    }
  } finally {
    await browser.close();
  }
});

test('Relisten veröffentlicht erst nach bestätigter Löschung; fremde und unklare Quellen stoppen', async () => {
  const browser = await firefox.launch();
  try {
    for (const mode of [
      'confirmed',
      'delayed_confirmation',
      'hydrated',
      'staged',
      'publish',
      'foreign',
      'closed',
      'reserved',
      'draft',
      'unconfirmed',
      'missing',
      'missing_but_sold',
    ] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const form = await createVintedListingFormFixture(
        { route: context.route.bind(context), goto: page.goto.bind(page) },
        { publishing: true, measuredSweater: mode === 'staged' },
      );
      if (mode === 'delayed_confirmation')
        await context.route('**/items/456/edit', (route) => route.abort());
      let deletes = 0;
      const isMissing = mode === 'missing' || mode === 'missing_but_sold';
      let removed = isMissing;
      const steps: string[] = [];
      await context.route('**/fixture/deletion-hydration', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 800));
        await route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
        });
      });
      await context.route('**/api/v2/item_upload/items/98765', async (route) => {
        if (route.request().headers()['accept'] !== 'application/json')
          return route.fulfill({ contentType: 'text/html', body: '<html></html>' });
        await route.fulfill(
          removed
            ? { status: 404, json: { code: 100 } }
            : {
                json: {
                  item: {
                    id: 98765,
                    // Die echte Bearbeitungsantwort enthält keine Besitz-/Reservierungsfelder.
                    is_draft: mode === 'draft',
                  },
                },
              },
        );
      });
      await context.route('**/api/v2/wardrobe/123/items**', (route) =>
        route.fulfill({
          json: {
            items:
              mode === 'foreign' || mode === 'missing'
                ? []
                : [
                    {
                      id: 98765,
                      is_draft: mode === 'draft',
                      is_closed: mode === 'closed' || mode === 'missing_but_sold',
                      is_reserved: mode === 'reserved',
                    },
                  ],
            pagination: { total_pages: 1 },
          },
        }),
      );
      await context.route('**/fixture/delete/98765', async (route) => {
        assert.equal(form.saves(), 0, 'Kein neues Inserat vor der Löschung');
        assert.equal(
          form.uploads(),
          mode === 'staged' ? 3 : 1,
          'Alle Fotos wurden vor der Löschung vorbereitet',
        );
        deletes++;
        steps.push('delete');
        removed =
          mode === 'delayed_confirmation' ||
          mode === 'confirmed' ||
          mode === 'hydrated' ||
          mode === 'staged';
        await route.fulfill({ json: { ok: true } });
      });
      await context.route('https://www.vinted.de/items/98765', async (route) =>
        route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<main id="content"><a href="/member/${mode === 'foreign' ? '999' : '123'}">Verkäufer</a>
            ${mode === 'closed' ? '' : '<a href="/member/items/close">Als verkauft markieren</a>'}
            ${mode === 'reserved' ? '' : '<a href="/member/items/reservation">Als reserviert markieren</a>'}
            <button data-testid="item-edit-button">Angebot bearbeiten</button>
            <button data-testid="item-delete-button" onclick="document.querySelector('[data-testid=item-delete-modal]').hidden=false">Löschen</button></main>
            <div hidden data-testid="item-delete-modal"><h2>Artikel löschen?</h2>
            <button data-testid="item-delete-confirmation-button" onclick="fetch('/fixture/delete/98765', {method:'DELETE'}).then(()=>{location.href='/member/123'})">Löschen</button></div>
            ${
              mode === 'hydrated'
                ? `<img src="/fixture/deletion-hydration" alt=""><script>
              const button=document.querySelector('[data-testid="item-delete-button"]');
              button.onclick=null;
              window.addEventListener('load',()=>{button.onclick=()=>{document.querySelector('[data-testid="item-delete-modal"]').hidden=false;};});
            </script>`
                : ''
            }`,
        }),
      );
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...(mode === 'staged' ? sweaterSnapshot : listingClaimFixture.snapshot),
          relistExternalId: '98765',
          ...(mode === 'staged'
            ? { relistStage: 'delete' as const }
            : mode === 'publish'
              ? { relistStage: 'publish' as const }
              : {}),
        },
        async () => {
          steps.push('begin');
        },
        async () => undefined,
        mode === 'staged'
          ? await sweaterPhotoLoader(page)
          : async (id) => ({
              id,
              fileName: 'jacke.jpg',
              mimeType: 'image/jpeg',
              bytes: new Uint8Array(123),
            }),
        [5],
        {
          saveTimeoutMs: 500,
          recordSourceDeletion: async (receipt) => {
            assert.equal(receipt.externalId, '98765');
            assert.equal(
              form.saves(),
              0,
              'Der Löschbeleg wird vor dem Veröffentlichen gespeichert',
            );
            steps.push('record');
            // Bei einem späteren Termin endet der Versuch nach dem gespeicherten Beleg.
            return mode !== 'staged';
          },
        },
      );
      if (mode === 'confirmed')
        assert.deepEqual(
          steps.filter((step, index) => step !== steps[index - 1]),
          ['begin', 'delete', 'record', 'begin'],
        );
      if (mode === 'missing') assert.deepEqual(steps, ['record', 'begin']);
      assert.equal(
        deletes,
        mode === 'delayed_confirmation' ||
          mode === 'confirmed' ||
          mode === 'hydrated' ||
          mode === 'unconfirmed' ||
          mode === 'staged'
          ? 1
          : 0,
        JSON.stringify(result),
      );
      assert.equal(
        form.saves(),
        mode === 'delayed_confirmation' ||
          mode === 'confirmed' ||
          mode === 'hydrated' ||
          mode === 'missing' ||
          mode === 'publish'
          ? 1
          : 0,
      );
      assert.equal(
        result.outcome,
        mode === 'staged'
          ? 'relisting_deleted'
          : mode === 'delayed_confirmation' ||
              mode === 'confirmed' ||
              mode === 'hydrated' ||
              mode === 'missing' ||
              mode === 'publish'
            ? 'confirmed'
            : 'failed',
      );
      if (mode === 'unconfirmed')
        assert.deepEqual(result, {
          outcome: 'failed',
          errorCode: 'relisting_delete_verify_unconfirmed',
        });
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('Ein veröffentlichter Relist mit verlorener Antwort liefert nur die Belege der frischen Uploads', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const uploadedPhotoFolders = Array.from({ length: 12 }, (_, index) =>
      String(index + 1).padStart(33, 'a'),
    );
    const form = await createVintedListingFormFixture(page, {
      publishing: true,
      lostSaveResponse: true,
      uploadedPhotoFolders,
    });
    const first = listingClaimFixture.snapshot.images[0]!;
    const images = uploadedPhotoFolders.map((_, index) => ({
      ...first,
      id: String(BigInt(first.id) + BigInt(index)),
      storagePath: first.storagePath.replace(
        /[^/]+$/,
        '20000000-0000-4000-8000-' + String(index + 10).padStart(12, '0') + '.jpg',
      ),
    }));
    await page.goto('about:blank');
    const result = await submitVintedListing(
      page,
      '123',
      'publish',
      {
        ...listingClaimFixture.snapshot,
        images,
        relistExternalId: '98765',
        relistStage: 'publish',
      },
      async () => undefined,
      async () => undefined,
      async (id) => ({
        id,
        fileName: first.fileName,
        mimeType: first.mimeType,
        bytes: new Uint8Array(first.byteSize),
      }),
      [5],
      { saveTimeoutMs: 400 },
    );
    assert.deepEqual(result, {
      outcome: 'outcome_unknown',
      errorCode: 'provider_unconfirmed_save_response',
      externalAccountId: '123',
      uploadedPhotoFolders,
    });
    assert.equal(form.saves(), 1);
    assert.equal(form.uploads(), images.length);
    assert.equal(form.writes(), images.length + 1);
  } finally {
    await browser.close();
  }
});

test('Auftrag 97 übernimmt nur die frische Formularquittung mit passendem Konto und allen drei Pulloverfotos', async () => {
  const browser = await firefox.launch();
  try {
    const folders = ['a', 'b', 'c'].map((letter) => letter.repeat(33));
    for (const [mode, url, changeSavedPhoto, status, confirmed] of [
      ['fresh', '/member/123?promo_shown=true', false, 200, true],
      ['stale', '/member/123', false, 200, false],
      ['missing_session', '/member/123', false, 200, false],
      ['ambiguous', '/member/123', false, 200, false],
      ['fresh', '/member/124', false, 200, false],
      ['fresh', '/member/123?another=true', false, 200, false],
      ['fresh', '/member/123', true, 200, false],
      ['fresh', '/member/123', false, 422, false],
    ] as const) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
        uploadedPhotoFolders: folders,
        formReceipt: mode,
        saveContentType: 'text/plain',
        saveResponse: { item: { id: 456 }, url },
        changeSavedPhoto,
        saveStatus: status,
      });
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        { ...sweaterSnapshot, relistStage: 'publish' },
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 1200 },
      );
      assert.equal(
        result.outcome,
        confirmed ? 'confirmed' : 'outcome_unknown',
        JSON.stringify({ mode, url, changeSavedPhoto, result }),
      );
      if (result.outcome === 'confirmed') {
        assert.equal(result.externalId, '456');
        assert.equal(result.externalAccountId, '123');
        assert.equal(result.providerState, 'active');
      } else {
        assert.deepEqual(result, {
          outcome: 'outcome_unknown',
          errorCode: changeSavedPhoto
            ? 'provider_unconfirmed_saved_item_mismatch'
            : 'provider_unconfirmed_save_response',
          ...(changeSavedPhoto || status === 422
            ? {}
            : { uploadedPhotoFolders: folders, externalAccountId: '123' }),
        });
      }
      assert.equal(form.saves(), 1);
      assert.equal(form.uploads(), 3);
    }
  } finally {
    await browser.close();
  }
});

test('Ohne erkannte Speicherantwort bestätigt der eigene Kleiderschrank Relist und Neuanlage sofort', async () => {
  const browser = await firefox.launch();
  try {
    const {
      relistExternalId: _relistExternalId,
      relistStage: _relistStage,
      ...newSweaterSnapshot
    } = sweaterSnapshot;
    const folders = ['a', 'b', 'c'].map((letter) => letter.repeat(33));
    for (const snapshot of [
      { ...sweaterSnapshot, relistStage: 'publish' as const },
      newSweaterSnapshot,
    ]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
        uploadedPhotoFolders: folders,
        formReceipt: 'stale',
        saveContentType: 'text/plain',
        saveResponse: { item: { id: 456 }, url: '/member/123' },
      });
      let editVisits = 0;
      await page.route('**/items/456/edit', (route) => {
        editVisits++;
        return route.abort();
      });
      await page.route('**/api/v2/wardrobe/123/items**', (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: 456,
                user_id: 123,
                title: snapshot.content.title,
                price: { amount: String(snapshot.content.priceCents! / 100), currency_code: 'EUR' },
                photos: folders.map((folder) => ({
                  url: `https://images1.vinted.net/t/${folder}/f800/abcd0123.jpeg`,
                })),
                is_draft: false,
                is_closed: false,
                is_reserved: false,
                is_hidden: false,
                is_processing: false,
              },
            ],
            pagination: { total_pages: 1 },
          },
        }),
      );
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        snapshot,
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 5_000 },
      );
      assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
      if (result.outcome === 'confirmed') {
        assert.equal(result.externalId, '456');
        assert.equal(result.providerState, 'active');
        assert.ok(result.imageUrl);
      }
      assert.equal(form.saves(), 1, 'Genau ein Speichervorgang');
      assert.equal(editVisits, 0, 'Keine Bearbeitungsseite zur Bestätigung');
    }
  } finally {
    await browser.close();
  }
});

test('Eine ausdrücklich abgelehnte Relist-Veröffentlichung ist gescheitert und damit fortsetzbar', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const form = await createVintedListingFormFixture(page, {
      publishing: true,
      saveStatus: 422,
      noSaveNavigation: true,
      uploadedPhotoFolders: ['a'.repeat(33)],
    });
    await page.goto('about:blank');
    const result = await submitVintedListing(
      page,
      '123',
      'publish',
      { ...listingClaimFixture.snapshot, relistExternalId: '98765', relistStage: 'publish' },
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
    assert.deepEqual(result, { outcome: 'failed', errorCode: 'provider_rejected' });
    assert.equal(form.saves(), 1);
  } finally {
    await browser.close();
  }
});
