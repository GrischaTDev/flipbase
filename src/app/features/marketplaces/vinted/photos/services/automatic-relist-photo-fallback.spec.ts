import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { markRelistPhotoTransparentGaps } from './automatic-relist-photo-edge-details';
import {
  composeVerifiedPriorFallback,
  estimateFallbackTranslation,
  verifyForegroundConsistency,
  type RelistImageDataFactory,
} from './automatic-relist-photo-fallback';
import {
  useCvObjects,
  type RelistCvMat,
  type RelistOpenCv,
} from './automatic-relist-photo-registration';

let cv: RelistOpenCv;

const createNodePixelBuffer: RelistImageDataFactory = (width, height, data) =>
  ({
    width,
    height,
    data: data ?? new Uint8ClampedArray(width * height * 4),
    colorSpace: 'srgb',
  }) as ReturnType<RelistImageDataFactory>;

beforeAll(async () => {
  const asset = pathToFileURL(resolve('node_modules/.flipbase-photo-processing/opencv_js.js')).href;
  const { default: loadCv } = (await import(/* @vite-ignore */ asset)) as {
    default: () => Promise<RelistOpenCv>;
  };
  cv = await loadCv();
}, 30_000);

function paintRect(
  mat: RelistCvMat,
  x: number,
  y: number,
  width: number,
  height: number,
  channels: readonly number[],
): void {
  cv.rectangle(
    mat,
    new cv.Point(x, y),
    new cv.Point(x + width - 1, y + height - 1),
    new cv.Scalar(...channels),
    -1,
  );
}

function paintFloralPatternBackground(mat: RelistCvMat): void {
  const { cols, rows, data } = mat;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const offset = (y * cols + x) * 3;
      const blossom = ((x % 14) - 7) ** 2 + ((y % 14) - 7) ** 2 < 16;
      const leaf = (x + 7) % 14 < 4 && (y + 5) % 14 < 5;
      if (blossom) {
        data[offset] = 228;
        data[offset + 1] = 165;
        data[offset + 2] = 185;
      } else if (leaf) {
        data[offset] = 122;
        data[offset + 1] = 158;
        data[offset + 2] = 114;
      } else {
        data[offset] = 244;
        data[offset + 1] = 240;
        data[offset + 2] = 232;
      }
    }
  }
}

