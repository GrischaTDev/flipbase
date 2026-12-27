import { describe, expect, it } from 'vitest';
import { compositeRelistPhoto } from './relist-photo-composite';

function grayPixels(values: number[]) {
  return Uint8ClampedArray.from(values.flatMap((gray) => [gray, gray, gray, 255]));
}

function maskPixels(alphas: number[]) {
  return Uint8ClampedArray.from(alphas.flatMap((alpha) => [0, 0, 0, alpha]));
}

describe('Zusammensetzen eines Relistfotos', () => {
  it('entfernt den alten hellen oder dunklen Untergrund aus einer weichen Schnürkante', () => {
    for (const [oldFloor, newFloor] of [
      [240, 30],
      [30, 240],
    ] as const) {
      const lace = 90;
      const coverage = [0, 85, 255, 170, 0];
      const overFloor = (alpha: number, floor: number) =>
        Math.round((lace * alpha + floor * (255 - alpha)) / 255);
      const original = grayPixels(coverage.map((alpha) => overFloor(alpha, oldFloor)));
      // Auch die KI hat an der Maske einen eigenen, andersfarbigen Rand gezeichnet.
      const edit = grayPixels([newFloor, 180, 190, 170, newFloor]);
      compositeRelistPhoto(original, maskPixels(coverage), edit, 5);
      expect(edit).toEqual(grayPixels(coverage.map((alpha) => overFloor(alpha, newFloor))));
    }
  });

  it('erhält Etikettfarben, Löcher, Kontaktschatten und Bildrand an denselben Positionen', () => {
    const original = Uint8ClampedArray.of(11, 40, 208, 255, 200, 30, 61, 255, 97, 142, 21, 255);
    const edit = grayPixels([70, 32, 215]);
    compositeRelistPhoto(original, maskPixels([255, 0, 255]), edit, 3);
    expect(edit).toEqual(Uint8ClampedArray.of(11, 40, 208, 255, 32, 32, 32, 255, 97, 142, 21, 255));
  });

  it('berücksichtigt eine bereits transparente PNG-Kante genau einmal', () => {
    const original = Uint8ClampedArray.of(0, 0, 0, 0, 210, 120, 60, 85);
    const edit = grayPixels([30, 120]);
    compositeRelistPhoto(original, maskPixels([0, 85]), edit, 2);
    expect(edit).toEqual(Uint8ClampedArray.of(30, 30, 30, 255, 90, 60, 40, 255));
  });

  it('verwendet bei breiter Teiltransparenz ohne lokale Referenz die KI-Vorschau zum Mischen', () => {
    const original = grayPixels([120, 120, 120]);
    const edit = grayPixels([30, 30, 30]);
    compositeRelistPhoto(original, maskPixels([85, 85, 85]), edit, 1);
    expect(edit).toEqual(grayPixels([60, 60, 60]));
  });

  it('mischt einen durchscheinenden Stoff nur am nahen Saum mit dem gemessenen Untergrund', () => {
    const size = 32;
    const coverage = Array<number>(size * size).fill(85);
    const source = grayPixels(coverage.map(() => 180));
    const edit = grayPixels(coverage.map(() => 60));
    const clear = 15 * size + 21;
    coverage[clear] = 0;
    source.fill(240, clear * 4, clear * 4 + 3);
    edit.fill(30, clear * 4, clear * 4 + 3);
    compositeRelistPhoto(source, maskPixels(coverage), edit, size);
    expect(edit[4 * (clear - 6 * size)]).toBe(40);
    expect(edit[4 * (clear - 7 * size)]).toBe(100);
  });
});
