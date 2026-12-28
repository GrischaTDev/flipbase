import {
  FULL_PAGE_CROP,
  type LabelRotation,
  type NormalizedCropRect,
} from './shipping-label-formats';

export interface DetectLabelCropOptions {
  /** Luminanz-Schwellwert (0..255), unterhalb dessen ein Pixel als Druckinhalt zählt. */
  readonly luminanceThreshold?: number;
  /** Zusätzlicher Sicherheitsrand rund um das erkannte Etikett als Anteil der Seitenmaße. */
  readonly paddingRatio?: number;
}

interface Band {
  readonly start: number;
  readonly end: number;
  readonly darkPixels: number;
}

const DEFAULT_LUMINANCE_THRESHOLD = 244;
const DEFAULT_PADDING_RATIO = 0.015;
const MIN_GAP_RATIO = 0.035;
const MAX_NOTE_HEIGHT_RATIO = 0.065;
const MAX_NOTE_PIXEL_SHARE = 0.08;

function isContentPixel(
  rgba: Uint8ClampedArray,
  offset: number,
  luminanceThreshold: number,
): boolean {
  const alpha = rgba[offset + 3] ?? 255;
  if (alpha < 16) return false;
  const r = rgba[offset] ?? 255;
  const g = rgba[offset + 1] ?? 255;
  const b = rgba[offset + 2] ?? 255;
  // Bei halbtransparenten Pixeln über weißem Papierhintergrund mischen.
  const blend = alpha / 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) * blend + 255 * (1 - blend);
  return luminance < luminanceThreshold;
}

function findBands(counts: Uint32Array, minGap: number): Band[] {
  const bands: Band[] = [];
  let start = -1;
  let lastNonEmpty = -1;
  let darkPixels = 0;

  for (let i = 0; i < counts.length; i++) {
    const count = counts[i] ?? 0;
    if (count > 0) {
      if (start === -1) start = i;
      lastNonEmpty = i;
      darkPixels += count;
    } else if (start !== -1 && i - lastNonEmpty >= minGap) {
      bands.push({ start, end: lastNonEmpty, darkPixels });
      start = -1;
      lastNonEmpty = -1;
      darkPixels = 0;
    }
  }
  if (start !== -1) {
    bands.push({ start, end: lastNonEmpty, darkPixels });
  }
  return bands;
}

/**
 * Entfernt kleine, klar abgetrennte Rand-Hinweise (z. B. „Hier falten“ oder URL-Fußzeilen)
 * auf A4-Versandscheinen, ohne mehrteilige Etiketten abzuschneiden.
 */
function trimIsolatedEdgeNotes(
  bands: readonly Band[],
  totalLength: number,
): {
  readonly start: number;
  readonly end: number;
} {
  if (bands.length <= 1) {
    return {
      start: bands[0]?.start ?? 0,
      end: bands[0]?.end ?? Math.max(0, totalLength - 1),
    };
  }

  let strongest = bands[0];
  for (const band of bands) {
    if (band.darkPixels > strongest.darkPixels) strongest = band;
  }

  const kept = bands.filter((band, index) => {
    const isEdge = index === 0 || index === bands.length - 1;
    if (!isEdge || band === strongest) return true;
    const heightRatio = (band.end - band.start + 1) / totalLength;
    const pixelShare = band.darkPixels / Math.max(1, strongest.darkPixels);
    return !(heightRatio <= MAX_NOTE_HEIGHT_RATIO && pixelShare <= MAX_NOTE_PIXEL_SHARE);
  });

  const first = kept[0] ?? strongest;
  const last = kept.at(-1) ?? strongest;
  return { start: first.start, end: last.end };
}

/**
 * Erkennt den eigentlichen Etikettenbereich auf einer gerenderten PDF-Seite
 * und entfernt weiße Ränder sowie winzige abgetrennte Schnitt-/Falthinweise.
 */
