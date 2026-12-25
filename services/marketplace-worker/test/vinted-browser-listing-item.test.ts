import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import {
  isVintedListingContentUnchanged,
  mapVintedListingPhotoIds,
  parseVintedListingItemRecord,
  readVintedListingItemWithExtras,
} from '../src/vinted-browser-listing-item.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';

const photo = 'https://images1.vinted.net/tc/fixtureA/f800/1.webp';
const item = {
  id: 98765,
  catalog_id: 2738,
  title: 'Meine Schuhe',
  description: 'Erste Zeile\r\nZweite Zeile',
  price: { amount: '20.5', currency_code: 'EUR' },
  brand_id: 254956,
  color1_id: 1,
  color2_id: null,
  package_size_id: 2,
  item_attributes: [
    { code: 'size', ids: [607] },
    { code: 'condition', ids: [2] },
    { code: 'material', ids: [149, 150] },
    { code: 'unknown', ids: ['x'] },
  ],
  photos: [{ id: 7, url: photo + '?s=1', full_size_url: photo, thumbnails: [{ url: photo }] }],
};
const page = (value: unknown, address = 'https://www.vinted.de/items/98765/edit') =>
  ({ url: () => address, evaluate: () => Promise.resolve(value) }) as unknown as Page;

test('reads the saved state of an own listing from the item query', async () => {
  assert.deepEqual((await readVintedListingItemWithExtras(page(item), '98765'))?.item, {
    title: 'Meine Schuhe',
    description: 'Erste Zeile\nZweite Zeile',
    priceCents: 2050,
    categoryId: 2738,
    brandId: 254956,
    sizeId: 607,
    accessoryDepartmentId: null,
    conditionId: 2,
    colorIds: [1],
    materialIds: [149, 150],
    packageSizeId: 2,
    photos: [{ id: 7, urls: [photo + '?s=1', photo, photo] }],
  });
  // Ein ganzzahliger Betrag und fehlende Merkmale sind gültig.
  const plain = (
    await readVintedListingItemWithExtras(
      page({ ...item, price: { amount: 10 }, brand_id: null, item_attributes: [] }),
      '98765',
    )
  )?.item;
  assert.equal(plain?.priceCents, 1000);
  assert.equal(plain?.brandId, null);
  assert.equal(plain?.sizeId, null);
});

test('returns nothing for a foreign listing, another shape, currency or page', async () => {
  for (const value of [
    null,
    { ...item, id: 1 },
    { ...item, price: { amount: '20.5', currency_code: 'PLN' } },
    { ...item, price: { amount: '20,50', currency_code: 'EUR' } },
    { ...item, catalog_id: 0 },
    { ...item, brand_id: 'x' },
    { ...item, photos: [{ id: 7 }, { id: 7 }] },
    { ...item, item_attributes: [{ code: 'size', ids: [1, 2] }] },
    { ...item, item_attributes: [{ code: 'material', ids: ['x'] }] },
    { ...item, item_attributes: null },
  ])
    assert.equal(await readVintedListingItemWithExtras(page(value), '98765'), null);
  assert.equal(
    await readVintedListingItemWithExtras(page(item, 'https://example.org/'), '98765'),
    null,
  );
  assert.equal(await readVintedListingItemWithExtras(page(item), '../98765'), null);
  const failing = {
    url: () => 'https://www.vinted.de/items/98765',
    evaluate: () => Promise.reject(new Error('navigation')),
  } as unknown as Page;
  assert.equal(await readVintedListingItemWithExtras(failing, '98765'), null);
});

test('maps grid photos to their ids only with matching count, order and address', () => {
  const second = 'https://images1.vinted.net/tc/fixtureB/f800/2.webp';
  const galleryPhoto = 'https://images2.vinted.net/t/fixtureA/150x150/1.webp?s=' + 'a'.repeat(40);
  const photos = [
    { id: 7, urls: [photo + '?s=' + 'b'.repeat(40)] },
    { id: 8, urls: ['https://images1.vinted.net/other.webp', second] },
  ];
  assert.deepEqual(
    [...(mapVintedListingPhotoIds([photo, second + '?s=2'], photos) ?? [])],
    [
      [photo, 7],
      [second + '?s=2', 8],
    ],
  );
  assert.equal(mapVintedListingPhotoIds([second, photo], photos), null);
  assert.equal(mapVintedListingPhotoIds([photo], photos), null);
  assert.equal(mapVintedListingPhotoIds([photo, photo], photos), null);
  assert.deepEqual(
    [...(mapVintedListingPhotoIds([galleryPhoto, second], photos) ?? [])],
    [
      [galleryPhoto, 7],
      [second, 8],
    ],
  );
  assert.equal(mapVintedListingPhotoIds([photo, galleryPhoto], photos), null);
  assert.equal(
    mapVintedListingPhotoIds([galleryPhoto.replace('fixtureA', 'fixtureX'), second], photos),
    null,
  );
});

