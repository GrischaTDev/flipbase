import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  type AutomaticRelistPhotoFrame,
  RELIST_ALIGNMENT_MESSAGE,
  RELIST_CUTOUT_MESSAGE,
  AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO,
  AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
  AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD,
} from '../models/automatic-relist-photo-frame';
import {
  canvasContext,
  prepareAiPhoto,
  prepareReferencePhoto,
  type AiPhotoSize,
} from './vinted-ai-photo-source';
import {
  AiPhotoRequestError,
  MissingPhotoBackgroundError,
  requestAiPhoto,
} from './vinted-ai-photo-request';
import { compositeRelistPhoto, RELIST_EDGE_SAMPLE_RADIUS } from '../models/relist-photo-composite';
import {
  assertAutomaticRelistPhotoSupport,
  composeAutomaticRelistPhoto,
} from './automatic-relist-photo-composite';

type BackgroundEditRequest = {
  workspaceId: string;
  imageDataUrl: string;
  runId?: string;
  retryId?: string;
  photoRequestId?: string;
} & (
  | { action: 'extract-foreground'; size: AiPhotoSize }
  | { action: 'generate-background'; size: AiPhotoSize; backgroundPrompt: string }
  | {
      action: 'generate-series-background';
      size: AiPhotoSize;
      backgroundPrompt: string;
      backgroundReferenceDataUrl: string;
    }
  | { action: 'replace-background'; editMaskDataUrl: string; backgroundPrompt: string }
);

const MAX_RESULT_EDGE = 2400;
const MAX_RESULT_BYTES = 15 * 1024 * 1024;
const ERROR_MESSAGES = new Map([
  ['not_configured', 'Die OpenAI-Bildbearbeitung ist serverseitig noch nicht eingerichtet.'],
  ['mask_busy', 'Ein anderer Hintergrund wird gerade erstellt. Versuche es gleich erneut.'],
  ['credit_limit', 'Deine KI-Credits für diesen Monat sind aufgebraucht.'],
  [
    'mask_limit',
    'Für dieses Konto ist das technische Limit für KI-Hintergründe erreicht. Deine Credits sind davon unabhängig. Versuche es später erneut.',
  ],
  ['forbidden', 'Du hast keine Berechtigung, Fotos in diesem Konto zu bearbeiten.'],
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

async function checkAutomaticCutout(
  cutout: Blob,
  frame?: AutomaticRelistPhotoFrame,
  signal?: AbortSignal,
): Promise<void> {
  const bitmap = await createImageBitmap(cutout);
  try {
    signal?.throwIfAborted();
    const context = canvasContext(bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    // Der künstliche Rand des Modellformats zählt nicht als ersetzbarer Hintergrund.
    const pixels = frame
      ? context.getImageData(frame.x, frame.y, frame.width, frame.height).data
      : context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const minimumCount = Math.ceil(
      (pixels.length / 4) * AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO,
    );
    let transparent = 0;
    let opaque = 0;
    for (let offset = 3; offset < pixels.length; offset += 4) {
      const alpha = pixels[offset]!;
      if (alpha <= AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD) transparent++;
      if (alpha > AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD) opaque++;
    }
    if (opaque >= (pixels.length / 4) * 0.95) throw new MissingPhotoBackgroundError();
    if (transparent < minimumCount || opaque < minimumCount) throw new Error(RELIST_CUTOUT_MESSAGE);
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
    try {
      const dataUrl = await prepareReferencePhoto(reference, signal);
      this.referenceDataUrls.set(reference, dataUrl);
      return dataUrl;
    } catch {
      signal?.throwIfAborted();
      throw new RelistPhotoSeriesUnavailableError(
        'Das bearbeitete Titelbild konnte nicht als Hintergrundvorlage gelesen werden.',
      );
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
  ): Promise<{ file: Blob; faithful: File }> {
    signal?.throwIfAborted();
    await assertAutomaticRelistPhotoSupport(signal);
    const { request, frame } = await prepareAiPhoto(image, signal);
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
    const photo = {
      ...request,
      workspaceId,
      runId,
      photoRequestId: crypto.randomUUID(),
      ...(retryId ? { retryId } : {}),
    };
    try {
      const cutout = await this.requestEdit({ action: 'extract-foreground', ...photo }, signal);
      await checkAutomaticCutout(cutout, frame, signal);
      signal?.throwIfAborted();
      onBackgroundStart?.();
      const scene = await this.requestEdit(
        {
          ...photo,
          backgroundPrompt: background,
          ...(backgroundReferenceDataUrl
            ? { action: 'generate-series-background' as const, backgroundReferenceDataUrl }
            : { action: 'generate-background' as const }),
        },
        signal,
      );
      if (scene.size > MAX_RESULT_BYTES) throw new Error('Die Bildvorschau ist zu groß.');
      const faithful = await composeAutomaticRelistPhoto(image, cutout, scene, signal, frame);
      return { file: scene, faithful };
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
    try {
      return await requestAiPhoto(this.supabase.client, body, signal);
    } catch (error) {
      if (!(error instanceof AiPhotoRequestError)) throw error;
      const { code } = error;
      const message =
        ERROR_MESSAGES.get(code) ??
        'Der KI-Hintergrund konnte nicht erstellt werden. Versuche es erneut.';
      if (body.action === 'generate-series-background' && code === 'invalid_input') {
        throw new RelistPhotoSeriesUnavailableError(
          'Die Serienbearbeitung ist auf dem Server noch nicht verfügbar.',
        );
      }
      if (
        ['invalid_input', 'invalid_image', 'foreground_uncertain', 'provider_rejected'].includes(
          code,
        )
      ) {
        throw new Error(message, { cause: error });
      }
      throw new RelistPhotoSeriesUnavailableError(message);
    }
  }
}
