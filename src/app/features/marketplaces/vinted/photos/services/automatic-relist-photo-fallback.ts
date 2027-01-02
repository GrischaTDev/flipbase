import { AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD } from '../models/automatic-relist-photo-frame';
import type { AutomaticRelistPhotoAnalysis } from './automatic-relist-photo-composite';
import { markRelistPhotoTransparentGaps } from './automatic-relist-photo-edge-details';
import {
  automaticRelistAlignmentError,
  registerRelistPhoto,
  useCvObjects,
  type RelistAffine,
  type RelistCvMat,
  type RelistOpenCv,
} from './automatic-relist-photo-registration';

const IDENTITY_AFFINE: RelistAffine = [1, 0, 0, 0, 1, 0];
const MAX_TRANSLATION_SEARCH = 12;
const MAX_TRANSLATION_MAE = 28;
const MAX_CONSISTENCY_MAE = 26;
const PIXEL_MISMATCH_THRESHOLD = 38;
const MAX_MISMATCH_RATIO = 0.14;
const MAX_QUADRANT_MISMATCH_RATIO = 0.25;
const MAX_CONTIGUOUS_MISMATCH_RATIO = 0.025;
const MIN_CONTIGUOUS_MISMATCH_PIXELS = 96;
const MIN_PRIOR_IOU = 0.85;
const MAX_FRAME_OUTSIDE_RATIO = 0.06;
const MAX_OBJECT_OUTSIDE_RATIO = 0.06;

function invertAffine([a, b, x, c, d, y]: RelistAffine): RelistAffine {
  const denominator = a * d - b * c;
  return [d, -b, b * y - d * x, -c, a, c * x - a * y].map(
    (entry) => entry / denominator,
  ) as unknown as RelistAffine;
}

function warpMat(
  cv: RelistOpenCv,
  input: RelistCvMat,
  output: RelistCvMat,
  matrix: RelistAffine,
  border = cv.BORDER_CONSTANT,
): void {
  useCvObjects((keep) => {
    const transform = keep(cv.matFromArray(2, 3, cv.CV_64F, Array.from(matrix)));
    cv.warpAffine(
      input,
      output,
      transform,
      new cv.Size(input.cols, input.rows),
      cv.INTER_LINEAR,
      border,
    );
  });
}

function ellipseKernel(cv: RelistOpenCv, radius: number): RelistCvMat {
  const side = radius * 2 + 1;
  return cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(side, side));
}

function erodeInteriorMask(
  cv: RelistOpenCv,
  priorMask: RelistCvMat,
  radius: number,
  output: RelistCvMat,
): number {
  return useCvObjects((keep) => {
    const binary = keep(new cv.Mat());
    cv.threshold(priorMask, binary, 127, 255, cv.THRESH_BINARY);
    if (radius > 0) {
      const kernel = keep(ellipseKernel(cv, radius));
      cv.erode(
        binary,
        output,
        kernel,
        new cv.Point(-1, -1),
        1,
        cv.BORDER_CONSTANT,
        new cv.Scalar(0),
      );
    } else {
      binary.copyTo(output);
    }
    let count = cv.countNonZero(output);
    if (count < 128 && radius > 0) {
      binary.copyTo(output);
      count = cv.countNonZero(output);
    }
    return count;
  });
}

/**
 * Schätzt für glatte, merkmalsarme Artikel ohne ausreichende ORB-Punkte eine kleine
 * reine Verschiebung innerhalb des bestehenden Bildrahmens.
 */
