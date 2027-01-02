/// <reference lib="webworker" />

import {
  AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO,
  AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
  AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD,
  RELIST_ALIGNMENT_MESSAGE,
} from '../models/automatic-relist-photo-frame';
import {
  analysisGeometry,
  hasNativeSceneDetail,
  rasterPhoto,
  renderComposite,
  type PhotoRectangle,
} from './automatic-relist-photo-canvases';
import type {
  AutomaticRelistPhotoAnalysis,
  AutomaticRelistPhotoImages,
  AutomaticRelistPhotoInput,
  AutomaticRelistPhotoOutput,
  AutomaticRelistPhotoRaster,
} from './automatic-relist-photo-composite';
import {
  markRelistPhotoTransparentGaps,
  preserveRelistPhotoDetailInterior,
  restoreRelistPhotoEdgeDetails,
} from './automatic-relist-photo-edge-details';
import {
  verifyRelistPhotoContours,
  verifyRelistPhotoSearchBand,
} from './automatic-relist-photo-contour-agreement';
import { composeVerifiedPriorFallback } from './automatic-relist-photo-fallback';
import {
  automaticRelistAlignmentError,
  registerRelistPhoto,
  useCvObjects,
  type RelistAffine,
  type RelistCvMat,
  type RelistOpenCv,
} from './automatic-relist-photo-registration';

const OPENCV_ASSET = '/photo-processing/opencv-5.0.0-release.2/opencv_js.js';

function surface(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context)
    throw new Error('Die automatische Bildbearbeitung ist in diesem Browser nicht verfügbar.');
  return context;
}

function ellipse(cv: RelistOpenCv, radius: number): RelistCvMat {
  const side = radius * 2 + 1;
  return cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(side, side));
}

