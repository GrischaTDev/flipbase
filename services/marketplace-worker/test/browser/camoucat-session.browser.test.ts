import assert from 'node:assert/strict';
import { access, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { directUploadFixture } from '../fixtures/vinted-direct-upload.ts';

test(
  'Camoucat bestätigt vier Fotos mit genau einem Speicherklick und einem Einzelabruf',
  { skip: process.env.REQUIRE_CAMOUCAT_TESTS !== '1', timeout: 120_000 },
  async () => {
    await access('/opt/camoucat/camoucat');
    await assert.rejects(access('/usr/bin/google-chrome-stable'), { code: 'ENOENT' });
    await writeFile(
      '/tmp/startup.json',
      JSON.stringify({ headless: false, locale: 'de-DE', viewport: { width: 1280, height: 900 } }),
      { flag: 'wx', mode: 0o600 },
    );
    const { sessionReady } = await import('../../runtime/chromium-session.ts');
    const session = await sessionReady;
    assert.ok(session);
    try {
      const page = await session.context.newPage();
      const uploadedPhotoFolders = ['a', 'b', 'c', 'd'].map((letter) => letter.repeat(33));
      const form = await createVintedListingFormFixture(page, {
        publishing: true,
        localPreview: true,
        directUpload: true,
        noSaveNavigation: true,
        uploadedPhotoFolders,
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
      const { images, item } = directUploadFixture(uploadedPhotoFolders, jpeg);
      let reads = 0;
      await page.route('**/api/v2/item_upload/items/456', (route) => {
        assert.equal(route.request().method(), 'GET');
        reads++;
        return route.fulfill({ json: { item } });
      });
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, images },
        async () => undefined,
        async () => undefined,
        async (id) => ({ id, fileName: 'jacke.jpg', mimeType: 'image/jpeg', bytes: jpeg }),
        [5],
      );
      assert.equal(result.outcome, 'confirmed');
      assert.equal(result.externalId, '456');
      assert.equal(form.uploads(), 4);
      assert.equal(form.saves(), 1);
      assert.equal(reads, 1);
    } finally {
      await session.close();
    }
  },
);
