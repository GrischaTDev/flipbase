import { listingClaimFixture } from './marketplace-listing-claim.ts';

export function directUploadFixture(uploadedPhotoFolders: readonly string[], jpeg: Uint8Array) {
  const images = uploadedPhotoFolders.map((_, index) => ({
    ...listingClaimFixture.snapshot.images[0]!,
    id: String(index + 1),
    byteSize: jpeg.length,
    storagePath:
      '20000000-0000-4000-8000-000000000001/12/20000000-0000-4000-8000-' +
      String(index + 9).padStart(12, '0') +
      '.jpg',
  }));
  const item = {
    id: 456,
    user_id: 123,
    title: 'Jacke',
    description: 'Gebraucht',
    price: { amount: '12.00', currency_code: 'EUR' },
    catalog_id: 1223,
    package_size_id: 2,
    item_attributes: [
      { code: 'size', ids: [208] },
      { code: 'condition', ids: [2] },
    ],
    photos: uploadedPhotoFolders.map((folder, index) => ({
      id: 12345 + index,
      url: 'https://images1.vinted.net/tc/' + folder + '/f800/1788288106.webp',
    })),
    is_draft: false,
    is_closed: false,
    is_reserved: false,
    is_hidden: false,
    is_processing: false,
  };

  return { images, item };
}