test('maps public JPEG to signed WebP only for the same unambiguous photo folder', () => {
  const firstFolder = 'fixture-first-photo'.padEnd(33, 'a');
  const secondFolder = 'fixture-second-photo'.padEnd(33, 'b');
  const gallery = (folder: string, name: string) =>
    `https://images1.vinted.net/t/${folder}/f800/${name}.jpeg?s=${'b'.repeat(40)}`;
  const grid = (folder: string, name: number) =>
    `https://images1.vinted.net/tc/${folder}/f800/${name}.webp?s=${'a'.repeat(40)}`;
  const gridPhotos = [grid(firstFolder, 1788288106), grid(secondFolder, 1788288107)];
  const photos = [
    { id: 7, urls: [gallery(firstFolder, '00000000')] },
    { id: 8, urls: [gallery(secondFolder, '00000001')] },
  ];
  assert.equal(mapVintedListingPhotoIds(gridPhotos, photos), null);
  assert.deepEqual(
    [...(mapVintedListingPhotoIds(gridPhotos, photos, gridPhotos) ?? [])],
    [
      [gridPhotos[0], 7],
      [gridPhotos[1], 8],
    ],
  );
  assert.equal(mapVintedListingPhotoIds([...gridPhotos].reverse(), photos, gridPhotos), null);
  assert.equal(
    mapVintedListingPhotoIds(
      [gridPhotos[0]!],
      [{ id: 7, urls: [grid(firstFolder, 1788288199)] }],
      gridPhotos,
    ),
    null,
  );
  assert.equal(
    mapVintedListingPhotoIds(
      [gridPhotos[0]!, grid(firstFolder, 1788288107)],
      [photos[0]!, { id: 8, urls: [gallery(firstFolder, '00000001')] }],
      gridPhotos,
    ),
    null,
  );
  assert.equal(
    mapVintedListingPhotoIds(
      [gridPhotos[0]!],
      [photos[0]!],
      [...gridPhotos, grid(firstFolder, 1788288110)],
    ),
    null,
  );
});

test('retains the native accessory department and rejects ambiguous target groups', async () => {
  const scarf = {
    ...item,
    catalog_id: 5555,
    item_attributes: [
      { code: 'accessory_department', ids: [575] },
      { code: 'size', ids: [207] },
    ],
  };
  const saved = await readVintedListingItemWithExtras(page(scarf), '98765');
  assert.equal(saved?.item.accessoryDepartmentId, 575);
  assert.equal(saved?.item.sizeId, 207);
  assert.equal(
    await readVintedListingItemWithExtras(
      page({ ...scarf, item_attributes: [{ code: 'accessory_department', ids: [575, 576] }] }),
      '98765',
    ),
    null,
  );
});

test('verifies whether stored listing content still matches the item query on the main page', async () => {
  const baseContent = {
    ...listingCurrentContentFixture().content,
    description: 'Erste Zeile\nZweite Zeile',
    colorIds: [1],
    colorLabels: ['Blau'],
    materialIds: [149, 150],
    materialLabels: ['Acryl', 'Baumwolle'],
    attributes: { skirt_length: '12' },
  };
  const matchingItem = {
    ...item,
    user_id: 123,
    item_attributes: [...item.item_attributes, { code: 'skirt_length', ids: [12] }],
  };
  assert.equal(
    await isVintedListingContentUnchanged(
      page(matchingItem, 'https://www.vinted.de/'),
      '98765',
      baseContent,
      '123',
    ),
    true,
  );
  assert.equal(
    await isVintedListingContentUnchanged(
      page(matchingItem, 'https://www.vinted.de/'),
      '98765',
      baseContent,
      '456',
    ),
    false,
  );
  assert.equal(
    await isVintedListingContentUnchanged(
      page({ ...matchingItem, brand_id: 999 }, 'https://www.vinted.de/'),
      '98765',
      baseContent,
      '123',
    ),
    false,
  );
  assert.equal(
    await isVintedListingContentUnchanged(
      page(item, 'https://www.vinted.de/'),
      '98765',
      baseContent,
      '123',
    ),
    false,
  );
});

test('recognizes delayed_publication review alerts on item upload records', () => {
  assert.equal(parseVintedListingItemRecord(item, '98765')?.delayedPublication, false);
  assert.equal(
    parseVintedListingItemRecord(
      { ...item, item_alert: { item_alert_type: 'delayed_publication' } },
      '98765',
    )?.delayedPublication,
    true,
  );
  assert.equal(
    parseVintedListingItemRecord({ ...item, item_alert_type: 'delayed_publication' }, '98765')
      ?.delayedPublication,
    true,
  );
});
