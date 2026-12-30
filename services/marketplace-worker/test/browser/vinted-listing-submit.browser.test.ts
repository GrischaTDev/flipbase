import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import type { VintedListingSaveDiagnostic } from '../../src/vinted-browser-listing-save.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { directUploadFixture } from '../fixtures/vinted-direct-upload.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { vintedBrowserActions } from '../../src/vinted-browser-actions.ts';
import { isolatedBrowserActions } from '../../src/isolated-browser-actions.ts';
import { BrowserSessionCommands } from '../../src/browser-session-commands.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';
import { collectVintedListingFormValues } from '../../src/vinted-listing-contracts.ts';

/** Eine Adresse, die Flipbase nicht als Neuanlage kennt; die Antwort gilt dann als nicht erkannt. */
const unrecognizedSaveAddress = '/api/v2/listing_forms/4711/submissions';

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

const submitJacket = (
  page: Page,
  saveTimeoutMs: number,
  diagnostics: VintedListingSaveDiagnostic[],
) =>
  submitVintedListing(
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
    { saveTimeoutMs, onSaveDiagnostic: (value) => diagnostics.push(value) },
  );

const sweaterImages = [1, 2, 3].map((n) => ({
  ...listingClaimFixture.snapshot.images[0]!,
  id: String(n),
  fileName: 'pullover.webp',
  mimeType: 'image/webp' as const,
  storagePath:
    '20000000-0000-4000-8000-000000000001/12/20000000-0000-4000-8000-' +
    String(n).padStart(12, '0') +
    '.webp',
}));

const sweaterSnapshot = {
  ...listingClaimFixture.snapshot,
  content: {
    ...listingClaimFixture.snapshot.content,
    title: 'Nike Wollpullover',
    description: 'Beiger Wollpullover in Größe S.',
    categoryId: 1813,
    categoryLabel: 'Pullover mit Rundhalsausschnitt',
    brandId: 53,
    brandLabel: 'Nike',
    sizeId: 207,
    sizeLabel: 'S',
    priceCents: 2999,
    colorIds: [4],
    colorLabels: ['Beige'],
    materialIds: [46],
    materialLabels: ['Wolle'],
  },
  relistExternalId: '98765',
  images: sweaterImages,
  photoOptions: {
    resize: null,
    crops: {},
    backgroundReplacements: Object.fromEntries(
      sweaterImages.map((image) => [
        image.id,
        '20000000-0000-4000-8000-' + image.id.padStart(12, '0'),
      ]),
    ),
  },
};

async function sweaterPhotoLoader(page: Page) {
  const png = await page.evaluate(
    () => document.createElement('canvas').toDataURL('image/png').split(',')[1]!,
  );
  return async (id: string) => ({
    id,
    fileName: 'pullover.webp',
    mimeType: 'image/webp' as const,
    bytes: new Uint8Array(123),
    backgroundReplacementBytes: Buffer.from(png, 'base64'),
  });
}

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

test('Ein stehen gebliebener Versuch endet mit seinem Schritt und schreibt danach nichts mehr', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const form = await createVintedListingFormFixture(page, { publishing: true });
    await page.goto('about:blank');
    await assert.rejects(
      submitVintedListing(
        page,
        '123',
        'publish',
        listingClaimFixture.snapshot,
        async () => undefined,
        async () => undefined,
        () => new Promise<never>(() => undefined),
        [5],
        { stallLimitMs: 3_000 },
      ),
      (error: unknown) =>
        error instanceof VintedListingReadError && error.step === 'photo_download',
    );
    assert.equal(form.uploads(), 0);
    assert.equal(form.saves(), 0);
  } finally {
    await browser.close();
  }
});

test('Bestätigt den Nike-Wollpullover mit drei Fotos und den aktuellen Maßfeldern', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const form = await createVintedListingFormFixture(page, {
      publishing: true,
      measuredSweater: true,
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
      { saveTimeoutMs: 500 },
    );
    assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
    if (result.outcome === 'confirmed') {
      assert.equal(result.externalId, '456');
      assert.equal(result.externalAccountId, '123');
      assert.equal(result.providerState, 'active');
    }
    assert.equal(form.saves(), 1);
    assert.equal(form.uploads(), 3);
  } finally {
    await browser.close();
  }
});

