import { describe, expect, it } from 'vitest';
import { detectLabelCrop, isFullPageCrop, recommendLabelRotation } from './shipping-label-crop';
import { FULL_PAGE_CROP } from './shipping-label-formats';

function createBlankPage(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  return data;
}

function fillRect(
  rgba: Uint8ClampedArray,
  pageWidth: number,
  x: number,
  y: number,
  w: number,
  h: number,
  gray = 0,
): void {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) {
      const idx = (row * pageWidth + col) * 4;
      rgba[idx] = gray;
      rgba[idx + 1] = gray;
      rgba[idx + 2] = gray;
      rgba[idx + 3] = 255;
    }
  }
}

describe('detectLabelCrop', () => {
  it('schneidet ein oben links platziertes Etikett aus einer A4-Seite sauber aus', () => {
    const width = 400;
    const height = 600;
    const rgba = createBlankPage(width, height);
    fillRect(rgba, width, 20, 30, 180, 260, 10);

    const crop = detectLabelCrop(rgba, width, height);

    expect(isFullPageCrop(crop)).toBe(false);
    expect(crop.x).toBeGreaterThanOrEqual(0.02);
    expect(crop.x).toBeLessThanOrEqual(0.06);
    expect(crop.y).toBeGreaterThanOrEqual(0.03);
    expect(crop.y).toBeLessThanOrEqual(0.06);
    expect(crop.x + crop.width).toBeGreaterThanOrEqual(0.5);
    expect(crop.x + crop.width).toBeLessThanOrEqual(0.56);
    expect(crop.y + crop.height).toBeGreaterThanOrEqual(0.48);
    expect(crop.y + crop.height).toBeLessThanOrEqual(0.54);
  });

  it('entfernt eine dünne abgetrennte Fußzeile auf einer A4-Seite', () => {
    const width = 400;
    const height = 600;
    const rgba = createBlankPage(width, height);
    // Hauptetikett in der oberen Hälfte.
    fillRect(rgba, width, 30, 30, 340, 250, 0);
    // Dünner Falthinweis ganz unten, durch großen weißen Abstand getrennt.
    fillRect(rgba, width, 80, 560, 240, 8, 20);

    const crop = detectLabelCrop(rgba, width, height);

    expect(crop.y + crop.height).toBeLessThan(0.55);
  });

  it('hält zwei große Etikettenblöcke zusammen und schneidet keinen Teil ab', () => {
    const width = 400;
    const height = 600;
    const rgba = createBlankPage(width, height);
    fillRect(rgba, width, 40, 40, 320, 180, 0);
    fillRect(rgba, width, 40, 290, 320, 180, 0);

    const crop = detectLabelCrop(rgba, width, height);

    expect(crop.y).toBeLessThan(0.08);
    expect(crop.y + crop.height).toBeGreaterThan(0.78);
  });

  it('fällt bei einer komplett weißen Seite sicher auf die ganze Seite zurück', () => {
    const rgba = createBlankPage(200, 300);
    expect(detectLabelCrop(rgba, 200, 300)).toEqual(FULL_PAGE_CROP);
  });
});

describe('recommendLabelRotation', () => {
  it('dreht ein querformatiges Etikett für 100×150 mm automatisch um 90 Grad', () => {
    expect(recommendLabelRotation(600, 380, 100, 150)).toBe(90);
  });

  it('lässt ein hochformatiges Etikett für 100×150 mm ungedreht', () => {
    expect(recommendLabelRotation(380, 600, 100, 150)).toBe(0);
  });

  it('dreht ein quadratisches Ziellabel (100×100 mm) nicht automatisch', () => {
    expect(recommendLabelRotation(600, 350, 100, 100)).toBe(0);
  });
});
