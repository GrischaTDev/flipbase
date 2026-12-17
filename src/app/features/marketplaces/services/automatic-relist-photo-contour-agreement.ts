import { AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD } from '../models/automatic-relist-photo-frame';
import {
  automaticRelistAlignmentError,
  useCvObjects,
  type RelistCvMat,
  type RelistOpenCv,
} from './automatic-relist-photo-registration';

export function verifyRelistPhotoSearchBand(
  cv: RelistOpenCv,
  prior: RelistCvMat,
  contour: RelistCvMat,
): void {
  useCvObjects((keep) => {
    const model = keep(new cv.Mat());
    cv.threshold(prior, model, 127, 255, cv.THRESH_BINARY);
    // Vom 22-Pixel-Suchbereich müssen mindestens zwei Pixel frei bleiben.
    // Sonst kann schon die fixe GrabCut-Vorgabe den vermeintlichen Rand erzeugen.
    const band = keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(41, 41)));
    const limit = keep(new cv.Mat());
    const outside = keep(new cv.Mat());
    cv.erode(model, limit, band, new cv.Point(-1, -1), 1, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.subtract(limit, contour, outside);
    if (cv.countNonZero(outside)) throw automaticRelistAlignmentError();
    cv.dilate(model, limit, band);
    cv.subtract(contour, limit, outside);
    if (cv.countNonZero(outside)) throw automaticRelistAlignmentError();
  });
}

function colorDistanceSquared(a: Uint8Array, p: number, b: Uint8Array, q: number): number {
  let sum = 0;
  for (let channel = 0; channel < 3; channel++) {
    sum += (a[p * 3 + channel]! - b[q * 3 + channel]!) ** 2;
  }
  return sum;
}

function nearestColor(
  source: Uint8Array,
  at: number,
  model: Uint8Array,
  alpha: Uint8Array,
  width: number,
  height: number,
  radius: number,
  minimumAlpha: number,
  sufficientDistance = 0,
): number {
  let best = Infinity;
  const x = at % width;
  const y = Math.floor(at / width);
  for (let py = Math.max(0, y - radius); py <= Math.min(height - 1, y + radius); py++) {
    for (let px = Math.max(0, x - radius); px <= Math.min(width - 1, x + radius); px++) {
      const sample = py * width + px;
      if (alpha[sample]! < minimumAlpha) continue;
      best = Math.min(best, colorDistanceSquared(source, at, model, sample));
      if (best <= sufficientDistance ** 2) return Math.sqrt(best);
    }
  }
  return Math.sqrt(best);
}

function recoverEnclosedDetails(
  cv: RelistOpenCv,
  original: RelistCvMat,
  cutout: RelistCvMat,
  scene: RelistCvMat,
  prior: RelistCvMat,
  sourceOutline: RelistCvMat,
  sceneOutline: RelistCvMat,
  tolerance: RelistCvMat,
): void {
  useCvObjects((keep) => {
    // Nur schmale, vom Originalumriss umschlossene Lücken kommen infrage.
    // Eine auch in der Szene sichtbare Öffnung bleibt stets offen.
    const missing = keep(new cv.Mat());
    const sceneCoverage = keep(new cv.Mat());
    cv.threshold(sceneOutline, sceneCoverage, 63, 255, cv.THRESH_BINARY);
    cv.morphologyEx(sourceOutline, missing, cv.MORPH_CLOSE, tolerance);
    cv.subtract(missing, sourceOutline, missing);
    cv.bitwise_and(missing, sceneCoverage, missing);
    if (!cv.countNonZero(missing)) return;
    const labels = keep(new cv.Mat());
    const count = cv.connectedComponents(missing, labels, 8, cv.CV_32S);
    const sizes = new Uint32Array(count);
    const confirmed = new Uint32Array(count);
    const { rows: height, cols: width, data: source } = original;
    const reference = cutout.data;
    const generated = scene.data;
    const projectedAlpha = prior.data;
    const sourceMask = sourceOutline.data;
    const sceneMask = sceneOutline.data;
    const regions = labels.data32S;
    for (let at = 0; at < regions.length; at++) {
      const region = regions[at]!;
      if (!region) continue;
      sizes[region] = sizes[region]! + 1;
      const match = nearestColor(source, at, generated, sceneMask, width, height, 1, 255);
      if (
        match > 40 ||
        nearestColor(
          source,
          at,
          reference,
          projectedAlpha,
          width,
          height,
          22,
          AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
          40,
        ) > 40
      )
        continue;
      const x = at % width;
      const y = Math.floor(at / width);
      let exterior = 0;
      let similar = 0;
      // Die Nachbarfläche muss sich beim Hintergrundtausch deutlich stärker
      // verändert haben als das Detail. Gleiche Hintergrundfarben sind kein Beleg.
      for (let dy = -15; dy <= 15; dy += 3) {
        for (let dx = -15; dx <= 15; dx += 3) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
          const sample = at + dy * width + dx;
          if (sourceMask[sample] || sceneMask[sample]) continue;
          exterior++;
          if (colorDistanceSquared(source, sample, generated, sample) <= (2 * match + 10) ** 2)
            similar++;
        }
      }
      if (exterior >= 3 && similar < 3) confirmed[region] = confirmed[region]! + 1;
    }
    for (let at = 0; at < regions.length; at++) {
      const region = regions[at]!;
      if (region && confirmed[region]! >= 3 && confirmed[region]! >= 0.8 * sizes[region]!) {
        sourceMask[at] = 255;
      }
    }
  });
}

export function verifyRelistPhotoContours(
  cv: RelistOpenCv,
  original: RelistCvMat,
  cutout: RelistCvMat,
  scene: RelistCvMat,
  originalPrior: RelistCvMat,
  originalOutline: RelistCvMat,
  sceneAlignedOutline: RelistCvMat,
  comparisonRadius = 3,
): void {
  useCvObjects((keep) => {
    const sceneOutline = keep(new cv.Mat());
    cv.threshold(sceneAlignedOutline, sceneOutline, 127, 255, cv.THRESH_BINARY);
    const tolerance = keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(7, 7)));
    const comparisonSize = comparisonRadius * 2 + 1;
    const comparisonTolerance =
      comparisonRadius === 3
        ? tolerance
        : keep(
            cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(comparisonSize, comparisonSize)),
          );
    const expanded = keep(new cv.Mat());
    const difference = keep(new cv.Mat());
    // Beide Silhouetten müssen sich an jeder Stelle gegenseitig belegen.
    // Eine hohe Gesamtüberdeckung darf einen einzelnen versetzten Ärmel nicht verdecken.
    for (const [first, second] of [
      [originalOutline, sceneOutline],
      [sceneOutline, originalOutline],
    ] as const) {
      cv.dilate(first, expanded, comparisonTolerance);
      cv.subtract(second, expanded, difference);
      if (cv.countNonZero(difference)) throw automaticRelistAlignmentError();
    }
    recoverEnclosedDetails(
      cv,
      original,
      cutout,
      scene,
      originalPrior,
      originalOutline,
      sceneAlignedOutline,
      tolerance,
    );
  });
}
