import { renderVintedListingPhoto } from '../../../../supabase/functions/_shared/vinted-listing-photo-renderer.mts';
import { exportVintedListingPhoto } from '../../src/vinted-browser-photo-export.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import {
  createRandomVintedUploadFileName,
  readVintedPhotoReceipt,
  readVintedUploadGrid,
  vintedUploadGridMatches,
  directPhotosMatchSaved,
  uploadVintedListingPhotos,
} from '../../src/vinted-browser-listing-photos.ts';
import { vintedListingPhotosMatch } from '../../src/vinted-listing-contracts.ts';
import type { MarketplaceListingSnapshot } from '../../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MarketplaceBrowserHttpApi } from '../../src/marketplace-browser-http-api.ts';
import { VintedListingPhotoSource } from '../../src/vinted-listing-photo-source.ts';

const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAADklEQVQIW2NkgAJGGAMAAC0AA7HLAIQAAAAASUVORK5CYII=',
  'base64',
);
const originals: MarketplaceListingSnapshot['images'] = [
  {
    id: '9007199254740993',
    storagePath: 'private/first.png',
    fileName: 'first.png',
    mimeType: 'image/png',
    byteSize: imageBytes.length,
  },
  {
    id: '9007199254740994',
    storagePath: 'private/second.png',
    fileName: 'second.png',
    mimeType: 'image/png',
    byteSize: imageBytes.length,
  },
];
async function fixture(
  page: Page,
  mode:
    | 'normal'
    | 'existing'
    | 'preview'
    | 'reorder'
    | 'responsive'
    | 'receipt'
    | 'direct'
    | 'directGateway'
    | 'directForeign'
    | 'directWrongUser'
    | 'directInvalidId'
    | 'directUnsigned'
    | 'directWrongType'
    | 'directConverted'
    | 'directPreviewVariant'
    | 'directMultipleFiles'
    | 'directDuplicate'
    | 'directSameId'
    | 'converted'
    | 'previewVariant'
    | 'foreign'
    | 'noRequest'
    | 'otherForm'
    | 'pending'
    | 'duplicate'
    | 'rejected'
    | 'network' = 'normal',
  images = originals,
) {
  const calls: string[] = [];
  let accountId = '789';
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v2/users/current')
      return route.fulfill({ json: { user: { id: accountId, login: 'fixture' } } });
    if (url.hostname === 'images1.vinted.net')
      return route.fulfill({ body: imageBytes, contentType: 'image/png' });
    if (url.pathname.endsWith('/images/public/api/v2/images')) {
      calls.push('upload:direct');
      const count = calls.filter((entry) => entry === 'upload:direct').length;
      return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': 'https://www.vinted.de' },
        status: 201,
        json: {
          id:
            mode === 'directInvalidId'
              ? 'unknown'
              : 'a'.repeat(32) + (mode === 'directSameId' ? 1 : count).toString(36),
          user_id: mode === 'directWrongUser' ? 790 : Number(accountId),
          created_at: new Date().toISOString(),
          signature: mode === 'directUnsigned' ? null : 'fixture',
        },
      });
    }
    if (url.pathname === '/api/v2/photos' || url.pathname === '/fixture/other') {
      calls.push('upload:photo');
      if (mode === 'pending') return;
      if (mode === 'network') return route.abort();
      const id = calls.filter((entry) => entry === 'upload:photo').length;
      return route.fulfill({
        status: mode === 'rejected' ? 422 : 201,
        json: {
          photo: { id, url: 'https://images1.vinted.net/tc/asset' + id + '/f800/1788288106.webp' },
        },
      });
    }
    if (url.pathname === '/fixture/photo') {
      calls.push('upload:' + url.searchParams.get('name'));
      return route.fulfill({
        json: { url: 'https://images1.vinted.net/fixture/' + url.searchParams.get('name') },
      });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: `<div id="content"><div id="photos" data-testid="media-upload"><input type="file" name="photos" data-testid="add-photos-input" multiple accept="image/jpeg,image/gif,image/png,image/webp"><div data-testid="media-upload-grid">${mode === 'existing' ? '<div data-testid="image-wrapper-0"><img src="https://images1.vinted.net/fixture/existing.png"></div>' : ''}</div></div></div>
    <script>
      document.querySelector('input').onchange = async event => {
        const file = event.target.files[0], grid = document.querySelector('[data-testid="media-upload-grid"]');
        const index = grid.querySelectorAll('[data-testid^="image-wrapper-"]').length;
        const wrapper = document.createElement('div'); wrapper.dataset.testid = 'image-wrapper-' + index;
        const image = document.createElement('img'); image.alt='Hochgeladenes Foto ' + (index+1); image.src=URL.createObjectURL(file);
        wrapper.append(image); grid.append(wrapper);
        const mode = '${mode}';
        if (mode.startsWith('direct')) {
          const base=mode==='directGateway'?'/web/gateway':mode==='directForeign'?'https://unrelated.test':'https://api.vinted.de';
          const form=new FormData();
          const changed=new File([file,'x'],'new-name.png',{type:file.type});
          form.append('photo_type',mode==='directWrongType'?'user_msg':'item');
          form.append('stream',mode==='directConverted'?changed:file);
          if (mode==='directMultipleFiles') form.append('stream',changed);
          const submit=()=>fetch(base+'/images/public/api/v2/images',{method:'POST',body:form});
          if (mode==='directDuplicate') void submit();
          await submit();
          image.src=URL.createObjectURL(mode==='directPreviewVariant'?changed:file);
          return;
        }
        if (mode === 'noRequest') return;
        if (mode === 'responsive') {
          image.srcset = 'https://images1.vinted.net/tc/asset'+index+'/f800/1788288106.webp 1x';
          return;
        }
        if (!['normal','existing','preview','reorder'].includes(mode)) {
          const form = new FormData();
          const changed = new Blob([file, 'x'], {type:file.type});
          if (mode === 'previewVariant') image.src=URL.createObjectURL(changed);
          form.append('photo[file]',mode === 'converted' ? changed : file,mode === 'converted' ? 'renamed.png' : file.name);
          const path = mode === 'otherForm' ? '/fixture/other' : '/api/v2/photos';
          const submit = () => fetch((mode === 'foreign' ? 'https://unrelated.test' : '')+path,{method:'POST',body:form}).catch(()=>{});
          if (mode === 'duplicate') void submit();
          await submit();
          return;
        }
        const result = await fetch('/fixture/photo?name=' + encodeURIComponent(file.name), {method:'POST',body:file});
        if ('${mode}' !== 'preview') image.src=(await result.json()).url;
        if ('${mode}' === 'reorder' && index > 0) grid.querySelector('img').src='https://images1.vinted.net/fixture/replaced.png';
      };
    </script>`,
    });
  });
  await page.goto('https://www.vinted.de/items/new');
  return {
    calls,
    changeAccount: () => {
      accountId = '790';
    },
    loadPhoto: async (id: string) => {
      calls.push('load:' + id);
      const image = images.find((image) => image.id === id)!;
      return {
        id,
        fileName: image.fileName,
        mimeType: image.mimeType,
        bytes: new Uint8Array(imageBytes),
      };
    },
    authorize: async () => {
      calls.push('authorize');
    },
    beforeWrite: async () => {
      calls.push('begin');
    },
  };
}

