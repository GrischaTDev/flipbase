import {
  patchVintedListingPhotoAdjustment,
  type VintedListingPhotoAdjustment,
} from './vinted-listing-photo-options';
import { photoSliderValue } from './vinted-photo-adjustment-sliders';

/** Faktor je Farbkanal, mit dem ein Foto zur Referenz passt. */
export interface PhotoColorGains {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

export interface PhotoColorMatch extends PhotoColorGains {
  /** Gemeinsame Farben nach dem Angleichen; gleiche Motive erreichen etwa 1. */
  readonly overlap: number;
}

type ColorPoint = readonly [light: number, red: number, blue: number, weight: number];

/** Farbverteilung eines verkleinerten Fotos in logarithmischer Helligkeit und Farbrichtung. */
export interface PhotoColorDistribution {
  readonly points: readonly ColorPoint[];
  readonly grid: Float32Array;
}

/** Unterhalb dieses Werts teilen sich die Fotos zu wenige Farben, etwa bei einer Nahaufnahme. */
export const RELIABLE_PHOTO_COLOR_OVERLAP = 0.75;

const LIGHT = { bins: 64, size: 0.07, offset: 60 } as const;
const COLOR = { bins: 64, size: 0.035, offset: 32 } as const;
const MAX_LIGHT_SHIFT = 7;
const MAX_COLOR_SHIFT = 9;

const cell = (light: number, red: number, blue: number) =>
  (light * COLOR.bins + red) * COLOR.bins + blue;

/**
 * Ein Farbstich und eine andere Belichtung multiplizieren jeden Kanal mit einem festen Faktor.
 * Im Logarithmus verschieben sie daher die gesamte Verteilung, ohne ihre Form zu ändern.
 */
export function measurePhotoColors(pixels: Uint8ClampedArray): PhotoColorDistribution {
  const points = new Map<number, [number, number, number, number]>();
  let count = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const red = pixels[index]!;
    const green = pixels[index + 1]!;
    const blue = pixels[index + 2]!;
    // Ausgefressene und fast schwarze Stellen tragen keine verlässliche Farbe.
    if (Math.max(red, green, blue) > 250 || Math.min(red, green, blue) < 12) continue;
    const logRed = Math.log(red / 255);
    const logGreen = Math.log(green / 255);
    const logBlue = Math.log(blue / 255);
    const light = (logRed + logGreen + logBlue) / 3 / LIGHT.size + LIGHT.offset;
    const redShift = (logRed - logGreen) / COLOR.size + COLOR.offset;
    const blueShift = (logBlue - logGreen) / COLOR.size + COLOR.offset;
    if (
      light < 1 ||
      light > LIGHT.bins - 2 ||
      redShift < 1 ||
      redShift > COLOR.bins - 2 ||
      blueShift < 1 ||
      blueShift > COLOR.bins - 2
    )
      continue;
    const key = cell(Math.round(light), Math.round(redShift), Math.round(blueShift));
    const point = points.get(key) ?? [0, 0, 0, 0];
    point[0] += light;
    point[1] += redShift;
    point[2] += blueShift;
    point[3]++;
    points.set(key, point);
    count++;
  }
  const normalized = [...points.values()].map(([light, red, blue, weight]): ColorPoint => [
    light / weight,
    red / weight,
    blue / weight,
    weight / count,
  ]);
  return { points: normalized, grid: smoothGrid(normalized) };
}

const KERNEL = [-1, 0, 1].flatMap((light) =>
  [-1, 0, 1].flatMap((red) => [-1, 0, 1].map((blue) => [light, red, blue] as const)),
);

function smoothGrid(points: readonly ColorPoint[]): Float32Array {
  const grid = new Float32Array(LIGHT.bins * COLOR.bins * COLOR.bins);
  for (const [light, red, blue, weight] of points) {
    const center = [Math.round(light), Math.round(red), Math.round(blue)] as const;
    const spread = KERNEL.map(([l, r, b]) =>
      Math.exp(
        -((center[0] + l - light) ** 2 + (center[1] + r - red) ** 2 + (center[2] + b - blue) ** 2),
      ),
    );
    const total = spread.reduce((sum, value) => sum + value, 0);
    KERNEL.forEach(([l, r, b], index) => {
      const position = cell(center[0] + l, center[1] + r, center[2] + b);
      grid[position] = grid[position]! + (weight * spread[index]!) / total;
    });
  }
  return grid;
}

/** Bhattacharyya-Überlappung der verschobenen Farben mit der Referenz. */
function overlapAt(
  reference: Float32Array,
  photo: PhotoColorDistribution,
  shift: readonly [number, number, number],
): number {
  const moved = new Map<number, number>();
  for (const [light, red, blue, weight] of photo.points) {
    const l = Math.round(light + shift[0]);
    const r = Math.round(red + shift[1]);
    const b = Math.round(blue + shift[2]);
    if (l < 0 || l >= LIGHT.bins || r < 0 || r >= COLOR.bins || b < 0 || b >= COLOR.bins) continue;
    const position = cell(l, r, b);
    moved.set(position, (moved.get(position) ?? 0) + weight);
  }
  let overlap = 0;
  for (const [position, weight] of moved) overlap += Math.sqrt(weight * reference[position]!);
  return overlap;
}

