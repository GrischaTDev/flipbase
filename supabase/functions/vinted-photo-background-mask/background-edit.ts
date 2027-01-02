import { Image } from 'jsr:@matmen/imagescript@3.20.3';
import { defaultAiSystemPrompts, type AiSystemPromptTexts } from '../_shared/ai-system-prompts.ts';
import { decodeBase64, hasPngSignature, parseImageDataUri } from './provider.ts';

const OPENAI_IMAGE_EDIT_URL = 'https://api.openai.com/v1/images/edits';
export const OPENAI_BACKGROUND_MODEL = 'gpt-image-2.5-sunburst';
const SUPPORTED_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const;
const MAX_REFERENCE_BYTES = 640 * 1024;

type ImageEditSize = (typeof SUPPORTED_SIZES)[number];

export interface BackgroundEditInput {
  readonly action: 'replace-background' | 'extract-foreground' | 'generate-background';
  readonly image: Uint8Array;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly mask: Uint8Array | null;
  readonly backgroundReference?: Uint8Array;
  readonly description: string;
  readonly size: ImageEditSize;
  /** Betreibertexte aus der Administration; ohne Angabe gelten die Standardtexte. */
  readonly prompts?: AiSystemPromptTexts;
}

export class OpenAiBackgroundError extends Error {
  constructor(readonly status: number) {
    super(`OpenAI image edit HTTP ${status}`);
  }
}

export class UncertainForegroundError extends Error {}
export class MissingBackgroundError extends UncertainForegroundError {}