test('stoppt vor dem ersten Upload, wenn Firefox beim JPEG-Export Platzhalter liefert', async () => {
  const browser = await firefox.launch({
    headless: true,
    firefoxUserPrefs: {
      'privacy.baselineFingerprintingProtection.overrides':
        '+CanvasImageExtractionPrompt,+CanvasExtractionBeforeUserInputIsBlocked,+CanvasExtractionFromThirdPartiesIsBlocked',
    },
  });
  try {
    const page = await browser.newPage();
    const f = await fixture(page);
    await assert.rejects(
      uploadVintedListingPhotos(page, '789', originals, f.loadPhoto, f.beforeWrite, f.authorize),
      { step: 'photo_prepare' },
    );
    assert.ok(!f.calls.some((call) => call === 'begin' || call.startsWith('upload:')));
  } finally {
    await browser.close();
  }
});

test('uses native photo input once per original and preserves the visible order after Begin', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage(),
      f = await fixture(page);
    const result = await uploadVintedListingPhotos(
      page,
      '789',
      originals,
      f.loadPhoto,
      f.beforeWrite,
      f.authorize,
    );
    assert.deepEqual(
      result.map((photo) => photo.sourceImageId),
      originals.map((image) => image.id),
    );
    const uploaded = f.calls.filter((call) => call.startsWith('upload:'));
    assert.equal(uploaded.length, 2);
    assert.equal(new Set(uploaded).size, 2);
    for (const call of uploaded) {
      assert.match(call, /^upload:\d{16}\.png$/);
      assert.notEqual(call, 'upload:first.png');
      assert.notEqual(call, 'upload:second.png');
    }
    assert.equal(f.calls.filter((call) => call === 'begin').length, 1);
    assert.ok(f.calls.indexOf('begin') < f.calls.indexOf(uploaded[0]!));
    assert.ok(f.calls.indexOf('load:' + originals[0]!.id) < f.calls.indexOf('begin'));
    assert.ok(result.every((photo) => photo.previewUrl.startsWith('https://images1.vinted.net/')));
  } finally {
    await browser.close();
  }
});

test('accepts Vinted conversions and rechecks both confirmed photos in order before submit', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const mode of ['receipt', 'responsive', 'converted', 'previewVariant'] as const) {
      const page = await browser.newPage(),
        f = await fixture(page, mode);
      const uploaded = await uploadVintedListingPhotos(
        page,
        '789',
        originals,
        f.loadPhoto,
        f.beforeWrite,
        f.authorize,
        { uploadTimeoutMs: 1500 },
      );
      const ids = originals.map((item) => item.id);
      assert.equal(
        vintedListingPhotosMatch(uploaded, await readVintedUploadGrid(page, uploaded), ids),
        true,
      );
      assert.equal(
        f.calls.filter((call) => call.startsWith('upload:')).length,
        mode === 'responsive' ? 0 : 2,
      );
      await page.evaluate(() => {
        const images = document.querySelectorAll('img');
        images[0]!.srcset = images[1]!.srcset;
        images[0]!.src = images[1]!.src;
      });
      assert.equal(
        vintedListingPhotosMatch(uploaded, await readVintedUploadGrid(page, uploaded), ids),
        false,
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test('HTTP 200 bestätigt beide Fotos bei einem nativen Multipart-Upload in Firefox', async () => {
  const browser = await firefox.launch();
  const files: number[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') {
      response.setHeader('content-type', 'text/html');
      response.end('<input type="file">');
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const form = await new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: { 'content-type': request.headers['content-type']! },
    }).formData();
    files.push((form.get('stream') as File).size);
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({ user_id: 789, signature: 'fixture', id: 'a'.repeat(32) + files.length }),
    );
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const page = await browser.newPage();
    // Kein page.route(), damit Firefox selbst den Multipart-Upload sendet.
    await page.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port);
    for (const [index, original] of originals.entries()) {
      await page
        .locator('input')
        .setInputFiles({ name: original.fileName, mimeType: 'image/png', buffer: imageBytes });
      const requestPromise = page.waitForRequest((request) => request.method() === 'POST');
      await page.evaluate(async () => {
        const form = new FormData();
        form.append('photo_type', 'item');
        form.append('stream', document.querySelector('input')!.files![0]!);
        await (await fetch('/images/public/api/v2/images', { method: 'POST', body: form })).json();
      });
      const request = await requestPromise;
      const response = await request.response();
      assert.equal(response?.status(), 200);
      assert.equal(files[index], imageBytes.length);
      assert.deepEqual(await readVintedPhotoReceipt(request, response, '789', true), {
        directImageId: 'a'.repeat(32) + (index + 1),
      });
      assert.equal(
        await readVintedPhotoReceipt(request, response, '790', true),
        'photo_upload_unverified',
      );
    }
    assert.equal(files.length, 2);
  } finally {
    await browser.close();
    server.close();
  }
});

