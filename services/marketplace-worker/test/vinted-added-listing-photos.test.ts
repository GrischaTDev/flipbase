import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  croppedVintedListingPhotoIndexes,
  matchesCroppedVintedListingPhotos,
  parseVintedListingPhotoArrangement,
  parseVintedListingPhotoEdit,
  withVintedListingPhotoReplacements,
} from '../src/vinted-browser-listing-photo-order.ts';
import { validateAccountActionPayload } from '../src/marketplace-account-action-payload.ts';
import type { SupabaseMarketplaceAccountActionStore } from '../src/supabase-marketplace-account-action-store.ts';
import { prepareLocalListingPhotos } from '../src/vinted-local-listing-photos.ts';
import { loadUploadedListingPhotos } from '../src/vinted-uploaded-listing-photos.ts';
import { editFormPhotoUrls } from './fixtures/vinted-listing-edit-form.ts';
import { listingCurrentContentFixture } from './fixtures/vinted-listing-current-content.ts';

const [first, second] = editFormPhotoUrls;
const fresh = 'https://images1.vinted.net/tc/fixtureNeu/f800/1788288199.webp';
const assetId = '11111111-1111-4111-8111-111111111111';
const workspaceId = '22222222-2222-4222-8222-222222222222';
const jpeg = new Uint8Array([255, 216, 255, 1, 255, 217]);
const scope = {
  userId: '33333333-3333-4333-8333-333333333333',
  workspaceId,
  connectionId: '44444444-4444-4444-8444-444444444444',
} as Parameters<typeof loadUploadedListingPhotos>[1];
const options = (request: typeof fetch) => ({
  url: 'https://db.example',
  serviceRoleKey: 'server',
  publishableKey: 'public',
  fetch: request,
});
const allow = () => Promise.resolve();

test('ein zusätzliches Foto verlangt im Auftrag genau eine hochgeladene Datei', () => {
  const edit = {
    base: [first, second],
    desired: [second, 'added:neu', first],
    assets: { 'added:neu': assetId },
  };
  assert.deepEqual(parseVintedListingPhotoEdit(edit), edit);
  assert.deepEqual(croppedVintedListingPhotoIndexes(edit), [1]);
  for (const invalid of [
    { ...edit, assets: undefined },
    { base: edit.base, desired: edit.desired },
    { ...edit, assets: {} },
    { ...edit, assets: { 'added:neu': '../fremd' } },
    { ...edit, assets: { ...edit.assets, 'added:fremd': assetId } },
    { ...edit, assets: { ...edit.assets, [first]: assetId } },
    { ...edit, desired: [second, 'added:../x'] },
    { ...edit, desired: [second, 'added:neu', 'added:neu'] },
    {
      ...edit,
      assets: { ...edit.assets, [first]: '55555555-5555-4555-8555-555555555555' },
      crops: { [first]: { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 } },
    },
  ])
    assert.throws(() => parseVintedListingPhotoEdit(invalid), JSON.stringify(invalid));
});

test('ohne fertige Datei erreicht ein zusätzliches Foto die Maske nicht', () => {
  const photos = parseVintedListingPhotoArrangement({
    base: [first],
    desired: [first, 'added:neu'],
  });
  const file = { index: 1, bytes: jpeg, fileName: 'neu.jpg', mimeType: 'image/jpeg' as const };
  assert.throws(() => withVintedListingPhotoReplacements(photos, []));
  assert.throws(() => withVintedListingPhotoReplacements(photos, [{ ...file, index: 0 }]));
  assert.deepEqual(withVintedListingPhotoReplacements(photos, [file])?.replacementIndexes, [1]);
});

test('bestätigt ein zusätzliches Foto nur an der gewählten Stelle', () => {
  const photos = { base: [first, second], desired: [second, 'added:neu', first] };
  assert.equal(matchesCroppedVintedListingPhotos([second, fresh, first], photos), true);
  assert.equal(matchesCroppedVintedListingPhotos([fresh, second, first], photos), false);
  assert.equal(matchesCroppedVintedListingPhotos([second, first], photos), false);
});