/** Liefert `null`, wenn eines der Fotos keine auswertbaren Farben enthält. */
export function matchPhotoColors(
  reference: PhotoColorDistribution,
  photo: PhotoColorDistribution,
): PhotoColorMatch | null {
  if (!reference.points.length || !photo.points.length) return null;
  // Bei gleich guter Überlappung gewinnt die kleinere Korrektur.
  const score = (shift: readonly [number, number, number]) =>
    overlapAt(reference.grid, photo, shift) -
    0.0006 * (shift[0] ** 2 + shift[1] ** 2 + shift[2] ** 2);
  let best: readonly [number, number, number] = [0, 0, 0];
  let bestScore = score(best);
  const consider = (shift: readonly [number, number, number]) => {
    const value = score(shift);
    if (value <= bestScore) return false;
    best = shift;
    bestScore = value;
    return true;
  };
  for (let light = -MAX_LIGHT_SHIFT; light <= MAX_LIGHT_SHIFT; light++)
    for (let red = -MAX_COLOR_SHIFT; red <= MAX_COLOR_SHIFT; red++)
      for (let blue = -MAX_COLOR_SHIFT; blue <= MAX_COLOR_SHIFT; blue++)
        consider([light, red, blue]);
  for (const step of [0.5, 0.25]) {
    for (let improved = true; improved;) {
      improved = false;
      const [light, red, blue] = best;
      for (const [l, r, b] of KERNEL)
        if (consider([light + l * step, red + r * step, blue + b * step])) improved = true;
    }
  }
  const settled = settle(reference.grid, photo, best);
  const light = settled[0] * LIGHT.size;
  const red = settled[1] * COLOR.size;
  const blue = settled[2] * COLOR.size;
  // Helligkeit ist der Mittelwert der drei Kanäle, Rot und Blau sind relativ zu Grün.
  const green = light - (red + blue) / 3;
  return {
    red: Math.exp(green + red),
    green: Math.exp(green),
    blue: Math.exp(green + blue),
    overlap: Math.min(
      1,
      overlapAt(reference.grid, photo, best) / attainableOverlap(reference, photo),
    ),
  };
}

/** Das Glätten senkt auch die Überlappung gleicher Fotos, bei einfarbigen Motiven besonders stark. */
function attainableOverlap(a: PhotoColorDistribution, b: PhotoColorDistribution): number {
  const unmoved = [0, 0, 0] as const;
  return Math.sqrt(overlapAt(a.grid, a, unmoved) * overlapAt(b.grid, b, unmoved));
}

/** Feinausgleich zwischen den Rasterstufen: gewichteter Abstand zu den nächsten Referenzfarben. */
function settle(
  reference: Float32Array,
  photo: PhotoColorDistribution,
  start: readonly [number, number, number],
): readonly [number, number, number] {
  let shift = start;
  for (let round = 0; round < 6; round++) {
    const sum = [0, 0, 0];
    let total = 0;
    for (const [light, red, blue, weight] of photo.points) {
      const at = [light + shift[0], red + shift[1], blue + shift[2]] as const;
      const center = [Math.round(at[0]), Math.round(at[1]), Math.round(at[2])] as const;
      if (
        center[0] < 1 ||
        center[0] > LIGHT.bins - 2 ||
        center[1] < 1 ||
        center[1] > COLOR.bins - 2 ||
        center[2] < 1 ||
        center[2] > COLOR.bins - 2
      )
        continue;
      for (const [l, r, b] of KERNEL) {
        const found = reference[cell(center[0] + l, center[1] + r, center[2] + b)]!;
        if (!found) continue;
        const distance = [center[0] + l - at[0], center[1] + r - at[1], center[2] + b - at[2]];
        const pull =
          Math.sqrt(weight * found) *
          Math.exp(-(distance[0]! ** 2 + distance[1]! ** 2 + distance[2]! ** 2) / 2);
        sum[0] = sum[0]! + distance[0]! * pull;
        sum[1] = sum[1]! + distance[1]! * pull;
        sum[2] = sum[2]! + distance[2]! * pull;
        total += pull;
      }
    }
    if (!total) return shift;
    shift = [
      shift[0] + sum[0]! / total,
      shift[1] + sum[1]! / total,
      shift[2] + sum[2]! / total,
    ] as const;
  }
  return shift;
}

/** Kanalfaktoren der Regler, wie sie der gemeinsame Foto-Renderer anwendet. */
export function photoAdjustmentGains(adjustment: VintedListingPhotoAdjustment): PhotoColorGains {
  const light = 1 + adjustment.exposure * 0.006;
  return {
    red: light * (1 + adjustment.warmth * 0.005),
    green: light * (1 - (adjustment.tint ?? 0) * 0.005),
    blue: light * (1 - adjustment.warmth * 0.005),
  };
}

/** Übersetzt die Messung in Belichtung, Farbtemperatur und Tönung; alle anderen Regler bleiben. */
export function adjustmentForColorMatch(
  match: PhotoColorGains,
  reference: VintedListingPhotoAdjustment,
  photo: VintedListingPhotoAdjustment,
): VintedListingPhotoAdjustment {
  const shown = photoAdjustmentGains(reference);
  const red = match.red * shown.red;
  const green = match.green * shown.green;
  const blue = match.blue * shown.blue;
  const light = (red + blue) / 2;
  return patchVintedListingPhotoAdjustment(photo, {
    exposure: photoSliderValue('exposure', (light - 1) / 0.006),
    warmth: photoSliderValue('warmth', (red - blue) / (red + blue) / 0.005),
    tint: photoSliderValue('tint', (1 - green / light) / 0.005),
  });
}
