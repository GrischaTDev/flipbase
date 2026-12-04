import { Image } from 'jsr:@matmen/imagescript@3.20.3';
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
}

export class OpenAiBackgroundError extends Error {
  constructor(readonly status: number) {
    super(`OpenAI image edit HTTP ${status}`);
  }
}

export class UncertainForegroundError extends Error {}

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
  throw new UncertainForegroundError('Keine ausreichend getrennte Artikelfläche.');
}

export function backgroundEditParameters(input: BackgroundEditInput) {
  const parameters = {
    model: OPENAI_BACKGROUND_MODEL,
    size: input.size,
    quality: 'high',
    output_format: 'png',
  };
  if (input.action === 'extract-foreground') {
    return {
      ...parameters,
      background: 'transparent',
      prompt: [
        'Make a transparent-background cutout of the actual sale item(s) in this source photograph, automatically detecting their exact outline. Deliver the source item above genuine transparency in its original frame.',
        'Do not center, move, resize, rotate, individually reposition, recompose or change the items. Keep the exact original camera framing, all empty margins, original position, scale and crop, including parts touching image borders.',
        'Keep every visible sale item and its attached components, tags, loops, tips, knit fibres and protrusions. Make holes transparent. Separate cast and contact shadows from the item. The interior must be opaque.',
        'Any plain padding around the source photograph is also background. Keep the sale item at its exact position inside the padded frame.',
        'No studio floor, cast shadow, checkerboard graphic or background. The cutout will be aligned over the original to protect its actual pixels.',
      ].join('\n'),
    };
  }
  if (input.action === 'generate-background') {
    return {
      ...parameters,
      background: 'opaque',
      prompt: [
        ...(input.backgroundReference
          ? [
              'Edit only the first photograph. The second photograph is a reference for the background surface only. Reuse the same surface, matching its base colour, finish and distinctive markings such as veining, grain, folds or weave. Show the material at the scale, camera angle, focus and lighting of the first photograph, including in close-ups.',
              'Never copy subjects, silhouettes, poses, labels, framing, props or shadows from the second photograph. The first photograph alone determines the item, framing and contact shadows.',
            ]
          : []),
        'Edit the supplied second-hand marketplace photograph. Automatically identify the item being sold and replace only its surrounding background. Preserve all items in a pair, attached tags, threads and loops. Preserve garment fibres and parts already cut off by the input frame.',
        'Keep the visible item colours, logos, letters, stitches, material texture, wear, tiny projections and gaps in exactly their original locations. Lock the camera, scale, perspective, rotation and crop. Do not reveal anything outside the source frame.',
        'Match the original lighting, surface grain, lens and focus. Use realistic contact shadows at points touching the new surface. The result should feel like an ordinary private sale photo without cutout halos, props, added text or studio effects.',
        'If the source has neutral padding at the outer edges, extend the same replacement surface seamlessly into that space.',
        `Desired background: ${JSON.stringify(input.description)}`,
      ].join('\n'),
    };
  }
  return {
    ...parameters,
    background: 'opaque',
    prompt: [
      'Replace the background only where the separate mask is transparent. Keep the entire item and its visible details unchanged, including its silhouette, colors, texture, wear, seams, and labels.',
      'Keep the original camera position, perspective, crop, and item size. Preserve gaps between parts of the item. Do not move, retouch, or redraw it.',
      'If neutral padding is visible at the outer edges of the input, extend the same scene seamlessly across it.',
      'Make the new setting look like it was photographed with the item in a single exposure. Match the original light direction, softness, depth of field, and grain. Use subtle contact shadows only where the item meets a surface, and cast shadows consistent with the existing light.',
      'Keep the boundary between the item and the setting natural, with no halo, outline, duplicate edge, or remnants of the old background. Do not add text, decorations, or unrelated objects.',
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
