import {
  resolveVintedListingEditIntent,
  type VintedListingEditIntent,
} from '../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import { required } from './marketplace-account-action-context.ts';
import { isLocalPhotoList } from './marketplace-account-action-payload.ts';
import {
  croppedVintedListingPhotoIndexes,
  matchesCroppedVintedListingPhotos,
  sameVintedListingPhotoAssets,
  sameVintedListingPhotos,
  type VintedListingPhotoArrangement,
} from './vinted-browser-listing-photo-order.ts';

export function sameJson(left: unknown, right: unknown): boolean {
  const normalized = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(normalized)
      : input && typeof input === 'object'
        ? Object.fromEntries(
            Object.entries(input)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, value]) => [key, normalized(value)]),
          )
        : input;
  return JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));
}

/** Gespeicherte Fotos gegen die gewünschte Anordnung; Zuschnitte verlangen neue Fotos. */
export function savedPhotosMatch(
  saved: readonly string[],
  photos: VintedListingPhotoArrangement,
): boolean {
  return croppedVintedListingPhotoIndexes(photos).length > 0
    ? matchesCroppedVintedListingPhotos(saved, photos)
    : sameVintedListingPhotoAssets(saved, photos.desired, photos.base);
}

export function isPhotoOnlyListingEdit(
  intent: VintedListingEditIntent,
  accountId: string,
  externalId: string,
): boolean {
  const { base, fields, initialFields, categoryEdit, extras, photos } = intent;
  if (
    !base ||
    !photos ||
    photos.crops ||
    photos.assets ||
    (sameVintedListingPhotos(photos.base, photos.desired) && !photos.replacements) ||
    categoryEdit ||
    extras ||
    !sameJson(fields, initialFields)
  )
    return false;
  try {
    const resolved = resolveVintedListingEditIntent(intent, {
      ...base,
      externalAccountId: accountId,
      externalId,
      aiPhoto: false,
      bump: false,
    });
    return sameJson(base.content, resolved.content);
  } catch {
    return false;
  }
}
/** Für reine lokale Fotoänderungen reicht das geordnete Raster. Vor dem Klick
 * prüft die Bearbeitungsmaske die Ausgangsdaten erneut. */
export async function readEditSource(
  browser: BrowserInfo,
  account: string,
  external: string,
  authorize: () => Promise<void>,
  intent?: VintedListingEditIntent,
) {
  if (
    intent?.base &&
    intent.photos &&
    isLocalPhotoList(intent.photos.base) &&
    browser.readListingPhotoUrls &&
    isPhotoOnlyListingEdit(intent, account, external)
  ) {
    const photoUrls = await browser.readListingPhotoUrls(
      account,
      external,
      authorize,
      intent.base.content,
    );
    if (photoUrls)
      return {
        ...intent.base,
        externalAccountId: account,
        externalId: external,
        aiPhoto: false,
        bump: false,
        photoUrls,
      };
  }
  return required(browser.readListingContent)(account, external, authorize);
}
