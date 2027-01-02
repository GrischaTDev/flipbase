import {
  AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD,
  AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD,
} from '../models/automatic-relist-photo-frame';
import {
  useCvObjects,
  type RelistCvMat,
  type RelistOpenCv,
} from './automatic-relist-photo-registration';

interface MaterialColor {
  readonly redGreen: number;
  readonly blueGreen: number;
  readonly brightness: number;
}

// Die beiden Modellbilder können denselben Artikel heller zeigen. Farbdifferenzen
// bleiben vergleichbar, der Helligkeitsanteil unterscheidet auch Grautöne.
function materialColor(rgb: Uint8Array, pixel: number): MaterialColor {
  const at = 3 * pixel;
  const red = rgb[at]!;
  const green = rgb[at + 1]!;
  const blue = rgb[at + 2]!;
  const brightness = Math.max(red, green, blue);
  const scale = 255 / (brightness + 8);
  return { redGreen: (red - green) * scale, blueGreen: (blue - green) * scale, brightness };
}

function distanceSquared(source: MaterialColor, rgb: Uint8Array, pixel: number): number {
  const other = materialColor(rgb, pixel);
  return (
    (source.redGreen - other.redGreen) ** 2 +
    (source.blueGreen - other.blueGreen) ** 2 +
    (0.55 * (source.brightness - other.brightness)) ** 2
  );
}

interface SampleOffset {
  dx: number;
  dy: number;
}

function disc(radius: number, step: number): SampleOffset[] {
  const samples: SampleOffset[] = [];
  for (let dy = -radius; dy <= radius; dy += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      if (dx * dx + dy * dy <= radius * radius) samples.push({ dx, dy });
    }
  }
  return samples;
}

const MODEL_SAMPLES = disc(2, 1);
const BACKGROUND_SAMPLES = disc(24, 3);
const EDGE_SAMPLES = disc(3, 1);

function retainAttachedDetails(cv: RelistOpenCv, outline: RelistCvMat, details: RelistCvMat): void {
  useCvObjects((keep) => {
    const combined = keep(new cv.Mat());
    cv.bitwise_or(outline, details, combined);
    const labels = keep(new cv.Mat());
    const count = cv.connectedComponents(combined, labels, 8, cv.CV_32S);
    const attached = new Uint8Array(count);
    const regions = labels.data32S;
    const originalOutline = outline.data;
    const candidates = details.data;
    for (let at = 0; at < originalOutline.length; at++) {
      if (originalOutline[at]) attached[regions[at]!] = 1;
    }
    for (let at = 0; at < candidates.length; at++) {
      if (!attached[regions[at]!]) candidates[at] = 0;
    }
  });
}