test('Bestätigt eingetragene Pullovermaße nur bei Übereinstimmung im gespeicherten Inserat', async () => {
  const browser = await firefox.launch();
  try {
    for (const changed of [false, true]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
        noSaveNavigation: !changed,
      });
      if (changed) {
        await page.addInitScript(() =>
          document.addEventListener('DOMContentLoaded', () => {
            if (location.pathname === '/items/456/edit')
              document.querySelector<HTMLInputElement>('[name="measurement_length"]')!.value = '60';
          }),
        );
      }
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...sweaterSnapshot,
          content: {
            ...sweaterSnapshot.content,
            attributes: { text_shoulder_width: '46', text_height: '65' },
          },
          relistStage: 'publish',
        },
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 500 },
      );
      assert.equal(
        result.outcome,
        changed ? 'outcome_unknown' : 'confirmed',
        JSON.stringify(result),
      );
      if (result.outcome === 'outcome_unknown')
        assert.equal(result.errorCode, 'provider_unconfirmed_saved_measurements');
      assert.equal(form.saves(), 1);
    }
  } finally {
    await browser.close();
  }
});

test('bestätigt eine ISBN erst bei Übereinstimmung im gespeicherten Formular', async () => {
  const browser = await firefox.launch();
  try {
    for (const persisted of ['', '9781234567897']) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        measuredSweater: true,
      });
      await page.addInitScript((isbn) => {
        document.addEventListener('DOMContentLoaded', () => {
          const root = document.querySelector('#content');
          if (!root || !['/items/new', '/items/456/edit'].includes(location.pathname)) return;
          const field =
            document.querySelector<HTMLInputElement>('#isbn') ?? document.createElement('input');
          field.id = 'isbn';
          if (location.pathname === '/items/456/edit') field.value = isbn;
          if (!field.isConnected) root.append(field);
        });
      }, persisted);
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        {
          ...sweaterSnapshot,
          content: {
            ...sweaterSnapshot.content,
            attributes: {
              text_shoulder_width: '46',
              text_height: '65',
              text_isbn: '9781234567897',
            },
          },
          relistStage: 'publish',
        },
        async () => undefined,
        async () => undefined,
        await sweaterPhotoLoader(page),
        [5],
        { saveTimeoutMs: 500 },
      );
      assert.equal(
        result.outcome,
        persisted ? 'confirmed' : 'outcome_unknown',
        JSON.stringify(result),
      );
      assert.equal(form.saves(), 1);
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

test('Die Speicherantwort zählt unabhängig von Dienst, Vorpfad und Veröffentlichungsweg', async () => {
  const browser = await firefox.launch();
  try {
    for (const saveAddress of [
      'https://core.vinted.de/api/v2/item_upload/items',
      '/api/v2/item_upload/items',
      '/web/gateway/item-upload/public/api/v2/items',
      'https://api.vinted.de/item-upload/public/api/v2/items',
      'https://api.edge.vinted.de/item-upload/public/api/v2/items',
      'https://core.vinted.de/api/v2/item_upload/drafts/456/completion',
    ]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        saveAddress,
        saveResponse: { item: { id: 456 }, url: '/member/123' },
      });
      await page.goto('about:blank');
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      const result = await submitJacket(page, 1_500, diagnostics);
      assert.equal(result.outcome, 'confirmed', JSON.stringify({ saveAddress, diagnostics }));
      assert.equal('externalId' in result && result.externalId, '456', saveAddress);
      // Erkannte Antworten erzeugen keine Messzeile.
      assert.deepEqual(diagnostics, [], saveAddress);
      assert.equal(form.saves(), 1, saveAddress);
    }
  } finally {
    await browser.close();
  }
});

