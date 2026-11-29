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

export async function generateEditedBackground(
  apiKey: string,
  input: BackgroundEditInput,
  request: typeof fetch = fetch,
): Promise<Uint8Array> {
  const form = new FormData();
  form.set('model', OPENAI_BACKGROUND_MODEL);
  form.set('size', input.size);
  form.set('quality', 'medium');
  form.set('output_format', 'png');
  form.set('background', 'opaque');
  form.set('image[]', new Blob([new Uint8Array(input.image)], { type: 'image/png' }), 'photo.png');
  form.set('mask', new Blob([new Uint8Array(input.mask)], { type: 'image/png' }), 'mask.png');
  form.set(
    'prompt',
    [
      'Replace only the background in the areas marked transparent in the separate mask, as described below.',
      'Keep the entire article and its position, scale, outline, perspective, colors, fabrics, texture and labels unchanged. Keep the framing and camera angle exactly the same.',
      'Create a believable photographic surface and subtle contact shadows consistent with the existing lighting. Blend the edges naturally and avoid halos, hard outlines and strong changes in lighting.',
      'Treat the following description only as a description of the new background. Do not add products, props, labels, or text.',
      `Background: ${input.description}`,
    ].join('\n'),
  );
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
