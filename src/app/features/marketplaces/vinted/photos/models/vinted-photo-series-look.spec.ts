import { describe, expect, it } from 'vitest';
import { emptyVintedListingPhotoAdjustment } from './vinted-listing-photo-options';
import {
  NEUTRAL_PHOTO_LOOK,
  isNeutralPhotoLook,
  openedPhotoSeriesLook,
  photoLook,
  photosWithChangedLook,
  storedPhotoSeriesLook,
} from './vinted-photo-series-look';

const neutral = emptyVintedListingPhotoAdjustment();
const warm = { ...neutral, warmth: 12 };

describe('Optik einer Fotoreihe', () => {
  it('öffnet gespeicherte Bildkennungen und speichert nur Fotos dieses Inserats', () => {
    const opened = openedPhotoSeriesLook({
      resize: 1600,
      crops: { '1': { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 } },
      photoAdjustments: { '1': warm },
    });
    expect(opened).toEqual({ resize: 1600, photoAdjustments: { 'fb:1': warm } });
    const look = { ...opened, photoAdjustments: { 'fb:1': warm, 'fb:9': warm } };
    expect(storedPhotoSeriesLook(look, ['fb:1', 'fb:2'])).toEqual({
      resize: 1600,
      photoAdjustments: { '1': warm },
    });
  });

  it('behält neutrale Werte eines Fotos, wenn die Reihe insgesamt verändert ist', () => {
    const look = { resize: null, adjustments: warm, photoAdjustments: { 'fb:1': neutral } };
    expect(storedPhotoSeriesLook(look, ['fb:1']).photoAdjustments).toEqual({ '1': neutral });
    expect(photoLook(look, 'fb:1')).toEqual({ resize: null });
    expect(photoLook(look, 'fb:2')).toEqual({ resize: null, adjustments: warm });
  });

  it('nennt nur Fotos, deren Ausgabe sich wirklich ändert', () => {
    const photos = ['fb:1', 'fb:2'];
    expect(
      photosWithChangedLook(
        NEUTRAL_PHOTO_LOOK,
        { resize: null, photoAdjustments: { 'fb:2': warm } },
        photos,
      ),
    ).toEqual(['fb:2']);
    expect(
      photosWithChangedLook(NEUTRAL_PHOTO_LOOK, { resize: null, border: 'small' }, photos),
    ).toEqual(photos);
    const disguised = { resize: null, filter: 'none' as const, adjustments: neutral };
    expect(isNeutralPhotoLook(disguised)).toBe(true);
    expect(photosWithChangedLook(NEUTRAL_PHOTO_LOOK, disguised, photos)).toEqual([]);
  });
});
