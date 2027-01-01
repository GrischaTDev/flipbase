import type { ImageCrop } from '../../../../../core/models/image-crop';
import type { VintedListingPhotoLook } from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import {
  isNeutralVintedListingPhotoAdjustment,
  isPhotoAdjustmentOverride,
  patchVintedListingPhotoAdjustment,
  emptyVintedListingPhotoAdjustment,
  type VintedListingPhotoOptions,
} from './vinted-listing-photo-options';

/** Optik der ganzen Fotoreihe ohne Zuschnitte und Hintergründe; Schlüssel wie in der Galerie. */
export type VintedPhotoSeriesLook = Pick<
  VintedListingPhotoOptions,
  'resize' | 'filter' | 'border' | 'adjustments' | 'photoAdjustments'
>;

export const NEUTRAL_PHOTO_LOOK: VintedPhotoSeriesLook = { resize: null };

const mapPhotos = (
  look: VintedPhotoSeriesLook,
  rename: (key: string) => string | null,
): VintedPhotoSeriesLook => {
  const photoAdjustments = Object.fromEntries(
    Object.entries(look.photoAdjustments ?? {}).flatMap(([key, adjustment]) => {
      const renamed = rename(key);
      return renamed !== null && isPhotoAdjustmentOverride(adjustment, look.adjustments)
        ? [[renamed, adjustment]]
        : [];
    }),
  );
  return {
    resize: look.resize,
    ...(look.filter && look.filter !== 'none' ? { filter: look.filter } : {}),
    ...(look.border && look.border !== 'none' ? { border: look.border } : {}),
    ...(isNeutralVintedListingPhotoAdjustment(look.adjustments)
      ? {}
      : { adjustments: look.adjustments }),
    ...(Object.keys(photoAdjustments).length ? { photoAdjustments } : {}),
  };
};

/** Gespeicherte Optik mit den Bildschlüsseln der geöffneten Bearbeitung. */
export function openedPhotoSeriesLook(
  options: VintedListingPhotoOptions | undefined,
): VintedPhotoSeriesLook {
  return options ? mapPhotos(options, (id) => 'fb:' + id) : NEUTRAL_PHOTO_LOOK;
}

/** Zum Speichern nur die privaten Bildkennungen der sichtbaren Fotos verwenden. */
export function storedPhotoSeriesLook(
  look: VintedPhotoSeriesLook,
  photos: readonly string[],
): VintedPhotoSeriesLook {
  return mapPhotos(look, (key) =>
    key.startsWith('fb:') && photos.includes(key) ? key.slice(3) : null,
  );
}

/** Für ein einzelnes Foto geltende Optik in fester Schlüsselreihenfolge. */
export function photoLook(look: VintedPhotoSeriesLook, photo: string): VintedListingPhotoLook {
  const { resize, filter, border, adjustments } = mapPhotos(look, () => null);
  const own = look.photoAdjustments?.[photo] ?? adjustments;
  return {
    resize,
    ...(filter ? { filter } : {}),
    ...(border ? { border } : {}),
    ...(own && !isNeutralVintedListingPhotoAdjustment(own)
      ? { adjustments: patchVintedListingPhotoAdjustment(emptyVintedListingPhotoAdjustment(), own) }
      : {}),
  };
}

export function isNeutralPhotoLook(look: VintedListingPhotoLook | VintedPhotoSeriesLook): boolean {
  return JSON.stringify(mapPhotos(look, (key) => key)) === JSON.stringify(NEUTRAL_PHOTO_LOOK);
}

/** Fotos, deren Ausgabe bei Vinted sich durch die neue Optik ändert. */
export function photosWithChangedLook(
  before: VintedPhotoSeriesLook,
  after: VintedPhotoSeriesLook,
  photos: readonly string[],
): readonly string[] {
  return photos.filter(
    (photo) => JSON.stringify(photoLook(before, photo)) !== JSON.stringify(photoLook(after, photo)),
  );
}

export const FULL_PHOTO_CROP: ImageCrop = { x: 0, y: 0, width: 1, height: 1, rotation: 0 };