export function detectLabelCrop(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: DetectLabelCropOptions = {},
): NormalizedCropRect {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) {
    return FULL_PAGE_CROP;
  }

  const threshold = options.luminanceThreshold ?? DEFAULT_LUMINANCE_THRESHOLD;
  const paddingRatio = options.paddingRatio ?? DEFAULT_PADDING_RATIO;

  const rowCounts = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    let rowDark = 0;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (isContentPixel(rgba, rowOffset + x * 4, threshold)) rowDark++;
    }
    rowCounts[y] = rowDark;
  }

  const minVerticalGap = Math.max(4, Math.round(height * MIN_GAP_RATIO));
  const verticalBands = findBands(rowCounts, minVerticalGap);
  if (!verticalBands.length) return FULL_PAGE_CROP;

  const verticalBounds = trimIsolatedEdgeNotes(verticalBands, height);

  // Spalten nur innerhalb des gefundenen vertikalen Bereichs auswerten,
  // damit entfernte Fußzeilen die Breite des Etiketts nicht künstlich aufblähen.
  const colCounts = new Uint32Array(width);
  for (let y = verticalBounds.start; y <= verticalBounds.end; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (isContentPixel(rgba, rowOffset + x * 4, threshold)) colCounts[x]++;
    }
  }

  const minHorizontalGap = Math.max(4, Math.round(width * MIN_GAP_RATIO));
  const horizontalBands = findBands(colCounts, minHorizontalGap);
  if (!horizontalBands.length) return FULL_PAGE_CROP;

  const horizontalBounds = trimIsolatedEdgeNotes(horizontalBands, width);

  const rawWidth = horizontalBounds.end - horizontalBounds.start + 1;
  const rawHeight = verticalBounds.end - verticalBounds.start + 1;

  // Zu winzige Artefakte (z. B. eine fast leere Seite) nicht extrem heranzoomen.
  if (rawWidth < width * 0.08 || rawHeight < height * 0.08) {
    return FULL_PAGE_CROP;
  }

  const padX = Math.round(Math.max(rawWidth, width * 0.4) * paddingRatio);
  const padY = Math.round(Math.max(rawHeight, height * 0.4) * paddingRatio);

  const left = Math.max(0, horizontalBounds.start - padX);
  const right = Math.min(width, horizontalBounds.end + 1 + padX);
  const top = Math.max(0, verticalBounds.start - padY);
  const bottom = Math.min(height, verticalBounds.end + 1 + padY);

  const cropWidth = (right - left) / width;
  const cropHeight = (bottom - top) / height;

  // Wenn die Seite ohnehin fast vollständig belegt ist, nicht unnötig beschneiden.
  if (cropWidth > 0.96 && cropHeight > 0.96) {
    return FULL_PAGE_CROP;
  }

  return {
    x: left / width,
    y: top / height,
    width: cropWidth,
    height: cropHeight,
  };
}

/**
 * Empfiehlt eine 90°-Drehung, wenn ein querformatiges Etikett auf einem hochformatigen
 * Thermolabel (oder umgekehrt) dadurch deutlich größer und besser lesbar gedruckt wird.
 */
export function recommendLabelRotation(
  cropWidthPx: number,
  cropHeightPx: number,
  targetWidthMm: number,
  targetHeightMm: number,
): LabelRotation {
  if (cropWidthPx <= 0 || cropHeightPx <= 0 || targetWidthMm <= 0 || targetHeightMm <= 0) {
    return 0;
  }
  const sourceRatio = cropWidthPx / cropHeightPx;
  const targetRatio = targetWidthMm / targetHeightMm;

  const targetIsPortrait = targetRatio < 0.9;
  const targetIsLandscape = targetRatio > 1.1;

  if (targetIsPortrait && sourceRatio > 1.12) return 90;
  if (targetIsLandscape && sourceRatio < 0.89) return 90;
  return 0;
}

export function isFullPageCrop(crop: NormalizedCropRect): boolean {
  return crop.x <= 0.001 && crop.y <= 0.001 && crop.width >= 0.998 && crop.height >= 0.998;
}
