const MAX_MEDIA_EDGE = 1600;
const MAX_LISTING_EDGE = 2560;
const WEBP_QUALITY = 0.88;
const JPEG_QUALITY = 0.9;

type PhotoType = 'image/webp' | 'image/jpeg' | 'image/png';

interface CompressedMediaPhoto {
  readonly blob: Blob;
  readonly mimeType: PhotoType;
  readonly extension: 'webp' | 'jpg' | 'png';
  readonly width: number | null;
  readonly height: number | null;
}

export function extensionForMime(mimeType: PhotoType): CompressedMediaPhoto['extension'] {
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/jpeg') return 'jpg';
  return 'png';
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: PhotoType,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

export function compressForVintedMediaLibrary(input: Blob): Promise<CompressedMediaPhoto> {
  return compressPhoto(input, 'library');
}

export async function prepareVintedListingPhoto(file: File): Promise<File> {
  const photo = await compressPhoto(file, 'listing');
  if (photo.blob === file) return file;
  const name = file.name.replace(/\.[^.]*$/, '') || 'Foto';
  return new File([photo.blob], `${name}.${photo.extension}`, {
    type: photo.mimeType,
    lastModified: file.lastModified,
  });
}

async function compressPhoto(
  input: Blob,
  target: 'library' | 'listing',
): Promise<CompressedMediaPhoto> {
  const listing = target === 'listing';
  const maxEdge = listing ? MAX_LISTING_EDGE : MAX_MEDIA_EDGE;
  const inputMime: PhotoType =
    input.type === 'image/png' || input.type === 'image/webp' ? input.type : 'image/jpeg';
  const original = { blob: input, mimeType: inputMime, extension: extensionForMime(inputMime) };
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(input, { imageOrientation: 'from-image' });
    if (!bitmap.width || !bitmap.height) throw new Error('Empty image');
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp', WEBP_QUALITY);
    let mimeType: PhotoType = 'image/webp';
    if (!blob?.size || blob.type !== mimeType) {
      // Browser ohne WebP-Encoder geben PNG zurück. Transparenz im Inserat erhalten.
      mimeType = listing && inputMime !== 'image/jpeg' ? 'image/png' : 'image/jpeg';
      if (!blob?.size || blob.type !== mimeType) {
        blob = await canvasToBlob(canvas, mimeType, JPEG_QUALITY);
      }
    }
    if (!blob?.size || blob.type !== mimeType) throw new Error('Encoding failed');
    if (scale === 1 && (listing || inputMime === mimeType) && input.size <= blob.size) {
      return { ...original, width, height };
    }
    return { blob, mimeType, extension: extensionForMime(mimeType), width, height };
  } catch {
    if (listing)
      throw new Error('Das Foto konnte nicht vorbereitet werden. Wähle eine gültige Bilddatei.');
    return { ...original, width: bitmap?.width ?? null, height: bitmap?.height ?? null };
  } finally {
    bitmap?.close();
  }
}
