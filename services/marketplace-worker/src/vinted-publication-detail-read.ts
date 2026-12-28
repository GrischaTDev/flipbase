import { VintedDirectReader } from './vinted-direct-reader.ts';
import { parseVintedItemPagePublicationAgeLabel } from './vinted-publication-age.ts';
import type { SourceReadContext } from './vinted-source-read.ts';

export function directItemPagePath(item: Record<string, unknown>, id: string): string {
  const validPath = new RegExp(`^/items/${id}(?:-[A-Za-z0-9._~%-]{1,200})?$`, 'i');
  const rawPath = item['path'];
  if (typeof rawPath === 'string' && validPath.test(rawPath)) return rawPath;
  const rawUrl = item['url'];
  if (typeof rawUrl === 'string') {
    try {
      const address = new URL(rawUrl);
      if (address.origin === 'https://www.vinted.de' && validPath.test(address.pathname))
        return address.pathname;
    } catch {
      // Ungültige Adressen fallen auf die numerische Artikelkennung zurück.
    }
  }
  return `/items/${id}`;
}

export async function readDirectPublicationAge(
  source: VintedDirectReader,
  path: string,
  expectedId: string,
  context?: SourceReadContext,
): Promise<{ publicationAgeLabel: string | null; stop: boolean }> {
  if (context) context.count++;
  const response = await source.read(path, { optional: true });
  if (response.status === 429 || response.status === 403 || response.failure)
    return { publicationAgeLabel: null, stop: response.status === 429 || response.status === 403 };
  if (response.status !== 200 || response.isHtml !== true)
    return { publicationAgeLabel: null, stop: false };
  return {
    publicationAgeLabel: parseVintedItemPagePublicationAgeLabel(response.body, expectedId),
    stop: false,
  };
}

export const maxPublicationAgeReadsPerSync = 30;
export const maxDescriptionReadsPerSync = 30;
export const descriptionRetryInterval = 60 * 60 * 1000;
