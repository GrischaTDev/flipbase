import type { ImageCrop } from '../models/image-crop';

const MAX_CROPPED_IMAGES = 150;
const MAX_EDGE = 1200;

const finished = new Map<string, string>();
const running = new Map<string, Promise<string | null>>();
let generation = 0;

/** Fertiger Ausschnitt derselben Quelle, damit eine aktualisierte Ansicht ihn ohne Lücke behält. */
export function croppedImage(source: string, crop: ImageCrop): string | null {
  const key = cacheKey(source, crop);
  const url = finished.get(key);
  if (!url) return null;
  finished.delete(key);
  finished.set(key, url);
  return url;
}

/** Berechnet den Ausschnitt einmal. `null`, wenn sich das Bild nicht laden oder zeichnen lässt. */
export function loadCroppedImage(source: string, crop: ImageCrop): Promise<string | null> {
  const known = croppedImage(source, crop);
  if (known) return Promise.resolve(known);
  const key = cacheKey(source, crop);
  const pending = running.get(key);
  if (pending) return pending;
  const startedIn = generation;
  const request = render(source, crop).then((blob) => {
    if (running.get(key) === request) running.delete(key);
    if (!blob || startedIn !== generation) return null;
    const url = URL.createObjectURL(blob);
    finished.set(key, url);
    const oldest = finished.keys().next();
    if (finished.size > MAX_CROPPED_IMAGES && !oldest.done) release(oldest.value);
    return url;
  });
  running.set(key, request);
  return request;
}

export function clearCroppedImages(): void {
  generation++;
  running.clear();
  for (const key of [...finished.keys()]) release(key);
}

function release(key: string): void {
  const url = finished.get(key);
  if (url) URL.revokeObjectURL(url);
  finished.delete(key);
}

function cacheKey(source: string, { x, y, width, height, rotation }: ImageCrop): string {
  return JSON.stringify([source, x, y, width, height, rotation]);
}

function render(source: string, crop: ImageCrop): Promise<Blob | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onerror = () => resolve(null);
    image.onload = () => {
      const context = document.createElement('canvas').getContext('2d');
      if (!context) return resolve(null);
      drawCropPreview(context, image, crop);
      context.canvas.toBlob(resolve, 'image/jpeg', 0.95);
    };
    image.src = source;
  });
}

export function drawCropPreview(
  context: CanvasRenderingContext2D,
  source: HTMLImageElement,
  crop: ImageCrop,
): void {
  const { naturalWidth: width, naturalHeight: height } = source;
  const w = width * crop.width;
  const h = height * crop.height;
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const canvas = context.canvas;
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / w, canvas.height / h);
  context.translate((0.5 - crop.x) * width, (0.5 - crop.y) * height);
  context.rotate((crop.rotation * Math.PI) / 180);
  context.drawImage(source, -width / 2, -height / 2);
}
