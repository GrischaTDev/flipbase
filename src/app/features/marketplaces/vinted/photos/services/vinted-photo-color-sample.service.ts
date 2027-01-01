import { Injectable } from '@angular/core';
import type { ImageCrop } from '../../../../../core/models/image-crop';
import type { VintedListingPhotoLook } from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import { renderVintedListingPhoto } from '../../../../../../../supabase/functions/_shared/vinted-listing-photo-renderer.mjs';
import {
  measurePhotoColors,
  type PhotoColorDistribution,
} from '../models/vinted-photo-color-match';

const PREVIEW_SIZE = 480;
const MEASURE_SIZE = 96;

/** Verkleinertes, bereits zugeschnittenes Foto mit seiner gemessenen Farbverteilung. */
export interface PhotoColorSample {
  readonly base64: string;
  readonly colors: PhotoColorDistribution;
}

/** Verkleinert Fotos im Browser zum Messen und für den Vorher-/Nachher-Vergleich. */
@Injectable({ providedIn: 'root' })
export class VintedPhotoColorSampleService {
  async read(photo: Blob, crop: ImageCrop | null): Promise<PhotoColorSample> {
    const base64 = await renderVintedListingPhoto({
      base64: await readBase64(photo),
      mimeType: photo.type,
      resize: PREVIEW_SIZE,
      crop,
    });
    const image = new Image();
    image.src = dataUrl(base64);
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = MEASURE_SIZE;
    canvas.height = MEASURE_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Bildauswertung nicht verfügbar.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, MEASURE_SIZE, MEASURE_SIZE);
    const { data } = context.getImageData(0, 0, MEASURE_SIZE, MEASURE_SIZE);
    return { base64, colors: measurePhotoColors(data) };
  }

  /** Derselbe Renderer wie beim Hochladen, nur in Vorschaugröße. */
  async preview(
    { base64 }: PhotoColorSample,
    look: Omit<VintedListingPhotoLook, 'resize'>,
  ): Promise<string> {
    return dataUrl(
      await renderVintedListingPhoto({
        ...look,
        base64,
        mimeType: 'image/jpeg',
        resize: null,
        crop: null,
      }),
    );
  }
}

function dataUrl(base64: string): string {
  return 'data:image/jpeg;base64,' + base64;
}

function readBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Das Foto konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}
