import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, expect, it } from 'vitest';
import { verifyRelistPhotoContours } from './automatic-relist-photo-contour-agreement';
import {
  useCvObjects,
  type RelistCvMat,
  type RelistOpenCv,
} from './automatic-relist-photo-registration';

let cv: RelistOpenCv;

beforeAll(async () => {
  const asset = pathToFileURL(resolve('node_modules/.flipbase-photo-processing/opencv_js.js')).href;
  const { default: loadCv } = (await import(/* @vite-ignore */ asset)) as {
    default: () => Promise<RelistOpenCv>;
  };
  cv = await loadCv();
}, 30_000);

it('erhält ein belegtes helles Verschlussdetail und lässt die benachbarte Stofföffnung frei', () => {
  useCvObjects((keep) => {
    const mat = (type: number, ...channels: number[]) =>
      keep(new cv.Mat(48, 48, type, new cv.Scalar(...channels)));
    function paint(
      mat: RelistCvMat,
      [left, top, right, bottom]: readonly [number, number, number, number],
      ...channels: number[]
    ): void {
      cv.rectangle(
        mat,
        new cv.Point(left, top),
        new cv.Point(right, bottom),
        new cv.Scalar(...channels),
        -1,
      );
    }

    const body = [5, 5, 42, 35] as const;
    const fastener = [16, 28, 18, 33] as const;
    const opening = [28, 28, 30, 33] as const;
    const original = mat(cv.CV_8UC3, 211, 211, 211);
    const scene = mat(cv.CV_8UC3, 88, 110, 92);
    const cutout = mat(cv.CV_8UC3, 0, 0, 0);
    for (const rgb of [original, scene, cutout]) paint(rgb, body, 24, 31, 40);
    paint(original, fastener, 217, 211, 206);
    paint(scene, fastener, 218, 209, 205);
    // Die Freistellung legt das Metall etwas weiter rechts ab.
    paint(cutout, [20, 28, 22, 33], 215, 210, 204);
    paint(original, opening, 211, 211, 211);
    paint(scene, opening, 88, 110, 92);

    const prior = mat(cv.CV_8UC1, 0);
    paint(prior, body, 255);
    paint(prior, opening, 0);
    const sceneOutline = keep(prior.clone());
    const originalOutline = keep(sceneOutline.clone());
    paint(originalOutline, fastener, 0);

    verifyRelistPhotoContours(cv, original, cutout, scene, prior, originalOutline, sceneOutline);

    // Prüft die wiedergewonnene Metallfläche, die offene Stelle und den gesamten Außenrand.
    expect(originalOutline.data).toEqual(sceneOutline.data);
  });
});

it('toleriert einen schmalen Saumversatz, lehnt einen verschobenen Ärmel weiterhin ab', () => {
  useCvObjects((keep) => {
    const original = keep(new cv.Mat(80, 80, cv.CV_8UC3, new cv.Scalar(100, 100, 100)));
    const newOutline = () => keep(new cv.Mat(80, 80, cv.CV_8UC1, new cv.Scalar(0)));
    const outline = newOutline();
    const copyOutline = (source: RelistCvMat) => {
      const copy = newOutline();
      copy.data.set(source.data);
      return copy;
    };
    const paint = (mask: RelistCvMat, left: number, top: number, right: number, bottom: number) => {
      cv.rectangle(
        mask,
        new cv.Point(left, top),
        new cv.Point(right, bottom),
        new cv.Scalar(255),
        -1,
      );
    };
    paint(outline, 16, 10, 52, 48);
    paint(outline, 52, 14, 63, 45);
    const prior = copyOutline(outline);
    const withDrift = copyOutline(outline);
    paint(withDrift, 16, 48, 52, 53);
    const withShiftedSleeve = copyOutline(withDrift);
    paint(withShiftedSleeve, 52, 45, 63, 60);

    const verify = (scene: RelistCvMat, comparisonRadius?: number) =>
      verifyRelistPhotoContours(
        cv,
        original,
        original,
        original,
        prior,
        outline,
        scene,
        comparisonRadius,
      );
    expect(() => verify(withDrift)).toThrow('nicht sicher zugeordnet');
    expect(() => verify(withDrift, 7)).not.toThrow();
    expect(() => verify(withShiftedSleeve, 7)).toThrow('nicht sicher zugeordnet');
  });
});
