import { vintedListingPhotoAssetKey } from './vinted-listing-contracts.ts';
import { directPhotoFolder } from './vinted-listing-photo-variants.ts';

/** Übertragene Aufträge und Antworten sind auf beiden Seiten der Sitzung ungeprüfte Daten. */
export function commandRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Ungültiger Browserauftrag');
  return input as Record<string, unknown>;
}
export function required<T>(operation: T | undefined): T {
  if (operation === undefined) throw new Error('Browseraktion fehlt');
  return operation;
}
export function text(input: unknown, limit = 65536): string {
  if (typeof input !== 'string' || input.length > limit) throw new Error('Ungültiger Browsertext');
  return input;
}
export function identifier(input: unknown): string {
  const result = text(input, 32);
  if (!/^[1-9][0-9]*$/.test(result)) throw new Error('Ungültige Vinted-Kennung');
  return result;
}

export function photoReceipt(input: unknown, prepared = false): readonly string[] {
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > 20 ||
    input.some(
      (url) =>
        typeof url !== 'string' ||
        url.length > 2000 ||
        !(vintedListingPhotoAssetKey(url) || (prepared && directPhotoFolder(url))),
    ) ||
    new Set(input).size !== input.length
  )
    throw new Error('Ungültiger Fotobeleg');
  return input;
}

export function accountIdentity(input: unknown) {
  const result = commandRecord(input);
  if (Object.keys(result).some((key) => !['id', 'username'].includes(key)))
    throw new Error('Ungültige Kontoidentität');
  return { id: identifier(result.id), username: text(result.username, 120) };
}

export function savedStatus(input: unknown) {
  if (typeof input !== 'string' || !['confirmed', 'unconfirmed', 'conflict'].includes(input))
    throw new Error('Ungültiges Speicherergebnis');
  return input;
}
