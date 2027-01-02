import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { updateVintedListingContent } from '../../src/vinted-browser-listing-update.ts';
import {
  createVintedListingEditFormFixture,
  editFormPhotoUrls,
} from '../fixtures/vinted-listing-edit-form.ts';
import { listingCurrentContentFixture } from '../fixtures/vinted-listing-current-content.ts';

const { content } = listingCurrentContentFixture();
const [first, second, third] = editFormPhotoUrls;

const cases: readonly {
  readonly name: string;
  readonly base: readonly string[];
  readonly desired: readonly string[];
  readonly replaced: readonly number[];
  readonly expected: readonly string[];
}[] = [
  {
    name: 'zwischen vorhandene Fotos in neuer Reihenfolge',
    base: [first, second, third],
    desired: [third, 'added:neu', first],
    replaced: [],
    expected: [third, 'neu', first],
  },
  {
    name: 'ans Ende',
    base: [first, second],
    desired: [first, second, 'added:neu'],
    replaced: [],
    expected: [first, second, 'neu'],
  },
  {
    name: 'neben einem ersetzten Foto',
    base: [first, second],
    desired: ['added:neu', first, second],
    replaced: [2],
    expected: ['neu', first, 'neu'],
  },
  {
    name: 'neben lauter ersetzten Fotos',
    base: [first, second],
    desired: [first, 'added:neu', second],
    replaced: [0, 2],
    expected: ['neu', 'neu', 'neu'],
  },
  {
    name: 'anstelle aller bisherigen Fotos',
    base: [first, second],
    desired: ['added:eins', 'added:zwei'],
    replaced: [],
    expected: ['neu', 'neu'],
  },
];

for (const { name, base, desired, replaced, expected } of cases) {
  test(`übernimmt ein zusätzliches Foto ${name}`, async () => {
    const browser = await firefox.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      const bytes = Buffer.from(
        await page.evaluate(
          () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]!,
        ),
        'base64',
      );
      const fixture = await createVintedListingEditFormFixture(page, {
        state: { photos: [...base] },
      });
      const files = desired.flatMap((key, index) =>
        key.startsWith('added:') || replaced.includes(index)
          ? [{ index, bytes, fileName: `foto${index}.jpg`, mimeType: 'image/jpeg' as const }]
          : [],
      );
      assert.equal(
        await updateVintedListingContent(
          page,
          '123',
          '98765',
          content,
          content,
          () => Promise.resolve(),
          20_000,
          { base, desired },
          undefined,
          undefined,
          files,
        ),
        'confirmed',
      );
      assert.equal(fixture.saves(), 1);
      const saved = fixture.state().photos;
      assert.deepEqual(
        saved.map((url) => (base.includes(url) ? url : 'neu')),
        expected,
      );
      // Die Fixture nummeriert Uploads; die Dateien müssen in der gewählten Reihenfolge stehen.
      const uploads = saved.filter((url) => !base.includes(url));
      assert.deepEqual(uploads, [...uploads].sort());
    } finally {
      await browser.close();
    }
  });
}
