import { defaultAiSystemPrompts, type AiSystemPromptTexts } from '../_shared/ai-system-prompts.ts';
import { OPENAI_BACKGROUND_MODEL } from './background-edit.ts';
import {
  IMAGE_EDIT_SIZES,
  type ImageEditSize,
  type ImageEditSource,
  type ReportImageUsage,
  requestImageEdit,
} from './image-edit-request.ts';
import { parseImageDataUri } from './provider.ts';

// Dieselben Grenzen wie in der App; beides passt als Base64 in den 8-MiB-Request.
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_REFERENCE_BYTES = 1024 * 1024;

export interface StudioLightInput {
  readonly photo: ImageEditSource;
  /** Foto, dessen Helligkeit und Weißabgleich übernommen werden sollen. */
  readonly lightReference?: ImageEditSource;
  readonly size: ImageEditSize;
  /** Betreibertexte aus der Administration; ohne Angabe gelten die Standardtexte. */
  readonly prompts?: AiSystemPromptTexts;
}

function parseSource(name: string, value: unknown, limit: number): ImageEditSource {
  if (typeof value !== 'string') throw new Error('Ungültiges Foto.');
  const { bytes, mimeType } = parseImageDataUri(value);
  if (bytes.length > limit) throw new Error('Das Foto ist zu groß.');
  return { name, bytes, mimeType };
}

export function parseStudioLightInput(body: Record<string, unknown>): StudioLightInput {
  const size = IMAGE_EDIT_SIZES.find((candidate) => candidate === body['size']);
  if (!size) throw new Error('Ungültiges Bildformat.');
  const reference = body['lightReferenceDataUrl'];
  return {
    photo: parseSource('photo', body['imageDataUrl'], MAX_PHOTO_BYTES),
    ...(reference === undefined
      ? {}
      : { lightReference: parseSource('light-reference', reference, MAX_REFERENCE_BYTES) }),
    size,
  };
}

export function studioLightParameters(input: StudioLightInput) {
  return {
    model: OPENAI_BACKGROUND_MODEL,
    size: input.size,
    // Die App übernimmt nur Licht und Farbe; feine Bilddetails kommen immer aus dem Original.
    quality: 'medium',
    output_format: 'png',
    background: 'opaque',
    prompt: [
      (input.prompts ?? defaultAiSystemPrompts).photo_studio_light,
      ...(input.lightReference
        ? [
            'Edit only the first photograph. The second photograph is a reference for brightness, white balance, and contrast only. Never copy its items, background, framing, or shadows.',
          ]
        : []),
    ].join('\n'),
  };
}

export function generateStudioLight(
  apiKey: string,
  input: StudioLightInput,
  request: typeof fetch = fetch,
  reportUsage?: ReportImageUsage,
): Promise<Uint8Array> {
  return requestImageEdit(
    apiKey,
    studioLightParameters(input),
    input.lightReference ? [input.photo, input.lightReference] : [input.photo],
    request,
    reportUsage,
  );
}