function warp(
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

function locallyTraceForeground(
  cv: RelistOpenCv,
  rgb: RelistCvMat,
  prior: RelistCvMat,
  radius: number,
  outlined: RelistCvMat,
): void {
  useCvObjects((keep) => {
    const candidate = keep(new cv.Mat());
    const interior = keep(new cv.Mat());
    const exterior = keep(new cv.Mat());
    const backgroundModel = keep(new cv.Mat());
    const foregroundModel = keep(new cv.Mat());
    const brush = keep(ellipse(cv, radius));
    cv.threshold(prior, candidate, 127, 255, cv.THRESH_BINARY);
    // Ein am Bildrand endender Modellumriss ist dort ebenfalls unsicher. Sonst würde
    // er einen schmalen Streifen des alten Untergrunds fest als Artikel einordnen.
    cv.erode(
      candidate,
      interior,
      brush,
      new cv.Point(-1, -1),
      1,
      cv.BORDER_CONSTANT,
      new cv.Scalar(0),
    );
    cv.dilate(candidate, exterior, brush);
    const area = prior.rows * prior.cols;
    if (cv.countNonZero(interior) < 128 || area - cv.countNonZero(exterior) < 128) {
      throw automaticRelistAlignmentError();
    }
    const initial = outlined.data;
    const inner = interior.data;
    const middle = candidate.data;
    const outer = exterior.data;
    for (let offset = 0; offset < area; offset++) {
      initial[offset] = inner[offset]
        ? cv.GC_FGD
        : middle[offset]
          ? cv.GC_PR_FGD
          : outer[offset]
            ? cv.GC_PR_BGD
            : cv.GC_BGD;
    }
    cv.grabCut(
      rgb,
      outlined,
      new cv.Rect(0, 0, 0, 0),
      backgroundModel,
      foregroundModel,
      4,
      cv.GC_INIT_WITH_MASK,
    );
    const labels = outlined.data;
    for (let offset = 0; offset < area; offset++) {
      labels[offset] = labels[offset]! & 1 ? 255 : 0;
    }
  });
}

function invert([a, b, x, c, d, y]: RelistAffine): RelistAffine {
  const denominator = a * d - b * c;
  return [d, -b, b * y - d * x, -c, a, c * x - a * y].map(
    (entry) => entry / denominator,
  ) as unknown as RelistAffine;
}

function position(matrix: RelistAffine, x: number, y: number): [number, number] {
  const [a, b, tx, c, d, ty] = matrix;
  return [a * x + b * y + tx, c * x + d * y + ty];
}

function needsIndependentContours(
  cutoutToOriginal: RelistAffine,
  cutoutToScene: RelistAffine,
  sceneToOriginal: RelistAffine,
  confidentAlpha: RelistCvMat,
): boolean {
  let sampled = 0;
  let outside = 0;
  let maximum = 0;
  const { rows, cols, data } = confidentAlpha;
  for (let y = 0; y < rows; y += 4) {
    for (let x = 0; x < cols; x += 4) {
      if (!data[y * cols + x]) continue;
      const direct = position(cutoutToOriginal, x, y);
      const scene = position(cutoutToScene, x, y);
      const indirect = position(sceneToOriginal, scene[0], scene[1]);
      const drift = Math.hypot(direct[0] - indirect[0], direct[1] - indirect[1]);
      maximum = Math.max(maximum, drift);
      if (drift > 4) outside++;
      sampled++;
    }
  }
  if (sampled < 25) throw automaticRelistAlignmentError();
  if (outside <= sampled * 0.05) return false;
  // Mehr als eine bisherige Suchbandbreite lässt sich lokal nicht belegen.
  if (maximum > 10) throw automaticRelistAlignmentError();
  return true;
}

function trimPhotoBorder(
  original: RelistCvMat,
  source: RelistCvMat,
  generated: RelistCvMat,
  frame: RelistCvMat,
  photo: PhotoRectangle,
): void {
  const { cols: width, rows: height, data: rgb } = original;
  const sourceOutline = source.data;
  const sourceBefore = sourceOutline.slice();
  const { data: generatedOutline } = generated;
  const { data: frameCoverage } = frame;
  const left = Math.max(0, Math.ceil(photo.x));
  const top = Math.max(0, Math.ceil(photo.y));
  const right = Math.min(width - 1, Math.ceil(photo.x + photo.width) - 1);
  const bottom = Math.min(height - 1, Math.ceil(photo.y + photo.height) - 1);
  // Eine am Fotorand angeschnittene Modellmaske braucht zwei Nachweise. Die
  // ausgerichtete Szene zeigt freien Boden, und die Originalfarbe entspricht
  // sichtbar gebliebenem Untergrund desselben Fotorandes.
  const colorDistance = (first: number, other: number): number => {
    const a = first * 3;
    const b = other * 3;
    const red = rgb[a]! - rgb[b]!;
    const green = rgb[a + 1]! - rgb[b + 1]!;
    const blue = rgb[a + 2]! - rgb[b + 2]!;
    return Math.hypot(red - green, blue - green, (red + green + blue) / 15);
  };
  function cleanEdge(length: number, start: number, stride: number, inward: number): void {
    for (let along = 0; along < length; along++) {
      for (let depth = 0; depth < 12; depth++) {
        const at = start + along * stride + depth * inward;
        if (!sourceBefore[at] || generatedOutline[at]! > 40 || frameCoverage[at]! < 128) continue;
        let foregroundDistance = Infinity;
        let foregroundSamples = 0;
        for (let inner = 4; inner <= 28; inner += 4) {
          const sample = at + inner * inward;
          if (sourceBefore[sample] && generatedOutline[sample]! > 220) {
            foregroundDistance = Math.min(foregroundDistance, colorDistance(at, sample));
            foregroundSamples++;
          }
        }
        if (foregroundSamples < 2 || foregroundDistance < 17) continue;
        let backgroundMatches = 0;
        for (
          let neighbor = Math.max(0, along - 63);
          neighbor <= Math.min(length - 1, along + 63);
          neighbor += 3
        ) {
          const sample = start + neighbor * stride + depth * inward;
          if (
            !sourceBefore[sample] &&
            generatedOutline[sample]! < 40 &&
            colorDistance(at, sample) < 9
          ) {
            if (++backgroundMatches === 3) {
              sourceOutline[at] = 0;
              break;
            }
          }
        }
      }
    }
  }
  cleanEdge(bottom - top + 1, top * width + left, width, 1);
  cleanEdge(bottom - top + 1, top * width + right, width, -1);
  cleanEdge(right - left + 1, top * width + left, 1, width);
  cleanEdge(right - left + 1, bottom * width + left, 1, -width);
}

function prepareBackground(
  cv: RelistOpenCv,
  { original, cutout, scene, photo, keepSceneDetail }: AutomaticRelistPhotoRaster,
): AutomaticRelistPhotoAnalysis {
  return useCvObjects((keep) => {
    const { width, height } = original;
    const pixels = width * height;
    const originalRgb = keep(new cv.Mat());
    const cutoutRgb = keep(new cv.Mat());
    const sceneRgb = keep(new cv.Mat());
    cv.cvtColor(keep(cv.matFromImageData(original)), originalRgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(keep(cv.matFromImageData(cutout)), cutoutRgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(keep(cv.matFromImageData(scene)), sceneRgb, cv.COLOR_RGBA2RGB);

    const providerAlpha = keep(new cv.Mat(height, width, cv.CV_8UC1));
    const providerOpacity = providerAlpha.data;
    for (let offset = 0; offset < pixels; offset++) {
      providerOpacity[offset] = cutout.data[offset * 4 + 3]!;
    }
    const confidence = keep(new cv.Mat());
    cv.threshold(
      providerAlpha,
      confidence,
      AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
      255,
      cv.THRESH_BINARY,
    );
    const transparent = keep(new cv.Mat());
    cv.threshold(
      providerAlpha,
      transparent,
      AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD,
      255,
      cv.THRESH_BINARY_INV,
    );
    const minimumAlphaClass = pixels * AUTOMATIC_RELIST_MINIMUM_ALPHA_CLASS_RATIO;
    if (
      cv.countNonZero(confidence) < minimumAlphaClass ||
      cv.countNonZero(transparent) < minimumAlphaClass
    ) {
      throw automaticRelistAlignmentError();
    }

    try {
      return composePrimaryBackground(cv, {
        originalRgb,
        cutoutRgb,
        sceneRgb,
        providerAlpha,
        confidence,
        photo,
        keepSceneDetail,
        width,
        height,
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== RELIST_ALIGNMENT_MESSAGE) {
        throw error;
      }
      return composeVerifiedPriorFallback(cv, {
        originalRgb,
        cutoutRgb,
        sceneRgb,
        providerAlpha,
        confidence,
        keepSceneDetail,
      });
    }
  });
}

function composePrimaryBackground(
  cv: RelistOpenCv,
  {
    originalRgb,
    cutoutRgb,
    sceneRgb,
    providerAlpha,
    confidence,
    photo,
    keepSceneDetail,
    width,
    height,
  }: {
    readonly originalRgb: RelistCvMat;
    readonly cutoutRgb: RelistCvMat;
    readonly sceneRgb: RelistCvMat;
    readonly providerAlpha: RelistCvMat;
    readonly confidence: RelistCvMat;
    readonly photo: PhotoRectangle;
    readonly keepSceneDetail: boolean;
    readonly width: number;
    readonly height: number;
  },
): AutomaticRelistPhotoAnalysis {
  return useCvObjects((keep) => {
    const pixels = width * height;
    const { matrix: cutoutToOriginal } = registerRelistPhoto(
      cv,
      cutoutRgb,
      originalRgb,
      confidence,
    );
    const sourcePrior = keep(new cv.Mat());
    warp(cv, providerAlpha, sourcePrior, cutoutToOriginal);
    const sourceOutline = keep(new cv.Mat(height, width, cv.CV_8UC1));
    locallyTraceForeground(cv, originalRgb, sourcePrior, 10, sourceOutline);
    const alpha = keep(new cv.Mat());
    cv.GaussianBlur(sourceOutline, alpha, new cv.Size(5, 5), 0.85);
    const registeredConfidence = keep(new cv.Mat());
    cv.threshold(alpha, registeredConfidence, 229, 255, cv.THRESH_BINARY);
    const originalToScene = registerRelistPhoto(cv, originalRgb, sceneRgb, registeredConfidence);
    const sceneToOriginal = invert(originalToScene.matrix);
    const { matrix: cutoutToScene } = registerRelistPhoto(cv, cutoutRgb, sceneRgb, confidence);
    const traceAgain = needsIndependentContours(
      cutoutToOriginal,
      cutoutToScene,
      sceneToOriginal,
      confidence,
    );
    const needsNarrowContourCheck = traceAgain && !originalToScene.distributedMatch;
    if (needsNarrowContourCheck && !originalToScene.nearIdentityMatch)
      throw automaticRelistAlignmentError();
    // Bei merkmalsarmem Stoff bleiben beide Konturen nahe an ihren getrennt ausgerichteten Vorlagen.
    const useWideSearch = traceAgain && !needsNarrowContourCheck;

    const scenePrior = keep(new cv.Mat());
    warp(cv, providerAlpha, scenePrior, cutoutToScene);
    const directOutline = keep(new cv.Mat(height, width, cv.CV_8UC1));
    if (useWideSearch) locallyTraceForeground(cv, originalRgb, sourcePrior, 22, sourceOutline);
    locallyTraceForeground(cv, sceneRgb, scenePrior, useWideSearch ? 22 : 11, directOutline);
    if (traceAgain) {
      verifyRelistPhotoSearchBand(cv, sourcePrior, sourceOutline);
      verifyRelistPhotoSearchBand(cv, scenePrior, directOutline);
    }
    const alignedOutline = keep(new cv.Mat());
    const alignedScene = keep(new cv.Mat());
    const frame = keep(new cv.Mat(height, width, cv.CV_8UC1, new cv.Scalar(255)));
    const alignedFrame = keep(new cv.Mat());
    warp(cv, directOutline, alignedOutline, sceneToOriginal);
    warp(cv, sceneRgb, alignedScene, sceneToOriginal, cv.BORDER_REFLECT_101);
    warp(cv, frame, alignedFrame, sceneToOriginal);

    const registeredCutout = keep(new cv.Mat());
    warp(cv, cutoutRgb, registeredCutout, cutoutToOriginal);
    const confirmedDetails = restoreRelistPhotoEdgeDetails(
      cv,
      originalRgb,
      registeredCutout,
      alignedScene,
      sourcePrior,
      sourceOutline,
      alignedOutline,
    );
    if (traceAgain) {
      verifyRelistPhotoContours(
        cv,
        originalRgb,
        registeredCutout,
        alignedScene,
        sourcePrior,
        sourceOutline,
        alignedOutline,
        needsNarrowContourCheck ? 7 : 3,
      );
    }
    trimPhotoBorder(originalRgb, sourceOutline, alignedOutline, alignedFrame, photo);
    cv.GaussianBlur(sourceOutline, alpha, new cv.Size(5, 5), 0.85);
    preserveRelistPhotoDetailInterior(originalRgb, alpha, confirmedDetails);
    const gaps = keep(new cv.Mat());
    markRelistPhotoTransparentGaps(
      cv,
      sourcePrior,
      alignedOutline,
      gaps,
      originalRgb,
      alignedScene,
    );
    cv.subtract(alpha, gaps, alpha);
    let outlineChanges = 0;
    let priorCount = 0;
    let protectedCount = 0;
    const alphaImage = new ImageData(width, height);
    const priorOpacity = sourcePrior.data;
    const definiteOutline = sourceOutline.data;
    const softenedOutline = alpha.data;
    for (let offset = 0; offset < pixels; offset++) {
      const candidate = priorOpacity[offset]! >= 128;
      if (candidate) priorCount++;
      if (candidate !== Boolean(definiteOutline[offset])) outlineChanges++;
      const value = softenedOutline[offset]!;
      const opacity = value <= 3 ? 0 : value >= 250 ? 255 : value;
      if (opacity === 255) protectedCount++;
      alphaImage.data[offset * 4 + 3] = opacity;
    }
    if (protectedCount < 128 || outlineChanges > 0.18 * priorCount) {
      throw automaticRelistAlignmentError();
    }

    const areaToRetouch = keep(new cv.Mat(height, width, cv.CV_8UC1));
    let objectOutside = 0;
    let frameOutside = 0;
    const generatedOutline = alignedOutline.data;
    const frameCoverage = alignedFrame.data;
    const repair = areaToRetouch.data;
    for (let offset = 0; offset < pixels; offset++) {
      const generatedForeground = generatedOutline[offset]! >= 115;
      const opacity = alphaImage.data[offset * 4 + 3]!;
      if (generatedForeground && opacity < 16) objectOutside++;
      if (frameCoverage[offset]! < 128) frameOutside++;
      repair[offset] = generatedForeground && opacity < 240 ? 255 : 0;
    }
    if (objectOutside > 0.025 * protectedCount || frameOutside > 0.06 * pixels) {
      throw automaticRelistAlignmentError();
    }
    // Nur den schmalen verbliebenen Modellumriss retuschieren, nachdem beide Konturen geprüft sind.
    const repairArea = keep(new cv.Mat());
    const repaired = keep(new cv.Mat());
    const encoded = keep(new cv.Mat());
    cv.dilate(areaToRetouch, repairArea, keep(ellipse(cv, 2)));
    cv.subtract(repairArea, gaps, repairArea);
    cv.inpaint(alignedScene, repairArea, repaired, 3, cv.INPAINT_TELEA);
    cv.cvtColor(repaired, encoded, cv.COLOR_RGB2RGBA);
    return {
      background: new ImageData(new Uint8ClampedArray(encoded.data), width, height),
      alpha: alphaImage,
      detail: keepSceneDetail
        ? { sceneToOriginal, retouched: new Uint8ClampedArray(repairArea.data) }
        : undefined,
    };
  });
}

async function analyzePhoto(
  input: AutomaticRelistPhotoRaster,
): Promise<AutomaticRelistPhotoAnalysis> {
  // Die feste, versionierte URL gilt auch für einen Worker aus einem archivierten App-Bau.
  const asset = new URL(OPENCV_ASSET, self.location.origin).href;
  const module = (await import(/* @vite-ignore */ asset)) as { default(): Promise<RelistOpenCv> };
  const cv = await module.default();
  cv.setRNGSeed(20261129);
  return prepareBackground(cv, input);
}

async function generate(input: AutomaticRelistPhotoImages): Promise<Blob> {
  const [original, cutout, scene] = await Promise.all([
    createImageBitmap(input.original),
    createImageBitmap(input.cutout),
    createImageBitmap(input.scene),
  ]);
  try {
    const { width, height, photo } = analysisGeometry(original, cutout, scene, input.frame);
    const { background, alpha, detail } = await analyzePhoto({
      original: rasterPhoto(surface, original, width, height, input.frame ? photo : undefined),
      cutout: rasterPhoto(surface, cutout, width, height),
      scene: rasterPhoto(surface, scene, width, height),
      photo,
      keepSceneDetail: hasNativeSceneDetail(original, scene),
    });
    return await renderComposite(
      surface,
      original,
      background,
      alpha,
      photo,
      detail ? { bitmap: scene, detail } : undefined,
    );
  } finally {
    original.close();
    cutout.close();
    scene.close();
  }
}

function reportError(error: unknown): void {
  const message =
    error instanceof Error &&
    /^(?:Der Artikel|Die automatische|Die Bildvorschau)/.test(error.message)
      ? error.message
      : 'Der automatische Hintergrund konnte nicht zuverlässig zusammengesetzt werden.';
  postMessage({ error: message } satisfies AutomaticRelistPhotoOutput);
}

addEventListener('message', ({ data }: MessageEvent<AutomaticRelistPhotoInput>) => {
  if ('probe' in data) {
    const supported = typeof WebAssembly !== 'undefined' && typeof ImageData === 'function';
    const offscreen =
      typeof OffscreenCanvas === 'function' &&
      typeof createImageBitmap === 'function' &&
      Boolean(new OffscreenCanvas(1, 1).getContext('2d'));
    postMessage({ supported, offscreen } satisfies AutomaticRelistPhotoOutput);
    return;
  }
  if ('raster' in data) {
    void analyzePhoto(data.raster).then((analysis) => {
      const transfer = [analysis.background.data.buffer, analysis.alpha.data.buffer];
      if (analysis.detail) transfer.push(analysis.detail.retouched.buffer);
      self.postMessage({ analysis } satisfies AutomaticRelistPhotoOutput, { transfer });
    }, reportError);
    return;
  }
  void generate(data).then(
    (image) => postMessage({ image } satisfies AutomaticRelistPhotoOutput),
    reportError,
  );
});