test('lädt fertige Fotos nur aus dem eigenen Arbeitsbereich und prüft ihren Inhalt', async () => {
  const requests: string[] = [];
  const load = (bytes: Uint8Array<ArrayBuffer>) =>
    loadUploadedListingPhotos(
      options(async (url) => {
        requests.push(String(url));
        return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
      }),
      scope,
      { base: [first], desired: ['added:neu', first], assets: { 'added:neu': assetId } },
      allow,
    );
  const result = await load(jpeg);
  assert.deepEqual(requests, [
    `https://db.example/storage/v1/object/marketplace-listing-backgrounds/${workspaceId}/${assetId}.jpg`,
  ]);
  assert.deepEqual(result?.photos, {
    base: [first],
    desired: ['added:neu', first],
    replacementIndexes: [0],
  });
  assert.deepEqual(result?.files[0]?.bytes, jpeg);
  await assert.rejects(load(new Uint8Array([1, 2, 3, 4, 5, 6])));
  assert.equal(
    await loadUploadedListingPhotos(
      options(() => assert.fail()),
      scope,
      { base: [first], desired: [first] },
      allow,
    ),
    undefined,
  );
});

test('ein zusätzliches Foto aus Flipbase wird an seiner Stelle hochgeladen', async () => {
  const content = listingCurrentContentFixture();
  const photos = { base: ['fb:1', 'fb:2'], desired: ['fb:2', 'fb:3', 'fb:1'] };
  const calls: Record<string, unknown>[] = [];
  const store = {
    rpc: async (name: string, body: Record<string, unknown>) => {
      calls.push(body);
      if (name === 'marketplace_confirm_listing_edit_photos') return true;
      return {
        images: [{ id: '1' }, { id: '2' }],
        providerUrls: [first, second],
        replacements: [
          {
            id: '3',
            byteSize: jpeg.length,
            fileName: 'neu.jpg',
            storagePath: `${workspaceId}/14/${assetId}.jpg`,
            mimeType: 'image/jpeg',
          },
        ],
      };
    },
  } as unknown as SupabaseMarketplaceAccountActionStore;
  const local = await prepareLocalListingPhotos(
    {
      ...options(async () => new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } })),
      store,
    },
    scope,
    assetId,
    '123',
    '456',
    photos,
    allow,
    [first, second],
  );
  assert.deepEqual(local?.photos, {
    base: [first, second],
    desired: [second, 'added:3', first],
    replacementIndexes: [1],
  });
  assert.deepEqual(
    local?.files.map(({ index }) => index),
    [1],
  );
  assert.equal(await local?.confirm(content.content, [second, fresh, first]), true);
  for (const call of calls) {
    assert.deepEqual(call['p_desired'], ['2', '3', '1']);
    assert.deepEqual(call['p_replacements'], {});
  }
});

test('ein Auftrag mit zusätzlichem Foto wird für beide Inseratsarten angenommen', () => {
  const { content, schema, photoUrls } = listingCurrentContentFixture();
  const fields = {
    title: content.title,
    description: content.description,
    price: '20,00',
    categoryId: String(content.categoryId),
    brand: '',
    size: '',
    condition: '',
    package: '',
    color: '',
    material: '',
    accessory_department: '',
  };
  const payload = (base: readonly string[], photos: unknown) => ({
    entryId: assetId,
    intent: {
      base: { content, schema, photoUrls: base },
      fields,
      initialFields: fields,
      categoryEdit: null,
      extras: null,
      photos,
    },
  });
  validateAccountActionPayload(
    'listing_edit_intent',
    payload(['fb:1', 'fb:2'], { base: ['fb:1', 'fb:2'], desired: ['fb:1', 'fb:2', 'fb:3'] }),
  );
  const imported = { base: photoUrls, desired: [...photoUrls, 'added:neu'] };
  validateAccountActionPayload(
    'listing_edit_intent',
    payload(photoUrls, { ...imported, assets: { 'added:neu': assetId } }),
  );
  assert.throws(() =>
    validateAccountActionPayload('listing_edit_intent', payload(photoUrls, imported)),
  );
});
