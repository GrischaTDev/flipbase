export function isVintedListingPhotoUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /^images[0-9]*\.vinted\.net$/.test(url.hostname);
  } catch {
    return false;
  }
}

const galleryPhoto =
  /^https:\/\/images[1-9][0-9]*\.vinted\.net\/t\/([A-Za-z0-9_-]{33})\/f800\/[a-f0-9]{8}\.jpeg(?:\?s=[a-fA-F0-9]{40})?$/;
const editPhoto =
  /^https:\/\/images[1-9][0-9]*\.vinted\.net\/tc\/([A-Za-z0-9_-]{33})\/f800\/[0-9]{10}\.webp(?:\?s=[a-fA-F0-9]{40})?$/;

/** Der Kleiderschrank und die Maske liefern für dieselbe Datei zwei unterschiedlich benannte Ausgaben. */
export function matchingVintedListingPhotoAliasFolder(left: string, right: string): string | null {
  const folder = galleryPhoto.exec(left)?.[1];
  if (folder) return editPhoto.exec(right)?.[1] === folder ? folder : null;
  const editFolder = editPhoto.exec(left)?.[1];
  return editFolder && galleryPhoto.exec(right)?.[1] === editFolder ? editFolder : null;
}

/** Interner Beleg des direkten Vinted-Bilderdienstes, keine abrufbare URL. */
export function directPhotoFolder(value: string): string | null {
  return /^id:([A-Za-z0-9_-]{33})$/.exec(value)?.[1] ?? null;
}

export function vintedListingPhotoFolder(address: string): string | null {
  if (address.startsWith('id:')) return directPhotoFolder(address);
  // Auch eine unbekannte Ausgabe im selben Ordner macht eine Aliaszuordnung mehrdeutig.
  if (!isVintedListingPhotoUrl(address)) return null;
  return /^\/tc?\/([A-Za-z0-9_-]{33})\//.exec(new URL(address).pathname)?.[1] ?? null;
}

export function hasUniqueVintedListingPhotoFolder(
  folder: string,
  urls: readonly string[],
): boolean {
  return urls.filter((url) => vintedListingPhotoFolder(url) === folder).length === 1;
}
