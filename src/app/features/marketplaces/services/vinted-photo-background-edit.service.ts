import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { compositeRelistPhoto, RELIST_EDGE_SAMPLE_RADIUS } from '../models/relist-photo-composite';

interface BackgroundEditResponse {
  imageBase64: string;
  imageMimeType: 'image/png';
}

const MAX_RESULT_EDGE = 2400;
const MAX_RESULT_BYTES = 15 * 1024 * 1024;
const ERROR_MESSAGES = new Map([
  ['not_configured', 'Die OpenAI-Bildbearbeitung ist serverseitig noch nicht eingerichtet.'],
  ['mask_busy', 'Ein anderer Hintergrund wird gerade erstellt. Versuche es gleich erneut.'],
  ['mask_limit', 'Das Limit für KI-Hintergründe ist vorübergehend erreicht.'],
  ['forbidden', 'Du hast keine Berechtigung, Fotos in diesem Arbeitsbereich zu bearbeiten.'],
  ['invalid_image', 'Das Foto oder die Markierung konnte nicht verarbeitet werden.'],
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

function canvasContext(width: number, height: number, alpha = true): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha });
  if (!context) throw new Error('Die Bildbearbeitung ist in diesem Browser nicht verfügbar.');
  context.imageSmoothingQuality = 'high';
  return context;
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

      const { data, error } = await this.supabase.client.functions.invoke<BackgroundEditResponse>(
        'vinted-photo-background-mask',
        {
          body: {
            action: 'replace-background',
            workspaceId,
            imageDataUrl: source.canvas.toDataURL('image/png'),
            editMaskDataUrl: editMask.canvas.toDataURL('image/png'),
            backgroundPrompt: background,
          },
          timeout: 135_000,
          signal,
        },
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
        throw new Error(
          (typeof code === 'string' && ERROR_MESSAGES.get(code)) ||
            'Der KI-Hintergrund konnte nicht erstellt werden. Versuche es erneut.',
        );
      }
      if (data?.imageMimeType !== 'image/png' || !data.imageBase64) {
        throw new Error('OpenAI hat keine gültige Bildvorschau geliefert.');
      }
      const generated = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data.imageBase64), (char) => char.charCodeAt(0))], {
          type: data.imageMimeType,
        }),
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
}
