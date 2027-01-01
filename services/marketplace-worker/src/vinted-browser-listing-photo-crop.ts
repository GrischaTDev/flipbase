import type { Page } from 'playwright';
import { renderVintedListingPhoto } from '../../../supabase/functions/_shared/vinted-listing-photo-renderer.mts';
import type {
  VintedListingPhotoArrangement,
  VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import { createRandomVintedUploadFileName } from './vinted-browser-listing-photos.ts';
import { downloadVintedPhoto } from './vinted-listing-photo-source.ts';

/** Lädt die Bytes eines gespeicherten Vinted-Fotos; austauschbar für Tests. */
export type VintedListingPhotoDownload = (
  url: string,
) => Promise<{ bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }>;

/**
 * Bearbeitet die in `photos.crops` genannten Fotos. Quelle ist die bei Vinted gespeicherte
 * Fassung; Originale in Flipbase bleiben unberührt. Das Ergebnis ist eine kurzlebige JPEG-Datei
 * je Stelle in `desired`. Die Maske wird dabei nicht verändert.
 */
export async function renderVintedListingPhotoCrops(
  page: Page,
  photos: VintedListingPhotoArrangement,
  download: VintedListingPhotoDownload = downloadVintedPhoto,
): Promise<readonly VintedListingPhotoReplacement[]> {
  const replacements: VintedListingPhotoReplacement[] = [];
  const usedNames = new Set<string>();
  for (const [index, url] of photos.desired.entries()) {
    const edit = photos.crops?.[url];
    if (!edit) continue;
    const { look, ...crop } = edit;
    const source = await download(url);
    const encoded = await page.evaluate(renderVintedListingPhoto, {
      base64: Buffer.from(source.bytes).toString('base64'),
      mimeType: source.mimeType,
      resize: null,
      ...look,
      crop,
    });
    const bytes = new Uint8Array(Buffer.from(encoded, 'base64'));
    if (bytes.byteLength < 1) throw new Error('Das Foto konnte nicht bearbeitet werden.');
    const fileName = createRandomVintedUploadFileName('image/jpeg', usedNames);
    usedNames.add(fileName);
    replacements.push({ index, mimeType: 'image/jpeg', bytes, fileName });
  }
  return replacements;
}
