import { renderVintedListingPhoto } from '../../../supabase/functions/_shared/vinted-listing-photo-renderer.mts';
import type { Page } from 'playwright';
import type { VintedListingPhotoOptions } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
/** Ausschließlich eine kurzlebige Uploaddatei. Das Original wird nie zurückgeschrieben. */
export async function exportVintedListingPhoto(
  page: Page,
  photo: MarketplaceListingPhoto,
  options: VintedListingPhotoOptions,
): Promise<MarketplaceListingPhoto> {
  const hasReplacement = !!options.backgroundReplacements?.[photo.id];
  const replacement = hasReplacement ? photo.backgroundReplacementBytes : null;
  if (hasReplacement && !replacement?.byteLength)
    throw new Error('Der KI-Hintergrund konnte nicht geladen werden.');

  const calm = options.backgroundCalm?.[photo.id];
  const encoded = await page.evaluate(
    renderVintedListingPhoto,
    replacement
      ? {
          base64: Buffer.from(replacement).toString('base64'),
          mimeType: 'image/png',
          resize: null,
          crop: null,
        }
      : {
          base64: Buffer.from(photo.bytes).toString('base64'),
          mimeType: photo.mimeType,
          resize: options.resize,
          crop: options.crops[photo.id] ?? null,
          filter: options.filter,
          border: options.border,
          adjustments: options.photoAdjustments?.[photo.id] ?? options.adjustments,
          ...(calm && photo.maskBytes
            ? {
                maskBase64: Buffer.from(photo.maskBytes).toString('base64'),
                maskMimeType: photo.maskMimeType ?? 'image/png',
                backgroundCalm: calm.strength,
              }
            : {}),
        },
  );
  return {
    id: photo.id,
    fileName: photo.fileName.replace(/\.[^.]+$/, '') + '.jpg',
    mimeType: 'image/jpeg',
    bytes: new Uint8Array(Buffer.from(encoded, 'base64')),
  };
}