export function estimateFallbackTranslation(
  cv: RelistOpenCv,
  sourceRgb: RelistCvMat,
  targetRgb: RelistCvMat,
  sourceMask: RelistCvMat,
): RelistAffine {
  return useCvObjects((keep) => {
    const width = sourceRgb.cols;
    const height = sourceRgb.rows;
    const interior = keep(new cv.Mat());
    const interiorCount = erodeInteriorMask(cv, sourceMask, 3, interior);
    if (interiorCount < 128) throw automaticRelistAlignmentError();

    const step = Math.max(1, Math.floor(Math.sqrt(interiorCount / 900)));
    const samples: number[] = [];
    const maskData = interior.data;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        if (maskData[y * width + x]) samples.push(x, y);
      }
    }
    if (samples.length < 64) throw automaticRelistAlignmentError();

    const src = sourceRgb.data;
    const dst = targetRgb.data;
    const evaluateShift = (dx: number, dy: number): number => {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < samples.length; i += 2) {
        const sx = samples[i]!;
        const sy = samples[i + 1]!;
        const tx = sx + dx;
        const ty = sy + dy;
        if (tx < 0 || tx >= width || ty < 0 || ty >= height) continue;
        const sOffset = (sy * width + sx) * 3;
        const tOffset = (ty * width + tx) * 3;
        sum +=
          (Math.abs(src[sOffset]! - dst[tOffset]!) +
            Math.abs(src[sOffset + 1]! - dst[tOffset + 1]!) +
            Math.abs(src[sOffset + 2]! - dst[tOffset + 2]!)) /
          3;
        count++;
      }
      if (count < samples.length / 4) return Infinity;
      return sum / count;
    };

    const identityMae = evaluateShift(0, 0);
    let bestDx = 0;
    let bestDy = 0;
    let bestMae = identityMae;

    for (let dy = -MAX_TRANSLATION_SEARCH; dy <= MAX_TRANSLATION_SEARCH; dy += 2) {
      for (let dx = -MAX_TRANSLATION_SEARCH; dx <= MAX_TRANSLATION_SEARCH; dx += 2) {
        const mae = evaluateShift(dx, dy);
        if (mae < bestMae) {
          bestMae = mae;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    const coarseDx = bestDx;
    const coarseDy = bestDy;
    for (let dy = coarseDy - 2; dy <= coarseDy + 2; dy++) {
      for (let dx = coarseDx - 2; dx <= coarseDx + 2; dx++) {
        if (Math.abs(dx) > MAX_TRANSLATION_SEARCH || Math.abs(dy) > MAX_TRANSLATION_SEARCH) {
          continue;
        }
        const mae = evaluateShift(dx, dy);
        if (mae < bestMae) {
          bestMae = mae;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    if (identityMae <= bestMae + 0.5) {
      bestDx = 0;
      bestDy = 0;
      bestMae = identityMae;
    }

    if (!Number.isFinite(bestMae) || bestMae > MAX_TRANSLATION_MAE) {
      throw automaticRelistAlignmentError();
    }

    return [1, 0, bestDx, 0, 1, bestDy];
  });
}

/**
 * Prüft, ob der Artikel in der ausgerichteten Szene farblich und räumlich vollständig
 * mit dem Original übereinstimmt. Übermalte oder fehlende Artikelbereiche werden abgewiesen.
 */
export function verifyForegroundConsistency(
  cv: RelistOpenCv,
  originalRgb: RelistCvMat,
  alignedSceneRgb: RelistCvMat,
  sourcePrior: RelistCvMat,
): void {
  useCvObjects((keep) => {
    const width = originalRgb.cols;
    const height = originalRgb.rows;
    const pixels = width * height;
    const interior = keep(new cv.Mat());
    const interiorCount = erodeInteriorMask(cv, sourcePrior, 4, interior);
    if (interiorCount < 128) throw automaticRelistAlignmentError();

    const bounds = cv.boundingRect(interior);
    const midX = bounds.x + bounds.width / 2;
    const midY = bounds.y + bounds.height / 2;
    const maskData = interior.data;
    const orig = originalRgb.data;
    const scene = alignedSceneRgb.data;

    let brightnessDeltaSum = 0;
    for (let offset = 0; offset < pixels; offset++) {
      if (!maskData[offset]) continue;
      const rgb = offset * 3;
      const delta =
        (scene[rgb]! -
          orig[rgb]! +
          (scene[rgb + 1]! - orig[rgb + 1]!) +
          (scene[rgb + 2]! - orig[rgb + 2]!)) /
        3;
      brightnessDeltaSum += delta;
    }
    const brightnessBias = Math.max(-18, Math.min(18, brightnessDeltaSum / interiorCount));

    const mismatch = keep(new cv.Mat(height, width, cv.CV_8UC1, new cv.Scalar(0)));
    const mismatchData = mismatch.data;
    const quadrantTotals = [0, 0, 0, 0];
    const quadrantMismatches = [0, 0, 0, 0];
    let diffSum = 0;
    let mismatchCount = 0;

    for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
      const rowOffset = y * width;
      const yQuad = y >= midY ? 2 : 0;
      for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
        const offset = rowOffset + x;
        if (!maskData[offset]) continue;
        const rgb = offset * 3;
        const diff =
          (Math.abs(orig[rgb]! + brightnessBias - scene[rgb]!) +
            Math.abs(orig[rgb + 1]! + brightnessBias - scene[rgb + 1]!) +
            Math.abs(orig[rgb + 2]! + brightnessBias - scene[rgb + 2]!)) /
          3;
        diffSum += diff;
        const quadrant = yQuad + (x >= midX ? 1 : 0);
        quadrantTotals[quadrant] = quadrantTotals[quadrant]! + 1;
        if (diff > PIXEL_MISMATCH_THRESHOLD) {
          mismatchData[offset] = 255;
          mismatchCount++;
          quadrantMismatches[quadrant] = quadrantMismatches[quadrant]! + 1;
        }
      }
    }

    const meanDiff = diffSum / interiorCount;
    if (meanDiff > MAX_CONSISTENCY_MAE || mismatchCount > MAX_MISMATCH_RATIO * interiorCount) {
      throw automaticRelistAlignmentError();
    }

    const minimumQuadrantPixels = interiorCount * 0.05;
    for (let quadrant = 0; quadrant < 4; quadrant++) {
      const total = quadrantTotals[quadrant]!;
      if (total < minimumQuadrantPixels) continue;
      if (quadrantMismatches[quadrant]! / total > MAX_QUADRANT_MISMATCH_RATIO) {
        throw automaticRelistAlignmentError();
      }
    }

    const cleanedMismatch = keep(new cv.Mat());
    const openKernel = keep(ellipseKernel(cv, 1));
    cv.morphologyEx(mismatch, cleanedMismatch, cv.MORPH_OPEN, openKernel);
    if (cv.countNonZero(cleanedMismatch) === 0) return;

    const labels = keep(new cv.Mat());
    const componentCount = cv.connectedComponents(cleanedMismatch, labels, 8, cv.CV_32S);
    const sizes = new Uint32Array(componentCount);
    const regionData = labels.data32S;
    const maxAllowedBlob = Math.max(
      MIN_CONTIGUOUS_MISMATCH_PIXELS,
      Math.floor(interiorCount * MAX_CONTIGUOUS_MISMATCH_RATIO),
    );
    for (const label of regionData) {
      if (!label) continue;
      const next = sizes[label]! + 1;
      sizes[label] = next;
      if (next > maxAllowedBlob) {
        throw automaticRelistAlignmentError();
      }
    }
  });
}

function registerWithFallback(
  cv: RelistOpenCv,
  sourceRgb: RelistCvMat,
  targetRgb: RelistCvMat,
  sourceMask: RelistCvMat,
): RelistAffine {
  try {
    return registerRelistPhoto(cv, sourceRgb, targetRgb, sourceMask).matrix;
  } catch {
    return estimateFallbackTranslation(cv, sourceRgb, targetRgb, sourceMask);
  }
}

function verifyMaskOverlap(
  cv: RelistOpenCv,
  sourcePrior: RelistCvMat,
  alignedScenePrior: RelistCvMat,
): void {
  useCvObjects((keep) => {
    const a = keep(new cv.Mat());
    const b = keep(new cv.Mat());
    const intersection = keep(new cv.Mat());
    const union = keep(new cv.Mat());
    cv.threshold(sourcePrior, a, 127, 255, cv.THRESH_BINARY);
    cv.threshold(alignedScenePrior, b, 127, 255, cv.THRESH_BINARY);
    cv.bitwise_and(a, b, intersection);
    cv.bitwise_or(a, b, union);
    const unionCount = cv.countNonZero(union);
    if (unionCount < 128) throw automaticRelistAlignmentError();
    if (cv.countNonZero(intersection) / unionCount < MIN_PRIOR_IOU) {
      throw automaticRelistAlignmentError();
    }
  });
}

export type RelistImageDataFactory = (
  width: number,
  height: number,
  data?: Uint8ClampedArray<ArrayBuffer>,
) => ImageData;

const defaultImageDataFactory: RelistImageDataFactory = (width, height, data) =>
  data ? new ImageData(data, width, height) : new ImageData(width, height);

export interface RelistPriorFallbackInput {
  readonly originalRgb: RelistCvMat;
  readonly cutoutRgb: RelistCvMat;
  readonly sceneRgb: RelistCvMat;
  readonly providerAlpha: RelistCvMat;
  readonly confidence: RelistCvMat;
  readonly keepSceneDetail: boolean;
  readonly createImageData?: RelistImageDataFactory;
}

/**
 * Verifizierter Ausweichpfad für Fotos mit stark gemustertem neuem Hintergrund
 * (z. B. geblümte Bettwäsche), glattem Stoff oder Randkontakt, wenn GrabCut scheitert.
 * Nutzt die registrierte Freistellungsmaske nur nach bestandener Farb- und Flächenprüfung.
 */
export function composeVerifiedPriorFallback(
  cv: RelistOpenCv,
  {
    originalRgb,
    cutoutRgb,
    sceneRgb,
    providerAlpha,
    confidence,
    keepSceneDetail,
    createImageData = defaultImageDataFactory,
  }: RelistPriorFallbackInput,
): AutomaticRelistPhotoAnalysis {
  return useCvObjects((keep) => {
    const width = originalRgb.cols;
    const height = originalRgb.rows;
    const pixels = width * height;

    const cutoutToOriginal = registerWithFallback(cv, cutoutRgb, originalRgb, confidence);
    const sourcePrior = keep(new cv.Mat());
    warpMat(cv, providerAlpha, sourcePrior, cutoutToOriginal);

    const registeredConfidence = keep(new cv.Mat());
    cv.threshold(
      sourcePrior,
      registeredConfidence,
      AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
      255,
      cv.THRESH_BINARY,
    );
    if (cv.countNonZero(registeredConfidence) < 128) {
      throw automaticRelistAlignmentError();
    }

    const originalToScene = registerWithFallback(cv, originalRgb, sceneRgb, registeredConfidence);
    const sceneToOriginal = invertAffine(originalToScene);

    const alignedScene = keep(new cv.Mat());
    const frame = keep(new cv.Mat(height, width, cv.CV_8UC1, new cv.Scalar(255)));
    const alignedFrame = keep(new cv.Mat());
    warpMat(cv, sceneRgb, alignedScene, sceneToOriginal, cv.BORDER_REFLECT_101);
    warpMat(cv, frame, alignedFrame, sceneToOriginal);

    let frameOutside = 0;
    const frameCoverage = alignedFrame.data;
    for (let offset = 0; offset < pixels; offset++) {
      if (frameCoverage[offset]! < 128) frameOutside++;
    }
    if (frameOutside > MAX_FRAME_OUTSIDE_RATIO * pixels) {
      throw automaticRelistAlignmentError();
    }

    // Stellt sicher, dass die Szene den Artikel an Ort und Stelle vollständig erhält.
    verifyForegroundConsistency(cv, originalRgb, alignedScene, sourcePrior);

    let cutoutToScene: RelistAffine | null;
    try {
      cutoutToScene = registerWithFallback(cv, cutoutRgb, sceneRgb, confidence);
    } catch {
      cutoutToScene = null;
    }
    let alignedScenePrior: RelistCvMat | null = null;
    if (cutoutToScene) {
      const scenePrior = keep(new cv.Mat());
      warpMat(cv, providerAlpha, scenePrior, cutoutToScene);
      alignedScenePrior = keep(new cv.Mat());
      warpMat(cv, scenePrior, alignedScenePrior, sceneToOriginal);
      verifyMaskOverlap(cv, sourcePrior, alignedScenePrior);
    }

    const alpha = keep(new cv.Mat());
    cv.GaussianBlur(sourcePrior, alpha, new cv.Size(5, 5), 0.85);
    const gaps = keep(new cv.Mat());
    markRelistPhotoTransparentGaps(
      cv,
      sourcePrior,
      alignedScenePrior,
      gaps,
      originalRgb,
      alignedScene,
    );
    cv.subtract(alpha, gaps, alpha);
    const alphaImage = createImageData(width, height);
    const softened = alpha.data;
    let protectedCount = 0;
    for (let offset = 0; offset < pixels; offset++) {
      const value = softened[offset]!;
      const opacity = value <= 3 ? 0 : value >= 250 ? 255 : value;
      if (opacity === 255) protectedCount++;
      alphaImage.data[offset * 4 + 3] = opacity;
    }
    if (protectedCount < 128) throw automaticRelistAlignmentError();

    const areaToRetouch = keep(new cv.Mat(height, width, cv.CV_8UC1, new cv.Scalar(0)));
    const repair = areaToRetouch.data;
    let objectOutside = 0;
    const generatedOutline = alignedScenePrior?.data;
    if (generatedOutline) {
      for (let offset = 0; offset < pixels; offset++) {
        const generatedForeground = generatedOutline[offset]! >= 115;
        const opacity = alphaImage.data[offset * 4 + 3]!;
        if (generatedForeground && opacity < 16) objectOutside++;
        repair[offset] = generatedForeground && opacity < 240 ? 255 : 0;
      }
      if (objectOutside > MAX_OBJECT_OUTSIDE_RATIO * protectedCount) {
        throw automaticRelistAlignmentError();
      }
    }

    const repairArea = keep(new cv.Mat());
    const repaired = keep(new cv.Mat());
    const encoded = keep(new cv.Mat());
    if (cv.countNonZero(areaToRetouch) > 0) {
      cv.dilate(areaToRetouch, repairArea, keep(ellipseKernel(cv, 2)));
      cv.subtract(repairArea, gaps, repairArea);
      cv.inpaint(alignedScene, repairArea, repaired, 3, cv.INPAINT_TELEA);
    } else {
      areaToRetouch.copyTo(repairArea);
      alignedScene.copyTo(repaired);
    }
    cv.cvtColor(repaired, encoded, cv.COLOR_RGB2RGBA);

    return {
      background: createImageData(width, height, new Uint8ClampedArray(encoded.data)),
      alpha: alphaImage,
      detail: keepSceneDetail
        ? { sceneToOriginal, retouched: new Uint8ClampedArray(repairArea.data) }
        : undefined,
    };
  });
}

export { IDENTITY_AFFINE };