export function restoreRelistPhotoEdgeDetails(
  cv: RelistOpenCv,
  original: RelistCvMat,
  cutout: RelistCvMat,
  scene: RelistCvMat,
  prior: RelistCvMat,
  outline: RelistCvMat,
  sceneOutline: RelistCvMat,
): number[] {
  return useCvObjects((keep) => {
    const { cols: width, rows: height } = original;
    const kernel = (radius: number) =>
      keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(2 * radius + 1, 2 * radius + 1)));
    const small = kernel(2);
    const nearbyPrior = keep(new cv.Mat());
    cv.dilate(prior, nearbyPrior, small);
    const possible = keep(new cv.Mat(height, width, cv.CV_8UC1, new cv.Scalar(0)));
    const confident = keep(new cv.Mat(height, width, cv.CV_8UC1, new cv.Scalar(0)));
    const { data: sourceRgb } = original;
    const { data: search } = nearbyPrior;
    const { data: sourceOutline } = outline;
    const { data: modelAlpha } = prior;
    const { data: generatedOutline } = sceneOutline;
    const { data: cutoutRgb } = cutout;
    const { data: sceneRgb } = scene;
    const evidence = possible.data;
    const seeds = confident.data;
    for (let at = 0; at < sourceOutline.length; at++) {
      if (sourceOutline[at] || search[at]! < 128) continue;
      const x = at % width;
      const y = Math.floor(at / width);
      const source = materialColor(sourceRgb, at);
      let cutoutDistance = Infinity;
      let sceneDistance = Infinity;
      for (const { dx, dy } of MODEL_SAMPLES) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const sample = at + dy * width + dx;
        if (modelAlpha[sample]! >= 168) {
          cutoutDistance = Math.min(cutoutDistance, distanceSquared(source, cutoutRgb, sample));
        }
        sceneDistance = Math.min(sceneDistance, distanceSquared(source, sceneRgb, sample));
      }
      const modelDistance = Math.sqrt((cutoutDistance + sceneDistance) / 2);
      const sceneColorDistance = Math.sqrt(sceneDistance);
      const sceneAgreement =
        modelAlpha[at]! >= AUTOMATIC_RELIST_OPAQUE_ALPHA_THRESHOLD && sceneColorDistance <= 25;
      if (modelDistance > 75 && !sceneAgreement) continue;

      // Drei getrennte Hintergrundproben mindern den Einfluss einzelner Fasern
      // oder von Bildrauschen. Unter der Modellmaske fehlen sichere Proben.
      let closest = Infinity;
      let second = Infinity;
      let third = Infinity;
      for (const { dx, dy } of BACKGROUND_SAMPLES) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const sample = at + dy * width + dx;
        if (sourceOutline[sample] || search[sample]! > 32) continue;
        const distance = distanceSquared(source, sourceRgb, sample);
        if (distance < second) {
          third = second;
          second = Math.max(distance, closest);
          closest = Math.min(distance, closest);
        } else {
          third = Math.min(distance, third);
        }
      }
      if (!Number.isFinite(third)) continue;
      const backgroundDistance = Math.sqrt(third);
      const materialMatch = modelDistance <= 75 && backgroundDistance > modelDistance * 0.7 + 7;
      // Ein Freisteller kann schmale Materialübergänge umfärben. Innerhalb
      // seiner deckenden Maske darf das zur Originalfarbe passende Szenenbild
      // die Verbindung belegen. Für den sicheren Kern braucht es beide Farben.
      const connection = sceneAgreement && backgroundDistance > 2 * sceneColorDistance + 6;
      if (!materialMatch && !connection) continue;
      evidence[at] = 255;
      if (materialMatch && (generatedOutline[at]! > 160 || backgroundDistance > 60))
        seeds[at] = 255;
    }

    // Alle neun Pixel brauchen Farbnachweise, mindestens sieben davon auch
    // die unabhängige Bestätigung. So kippt ein leicht anders gerasterter
    // Randpixel nicht die Entscheidung für einen ganzen schmalen Fortsatz.
    const core = keep(new cv.Mat());
    const interior = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    cv.erode(possible, core, interior);
    const support = keep(new cv.Mat());
    cv.blur(confident, support, new cv.Size(3, 3));
    cv.threshold(support, support, (6.5 * 255) / 9, 255, cv.THRESH_BINARY);
    cv.bitwise_and(core, support, core);
    if (!cv.countNonZero(core)) return [];
    cv.dilate(core, core, kernel(10));
    cv.bitwise_and(possible, core, possible);
    retainAttachedDetails(cv, outline, possible);

    const combined = keep(new cv.Mat());
    cv.bitwise_or(outline, possible, combined);
    const closed = keep(new cv.Mat());
    cv.morphologyEx(combined, closed, cv.MORPH_CLOSE, small);
    const nearEvidence = keep(new cv.Mat());
    cv.dilate(possible, nearEvidence, small);
    const filled = closed.data;
    const near = nearEvidence.data;
    const detail = possible.data;
    const alpha = prior.data;
    const output = outline.data;
    const confirmed: number[] = [];
    for (let at = 0; at < output.length; at++) {
      if (detail[at] || (near[at] && filled[at] && alpha[at]! >= 168)) {
        output[at] = 255;
      }
      if (detail[at]) confirmed.push(at);
    }
    return confirmed;
  });
}