test('direct item uploads keep their local preview and unique image IDs in order', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const mode of [
      'direct',
      'directGateway',
      'directConverted',
      'directPreviewVariant',
    ] as const) {
      const page = await browser.newPage();
      const f = await fixture(page, mode);
      const uploaded = await uploadVintedListingPhotos(
        page,
        '789',
        originals,
        f.loadPhoto,
        f.beforeWrite,
        f.authorize,
        { uploadTimeoutMs: 1200 },
      );
      assert.deepEqual(
        uploaded.map((photo) => photo.directImageId),
        ['a'.repeat(32) + '1', 'a'.repeat(32) + '2'],
      );
      assert.equal(f.calls.filter((call) => call === 'upload:direct').length, 2);
      assert.equal(f.calls.filter((call) => call === 'begin').length, 1);
      const ids = originals.map((image) => image.id);
      const state = await readVintedUploadGrid(page, uploaded);
      assert.equal(vintedUploadGridMatches(uploaded, state, ids), true);
      assert.equal(
        vintedUploadGridMatches(uploaded, { ...state, items: state.items.slice(1) }, ids),
        false,
      );
      assert.equal(vintedUploadGridMatches(uploaded, state, ids.slice().reverse()), false);
      const saved = uploaded.map((photo) => [
        'https://images1.vinted.net/tc/' + photo.directImageId + '/f800/1788288106.webp',
      ]);
      assert.equal(directPhotosMatchSaved(uploaded, ids, saved), true);
      assert.equal(directPhotosMatchSaved(uploaded, ids, saved.slice(0, 1)), false);
      assert.equal(directPhotosMatchSaved(uploaded, ids, saved.slice().reverse()), false);
      assert.equal(directPhotosMatchSaved(uploaded, ids, [saved.flat(), saved[1]!]), false);
      await page.evaluate(() => {
        const images = document.querySelectorAll('img');
        images[0]!.src = images[1]!.src;
      });
      assert.equal(
        vintedUploadGridMatches(uploaded, await readVintedUploadGrid(page, uploaded), ids),
        false,
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test('direct uploads wait for a usable photo input before each of 1, 2, 5, 10 and 20 selections', async () => {
  const browser = await firefox.launch();
  try {
    for (const count of [1, 2, 5, 10, 20]) {
      const page = await browser.newPage();
      // Fünf echte JPEGs mit unterscheidbaren Breiten prüfen die Reihenfolge der sichtbaren Fotos.
      const jpegs =
        count === 5
          ? (
              await page.evaluate(() =>
                Array.from({ length: 5 }, (_, index) => {
                  const canvas = document.createElement('canvas');
                  canvas.width = 100 + index;
                  canvas.height = 120;
                  return canvas.toDataURL('image/jpeg').split(',')[1]!;
                }),
              )
            ).map((data) => Buffer.from(data, 'base64'))
          : [];
      const images: MarketplaceListingSnapshot['images'] = Array.from(
        { length: count },
        (_, index) => ({
          ...originals[0]!,
          id: String(index + 1),
          fileName: 'photo-' + (index + 1) + (jpegs.length ? '.jpg' : '.png'),
          mimeType: jpegs.length ? 'image/jpeg' : 'image/png',
          byteSize: (jpegs[index] ?? imageBytes).length,
        }),
      );
      const f = await fixture(page, 'direct', images);
      const loadPhoto = async (id: string) => {
        if (count === 5 && (id === '2' || id === '4')) {
          await page.evaluate((position) => {
            const input = document.querySelector('input')!;
            const photos = document.getElementById('photos')!;
            if (position === '2') input.disabled = true;
            else photos.setAttribute('aria-busy', 'true');
            photos.addEventListener(
              'change',
              (event) => {
                if (!input.disabled && !photos.hasAttribute('aria-busy')) return;
                photos.dataset.missed = 'yes';
                event.stopImmediatePropagation();
              },
              { capture: true, once: true },
            );
            setTimeout(() => {
              input.disabled = false;
              photos.removeAttribute('aria-busy');
            }, 350);
          }, id);
        }
        const image = await f.loadPhoto(id);
        return { ...image, bytes: new Uint8Array(jpegs[Number(id) - 1] ?? image.bytes) };
      };
      const result = await uploadVintedListingPhotos(
        page,
        '789',
        images,
        loadPhoto,
        f.beforeWrite,
        f.authorize,
        { uploadTimeoutMs: 1500 },
      );
      const ids = images.map((image) => image.id);
      assert.equal(await page.locator('#photos').getAttribute('data-missed'), null);
      if (jpegs.length) {
        assert.deepEqual(
          await page
            .locator('#photos img')
            .evaluateAll((nodes) => nodes.map((node) => (node as HTMLImageElement).naturalWidth)),
          [100, 101, 102, 103, 104],
        );
      }
      assert.equal(f.calls.filter((call) => call === 'upload:direct').length, count);
      assert.equal(f.calls.filter((call) => call === 'begin').length, 1);
      assert.ok(vintedUploadGridMatches(result, await readVintedUploadGrid(page, result), ids));
      const saved = images.map((_, index) => [
        'https://images1.vinted.net/tc/' +
          'a'.repeat(32) +
          (index + 1).toString(36) +
          '/f800/1788288106.webp',
      ]);
      assert.ok(directPhotosMatchSaved(result, ids, saved));
      if (count > 1) assert.equal(directPhotosMatchSaved(result, ids, saved.reverse()), false);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('missing second tile distinguishes an ignored selection, a hint and a receipt without retrying', async () => {
  const browser = await firefox.launch();
  try {
    for (const [mode, step] of [
      ['blocked', 'photo_input_not_ready'],
      ['hint', 'photo_form_error'],
      ['shortHint', 'photo_form_error'],
      ['ignored', 'photo_preview_timeout_empty'],
      ['pending', 'photo_upload_pending'],
      ['otherForm', 'photo_upload_other_form'],
      ['receipt', 'photo_receipt_without_tile'],
    ] as const) {
      const page = await browser.newPage();
      const f = await fixture(page, 'direct');
      if (mode === 'pending') await page.route('**/api/v2/photos', () => undefined);
      await page.evaluate((scenario) => {
        const photos = document.getElementById('photos')!;
        const grid = photos.querySelector('[data-testid="media-upload-grid"]')!;
        const input = document.querySelector('input')!;
        let selections = 0;
        photos.addEventListener(
          'change',
          (event) => {
            photos.dataset.attempts = String(++selections);
            if (selections === 1) {
              if (scenario === 'blocked') input.disabled = true;
              return;
            }
            if (scenario === 'receipt') return;
            event.stopImmediatePropagation();
            if (scenario === 'pending' || scenario === 'otherForm') {
              const form = new FormData();
              form.append('photo[file]', input.files![0]!);
              void fetch(scenario === 'pending' ? '/api/v2/photos' : '/fixture/other', {
                method: 'POST',
                body: form,
              });
              return;
            }
            const alert = document.createElement('span');
            alert.role = 'alert';
            alert.textContent = 'private label';
            alert.hidden = scenario !== 'hint' && scenario !== 'shortHint';
            photos.append(alert);
            if (scenario === 'shortHint') setTimeout(() => alert.remove(), 220);
          },
          true,
        );
        photos.addEventListener('change', () => {
          if (scenario === 'receipt' && selections === 2) grid.lastElementChild?.remove();
        });
      }, mode);
      await assert.rejects(
        uploadVintedListingPhotos(page, '789', originals, f.loadPhoto, f.beforeWrite, f.authorize, {
          uploadTimeoutMs: 500,
        }),
        { step, httpStatus: mode === 'receipt' || mode === 'otherForm' ? 201 : undefined },
        mode,
      );
      assert.equal(
        await page.locator('#photos').getAttribute('data-attempts'),
        mode === 'blocked' ? '1' : '2',
      );
      assert.equal(
        f.calls.filter((call) => call === 'upload:direct').length,
        mode === 'receipt' ? 2 : 1,
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('Firefox bestätigt nach der Uploadantwort nur die endgültige zweite Vorschau', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const f = await fixture(page, 'direct');
    let replaced = false;
    const authorize = async () => {
      await f.authorize();
      if (replaced || f.calls.filter((call) => call === 'upload:direct').length !== 2) return;
      replaced = true;
      await page.evaluate(async () => {
        const second = document.querySelectorAll('img')[1]!;
        second.src = URL.createObjectURL(document.querySelector('input')!.files![0]!);
        await second.decode();
      });
    };
    const photos = await uploadVintedListingPhotos(
      page,
      '789',
      originals,
      f.loadPhoto,
      f.beforeWrite,
      authorize,
      { uploadTimeoutMs: 1500 },
    );
    assert.ok(replaced);
    assert.equal(f.calls.filter((call) => call === 'upload:direct').length, 2);
    assert.ok(
      vintedUploadGridMatches(
        photos,
        await readVintedUploadGrid(page, photos),
        originals.map((image) => image.id),
      ),
    );
  } finally {
    await browser.close();
  }
});

test('a repeated direct image ID does not confirm the next photo', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage(),
      f = await fixture(page, 'directSameId');
    await assert.rejects(
      uploadVintedListingPhotos(page, '789', originals, f.loadPhoto, f.beforeWrite, f.authorize, {
        uploadTimeoutMs: 1200,
      }),
      { step: 'photo_preview_confirm' },
    );
  } finally {
    await browser.close();
  }
});
test('rejects mismatched, ambiguous or missing photo receipts without uploading a second photo', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const [mode, step, httpStatus] of [
      ['directWrongUser', 'photo_upload_unverified', 201],
      ['directInvalidId', 'photo_upload_unverified', 201],
      ['directUnsigned', 'photo_upload_unverified', 201],
      ['directWrongType', 'photo_upload_unverified', 201],
      ['directMultipleFiles', 'photo_upload_unverified', 201],
      ['directDuplicate', 'photo_upload_unverified'],
      ['directForeign', 'photo_upload_unseen'],
      ['duplicate', 'photo_upload_unverified'],
      ['foreign', 'photo_upload_unseen'],
      ['noRequest', 'photo_upload_unseen'],
      ['pending', 'photo_upload_pending'],
      ['otherForm', 'photo_upload_other_form', 201],
      ['rejected', 'photo_upload_rejected', 422],
      ['network', 'photo_upload_network'],
    ] as const) {
      const page = await browser.newPage(),
        f = await fixture(page, mode);
      await assert.rejects(
        uploadVintedListingPhotos(page, '789', originals, f.loadPhoto, f.beforeWrite, f.authorize, {
          uploadTimeoutMs: 500,
        }),
        { step, httpStatus },
        mode,
      );
      assert.equal(f.calls.filter((call) => call.startsWith('load:')).length, 1);
      if (mode === 'noRequest' || mode === 'pending' || mode === 'otherForm')
        assert.equal(
          f.calls.filter((call) => call === 'upload:photo').length,
          mode === 'noRequest' ? 0 : 1,
        );
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test('generates fresh cryptic numeric upload filenames matching mime type', () => {
  const used = new Set<string>();
  const jpgName = createRandomVintedUploadFileName('image/jpeg', used);
  used.add(jpgName);
  const pngName = createRandomVintedUploadFileName('image/png', used);
  used.add(pngName);
  const webpName = createRandomVintedUploadFileName('image/webp', used);
  used.add(webpName);
  const secondJpgName = createRandomVintedUploadFileName('image/jpeg', used);
  assert.match(jpgName, /^\d{16}\.jpg$/);
  assert.match(pngName, /^\d{16}\.png$/);
  assert.match(webpName, /^\d{16}\.webp$/);
  assert.match(secondJpgName, /^\d{16}\.jpg$/);
  assert.notEqual(jpgName, secondJpgName);
});
test('rejects existing photos, foreign accounts and absent Begin acknowledgment before upload', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const scenario of [
      { mode: 'existing', account: '789', lostBegin: false },
      { mode: 'normal', account: '790', lostBegin: false },
      { mode: 'normal', account: '789', lostBegin: true },
    ] as const) {
      const page = await browser.newPage(),
        f = await fixture(page, scenario.mode);
      await assert.rejects(
        uploadVintedListingPhotos(
          page,
          scenario.account,
          originals,
          f.loadPhoto,
          scenario.lostBegin
            ? async () => {
                throw new Error('Begin missing');
              }
            : f.beforeWrite,
          f.authorize,
        ),
      );
      assert.equal(f.calls.filter((call) => call.startsWith('upload:')).length, 0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test('a blob preview never confirms upload, and changed earlier photos never confirm the order', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const mode of ['preview', 'reorder'] as const) {
      const page = await browser.newPage(),
        f = await fixture(page, mode);
      await assert.rejects(
        uploadVintedListingPhotos(page, '789', originals, f.loadPhoto, f.beforeWrite, f.authorize, {
          uploadTimeoutMs: 500,
        }),
      );
      assert.equal(f.calls.filter((call) => call === 'begin').length, 1);
      assert.equal(
        f.calls.filter((call) => call.startsWith('upload:')).length,
        mode === 'preview' ? 1 : 2,
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test('permission or account changes after loading the first original block upload', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const revoked of [false, true]) {
      const page = await browser.newPage(),
        f = await fixture(page);
      let blocked = false;
      await assert.rejects(
        uploadVintedListingPhotos(
          page,
          '789',
          originals,
          async (id) => {
            const photo = await f.loadPhoto(id);
            if (revoked) blocked = true;
            else f.changeAccount();
            return photo;
          },
          f.beforeWrite,
          async () => {
            if (blocked) throw new Error('revoked');
            await f.authorize();
          },
        ),
      );
      assert.ok(!f.calls.includes('begin'));
      assert.ok(!f.calls.some((call) => call.startsWith('upload:')));
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test('photos appearing while loading the private original are rejected before Begin', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage(),
      f = await fixture(page);
    await assert.rejects(
      uploadVintedListingPhotos(
        page,
        '789',
        originals,
        async (id) => {
          const photo = await f.loadPhoto(id);
          await page.evaluate(() => {
            const wrapper = document.createElement('div');
            wrapper.dataset.testid = 'image-wrapper-0';
            const image = document.createElement('img');
            image.src = 'https://images1.vinted.net/fixture/existing.png';
            wrapper.append(image);
            document.querySelector('[data-testid="media-upload-grid"]')!.append(wrapper);
          });
          return photo;
        },
        f.beforeWrite,
        f.authorize,
      ),
    );
    assert.ok(!f.calls.includes('begin'));
    assert.ok(!f.calls.some((call) => call.startsWith('upload:')));
  } finally {
    await browser.close();
  }
});

test('export uses an immutable original, strips metadata and applies edits only to the native upload file', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const raw = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#337799';
        ctx.fillRect(0, 0, 640, 480);
        return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
      }),
      'base64',
    );
    const metadata = Buffer.from('Exif\0\0Flipbase-original-camera', 'utf8');
    const segment = Buffer.alloc(metadata.length + 4);
    segment[0] = 255;
    segment[1] = 225;
    segment.writeUInt16BE(metadata.length + 2, 2);
    metadata.copy(segment, 4);
    const original = Buffer.concat([raw.subarray(0, 2), segment, raw.subarray(2)]);
    const pristine = Buffer.from(original);
    const photo = {
      id: originals[0]!.id,
      fileName: 'camera-original.jpg',
      mimeType: 'image/jpeg' as const,
      bytes: new Uint8Array(original),
    };
    const options = {
      resize: 1200,
      crops: { [photo.id]: { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 as const } },
    };
    const first = await exportVintedListingPhoto(page, photo, options),
      second = await exportVintedListingPhoto(page, photo, options);
    assert.equal(Buffer.from(first.bytes).includes(Buffer.from('Exif')), false);
    assert.deepEqual(
      first.bytes,
      second.bytes,
      'A repeated relist starts from the original, never from its previous output',
    );
    assert.deepEqual(Buffer.from(photo.bytes), pristine);
    const f = await fixture(page);
    await uploadVintedListingPhotos(
      page,
      '789',
      [
        {
          ...originals[0]!,
          fileName: photo.fileName,
          mimeType: photo.mimeType,
          byteSize: photo.bytes.length,
        },
      ],
      async () => photo,
      f.beforeWrite,
      f.authorize,
      { photoOptions: options },
    );
    const output = await page
      .locator('input[name="photos"]')
      .evaluate(async (input: HTMLInputElement) => {
        const file = input.files![0]!;
        const image = await createImageBitmap(file);
        const result = {
          width: image.width,
          height: image.height,
          mimeType: file.type,
          name: file.name,
        };
        image.close();
        return result;
      });
    assert.equal(output.width, 800);
    assert.equal(output.height, 1200);
    assert.equal(output.mimeType, 'image/jpeg');
    assert.match(output.name, /^\d{16}\.jpg$/);
    assert.notEqual(output.name, 'camera-original.jpg');
    assert.deepEqual(Buffer.from(photo.bytes), pristine);
  } finally {
    await browser.close();
  }
});

test('uploads the approved replacement in full without applying prior crop or color settings', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const f = await fixture(page);
    const original = originals[0]!;
    const replacement = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 160;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#1166cc';
      context.fillRect(0, 0, 300, 160);
      context.fillStyle = '#bb2211';
      context.fillRect(60, 40, 180, 80);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    const photoOptions = {
      resize: 1200,
      filter: 'darker' as const,
      crops: { [original.id]: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 as const } },
      backgroundReplacements: { [original.id]: '66666666-6666-4666-8666-666666666666' },
    };
    const upload = (loadPhoto: typeof f.loadPhoto) =>
      uploadVintedListingPhotos(page, '789', [original], loadPhoto, f.beforeWrite, f.authorize, {
        photoOptions,
      });
    await assert.rejects(upload(f.loadPhoto));
    assert.equal(f.calls.includes('begin'), false);
    await upload(async (id) => ({
      ...(await f.loadPhoto(id)),
      backgroundReplacementBytes: Buffer.from(replacement, 'base64'),
    }));
    const result = await page
      .locator('input[name="photos"]')
      .evaluate(async (input: HTMLInputElement) => {
        const bitmap = await createImageBitmap(input.files![0]!);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return {
          width: canvas.width,
          height: canvas.height,
          corner: [...context.getImageData(5, 5, 1, 1).data],
          article: [...context.getImageData(150, 80, 1, 1).data],
        };
      });
    assert.equal(result.width, 300);
    assert.equal(result.height, 160);
    assert.ok(result.corner[2]! > 190);
    assert.ok(result.article[0]! > 170);
  } finally {
    await browser.close();
  }
});

test('preview and upload share filters and frame sizes without changing the original or its aspect', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const base64 = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 120;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#646464';
      ctx.fillRect(0, 0, 240, 120);
      for (let x = 100; x < 140; x++) {
        ctx.fillStyle = x % 2 ? '#ffffff' : '#000000';
        ctx.fillRect(x, 0, 1, 30);
      }
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    const original = Buffer.from(base64, 'base64');
    const photo = {
      id: '1',
      fileName: 'original.png',
      mimeType: 'image/png' as const,
      bytes: new Uint8Array(original),
    };
    async function pixels(encoded: string) {
      return page.evaluate(async (encoded) => {
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const sample = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[0]!;
        let margin = 0;
        while (margin < canvas.height / 2 && sample(20, margin) > 245) margin++;
        return {
          width: canvas.width,
          height: canvas.height,
          center: sample(120, 60),
          contrast: Math.abs(sample(120, 15) - sample(121, 15)),
          corner: sample(0, 0),
          margin,
        };
      }, encoded);
    }
    const unchanged = await exportVintedListingPhoto(page, photo, { resize: null, crops: {} });
    const baseline = await pixels(Buffer.from(unchanged.bytes).toString('base64'));
    for (const filter of ['lighter', 'darker', 'soft'] as const) {
      const options = { resize: null, crops: {}, filter };
      const upload = await exportVintedListingPhoto(page, photo, options);
      const preview = await page.evaluate(renderVintedListingPhoto, {
        base64,
        mimeType: photo.mimeType,
        resize: null,
        crop: null,
        filter,
      });
      assert.deepEqual(
        upload.bytes,
        new Uint8Array(Buffer.from(preview, 'base64')),
        'Vorschau entspricht dem tatsächlichen Upload',
      );
      const output = await pixels(preview);
      assert.deepEqual([output.width, output.height], [240, 120]);
      if (filter === 'lighter') assert.ok(output.center > baseline.center + 4);
      if (filter === 'darker') assert.ok(output.center < baseline.center - 4);
      if (filter === 'soft')
        assert.ok(output.contrast < baseline.contrast / 2, JSON.stringify({ baseline, output }));
    }
    let previousMargin = 0;
    for (const border of ['small', 'medium', 'large'] as const) {
      const output = await exportVintedListingPhoto(page, photo, {
        resize: 1200,
        crops: {},
        filter: 'darker',
        border,
      });
      const data = await pixels(Buffer.from(output.bytes).toString('base64'));
      assert.deepEqual([data.width, data.height], [1200, 600]);
      assert.ok(data.corner > 245);
      // Der mittige obere Rand wächst mit jeder Stufe; das gesamte Foto bleibt sichtbar.
      const margin = await page.evaluate(async (encoded) => {
        const image = new Image();
        image.src = 'data:image/jpeg;base64,' + encoded;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        let y = 0;
        while (y < canvas.height / 2 && ctx.getImageData(canvas.width / 2, y, 1, 1).data[0]! > 245)
          y++;
        return y;
      }, Buffer.from(output.bytes).toString('base64'));
      assert.ok(margin > previousMargin);
      previousMargin = margin;
      const repeated = await exportVintedListingPhoto(page, photo, {
        resize: 1200,
        crops: {},
        filter: 'darker',
        border,
      });
      assert.deepEqual(output.bytes, repeated.bytes);
    }
    const detailedBase64 = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 120;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#506478';
      ctx.fillRect(0, 0, 100, 120);
      ctx.fillStyle = '#966450';
      ctx.fillRect(100, 0, 100, 120);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    const detailedPhoto = {
      id: '2',
      fileName: 'split.png',
      mimeType: 'image/png' as const,
      bytes: new Uint8Array(Buffer.from(detailedBase64, 'base64')),
    };
    const sampleDetailed = async (encoded: string) =>
      page.evaluate(async (encoded) => {
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const rgb = (x: number, y: number) =>
          Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
        return {
          left: rgb(30, 60),
          right: rgb(170, 60),
          frameCorner: rgb(0, 0),
          topLeftCorner: rgb(2, 2),
          bottomRightCorner: rgb(canvas.width - 3, canvas.height - 3),
        };
      }, encoded);
    const neutralDetailed = await sampleDetailed(
      Buffer.from(
        (await exportVintedListingPhoto(page, detailedPhoto, { resize: null, crops: {} })).bytes,
      ).toString('base64'),
    );
    const flippedAndWarm = await exportVintedListingPhoto(page, detailedPhoto, {
      resize: null,
      crops: {},
      border: 'large',
      adjustments: {
        exposure: 0,
        contrast: 0,
        warmth: 40,
        saturation: 0,
        sharpness: 20,
        denoise: 10,
        straighten: 0,
        flipX: false,
      },
      photoAdjustments: {
        '2': {
          exposure: 0,
          contrast: 0,
          warmth: 40,
          saturation: 0,
          sharpness: 20,
          denoise: 10,
          straighten: 3.5,
          flipX: true,
        },
      },
    });
    const editedDetailed = await sampleDetailed(
      Buffer.from(flippedAndWarm.bytes).toString('base64'),
    );
    // Der weiße Rahmen bleibt trotz Farbtemperatur rein weiß.
    assert.ok(editedDetailed.frameCorner.every((channel) => channel > 245));
    // Horizontal spiegeln kehrt die wärmere rechte Seite nach links um, und Wärme hebt Rot gegenüber Blau an.
    assert.ok(editedDetailed.left[0]! > neutralDetailed.right[0]! + 10);
    assert.ok(editedDetailed.left[2]! < neutralDetailed.right[2]! - 5);
    // Feinrotation ohne Rahmen erzeugt durch Auto-Zoom keine weißen Ecken an den Bildrändern.
    const straightened = await exportVintedListingPhoto(page, detailedPhoto, {
      resize: null,
      crops: {},
      adjustments: {
        exposure: 0,
        contrast: 0,
        warmth: 0,
        saturation: 0,
        sharpness: 0,
        denoise: 0,
        straighten: 4,
        flipX: false,
      },
    });
    const straightenedSample = await sampleDetailed(
      Buffer.from(straightened.bytes).toString('base64'),
    );
    assert.ok(straightenedSample.topLeftCorner[0]! < 200);
    assert.ok(straightenedSample.bottomRightCorner[0]! < 200);
    // Untergrundberuhigung mit BiRefNet-Maske entsättigt den Teppich außerhalb der Maske und erhält Originalpixel im Motiv.
    const subjectAndCarpet = await page.evaluate(() => {
      const makeCanvas = (draw: (ctx: CanvasRenderingContext2D) => void) => {
        const c = document.createElement('canvas');
        c.width = 200;
        c.height = 120;
        draw(c.getContext('2d')!);
        return c.toDataURL('image/png').split(',')[1]!;
      };
      const photoB64 = makeCanvas((ctx) => {
        // Links: unruhiger grell-grüner Teppich (Hintergrund); Rechts: roter Artikel (Vordergrund)
        ctx.fillStyle = '#00dc30';
        ctx.fillRect(0, 0, 100, 120);
        ctx.fillStyle = '#d82020';
        ctx.fillRect(100, 0, 100, 120);
      });
      const maskB64 = makeCanvas((ctx) => {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 100, 120);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(100, 0, 100, 120);
      });
      return { photoB64, maskB64 };
    });
    const calmedExport = await exportVintedListingPhoto(
      page,
      {
        id: '3',
        fileName: 'carpet.png',
        mimeType: 'image/png',
        bytes: Buffer.from(subjectAndCarpet.photoB64, 'base64'),
        maskBytes: Buffer.from(subjectAndCarpet.maskB64, 'base64'),
        maskMimeType: 'image/png',
      },
      {
        resize: null,
        crops: {},
        backgroundCalm: {
          '3': { maskId: '77777777-7777-4777-8777-777777777777', strength: 90 },
        },
      },
    );
    const calmedSample = await sampleDetailed(Buffer.from(calmedExport.bytes).toString('base64'));
    // Links (Teppich): stark entsättigt — Grünkanal nähert sich stark Rot/Blau an
    assert.ok(calmedSample.left[1]! - calmedSample.left[0]! < 35);
    // Rechts (rotes Produkt innerhalb der Maske): kräftiges Rot bleibt pixelgenau erhalten
    assert.ok(calmedSample.right[0]! > 195 && calmedSample.right[1]! < 55);
    assert.deepEqual(Buffer.from(photo.bytes), original);
  } finally {
    await browser.close();
  }
});

