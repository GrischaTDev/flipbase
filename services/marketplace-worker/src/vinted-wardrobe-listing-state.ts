import { parseVintedAccountBan } from './vinted-account-ban.ts';
import { parseVintedAccountIdentity } from './vinted-browser-reader.ts';
import { VintedDirectReader } from './vinted-direct-reader.ts';
import { publicationState, wardrobePath } from './vinted-publication-import.ts';
import { countOrNull, identifierOrNull, recordOrNull } from './vinted-response-values.ts';
import { readVintedJson, type VintedReadSource } from './vinted-source-read.ts';

/** Gleiche Quelle und Statusregeln wie beim Kontoabgleich, begrenzt auf ein neues Inserat. */
export async function readVintedWardrobeListingState(
  source: VintedDirectReader,
  accountId: string,
  externalId: string,
  title: string,
  authorize: () => Promise<void>,
): Promise<'active' | 'processing' | 'unknown'> {
  if (!identifierOrNull(accountId) || !identifierOrNull(externalId) || !title.trim())
    return 'unknown';
  await authorize();
  const profile = await readVintedJson(source, '/api/v2/users/current');
  if (
    parseVintedAccountIdentity(profile)?.id !== accountId ||
    parseVintedAccountBan(profile)?.banned
  )
    return 'unknown';
  return (
    (await findVintedWardrobeListingState(source, accountId, externalId, title, authorize)) ??
    'unknown'
  );
}

/** Das angemeldete Konto ist bereits geprüft. Nur bei fehlender Kennung bleibt der Artikelfilter als Ausweichweg. */
export async function findVintedWardrobeListingState(
  source: VintedReadSource,
  accountId: string,
  externalId: string,
  title: string,
  authorize: () => Promise<void>,
): Promise<'active' | 'processing' | 'unknown' | null> {
  // Frische Inserate stehen meist auf der ersten Seite. Nie das gesamte Konto einlesen.
  for (let number = 1; number <= 3; number++) {
    await authorize();
    const page = recordOrNull(await readVintedJson(source, wardrobePath(accountId, number)));
    const items = page?.['items'];
    if (!Array.isArray(items)) return 'unknown';
    const matches = items
      .map(recordOrNull)
      .filter((item) => identifierOrNull(item?.['id']) === externalId);
    const item = matches[0];
    if (item) {
      if (
        matches.length !== 1 ||
        identifierOrNull(item['user_id']) !== accountId ||
        item['title'] !== title
      )
        return 'unknown';
      const state = publicationState(item);
      return state === 'active' || state === 'processing' ? state : 'unknown';
    }
    const pages = countOrNull(recordOrNull(page?.['pagination'])?.['total_pages']);
    if (!pages || number >= pages) break;
  }
  return null;
}
