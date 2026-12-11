import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { readWebpChunks } from '../../image-optimizer/services/webp-metadata';
import {
  RELIST_ALIGNMENT_MESSAGE,
  RELIST_CUTOUT_MESSAGE,
  AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO,
  AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
  AUTOMATIC_RELIST_PHOTO_FRAME_COLOR,
  AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD,
  fitAutomaticRelistPhoto,
  type AutomaticRelistPhotoFrame,
} from '../models/automatic-relist-photo-frame';
import { compositeRelistPhoto, RELIST_EDGE_SAMPLE_RADIUS } from '../models/relist-photo-composite';
import {
  assertAutomaticRelistPhotoSupport,
  composeAutomaticRelistPhoto,
} from './automatic-relist-photo-composite';

interface BackgroundEditResponse {
  imageBase64: string;
  imageMimeType: 'image/png';
}

type BackgroundEditSize = '1024x1536' | '1536x1024' | '1024x1024';
type BackgroundEditRequest = {
  workspaceId: string;
  imageDataUrl: string;
  runId?: string;
  retryId?: string;
} & (
  | { action: 'extract-foreground'; size: BackgroundEditSize }
  | { action: 'generate-background'; size: BackgroundEditSize; backgroundPrompt: string }
  | {
      action: 'generate-series-background';
      size: BackgroundEditSize;
      backgroundPrompt: string;
      backgroundReferenceDataUrl: string;
    }
  | { action: 'replace-background'; editMaskDataUrl: string; backgroundPrompt: string }
);

const MAX_SOURCE_EDGE = 1600;
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_REFERENCE_EDGE = 768;
// 5 MiB Original und 640 KiB Referenz passen gemeinsam als Base64 in den 8-MiB-Request.
const MAX_REFERENCE_BYTES = 640 * 1024;
const MODEL_DIMENSIONS: Record<BackgroundEditSize, readonly [number, number]> = {
  '1024x1536': [1024, 1536],
  '1536x1024': [1536, 1024],
  '1024x1024': [1024, 1024],
};
const MAX_RESULT_EDGE = 2400;
const MAX_RESULT_BYTES = 15 * 1024 * 1024;
const ERROR_MESSAGES = new Map([
  ['not_configured', 'Die OpenAI-Bildbearbeitung ist serverseitig noch nicht eingerichtet.'],
  ['mask_busy', 'Ein anderer Hintergrund wird gerade erstellt. Versuche es gleich erneut.'],
  ['credit_limit', 'Deine KI-Credits für diesen Monat sind aufgebraucht.'],
  [
    'mask_limit',
    'Für diesen Arbeitsbereich ist das technische Limit für KI-Hintergründe erreicht. Deine Credits sind davon unabhängig. Versuche es später erneut.',
  ],
  ['forbidden', 'Du hast keine Berechtigung, Fotos in diesem Arbeitsbereich zu bearbeiten.'],
  ['invalid_image', 'Das Foto oder die Markierung konnte nicht verarbeitet werden.'],
  ['foreground_uncertain', 'Der Artikel konnte nicht eindeutig erkannt werden.'],
  ['provider_timeout', 'OpenAI hat zu lange gebraucht. Versuche es erneut.'],
  [
    'provider_access_denied',
    'Die hinterlegte OpenAI-Verbindung hat keinen Zugriff auf die Bildbearbeitung.',
  ],
  ['provider_rate_limited', 'OpenAI ist gerade ausgelastet. Versuche es später erneut.'],
  [
    'provider_rejected',
    'OpenAI konnte dieses Foto oder den gewünschten Hintergrund nicht bearbeiten.',
  ],
]);

export class RelistPhotoSeriesUnavailableError extends Error {}

function canvasContext(width: number, height: number, alpha = true): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha });
  if (!context) throw new Error('Die Bildbearbeitung ist in diesem Browser nicht verfügbar.');
  context.imageSmoothingQuality = 'high';
  return context;
}

function toImageBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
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

async function prepareAutomaticSource(
  image: Blob,
  signal?: AbortSignal,
): Promise<{
  request: { imageDataUrl: string; size: BackgroundEditSize };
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

async function checkAutomaticCutout(cutout: Blob, signal?: AbortSignal): Promise<void> {
  const bitmap = await createImageBitmap(cutout);
  try {
    signal?.throwIfAborted();
    const context = canvasContext(bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const minimumCount = Math.ceil(
      (pixels.length / 4) * AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO,
    );
    let transparent = 0;
    let opaque = 0;
    for (let offset = 3; offset < pixels.length; offset += 4) {
      const alpha = pixels[offset]!;
      if (alpha <= AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD) transparent++;
      if (alpha > AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD) opaque++;
      if (transparent >= minimumCount && opaque >= minimumCount) return;
    }
    throw new Error(RELIST_CUTOUT_MESSAGE);
  } finally {
    bitmap.close();
  }
}

async function encodeResult(canvas: HTMLCanvasElement): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Die Bildvorschau konnte nicht erstellt werden.');
  if (blob.size <= MAX_RESULT_BYTES) {
    return new File([blob], 'relist-background.png', { type: 'image/png' });
  }

  // Auch ein detailreicher Hintergrund muss als PNG in den privaten Speicher passen.
  const scale = 1900 / Math.max(canvas.width, canvas.height);
  if (scale >= 1) throw new Error('Die Bildvorschau ist zu groß.');
  const smaller = canvasContext(
    Math.max(1, Math.round(canvas.width * scale)),
    Math.max(1, Math.round(canvas.height * scale)),
    false,
  );
  smaller.drawImage(canvas, 0, 0, smaller.canvas.width, smaller.canvas.height);
  return encodeResult(smaller.canvas);
}

function checkForegroundMask(mask: HTMLCanvasElement): void {
  const pixels = mask.getContext('2d')?.getImageData(0, 0, mask.width, mask.height).data;
  if (!pixels) throw new Error('Die Markierung konnte nicht gelesen werden.');
  let hasForeground = false;
  let hasBackground = false;
  for (let index = 3; index < pixels.length; index += 4) {
    const alpha = pixels[index]!;
    hasForeground ||= alpha >= 250;
    hasBackground ||= alpha <= 5;
    if (hasForeground && hasBackground) return;
  }
  throw new Error('Markiere den Artikel und lass den Hintergrund frei.');
}

function restorePhotoForeground(
  output: CanvasRenderingContext2D,
  original: ImageBitmap,
  mask: HTMLCanvasElement,
): void {
  const { width, height } = output.canvas;
  // Auf Mobilgeräten nur einen Streifen und seine Nachbarpixel gleichzeitig auslesen.
  const stripHeight = 256;
  const layer = canvasContext(width, Math.min(height, stripHeight + 2 * RELIST_EDGE_SAMPLE_RADIUS));
  for (let y = 0; y < height; y += stripHeight) {
    const top = Math.max(0, y - RELIST_EDGE_SAMPLE_RADIUS);
    const rows = Math.min(height, y + stripHeight + RELIST_EDGE_SAMPLE_RADIUS) - top;
    layer.clearRect(0, 0, width, rows);
    layer.drawImage(original, 0, -top, width, height);
    const source = layer.getImageData(0, 0, width, rows);
    layer.clearRect(0, 0, width, rows);
    layer.drawImage(mask, 0, -top, width, height);
    const coverage = layer.getImageData(0, 0, width, rows);
    const edited = output.getImageData(0, top, width, rows);
    compositeRelistPhoto(source.data, coverage.data, edited.data, width);
    output.putImageData(edited, 0, top, 0, y - top, width, Math.min(stripHeight, height - y));
  }
}

@Injectable({ providedIn: 'root' })
export class VintedPhotoBackgroundEditService {
  private readonly supabase = inject(SupabaseService);
  private readonly referenceDataUrls = new WeakMap<Blob, string>();

  private async prepareBackgroundReference(reference: Blob, signal?: AbortSignal): Promise<string> {
    const cached = this.referenceDataUrls.get(reference);
    if (cached) return cached;
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(reference, { imageOrientation: 'from-image' });
      let scale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(bitmap.width, bitmap.height));
      for (;;) {
        signal?.throwIfAborted();
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvasContext(width, height, false);
        context.drawImage(bitmap, 0, 0, width, height);
        const jpeg = await toImageBlob(context.canvas, 'image/jpeg', 0.85);
        if (jpeg.type !== 'image/jpeg') throw new Error();
        if (jpeg.size <= MAX_REFERENCE_BYTES) {
          const dataUrl = await readPhotoDataUrl(jpeg);
          signal?.throwIfAborted();
          this.referenceDataUrls.set(reference, dataUrl);
          return dataUrl;
        }
        if (width === 1 && height === 1) throw new Error();
        scale *= 0.8;
      }
    } catch {
      signal?.throwIfAborted();
      throw new RelistPhotoSeriesUnavailableError(
        'Das bearbeitete Titelbild konnte nicht als Hintergrundvorlage gelesen werden.',
      );
    } finally {
      bitmap?.close();
    }
  }

  // Nur nach einer lokal verworfenen Zuordnung einen neuen Anbieterentwurf anfordern.
  private readonly retries = new Map<string, string>();
  async generateAutomatically(
    workspaceId: string,
    image: Blob,
    background: string,
    signal?: AbortSignal,
    onBackgroundStart?: () => void,
    backgroundReference?: Blob,
    runId = crypto.randomUUID(),
  ): Promise<File> {
    signal?.throwIfAborted();
    await assertAutomaticRelistPhotoSupport(signal);
    const { request, frame } = await prepareAutomaticSource(image, signal);
    const backgroundReferenceDataUrl = backgroundReference
      ? await this.prepareBackgroundReference(backgroundReference, signal)
      : undefined;
    const signature = new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(
          JSON.stringify([
            workspaceId,
            request.imageDataUrl,
            background,
            backgroundReferenceDataUrl,
          ]),
        ),
      ),
    );
    const key = Array.from(signature, (n) => n.toString(16).padStart(2, '0')).join('');
    const retryId = this.retries.get(key);
    const fresh = retryId ? { retryId } : {};
    try {
      const cutout = await this.requestEdit(
        { action: 'extract-foreground', workspaceId, runId, ...request, ...fresh },
        signal,
      );
      await checkAutomaticCutout(cutout, signal);
      signal?.throwIfAborted();
      onBackgroundStart?.();
      const scene = await this.requestEdit(
        {
          workspaceId,
          backgroundPrompt: background,
          runId,
          ...fresh,
          ...request,
          ...(backgroundReferenceDataUrl
            ? { action: 'generate-series-background' as const, backgroundReferenceDataUrl }
            : { action: 'generate-background' as const }),
        },
        signal,
      );
      return await composeAutomaticRelistPhoto(image, cutout, scene, signal, frame);
    } catch (error) {
      if (
        error instanceof Error &&
        [RELIST_ALIGNMENT_MESSAGE, RELIST_CUTOUT_MESSAGE].includes(error.message)
      ) {
        if (this.retries.size >= 128) this.retries.delete(this.retries.keys().next().value!);
        this.retries.set(key, crypto.randomUUID());
      }
      throw error;
    }
  }

  async generate(
    workspaceId: string,
    image: Blob,
    foregroundMask: HTMLCanvasElement,
    background: string,
    signal?: AbortSignal,
  ): Promise<File> {
    signal?.throwIfAborted();
    checkForegroundMask(foregroundMask);
    const original = await createImageBitmap(image);
    try {
      const ratio = original.width / original.height;
      const width = ratio > 1.22 ? 1536 : 1024;
      const height = ratio < 0.82 ? 1536 : 1024;
      const scale = Math.min(width / original.width, height / original.height);
      const photoWidth = Math.max(1, Math.round(original.width * scale));
      const photoHeight = Math.max(1, Math.round(original.height * scale));
      const x = Math.floor((width - photoWidth) / 2);
      const y = Math.floor((height - photoHeight) / 2);
      const source = canvasContext(width, height, false);
      source.fillStyle = '#eeeeee';
      source.fillRect(0, 0, width, height);
      source.drawImage(original, x, y, photoWidth, photoHeight);
      const editMask = canvasContext(width, height);
      // Die KI erhält eine binäre Maske. Die weiche Kontur bleibt für die Ausgabe erhalten.
      editMask.drawImage(foregroundMask, x, y, photoWidth, photoHeight);
      const mask = editMask.getImageData(x, y, photoWidth, photoHeight);
      for (let index = 3; index < mask.data.length; index += 4) {
        mask.data[index] = mask.data[index]! >= 128 ? 255 : 0;
      }
      editMask.putImageData(mask, x, y);

      const generated = await createImageBitmap(
        await this.requestEdit(
          {
            action: 'replace-background',
            workspaceId,
            imageDataUrl: source.canvas.toDataURL('image/png'),
            editMaskDataUrl: editMask.canvas.toDataURL('image/png'),
            backgroundPrompt: background,
          },
          signal,
        ),
      );
      try {
        if (generated.width !== width || generated.height !== height) {
          throw new Error('Die Bildvorschau hat nicht das erwartete Format.');
        }
        const outputScale = Math.min(
          1,
          MAX_RESULT_EDGE / Math.max(original.width, original.height),
        );
        const outputWidth = Math.max(1, Math.round(original.width * outputScale));
        const outputHeight = Math.max(1, Math.round(original.height * outputScale));
        const output = canvasContext(outputWidth, outputHeight, false);
        output.drawImage(generated, x, y, photoWidth, photoHeight, 0, 0, outputWidth, outputHeight);
        restorePhotoForeground(output, original, foregroundMask);
        signal?.throwIfAborted();
        return await encodeResult(output.canvas);
      } finally {
        generated.close();
      }
    } finally {
      original.close();
    }
  }

  private async requestEdit(body: BackgroundEditRequest, signal?: AbortSignal): Promise<Blob> {
    signal?.throwIfAborted();
    const { data, error } = await this.supabase.client.functions.invoke<BackgroundEditResponse>(
      'vinted-photo-background-mask',
      { body, timeout: 135_000, signal },
    );
    signal?.throwIfAborted();
    if (error) {
      const details: unknown =
        error.context instanceof Response
          ? await error.context
              .clone()
              .json()
              .catch(() => null)
          : null;
      const code =
        details && typeof details === 'object' && 'error' in details ? details.error : null;
      const message =
        (typeof code === 'string' && ERROR_MESSAGES.get(code)) ||
        'Der KI-Hintergrund konnte nicht erstellt werden. Versuche es erneut.';
      if (body.action === 'generate-series-background' && code === 'invalid_input') {
        throw new RelistPhotoSeriesUnavailableError(
          'Die Serienbearbeitung ist auf dem Server noch nicht verfügbar.',
        );
      }
      if (
        ['invalid_input', 'invalid_image', 'foreground_uncertain', 'provider_rejected'].includes(
          String(code),
        )
      ) {
        throw new Error(message);
      }
      throw new RelistPhotoSeriesUnavailableError(message);
    }
    if (data?.imageMimeType !== 'image/png' || !data.imageBase64) {
      throw new Error('OpenAI hat keine gültige Bildvorschau geliefert.');
    }
    return new Blob([Uint8Array.from(atob(data.imageBase64), (char) => char.charCodeAt(0))], {
      type: data.imageMimeType,
    });
  }
}
