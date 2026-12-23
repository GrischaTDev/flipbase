import { renderVintedListingPhoto } from '../../../supabase/functions/_shared/vinted-listing-photo-renderer.mts';
import type { Page } from 'playwright';
import type { VintedListingPhotoOptions } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';

/** Einmal pro Upload prüfen, ob der Browser echte Bildpixel in ein JPEG schreibt.
 * Auch Vinteds Dateifeld kann die Fotos vor der Übertragung neu kodieren.
 */
export async function assertVintedPhotoExport(page: Page): Promise<void> {
  const intact = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 16;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = '#fff';
    ctx.fillRect(16, 0, 16, 16);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
    if (!jpeg) return false;
    const result = await createImageBitmap(jpeg);
    ctx.clearRect(0, 0, 32, 16);
    ctx.drawImage(result, 0, 0);
    result.close();
    const row = ctx.getImageData(0, 8, 32, 1).data;
    return row[8 * 4]! < 32 && row[24 * 4]! > 223;
  });
  if (!intact) throw new VintedListingReadError('photo_prepare');
}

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
