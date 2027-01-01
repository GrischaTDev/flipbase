import type { Page } from 'playwright';
import { listingClaimFixture } from './marketplace-listing-claim.ts';

/** Eine Adresse, die Flipbase nicht als Neuanlage kennt; die Antwort gilt dann als nicht erkannt. */
export const unrecognizedSaveAddress = '/api/v2/listing_forms/4711/submissions';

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

export const sweaterSnapshot = {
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

export async function sweaterPhotoLoader(page: Page) {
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
