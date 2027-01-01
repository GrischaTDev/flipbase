import { readWebpChunks } from '../../../../image-optimizer/services/webp-metadata';
import {
  AUTOMATIC_RELIST_PHOTO_FRAME_COLOR,
  fitAutomaticRelistPhoto,
  type AutomaticRelistPhotoFrame,
} from '../models/automatic-relist-photo-frame';

/** Bildformate, die die Bild-KI annimmt und liefert. */
export type AiPhotoSize = '1024x1536' | '1536x1024' | '1024x1024';

const MAX_SOURCE_EDGE = 1600;
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_REFERENCE_EDGE = 768;
// 5 MiB Original und 640 KiB Referenz passen gemeinsam als Base64 in den 8-MiB-Request.
const MAX_REFERENCE_BYTES = 640 * 1024;
const MODEL_DIMENSIONS: Record<AiPhotoSize, readonly [number, number]> = {
  '1024x1536': [1024, 1536],
  '1536x1024': [1536, 1024],
  '1024x1024': [1024, 1024],
};

export function canvasContext(
  width: number,
  height: number,
  alpha = true,
  /** Für Flächen, deren Pixel mehrfach gelesen werden. */
  willReadFrequently = false,
): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha, willReadFrequently });
  if (!context) throw new Error('Die Bildbearbeitung ist in diesem Browser nicht verfügbar.');
  context.imageSmoothingQuality = 'high';
  return context;
}

export function toImageBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Das Foto konnte nicht verarbeitet werden.'));
      },
      type,
      quality,
    );
  });
}

function readPhotoDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Das Originalfoto konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function hasTransparentPixels(context: CanvasRenderingContext2D): boolean {
  const { width, height } = context.canvas;
  const pixels = context.getImageData(0, 0, width, height).data;
  for (let offset = 3; offset < pixels.length; offset += 4) {
    if (pixels[offset]! < 255) return true;
  }
  return false;
}

async function canSendOriginalBytes(image: Blob): Promise<boolean> {
  // Die Browser-Dekodierung wendet die EXIF-Ausrichtung auf JPEGs vor dem Kodieren an.
  if (image.type === 'image/jpeg') return false;
  if (image.type === 'image/webp') {
    return image.size < 21 || !readWebpChunks(new Uint8Array(await image.arrayBuffer())).exif;
  }
  if (image.type !== 'image/png') return false;
  if (image.size < 33) return true;
  const png = new DataView(await image.arrayBuffer());
  for (let offset = 8; offset + 12 <= png.byteLength;) {
    const chunk = png.getUint32(offset + 4);
    if (chunk === 0x65584966) return false; // eXIf
    if (chunk === 0x49454e44) return true; // IEND
    offset += 12 + png.getUint32(offset);
  }
  return true;
}

/** Bringt ein Foto samt möglichem Rahmen in ein Format, das die Bild-KI annimmt. */
export async function prepareAiPhoto(
  image: Blob,
  signal?: AbortSignal,
): Promise<{
  request: { imageDataUrl: string; size: AiPhotoSize };
  frame?: AutomaticRelistPhotoFrame;
}> {
  const original = await createImageBitmap(image, { imageOrientation: 'from-image' });
  try {
    signal?.throwIfAborted();
    const ratio = original.width / original.height;
    const size = ratio > 1.22 ? '1536x1024' : ratio < 0.82 ? '1024x1536' : '1024x1024';
    const [modelWidth, modelHeight] = MODEL_DIMENSIONS[size];
    const frame = fitAutomaticRelistPhoto(original.width, original.height, modelWidth, modelHeight);
    const frameWidth = frame?.frameWidth ?? original.width;
    const frameHeight = frame?.frameHeight ?? original.height;
    const edge = Math.max(frameWidth, frameHeight);
    if (
      !frame &&
      edge <= MAX_SOURCE_EDGE &&
      image.size <= MAX_SOURCE_BYTES &&
      (await canSendOriginalBytes(image))
    ) {
      return { request: { imageDataUrl: await readPhotoDataUrl(image), size } };
    }

    let scale = Math.min(1, MAX_SOURCE_EDGE / edge);
    for (;;) {
      signal?.throwIfAborted();
      const width = Math.max(1, Math.round(frameWidth * scale));
      const height = Math.max(1, Math.round(frameHeight * scale));
      const drawable = canvasContext(width, height);
      if (frame) {
        const x = Math.round(frame.x * scale);
        const y = Math.round(frame.y * scale);
        const photoWidth = Math.max(1, Math.round(frame.width * scale));
        const photoHeight = Math.max(1, Math.round(frame.height * scale));
        drawable.fillStyle = AUTOMATIC_RELIST_PHOTO_FRAME_COLOR;
        drawable.fillRect(0, 0, width, height);
        drawable.clearRect(x, y, photoWidth, photoHeight);
        drawable.drawImage(original, x, y, photoWidth, photoHeight);
      } else {
        drawable.drawImage(original, 0, 0, width, height);
      }
      const hasTransparency = image.type !== 'image/jpeg' && hasTransparentPixels(drawable);
      const lossless = frame || hasTransparency;
      let resized = await toImageBlob(drawable.canvas, lossless ? 'image/png' : 'image/jpeg', 0.92);
      if (lossless && !hasTransparency && resized.size > MAX_SOURCE_BYTES) {
        resized = await toImageBlob(drawable.canvas, 'image/jpeg', 0.92);
      }
      if (resized.size <= MAX_SOURCE_BYTES) {
        return {
          request: { imageDataUrl: await readPhotoDataUrl(resized), size },
          frame: frame ?? undefined,
        };
      }
      if (width === 1 && height === 1) throw new Error('Das Originalfoto ist zu groß.');
      scale *= 0.8;
    }
  } finally {
    original.close();
  }
}

/** Verkleinerte JPEG-Fassung eines Fotos, das der KI nur als Vorlage dient. */
export async function prepareReferencePhoto(
  reference: Blob,
  signal?: AbortSignal,
): Promise<string> {
  const bitmap = await createImageBitmap(reference, { imageOrientation: 'from-image' });
  try {
    let scale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(bitmap.width, bitmap.height));
    for (;;) {
      signal?.throwIfAborted();
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvasContext(width, height, false);
      context.drawImage(bitmap, 0, 0, width, height);
      const jpeg = await toImageBlob(context.canvas, 'image/jpeg', 0.85);
      if (jpeg.type !== 'image/jpeg') throw new Error('Das Referenzfoto ist nicht lesbar.');
      if (jpeg.size <= MAX_REFERENCE_BYTES) {
        const dataUrl = await readPhotoDataUrl(jpeg);
        signal?.throwIfAborted();
        return dataUrl;
      }
      if (width === 1 && height === 1) throw new Error('Das Referenzfoto ist zu groß.');
      scale *= 0.8;
    }
  } finally {
    bitmap.close();
  }
}
