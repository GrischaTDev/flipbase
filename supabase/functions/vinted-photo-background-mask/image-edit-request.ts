import { OpenAiBackgroundError } from './background-edit.ts';
import { decodeBase64, hasPngSignature } from './provider.ts';

const OPENAI_IMAGE_EDIT_URL = 'https://api.openai.com/v1/images/edits';

export const IMAGE_EDIT_SIZES = ['1024x1536', '1024x1024', '1536x1024'] as const;
export type ImageEditSize = (typeof IMAGE_EDIT_SIZES)[number];

export interface ImageEditSource {
  /** Dateiname ohne Endung, wie ihn der Anbieter sieht. */
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
}

export type ReportImageUsage = (
  response: Response,
  usage?: Record<string, unknown>,
) => Promise<void>;

/** Maße eines PNGs wie „1024x1536“ oder `null`, wenn es keines ist. */
export function pngSize(bytes: Uint8Array): string | null {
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

/** Ein einzelner OpenAI-Bildaufruf; die Reihenfolge der Quellen entspricht der im Prompt. */
export async function requestImageEdit(
  apiKey: string,
  parameters: Readonly<Record<string, string>> & { readonly size: ImageEditSize },
  sources: readonly ImageEditSource[],
  request: typeof fetch = fetch,
  reportUsage?: ReportImageUsage,
): Promise<Uint8Array> {
  const form = new FormData();
  for (const [name, value] of Object.entries(parameters)) form.set(name, value);
  for (const { name, bytes, mimeType } of sources) {
    form.append(
      'image[]',
      new Blob([new Uint8Array(bytes)], { type: mimeType }),
      `${name}.${mimeType.slice('image/'.length)}`,
    );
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
  if (pngSize(output) !== parameters.size) {
    throw new Error('OpenAI hat kein passendes PNG geliefert.');
  }
  return output;
}