function pngSize(bytes: Uint8Array): string | null {
  if (
    bytes.length < 33 ||
    !hasPngSignature(bytes) ||
    new TextDecoder().decode(bytes.subarray(12, 16)) !== 'IHDR'
  ) {
    return null;
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${header.getUint32(16)}x${header.getUint32(20)}`;
}

export function parseBackgroundEditInput(
  imageDataUrl: string,
  maskDataUrl: unknown,
  backgroundPrompt: unknown,
): BackgroundEditInput {
  const description = typeof backgroundPrompt === 'string' ? backgroundPrompt.trim() : '';
  if (typeof maskDataUrl !== 'string' || !description || description.length > 500) {
    throw new Error('Ungueltige Hintergrundanfrage.');
  }
  const image = parseImageDataUri(imageDataUrl);
  const mask = parseImageDataUri(maskDataUrl);
  const size = SUPPORTED_SIZES.find((candidate) => candidate === pngSize(image.bytes));
  if (
    !size ||
    image.mimeType !== 'image/png' ||
    mask.mimeType !== 'image/png' ||
    pngSize(mask.bytes) !== size ||
    ![4, 6].includes(mask.bytes[25]!)
  ) {
    throw new Error('Foto und Alphamaske muessen passende PNG-Bilder sein.');
  }
  return {
    action: 'replace-background',
    image: image.bytes,
    mimeType: 'image/png',
    mask: mask.bytes,
    description,
    size,
  };
}

export function parseAutomaticEditInput(
  action: 'extract-foreground' | 'generate-background',
  imageDataUrl: string,
  requestedSize: unknown,
  backgroundPrompt: unknown,
  backgroundReferenceDataUrl?: unknown,
): BackgroundEditInput {
  const size = SUPPORTED_SIZES.find((value) => value === requestedSize);
  const description = typeof backgroundPrompt === 'string' ? backgroundPrompt.trim() : '';
  if (!size || (action === 'generate-background' && (!description || description.length > 500))) {
    throw new Error('Ungueltige automatische Bildbearbeitung.');
  }
  const image = parseImageDataUri(imageDataUrl);
  const input = {
    action,
    image: image.bytes,
    mimeType: image.mimeType,
    mask: null,
    description,
    size,
  };
  if (backgroundReferenceDataUrl === undefined) return input;
  const prefix = 'data:image/jpeg;base64,';
  if (
    action !== 'generate-background' ||
    typeof backgroundReferenceDataUrl !== 'string' ||
    !backgroundReferenceDataUrl.startsWith(prefix) ||
    backgroundReferenceDataUrl.length > prefix.length + 4 * Math.ceil(MAX_REFERENCE_BYTES / 3)
  ) {
    throw new Error('Ungültige Titelbildreferenz.');
  }
  const reference = parseImageDataUri(backgroundReferenceDataUrl);
  if (reference.bytes.length > MAX_REFERENCE_BYTES) throw new Error('Titelbildreferenz zu groß.');
  return { ...input, backgroundReference: reference.bytes };
}

export function isBackgroundEditResult(bytes: Uint8Array, input: BackgroundEditInput): boolean {
  return pngSize(bytes) === input.size;
}

/** Eine unbrauchbare Freistellung darf zukünftige Versuche mit demselben Foto nicht blockieren. */
async function checkForegroundTransparency(bytes: Uint8Array): Promise<void> {
  const { bitmap, width, height } = await Image.decode(bytes, {
    maxPixels: 1536 * 1024,
    threads: 1,
  });
  const minimum = Math.ceil(width * height * 0.02);
  let opaque = 0;
  let transparent = 0;
  for (let offset = 3; offset < bitmap.length; offset += 4) {
    const alpha = bitmap[offset]!;
    if (alpha > 234) opaque++;
    if (alpha <= 4) transparent++;
    if (opaque >= minimum && transparent >= minimum) return;
  }
  if (opaque >= width * height * 0.95) throw new MissingBackgroundError();
  throw new UncertainForegroundError('Keine ausreichend getrennte Artikelfläche.');
}

export function backgroundEditParameters(input: BackgroundEditInput) {
  const prompts = input.prompts ?? defaultAiSystemPrompts;
  const parameters = {
    model: OPENAI_BACKGROUND_MODEL,
    size: input.size,
    quality: 'high',
    output_format: 'png',
  };
  const edges =
    'Trace each visible fringe, fine yarn, cord, lace and loop separately from attachment to tip. Follow the original centerline, thickness, color and uneven tip of each strand at its exact pixel location. Do not straighten, spread or bundle fibers. Never bridge the gaps or keep any of the original surface between strands.';
  const gaps =
    'Continue the new surface through every visible gap between strands, including tiny enclosed openings. Preserve partial coverage on fine fibers. Replace the old surface color in mixed edge pixels while keeping the original yarn color.';
  if (input.action === 'extract-foreground') {
    return {
      ...parameters,
      background: 'transparent',
      prompt: [
        prompts.photo_foreground_cutout,
        'In close-ups, labels, stitching and the material around them belong to the same item. Never isolate a label from its fabric. When the item fills the photo, keep it opaque up to the edges. Do not invent a background.',
        edges,
        'Make the spaces between strands fully transparent, even inside the silhouette. Only actual material is opaque. Preserve semi-transparent fiber edges.',
      ].join('\n'),
    };
  }
  if (input.action === 'generate-background') {
    return {
      ...parameters,
      background: 'opaque',
      prompt: [
        ...(input.backgroundReference ? [prompts.photo_background_reference] : []),
        prompts.photo_background_generate,
        edges,
        gaps,
        `Desired background: ${JSON.stringify(input.description)}`,
      ].join('\n'),
    };
  }
  return {
    ...parameters,
    background: 'opaque',
    prompt: [
      prompts.photo_background_replace,
      edges,
      gaps,
      `Desired background: ${JSON.stringify(input.description)}`,
    ].join('\n'),
  };
}

export async function generateEditedBackground(
  apiKey: string,
  input: BackgroundEditInput,
  request: typeof fetch = fetch,
  reportUsage?: (response: Response, usage?: Record<string, unknown>) => Promise<void>,
): Promise<Uint8Array> {
  const form = new FormData();
  for (const [name, value] of Object.entries(backgroundEditParameters(input)))
    form.set(name, value);
  const extension = input.mimeType.slice('image/'.length);
  form.set(
    'image[]',
    new Blob([new Uint8Array(input.image)], { type: input.mimeType }),
    `photo.${extension}`,
  );
  if (input.backgroundReference) {
    form.append(
      'image[]',
      new Blob([new Uint8Array(input.backgroundReference)], { type: 'image/jpeg' }),
      'background-reference.jpeg',
    );
  }
  if (input.mask) {
    form.set('mask', new Blob([new Uint8Array(input.mask)], { type: 'image/png' }), 'mask.png');
  }
  const response = await request(OPENAI_IMAGE_EDIT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    await reportUsage?.(response);
    await response.body?.cancel().catch(() => undefined);
    throw new OpenAiBackgroundError(response.status);
  }
  const payload = (await response.json()) as {
    data?: { b64_json?: unknown }[];
    usage?: Record<string, unknown>;
  };
  await reportUsage?.(response, payload.usage);
  const encoded = payload.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 20 * 1024 * 1024) {
    throw new Error('OpenAI hat keine verwendbaren Bilddaten geliefert.');
  }
  const output = decodeBase64(encoded);
  if (!isBackgroundEditResult(output, input)) {
    throw new Error('OpenAI hat kein passendes PNG geliefert.');
  }
  if (input.action === 'extract-foreground') await checkForegroundTransparency(output);
  return output;
}