export function preserveRelistPhotoDetailInterior(
  original: RelistCvMat,
  alpha: RelistCvMat,
  confirmed: readonly number[],
): void {
  const { cols: width, rows: height, data: rgb } = original;
  const opacity = alpha.data;
  const protectedPixels: number[] = [];
  for (const at of confirmed) {
    if (opacity[at]! < 192 || opacity[at]! >= 250) continue;
    const x = at % width;
    const y = Math.floor(at / width);
    let closestInterior = Infinity;
    let secondInterior = Infinity;
    let closestBackground = Infinity;
    let backgroundSamples = 0;
    for (const { dx, dy } of EDGE_SAMPLES) {
      if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
      const sample = at + dy * width + dx;
      const weight = opacity[sample]!;
      if (weight > 64 && weight < 250) continue;
      const distance =
        (rgb[at * 3]! - rgb[sample * 3]!) ** 2 +
        (rgb[at * 3 + 1]! - rgb[sample * 3 + 1]!) ** 2 +
        (rgb[at * 3 + 2]! - rgb[sample * 3 + 2]!) ** 2;
      if (weight <= 64) {
        backgroundSamples++;
        closestBackground = Math.min(closestBackground, distance);
      } else if (distance < closestInterior) {
        secondInterior = closestInterior;
        closestInterior = distance;
      } else {
        secondInterior = Math.min(secondInterior, distance);
      }
    }
    // Der Weichzeichner reicht auf beiden Seiten über die Kante. Einen neu
    // erkannten Artikelpixel nur dann deckend lassen, wenn seine Originalfarbe
    // zu zwei inneren Proben passt und klar vom benachbarten Untergrund abweicht.
    if (
      backgroundSamples >= 2 &&
      secondInterior <= 12 ** 2 &&
      4 * secondInterior < closestBackground
    ) {
      protectedPixels.push(at);
    }
  }
  for (const at of protectedPixels) opacity[at] = 255;
}

// Bei Fransen kann die ausgerichtete Kontur die Lücke um wenige Pixel verfehlen.
// Drei gemeinsame Proben müssen den Wechsel beider Untergründe bestätigen.
function matchesGapBackground(
  pixel: number,
  original: RelistCvMat,
  replacement: RelistCvMat,
  cutout: Uint8Array,
  scene: Uint8Array,
): boolean {
  const { cols: width, rows: height, data: source } = original;
  const edited = replacement.data;
  const before = materialColor(source, pixel);
  if (distanceSquared(before, edited, pixel) < 24 ** 2) return false;
  const after = materialColor(edited, pixel);
  const x = pixel % width;
  const y = Math.floor(pixel / width);
  let matches = 0;
  for (const { dx, dy } of BACKGROUND_SAMPLES) {
    if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
    const sample = pixel + dy * width + dx;
    if (Math.max(cutout[sample]!, scene[sample]!) > AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD)
      continue;
    if (
      distanceSquared(before, source, sample) > 22 ** 2 ||
      distanceSquared(after, edited, sample) > 22 ** 2
    )
      continue;
    if (++matches === 3) return true;
  }
  return false;
}

export function markRelistPhotoTransparentGaps(
  cv: RelistOpenCv,
  cutoutOpacity: RelistCvMat,
  sceneOutline: RelistCvMat | null,
  gaps: RelistCvMat,
  original: RelistCvMat,
  replacement: RelistCvMat,
): void {
  useCvObjects((keep) => {
    const narrowGap = keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5)));
    cv.threshold(cutoutOpacity, gaps, 127, 255, cv.THRESH_BINARY);
    const openings = keep(new cv.Mat());
    const fringe = keep(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(11, 11)));
    cv.morphologyEx(gaps, openings, cv.MORPH_CLOSE, fringe);
    cv.subtract(openings, gaps, openings);
    cv.dilate(openings, openings, narrowGap);
    cv.morphologyEx(gaps, gaps, cv.MORPH_CLOSE, narrowGap);
    const closed = gaps.data;
    const candidates = openings.data;
    const cutout = cutoutOpacity.data;
    const scene = sceneOutline?.data;
    const transparent = AUTOMATIC_RELIST_TRANSPARENT_ALPHA_THRESHOLD;
    const source = original.data;
    const edited = replacement.data;
    // Beim Weichzeichnen können sich die beiden Seiten einer schmalen Öffnung wieder verbinden.
    for (let pixel = 0; pixel < closed.length; pixel++) {
      if (
        scene &&
        candidates[pixel] &&
        matchesGapBackground(pixel, original, replacement, cutout, scene)
      ) {
        closed[pixel] = 255;
        continue;
      }
      if (!closed[pixel]) continue;
      const opacity = Math.max(cutout[pixel]!, scene?.[pixel] ?? 0);
      // Bei gemischter Deckung nur öffnen, wenn beide Masken Hintergrund zeigen
      // und die neue Szene dort tatsächlich eine andere Oberfläche enthält.
      const softGap =
        scene &&
        opacity > transparent &&
        opacity < 115 &&
        distanceSquared(materialColor(source, pixel), edited, pixel) > 48 ** 2;
      closed[pixel] = opacity <= transparent || softGap ? 255 : 0;
    }
  });
}