test('reads and edits a CDN photo without CORS through the authenticated same-origin endpoint', async () => {
  const browser = await firefox.launch({ headless: true });
  const servers: Server[] = [];
  const listen = async (server: Server) => {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  };
  try {
    const page = await browser.newPage();
    const original = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 80;
        canvas.height = 120;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#719fef';
        ctx.fillRect(0, 0, 80, 120);
        return canvas.toDataURL('image/jpeg').split(',')[1]!;
      }),
      'base64',
    );
    // Der Bildserver erlaubt bewusst weder Fetch-CORS noch Canvas-Zugriff.
    const imageOrigin = await listen(
      createServer((_request, response) => {
        response.writeHead(200, { 'Content-Type': 'image/jpeg' });
        response.end(original);
      }),
    );
    const scope = {
      workspaceId: '25600000-0000-4000-8000-000000000011',
      connectionId: '25600000-0000-4000-8000-000000000021',
      entryId: '25600000-0000-4000-8000-000000000041',
    };
    const photoUrl = 'https://images1.vinted.net/camera-original.jpg';
    let providerDownloads = 0;
    let browserActions = 0;
    const photos = new VintedListingPhotoSource({
      url: 'https://database.example',
      publishableKey: 'public-key',
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.href === photoUrl) {
          providerDownloads++;
          assert.equal(new Headers(init?.headers).get('authorization'), null);
          // Nur die Anbieter-Transportadresse wird zur echten lokalen HTTP-Fixture umgebogen.
          return fetch(imageOrigin + '/original.jpg', init);
        }
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-token');
        assert.equal(url.searchParams.get('workspace_id'), 'eq.' + scope.workspaceId);
        if (url.pathname.endsWith('/marketplace_connections'))
          return Response.json([
            { external_account_id: '789', status: 'connected', execution_mode: 'cloud' },
          ]);
        assert.equal(url.searchParams.get('connection_id'), 'eq.' + scope.connectionId);
        assert.equal(url.searchParams.get('id'), 'eq.' + scope.entryId);
        return Response.json([
          {
            external_id: '12345',
            ...(url.searchParams.get('select')?.includes('body')
              ? { body: { imageUrls: [photoUrl] } }
              : {}),
          },
        ]);
      },
    });
    const api = new MarketplaceBrowserHttpApi({
      broker: {
        open: async () => {
          browserActions++;
          throw new Error('Keine Browsersitzung erlaubt');
        },
        run: async () => {
          browserActions++;
          throw new Error('Keine Browseraktion erlaubt');
        },
        close: async () => {
          browserActions++;
        },
      },
      users: {
        userId: async (token) => {
          if (token !== 'fixture-token') throw new Error('invalid');
          return '25600000-0000-4000-8000-000000000001';
        },
      },
      listingPhotos: photos,
    });
    const appOrigin = await listen(api.createServer());
    await page.goto(appOrigin + '/marketplace-browser/healthz');
    const blocked = await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      let canvasBlocked = false,
        fetchBlocked = false;
      try {
        canvas.toDataURL();
      } catch (error) {
        canvasBlocked = error instanceof DOMException && error.name === 'SecurityError';
      }
      try {
        await fetch(url);
      } catch {
        fetchBlocked = true;
      }
      return { canvasBlocked, fetchBlocked, width: image.naturalWidth };
    }, imageOrigin + '/original.jpg');
    assert.deepEqual(blocked, { canvasBlocked: true, fetchBlocked: true, width: 80 });
    const read = await page.evaluate(
      async (body) => {
        const response = await fetch('/marketplace-browser/listings/photo/read', {
          method: 'POST',
          headers: { Authorization: 'Bearer fixture-token', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const blob = await response.blob();
        const encoded = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve((reader.result as string).split(',')[1]!);
          reader.readAsDataURL(blob);
        });
        return { status: response.status, mimeType: blob.type, encoded };
      },
      { ...scope, photoUrl },
    );
    assert.equal(read.status, 200);
    assert.equal(read.mimeType, 'image/jpeg');
    assert.deepEqual(Buffer.from(read.encoded, 'base64'), original);
    for (const options of [
      { resize: 1200, filter: 'none' },
      { resize: null, filter: 'lighter' },
    ] as const) {
      const output: string = await page.evaluate(renderVintedListingPhoto, {
        base64: read.encoded,
        mimeType: read.mimeType,
        crop: null,
        ...options,
      });
      const dimensions: { width: number; height: number } = await page.evaluate(async (encoded) => {
        const image = new Image();
        image.src = 'data:image/jpeg;base64,' + encoded;
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight };
      }, output);
      assert.deepEqual(
        dimensions,
        options.resize ? { width: 800, height: 1200 } : { width: 80, height: 120 },
      );
    }
    const unauthorized = await fetch(appOrigin + '/marketplace-browser/listings/photo/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...scope, photoUrl }),
    });
    assert.equal(unauthorized.status, 401);
    assert.equal(providerDownloads, 1);
    assert.equal(browserActions, 0);
    assert.deepEqual(Buffer.from(read.encoded, 'base64'), original);
  } finally {
    await browser.close();
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
});
