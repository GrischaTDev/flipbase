import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { vintedBrowserActions } from '../../src/vinted-browser-actions.ts';
import { isolatedBrowserActions } from '../../src/isolated-browser-actions.ts';
import { BrowserSessionCommands } from '../../src/browser-session-commands.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';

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