describe('automatic-relist-photo-fallback', () => {
  it('öffnet eine versetzte Lücke nur mit passenden Farbproben beider Untergründe', () => {
    useCvObjects((keep) => {
      const size = 64;
      const original = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(160, 155, 150)));
      const scene = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(145, 180, 205)));
      const cutout = keep(new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(0)));
      const outline = keep(new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(0)));
      const gaps = keep(new cv.Mat());
      // Ein Pixel Versatz und eine durch das Nachzeichnen geschlossene Öffnung.
      paintRect(cutout, 20, 10, 21, 32, [255]);
      paintRect(cutout, 28, 10, 4, 32, [0]);
      paintRect(outline, 20, 10, 21, 32, [255]);
      for (const rgb of [original, scene]) {
        paintRect(rgb, 20, 10, 9, 32, [60, 35, 25]);
        paintRect(rgb, 33, 10, 8, 32, [60, 35, 25]);
      }
      paintRect(original, 30, 20, 1, 1, [60, 35, 25]);
      paintRect(scene, 30, 21, 1, 1, [60, 35, 25]);
      markRelistPhotoTransparentGaps(cv, cutout, outline, gaps, original, scene);
      const gapAt = (x: number, y: number) => gaps.data[y * size + x];
      expect(gapAt(29, 22)).toBe(255);
      expect(gapAt(32, 22)).toBe(255);
      expect(gapAt(28, 22)).toBe(0);
      expect(gapAt(30, 20)).toBe(0);
      expect(gapAt(30, 21)).toBe(0);
    });
  });

  it.each([0, 72])('lässt den Zwischenraum zwischen Fransen bei Alpha %i frei', (opacity) => {
    useCvObjects((keep) => {
      const size = 160;
      const original = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(244, 240, 232)));
      const cutout = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(0, 0, 0)));
      const scene = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(73, 123, 80)));
      const mask = keep(new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(0)));
      paintFloralPatternBackground(original);
      for (const [x, y, width, height] of [
        [40, 36, 80, 68],
        [69, 104, 7, 20],
        [77, 104, 7, 20],
      ] as const) {
        for (const rgb of [original, cutout, scene])
          paintRect(rgb, x, y, width, height, [61, 36, 77]);
        paintRect(mask, x, y, width, height, [255]);
      }

      paintRect(mask, 76, 104, 1, 20, [opacity]);
      // Ein querliegender Faden bleibt auch bei unsicherer Maske sichtbar.
      for (const rgb of [original, scene]) paintRect(rgb, 76, 110, 1, 1, [61, 36, 77]);
      const analysis = composeVerifiedPriorFallback(cv, {
        originalRgb: original,
        cutoutRgb: cutout,
        sceneRgb: scene,
        providerAlpha: mask,
        confidence: mask,
        keepSceneDetail: true,
        createImageData: createNodePixelBuffer,
      });

      const alphaAt = (x: number) => analysis.alpha.data[(114 * size + x) * 4 + 3];
      expect(alphaAt(72)).toBe(255);
      expect(alphaAt(80)).toBe(255);
      expect(alphaAt(76)).toBe(0);
      if (opacity) expect(analysis.alpha.data[(110 * size + 76) * 4 + 3]).toBeGreaterThan(0);
      expect(analysis.background.data[(114 * size + 76) * 4 + 1]).toBe(123);
    });
  });

  it('verarbeitet einen glatten einfarbigen Artikel auf stark gemusterter Bettwäsche trotz kleinem Versatz', () => {
    useCvObjects((keep) => {
      const size = 160;
      const original = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(215, 212, 206)));
      const cutout = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(0, 0, 0)));
      const scene = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(244, 240, 232)));
      paintFloralPatternBackground(scene);

      // Glatter, einfarbiger Artikel (keine ORB-Textur), in der Szene leicht wärmer und 3 px versetzt.
      paintRect(original, 40, 36, 80, 88, [64, 92, 134]);
      paintRect(cutout, 40, 36, 80, 88, [64, 92, 134]);
      paintRect(scene, 43, 38, 80, 88, [72, 99, 141]);

      const alpha = keep(new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(0)));
      paintRect(alpha, 40, 36, 80, 88, [255]);

      const analysis = composeVerifiedPriorFallback(cv, {
        originalRgb: original,
        cutoutRgb: cutout,
        sceneRgb: scene,
        providerAlpha: alpha,
        confidence: alpha,
        keepSceneDetail: true,
        createImageData: createNodePixelBuffer,
      });

      // Artikel-Zentrum bleibt vollständig geschützt, Hintergrund ist frei für die Bettwäsche.
      const centerAlpha = analysis.alpha.data[(80 * size + 80) * 4 + 3];
      const cornerAlpha = analysis.alpha.data[(8 * size + 8) * 4 + 3];
      expect(centerAlpha).toBe(255);
      expect(cornerAlpha).toBe(0);
      expect(analysis.detail).toBeDefined();
    });
  });

  it('lehnt eine Szene mit großem übermalten Artikelabschnitt zuverlässig ab', () => {
    useCvObjects((keep) => {
      const size = 160;
      const original = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(50, 69, 96)));
      const cutout = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(0, 0, 0)));
      const scene = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(117, 187, 88)));

      paintRect(original, 40, 40, 80, 80, [179, 65, 44]);
      paintRect(cutout, 40, 40, 80, 80, [179, 65, 44]);
      paintRect(scene, 40, 40, 80, 80, [179, 65, 44]);
      // Übermalt einen 22x22-Block im Artikel mit der Hintergrundfarbe (wie incompleteBackground).
      paintRect(scene, 88, 86, 22, 22, [117, 187, 88]);

      const alpha = keep(new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(0)));
      paintRect(alpha, 40, 40, 80, 80, [255]);

      expect(() => verifyForegroundConsistency(cv, original, scene, alpha)).toThrow(
        'nicht sicher zugeordnet',
      );
      expect(() =>
        composeVerifiedPriorFallback(cv, {
          originalRgb: original,
          cutoutRgb: cutout,
          sceneRgb: scene,
          providerAlpha: alpha,
          confidence: alpha,
          keepSceneDetail: false,
          createImageData: createNodePixelBuffer,
        }),
      ).toThrow('nicht sicher zugeordnet');
    });
  });

  it('lehnt eine stark verschobene Szene jenseits des Suchbereichs ab', () => {
    useCvObjects((keep) => {
      const size = 160;
      const original = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(220, 220, 220)));
      const scene = keep(new cv.Mat(size, size, cv.CV_8UC3, new cv.Scalar(220, 220, 220)));
      paintRect(original, 30, 30, 60, 60, [42, 74, 128]);
      paintRect(scene, 78, 72, 60, 60, [42, 74, 128]);

      const alpha = keep(new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(0)));
      paintRect(alpha, 30, 30, 60, 60, [255]);

      expect(() => estimateFallbackTranslation(cv, original, scene, alpha)).toThrow(
        'nicht sicher zugeordnet',
      );
    });
  });
});