test('Eine abgelaufene Anmeldung ist keine Ablehnung; Vinteds eigene Wiederholung zählt', async () => {
  const browser = await firefox.launch();
  try {
    for (const retries of [true, false]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        saveResponse: { item: { id: 456 }, url: '/member/123' },
        noSaveNavigation: !retries,
      });
      let denied = 0;
      await page.route('**/api/v2/item_upload/items', (route) => {
        if (retries && denied) return route.fallback();
        denied++;
        return route.fulfill({
          status: 401,
          headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
          json: { code: 100 },
        });
      });
      if (retries)
        await page.addInitScript(() => {
          const send = window.fetch.bind(window);
          window.fetch = async (...request) => {
            const response = await send(...request);
            if (response.status !== 401) return response;
            // Die Maske erneuert erst die Anmeldung und sendet danach selbst noch einmal.
            await new Promise((resolve) => setTimeout(resolve, 1_500));
            return send(...request);
          };
        });
      await page.goto('about:blank');
      const diagnostics: VintedListingSaveDiagnostic[] = [];
      const result = await submitJacket(page, retries ? 6_000 : 800, diagnostics);
      assert.equal(denied, 1);
      if (retries) {
        assert.equal(result.outcome, 'confirmed', JSON.stringify(diagnostics));
        assert.deepEqual(diagnostics, []);
        assert.equal(form.saves(), 1);
      } else {
        // "failed" gäbe den Entwurf zum erneuten Senden frei.
        assert.equal(result.outcome, 'outcome_unknown');
        assert.equal(diagnostics[0]?.response, 'other');
        assert.equal(diagnostics[0]?.status, 401);
      }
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

test('Neues Inserat bestätigt direkt über frische Formularquittung oder Artikeladresse ohne Umweg', async () => {
  const browser = await firefox.launch();
  try {
    const {
      relistExternalId: _relistExternalId,
      relistStage: _relistStage,
      ...newSweaterSnapshot
    } = sweaterSnapshot;
    const folders = ['a', 'b', 'c'].map((letter) => letter.repeat(33));
    for (const [mode, url, changeSavedPhoto, confirmed] of [
      ['fresh', '/member/123?promo_shown=true', false, true],
      ['fresh', '/items/456-pullover', false, true],
      ['stale', '/member/123', false, false],
      ['fresh', '/member/123', true, false],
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
        saveStatus: 200,
      });
      await page.goto('about:blank');
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        newSweaterSnapshot,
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
          ...(changeSavedPhoto ? {} : { uploadedPhotoFolders: folders, externalAccountId: '123' }),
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

test('Neues Inserat bleibt nur nach fehlender Speicherantwort offen, eine Ablehnung ist endgültig', async () => {
  const browser = await firefox.launch();
  try {
    const folders = ['a'.repeat(33)];
    for (const status of [200, 422]) {
      const page = await browser.newPage();
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        uploadedPhotoFolders: folders,
        lostSaveResponse: status === 200,
        saveStatus: status,
        noSaveNavigation: status === 422,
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
        { saveTimeoutMs: 1200 },
      );
      assert.deepEqual(
        result,
        status === 422
          ? { outcome: 'failed', errorCode: 'provider_rejected' }
          : {
              outcome: 'outcome_unknown',
              errorCode: 'provider_unconfirmed_save_response',
              uploadedPhotoFolders: folders,
              externalAccountId: '123',
            },
      );
      assert.equal(form.saves(), 1);
      assert.equal(form.uploads(), 1);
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

test('the real isolated transport publishes in its own tab and preserves the existing user form', () =>
  verifyIsolatedUpload(false));
test('isolated transport matches a local JPEG preview to the actual saved Vinted image', () =>
  verifyIsolatedUpload(true));

test('isolated transport verifies the direct image ID after saving without returning the temporary blob', () =>
  verifyIsolatedUpload(true, 'direct'));
test('a different saved image cannot confirm a direct upload or trigger a second save', () =>
  verifyIsolatedUpload(true, 'changed'));

async function verifyIsolatedUpload(localPreview: boolean, direct?: 'direct' | 'changed') {
  const browser = await firefox.launch({ headless: true });
  try {
    const context = await browser.newContext(),
      original = await context.newPage();
    // Die Test-Route liefert mehr Daten als der echte Firefox-Upload im Cloud-Worker.
    if (localPreview)
      context.on('request', (request) => {
        if (request.method() === 'POST' && /\/(?:images|photos)$/.test(request.url()))
          request.postDataBuffer = () => null;
      });
    const f = await createVintedListingFormFixture(
      { route: context.route.bind(context), goto: original.goto.bind(original) },
      {
        publishing: true,
        localPreview,
        directUpload: !!direct,
        uploadedPhotoFolders: direct ? ['a'.repeat(33)] : undefined,
        changeSavedPhoto: direct === 'changed',
      },
    );
    await original.locator('#title').fill('Meine eigene Arbeit');
    const originalPhoto = Buffer.from(
      await original.evaluate((large) => {
        const canvas = document.createElement('canvas');
        canvas.width = large ? 1936 : 640;
        canvas.height = large ? 2904 : 480;
        const context = canvas.getContext('2d')!;
        if (large) {
          // Reproduzierbares Testbild über der Schwelle für die Umkodierung im Formular.
          const pixels = context.createImageData(canvas.width, canvas.height);
          let seed = 1;
          for (let index = 0; index < pixels.data.length; index += 4) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = seed >>> 24;
            pixels.data[index + 3] = 255;
          }
          context.putImageData(pixels, 0, 0);
        } else context.fillRect(0, 0, 640, 480);
        return canvas.toDataURL('image/jpeg').split(',')[1]!;
      }, !!direct),
      'base64',
    );
    if (direct) assert.ok(originalPhoto.length > 1024 * 1024);
    const pristinePhoto = Buffer.from(originalPhoto);
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    let begins = 0;
    const result = await actions.submitListing!(
      '123',
      'publish',
      {
        ...listingClaimFixture.snapshot,
        images: [{ ...listingClaimFixture.snapshot.images[0]!, byteSize: originalPhoto.length }],
        photoOptions: { resize: localPreview ? null : 1200, crops: {} },
      },
      () => {
        begins++;
        assert.equal(f.uploads(), 1);
        assert.equal(f.saves(), 0);
        return Promise.resolve();
      },
      () => Promise.resolve(),
      (id) =>
        Promise.resolve({
          id,
          fileName: 'jacke.jpg',
          mimeType: 'image/jpeg',
          bytes: new Uint8Array(originalPhoto),
        }),
      [5],
      { recordSourceDeletion: async () => true },
    );
    assert.equal(result.outcome, direct === 'changed' ? 'outcome_unknown' : 'confirmed');
    if (direct) assert.ok(!JSON.stringify(result).includes('blob:'));
    assert.equal(begins, 1);
    assert.equal(f.uploads(), 1);
    assert.equal(f.saves(), 1);
    assert.deepEqual(originalPhoto, pristinePhoto);
    assert.equal(await original.locator('#title').inputValue(), 'Meine eigene Arbeit');
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
  } finally {
    await browser.close();
  }
}

test('preflight failures preserve a fixed step through isolated transport without uploads', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const original = await context.newPage();
    const form = await createVintedListingFormFixture(
      { route: context.route.bind(context), goto: original.goto.bind(original) },
      { publishing: true },
    );
    const commands = new BrowserSessionCommands(vintedBrowserActions(browser));
    const actions = isolatedBrowserActions({ request: (input) => commands.request(input) });
    const submit = actions.submitListing;
    assert.ok(submit);
    let begins = 0;
    await assert.rejects(
      submit(
        '123',
        'publish',
        {
          ...listingClaimFixture.snapshot,
          content: { ...listingClaimFixture.snapshot.content, sizeId: 999 },
        },
        async () => {
          begins++;
        },
        async () => undefined,
        async () => {
          throw new Error('Private storage response');
        },
        [5],
        { recordSourceDeletion: async () => true },
      ),
      (error: unknown) => error instanceof VintedListingReadError && error.step === 'verify_size',
    );
    assert.equal(begins, 0);
    assert.equal(form.uploads(), 0);
    assert.equal(form.saves(), 0);
    assert.equal(context.pages().length, 1);
    assert.ok(context.pages()[0] === original);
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
