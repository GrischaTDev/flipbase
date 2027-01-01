/** Schlüssel eines zusätzlichen Fotos, das Vinted noch nicht kennt. */
const ADDED_PHOTO = /^added:[A-Za-z0-9-]{1,64}$/;

export function isAddedPhoto(key: string): boolean {
  return ADDED_PHOTO.test(key);
}

export function newAddedPhotoKey(): string {
  return `added:${crypto.randomUUID()}`;
}
