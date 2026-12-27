// Bei einer weichen Fotokante enthält das Original bereits Farbe vom alten Untergrund.
// Wir ersetzen diesen Anteil nur dort, wo in der Nähe freier Hintergrund messbar ist.
const NEIGHBORS = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;
export const RELIST_EDGE_SAMPLE_RADIUS = 6;

// Die Summenfläche erspart bei großflächig durchscheinenden Stoffen die Suche in
// acht Richtungen an jedem Pixel. Der Bilddienst übergibt jeweils nur einen Streifen.
function countBackgroundPixels(mask: Uint8ClampedArray, width: number, height: number) {
  const stride = width + 1;
  const counts = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowCount = 0;
    for (let x = 0; x < width; x++) {
      if (mask[(y * width + x) * 4 + 3] === 0) rowCount++;
      counts[(y + 1) * stride + x + 1] = counts[y * stride + x + 1]! + rowCount;
    }
  }
  return counts;
}

function edgeBackgroundSamples(
  mask: Uint8ClampedArray,
  counts: Uint32Array,
  width: number,
  height: number,
  offset: number,
  samples: Int32Array,
): number {
  const x = (offset / 4) % width;
  const y = Math.floor(offset / 4 / width);
  const left = Math.max(0, x - RELIST_EDGE_SAMPLE_RADIUS);
  const right = Math.min(width, x + RELIST_EDGE_SAMPLE_RADIUS + 1);
  const top = Math.max(0, y - RELIST_EDGE_SAMPLE_RADIUS) * (width + 1);
  const bottom = Math.min(height, y + RELIST_EDGE_SAMPLE_RADIUS + 1) * (width + 1);
  const throughBottom = counts[bottom + right]! - counts[bottom + left]!;
  const aboveTop = counts[top + right]! - counts[top + left]!;
  if (throughBottom === aboveTop) return 0;
  let blocked = 0;
  for (let distance = 1; distance <= RELIST_EDGE_SAMPLE_RADIUS; distance++) {
    let count = 0;
    for (const [direction, [dx, dy]] of NEIGHBORS.entries()) {
      if (blocked & (1 << direction)) continue;
      const sx = x + dx * distance;
      const sy = y + dy * distance;
      const neighbor = (sy * width + sx) * 4;
      if (
        sx < 0 ||
        sx >= width ||
        sy < 0 ||
        sy >= height ||
        mask[neighbor + 3]! > mask[offset + 3]!
      ) {
        blocked |= 1 << direction;
      } else if (mask[neighbor + 3] === 0) {
        samples[count++] = neighbor;
      }
    }
    if (count) return count;
  }
  return 0;
}

/** Ersetzt die markierten Pixel der KI-Vorschau durch den Artikel aus dem Originalfoto. */
export function compositeRelistPhoto(
  original: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  edited: Uint8ClampedArray,
  width: number,
): void {
  const height = edited.length / (width * 4);
  const samples = new Int32Array(NEIGHBORS.length);
  const counts = countBackgroundPixels(mask, width, height);
  for (let offset = 0; offset < edited.length; offset += 4) {
    const alpha = Math.min(mask[offset + 3]!, original[offset + 3]!) / 255;
    if (alpha === 0) continue;
    if (alpha === 1) {
      edited[offset] = original[offset]!;
      edited[offset + 1] = original[offset + 1]!;
      edited[offset + 2] = original[offset + 2]!;
      continue;
    }
    const count = edgeBackgroundSamples(mask, counts, width, height, offset, samples);
    let hasOldBackground = count > 0 && original[offset + 3] === 255;
    for (let i = 0; i < count; i++) {
      if (original[samples[i]! + 3] !== 255) hasOldBackground = false;
    }
    for (let channel = 0; channel < 3; channel++) {
      const index = offset + channel;
      let oldBackground = 0;
      let newBackground = 0;
      for (let i = 0; i < count; i++) {
        const sample = samples[i]! + channel;
        oldBackground += original[sample]!;
        newBackground += edited[sample]!;
      }
      if (count) {
        oldBackground /= count;
        newBackground /= count;
      } else {
        newBackground = edited[index]!;
      }
      // Transparente PNGs liefern bereits die Vordergrundfarbe. Bei deckenden Fotos
      // gilt Original = Artikel × Alpha + alter Hintergrund × (1 − Alpha).
      const foreground = hasOldBackground
        ? Math.min(255 * alpha, Math.max(0, original[index]! - (1 - alpha) * oldBackground))
        : alpha * original[index]!;
      edited[index] = foreground + (1 - alpha) * newBackground;
    }
  }
}
