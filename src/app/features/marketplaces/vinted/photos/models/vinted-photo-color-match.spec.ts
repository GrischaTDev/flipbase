import { describe, expect, it } from 'vitest';
import { emptyVintedListingPhotoAdjustment } from './vinted-listing-photo-options';
import {
  RELIABLE_PHOTO_COLOR_OVERLAP,
  adjustmentForColorMatch,
  matchPhotoColors,
  measurePhotoColors,
  photoAdjustmentGains,
} from './vinted-photo-color-match';

type Rgb = readonly [number, number, number];
interface Scene {
  readonly background: Rgb;
  readonly garment: Rgb;
  readonly garmentShare: number;
  readonly cast?: Rgb;
  readonly seed?: number;
}

/** Artikel auf gemeinsamem Untergrund, mit Falten, Lichtabfall und Sensorrauschen. */
function photo({ background, garment, garmentShare, cast = [1, 1, 1], seed = 1 }: Scene) {
  const size = 96;
  const pixels = new Uint8ClampedArray(size * size * 4);
  let state = seed;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const half = (size * Math.sqrt(garmentShare)) / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const inside = Math.abs(x - size / 2) < half && Math.abs(y - size / 2) < half;
      const fold = inside ? 1 + 0.14 * Math.sin(x / 4 + y / 9 + seed) : 1;
      const light = (0.9 + (0.15 * (x + y)) / (2 * size)) * fold;
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel++)
        pixels[offset + channel] =
          (inside ? garment : background)[channel]! * light * cast[channel]! +
          (random() - 0.5) * 10;
      pixels[offset + 3] = 255;
    }
  return measurePhotoColors(pixels);
}

const neutral = emptyVintedListingPhotoAdjustment();
const wood: Rgb = [176, 150, 122];
const white: Rgb = [205, 203, 198];
const shirt: Rgb = [62, 84, 128];

describe('Farben angleichen', () => {
  it.each<[string, Rgb]>([
    ['gelblich', [1.07, 1.0, 0.84]],
    ['rötlich', [1.12, 0.96, 0.95]],
    ['grünlich und dunkler', [0.8, 0.88, 0.8]],
    ['heller und kühler', [1.04, 1.08, 1.17]],
  ])('gleicht ein Foto an, das %s ist', (_, cast) => {
    for (const background of [wood, white]) {
      const match = matchPhotoColors(
        photo({ background, garment: shirt, garmentShare: 0.35 }),
        photo({ background, garment: shirt, garmentShare: 0.55, cast, seed: 7 }),
      )!;
      expect(match.overlap).toBeGreaterThan(RELIABLE_PHOTO_COLOR_OVERLAP);
      expect(match.red * cast[0]).toBeCloseTo(1, 1);
      expect(Math.abs(match.red * cast[0] - 1)).toBeLessThan(0.025);
      expect(Math.abs(match.green * cast[1] - 1)).toBeLessThan(0.025);
      expect(Math.abs(match.blue * cast[2] - 1)).toBeLessThan(0.025);
      const result = photoAdjustmentGains(adjustmentForColorMatch(match, neutral, neutral));
      expect(result.red).toBeCloseTo(match.red, 1);
      expect(result.green).toBeCloseTo(match.green, 1);
      expect(result.blue).toBeCloseTo(match.blue, 1);
    }
  });

  it('lässt ein bereits passendes Foto praktisch unverändert', () => {
    const match = matchPhotoColors(
      photo({ background: wood, garment: shirt, garmentShare: 0.3 }),
      photo({ background: wood, garment: shirt, garmentShare: 0.6, seed: 5 }),
    )!;
    const result = adjustmentForColorMatch(match, neutral, neutral);
    expect(Math.abs(result.exposure)).toBeLessThanOrEqual(3);
    expect(Math.abs(result.warmth)).toBeLessThanOrEqual(3);
    expect(Math.abs(result.tint ?? 0)).toBeLessThanOrEqual(3);
  });

  it('hält auch einfarbige Motive ohne Farbunterschiede für vergleichbar', () => {
    const grey: Rgb = [120, 120, 122];
    const match = matchPhotoColors(
      photo({ background: white, garment: grey, garmentShare: 0.35 }),
      photo({
        background: white,
        garment: grey,
        garmentShare: 0.6,
        cast: [1.07, 1, 0.84],
        seed: 7,
      }),
    )!;
    expect(match.overlap).toBeGreaterThan(0.9);
    const plain = measurePhotoColors(
      Uint8ClampedArray.from({ length: 96 * 96 * 4 }, (_, index) => (index % 4 === 3 ? 255 : 150)),
    );
    expect(matchPhotoColors(plain, plain)!.overlap).toBeCloseTo(1);
  });

  it('meldet Nahaufnahmen ohne gemeinsame Farben als unsicher', () => {
    const match = matchPhotoColors(
      photo({ background: wood, garment: shirt, garmentShare: 0.4 }),
      photo({ background: [225, 222, 214], garment: [150, 30, 34], garmentShare: 0.45, seed: 3 }),
    )!;
    expect(match.overlap).toBeLessThan(RELIABLE_PHOTO_COLOR_OVERLAP);
  });

  it('berücksichtigt die Regler der Referenz und behält die übrigen Regler des Fotos', () => {
    const result = adjustmentForColorMatch(
      { red: 1, green: 1, blue: 1 },
      { ...neutral, exposure: 10, warmth: 8, tint: -6 },
      { ...neutral, exposure: -20, sharpness: 30, straighten: 1.5, flipX: true },
    );
    expect(result).toEqual({
      ...neutral,
      exposure: 10,
      warmth: 8,
      tint: -6,
      sharpness: 30,
      straighten: 1.5,
      flipX: true,
    });
  });

  it('bleibt bei starken Abweichungen innerhalb der Reglergrenzen', () => {
    expect(adjustmentForColorMatch({ red: 3, green: 1, blue: 1 }, neutral, neutral)).toMatchObject({
      exposure: 50,
      warmth: 50,
      tint: 50,
    });
    expect(
      matchPhotoColors(
        measurePhotoColors(new Uint8ClampedArray(16)),
        photo({
          background: wood,
          garment: shirt,
          garmentShare: 0.4,
        }),
      ),
    ).toBeNull();
  });
});
