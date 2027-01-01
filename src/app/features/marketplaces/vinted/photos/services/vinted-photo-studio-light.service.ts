import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  applyStudioLight,
  measureStudioLight,
  STUDIO_LIGHT_SAMPLE_EDGE,
} from '../models/vinted-photo-studio-light';
import {
  canvasContext,
  prepareAiPhoto,
  prepareReferencePhoto,
  toImageBlob,
} from './vinted-ai-photo-source';
import { AiPhotoRequestError, requestAiPhoto } from './vinted-ai-photo-request';

const MAX_RESULT_EDGE = 2400;
/** Zeilen je Arbeitsschritt, damit Handys nie das ganze Foto doppelt im Speicher halten. */
const STRIP_HEIGHT = 256;
const ERROR_MESSAGES = new Map([
  ['not_configured', 'Die Bild-KI ist auf dem Server noch nicht eingerichtet.'],
  ['credit_limit', 'Deine KI-Credits für diesen Monat sind aufgebraucht.'],
  ['forbidden', 'Du hast keine Berechtigung, Fotos in diesem Konto zu bearbeiten.'],
  ['invalid_image', 'Das Foto konnte nicht verarbeitet werden.'],
  ['provider_timeout', 'Die Bild-KI hat zu lange gebraucht. Versuche es erneut.'],
  ['provider_access_denied', 'Die Bild-KI ist gerade nicht erreichbar.'],
  ['provider_rate_limited', 'Die Bild-KI ist gerade ausgelastet. Versuche es später erneut.'],
  ['provider_rejected', 'Die Bild-KI konnte dieses Foto nicht bearbeiten.'],
]);
/** Betrifft nur dieses eine Foto; die übrigen Fotos können weiterlaufen. */
const PHOTO_ERRORS = ['invalid_image', 'provider_rejected', 'provider_timeout'];

/** Weitere Fotos würden aus demselben Grund scheitern, etwa bei aufgebrauchten Credits. */
export class StudioLightUnavailableError extends Error {}

/** Lässt die KI das Licht entwerfen und belichtet damit das unveränderte Originalfoto neu. */
@Injectable({ providedIn: 'root' })
export class VintedPhotoStudioLightService {
  private readonly client = inject(SupabaseService).client;

  async relight(
    workspaceId: string,
    photo: Blob,
    signal: AbortSignal,
    options: { readonly reference?: Blob; readonly runId?: string } = {},
  ): Promise<File> {
    const { request, frame } = await prepareAiPhoto(photo, signal);
    const lightReferenceDataUrl =
      options.reference && (await prepareReferencePhoto(options.reference, signal));
    const template = await this.request(
      {
        action: 'studio-light',
        workspaceId,
        requestId: crypto.randomUUID(),
        ...(options.runId ? { runId: options.runId } : {}),
        ...request,
        ...(lightReferenceDataUrl ? { lightReferenceDataUrl } : {}),
      },
      signal,
    );
    const original = await createImageBitmap(photo, { imageOrientation: 'from-image' });
    try {
      const relit = await createImageBitmap(template);
      try {
        signal.throwIfAborted();
        const sampleScale = STUDIO_LIGHT_SAMPLE_EDGE / Math.max(original.width, original.height);
        const width = Math.max(1, Math.round(original.width * sampleScale));
        const height = Math.max(1, Math.round(original.height * sampleScale));
        const sample = canvasContext(width, height, false, true);
        sample.fillStyle = '#ffffff';
        sample.fillRect(0, 0, width, height);
        sample.drawImage(original, 0, 0, width, height);
        const before = sample.getImageData(0, 0, width, height).data;
        const area = frame ?? { x: 0, y: 0, width: relit.width, height: relit.height };
        sample.drawImage(relit, area.x, area.y, area.width, area.height, 0, 0, width, height);
        const after = sample.getImageData(0, 0, width, height).data;
        const map = measureStudioLight(before, after, width, height);

        const scale = Math.min(1, MAX_RESULT_EDGE / Math.max(original.width, original.height));
        const photoWidth = Math.max(1, Math.round(original.width * scale));
        const photoHeight = Math.max(1, Math.round(original.height * scale));
        const output = canvasContext(photoWidth, photoHeight, false, true);
        output.fillStyle = '#ffffff';
        output.fillRect(0, 0, photoWidth, photoHeight);
        output.drawImage(original, 0, 0, photoWidth, photoHeight);
        for (let top = 0; top < photoHeight; top += STRIP_HEIGHT) {
          const strip = output.getImageData(
            0,
            top,
            photoWidth,
            Math.min(STRIP_HEIGHT, photoHeight - top),
          );
          applyStudioLight(strip.data, photoWidth, photoHeight, map, top);
          output.putImageData(strip, 0, top);
        }
        const jpeg = await toImageBlob(output.canvas, 'image/jpeg', 0.95);
        signal.throwIfAborted();
        return new File([jpeg], 'studiolicht.jpg', { type: 'image/jpeg' });
      } finally {
        relit.close();
      }
    } finally {
      original.close();
    }
  }

  private async request(
    body: Parameters<typeof requestAiPhoto>[1],
    signal: AbortSignal,
  ): Promise<Blob> {
    try {
      return await requestAiPhoto(this.client, body, signal);
    } catch (error) {
      if (!(error instanceof AiPhotoRequestError)) throw error;
      const message =
        ERROR_MESSAGES.get(error.code) ??
        'Das Studiolicht konnte gerade nicht erstellt werden. Versuche es erneut.';
      throw PHOTO_ERRORS.includes(error.code)
        ? new Error(message)
        : new StudioLightUnavailableError(message);
    }
  }
}
