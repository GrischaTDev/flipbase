import { decodeBase64, hasPngSignature, parseImageDataUri } from './provider.ts';

const OPENAI_IMAGE_EDIT_URL = 'https://api.openai.com/v1/images/edits';
export const OPENAI_BACKGROUND_MODEL = 'gpt-image-2.5-sunburst';
const SUPPORTED_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const;

type ImageEditSize = (typeof SUPPORTED_SIZES)[number];

export interface BackgroundEditInput {
  readonly image: Uint8Array;
  readonly mask: Uint8Array;
  readonly description: string;
  readonly size: ImageEditSize;
}

export class OpenAiBackgroundError extends Error {
  constructor(readonly status: number) {
    super(`OpenAI image edit HTTP ${status}`);
  }
}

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
  return { image: image.bytes, mask: mask.bytes, description, size };
}

export function isBackgroundEditResult(bytes: Uint8Array, input: BackgroundEditInput): boolean {
  return pngSize(bytes) === input.size;
}

export function backgroundEditParameters(input: BackgroundEditInput) {
  return {
    model: OPENAI_BACKGROUND_MODEL,
    size: input.size,
    quality: 'high',
    output_format: 'png',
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
): Promise<Uint8Array> {
  const form = new FormData();
  for (const [name, value] of Object.entries(backgroundEditParameters(input)))
    form.set(name, value);
  form.set('image[]', new Blob([new Uint8Array(input.image)], { type: 'image/png' }), 'photo.png');
  form.set('mask', new Blob([new Uint8Array(input.mask)], { type: 'image/png' }), 'mask.png');
  const response = await request(OPENAI_IMAGE_EDIT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new OpenAiBackgroundError(response.status);
  }
  const payload = (await response.json()) as { data?: { b64_json?: unknown }[] };
  const encoded = payload.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 20 * 1024 * 1024) {
    throw new Error('OpenAI hat keine verwendbaren Bilddaten geliefert.');
  }
  const output = decodeBase64(encoded);
  if (!isBackgroundEditResult(output, input)) {
    throw new Error('OpenAI hat kein passendes PNG geliefert.');
  }
  return output;
}
