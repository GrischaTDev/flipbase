import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Request } from 'playwright';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { directUploadFixture } from '../fixtures/vinted-direct-upload.ts';

// Referenz und Prüfung müssen unabhängig vom Canvas des Sitzungsbrowsers sein.
function photoPattern(index: number) {
  const colors = [
    [232, 32, 32],
    [32, 216, 64],
    [32, 64, 232],
    [240, 216, 32],
  ];
  const expected = Buffer.from([...colors.slice(index), ...colors.slice(0, index)].flat());
  // Bei den ersten drei Fotos muss der schwarze Rand durch den Zuschnitt verschwinden.
  const cropped = index < 3;
  const jpeg = execFileSync(
    '/usr/bin/convert',
    [
      '-size',
      '2x2',
      '-depth',
      '8',
      'rgb:-',
      '-sample',
      '480x640!',
      ...(cropped ? ['-background', 'black', '-gravity', 'center', '-extent', '960x1280'] : []),
      '-quality',
      '95',
      'jpeg:-',
    ],
    { input: expected },
  );
  return { jpeg, expected, cropped };
}

async function checkMultipartPhoto(request: Request, index: number, expected: Buffer) {
  const data = request.postDataBuffer();
  assert.ok(data, `Multipart-Inhalt für Foto ${index + 1} fehlt`);
  const form = await new Response(new Uint8Array(data), {
    headers: { 'content-type': request.headers()['content-type']! },
  }).formData();
  const file = form.get('stream');
  assert.ok(file instanceof File);
  assert.equal(file.type, 'image/jpeg');
  // Mittlere Farbe jedes Bildviertels mit Spielraum für die beiden JPEG-Kodierungen.
  const actual = execFileSync(
    '/usr/bin/convert',
    ['jpeg:-', '-scale', '2x2!', '-depth', '8', 'rgb:-'],
    {
      input: Buffer.from(await file.arrayBuffer()),
    },
  );
  assert.equal(actual.length, expected.length);
  assert.ok(
    actual.every((value, i) => Math.abs(value - expected[i]!) <= 16),
    `Foto ${index + 1} hat das falsche Farbmuster: ${actual.toString('hex')} statt ${expected.toString('hex')}`,
  );
}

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
      const patterns = uploadedPhotoFolders.map((_, index) => photoPattern(index));
      const uploads: Request[] = [];
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          request.url() === 'https://api.vinted.de/images/public/api/v2/images'
        )
          uploads.push(request);
      });
      await page.goto('about:blank');
      const fixture = directUploadFixture(uploadedPhotoFolders, patterns[0]!.jpeg);
      const images = fixture.images.map((image, index) => ({
        ...image,
        byteSize: patterns[index]!.jpeg.length,
      }));
      const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: 0 } as const;
      const crops = Object.fromEntries(
        images.filter((_, index) => patterns[index]!.cropped).map((image) => [image.id, crop]),
      );
      let reads = 0;
      await page.route('**/api/v2/item_upload/items/456', (route) => {
        assert.equal(route.request().method(), 'GET');
        reads++;
        return route.fulfill({ json: { item: fixture.item } });
      });
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, images, photoOptions: { resize: null, crops } },
        async () => undefined,
        async () => undefined,
        async (id) => ({
          id,
          fileName: 'jacke.jpg',
          mimeType: 'image/jpeg',
          bytes: patterns[Number(id) - 1]!.jpeg,
        }),
        [5],
      );
      assert.equal(result.outcome, 'confirmed');
      assert.equal(result.externalId, '456');
      assert.equal(form.uploads(), 4);
      assert.equal(form.saves(), 1);
      assert.equal(reads, 1);
      assert.equal(uploads.length, 4);
      for (const [index, request] of uploads.entries()) {
        await checkMultipartPhoto(request, index, patterns[index]!.expected);
      }
    } finally {
      await session.close();
    }
  },
);
