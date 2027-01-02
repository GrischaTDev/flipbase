/**
 * Überträgt ausschließlich die Beleuchtung einer KI-Vorlage auf das Originalfoto. Motiv, Muster,
 * Nähte und Gebrauchsspuren stammen weiterhin aus den Originalpixeln, auch wenn die KI sie in
 * ihrer Vorlage verändert hätte.
 */

/** Längste Kante der beiden Messbilder. Feinere Einzelheiten zählen nicht als Licht. */
export const STUDIO_LIGHT_SAMPLE_EDGE = 192;

/** Grenzen der Helligkeitsänderung in natürlichen Logarithmen, etwa Faktor 0,55 bis 3,7. */
const MIN_LIGHT = -0.6;
const MAX_LIGHT = 1.3;
/** Ein Farbstich darf weichen, der Artikel aber nicht umgefärbt werden. */
const MAX_TINT = 0.55;
const DARKEST = 0.004;
/** Helligkeitsunterschiede im Stoff unterhalb dieser Streuung behandelt das Licht gleich. */
const TEXTURE_VARIANCE = 0.06;

/** Licht je Bildstelle: Helligkeit abhängig vom Originalton, dazu der weiche Farbausgleich. */
export interface StudioLightMap {
  readonly width: number;
  readonly height: number;
  readonly slope: Float32Array;
  readonly offset: Float32Array;
  readonly tint: readonly [Float32Array, Float32Array, Float32Array];
}

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
});
const ENCODED = Uint8ClampedArray.from({ length: 4097 }, (_, index) => {
  const channel = index / 4096;
  return Math.round(
    255 * (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055),
  );
});

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const luminance = (red: number, green: number, blue: number) =>
  0.2126 * red + 0.7152 * green + 0.0722 * blue;
const tone = (light: number) => Math.log(Math.max(DARKEST, light));

/** Mittelwert im quadratischen Umfeld; am Rand zählen nur vorhandene Pixel. */
function boxMean(
  values: Float32Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
  const pass = (
    source: Float32Array,
    lines: number,
    length: number,
    step: number,
    next: number,
  ) => {
    const target = new Float32Array(source.length);
    for (let line = 0; line < lines; line++) {
      const start = line * next;
      let sum = 0;
      let count = 0;
      for (let index = 0; index < Math.min(radius, length); index++) {
        sum += source[start + index * step]!;
        count++;
      }
      for (let index = 0; index < length; index++) {
        if (index + radius < length) {
          sum += source[start + (index + radius) * step]!;
          count++;
        }
        if (index > radius) {
          sum -= source[start + (index - radius - 1) * step]!;
          count--;
        }
        target[start + index * step] = sum / count;
      }
    }
    return target;
  };
  return pass(pass(values, height, width, 1, width), width, height, width, 1);
}

/** Beide Bilder müssen dieselben Maße und denselben Bildausschnitt zeigen (RGBA). */
export function measureStudioLight(
  original: Uint8ClampedArray,
  relit: Uint8ClampedArray,
  width: number,
  height: number,
): StudioLightMap {
  const count = width * height;
  if (width < 1 || height < 1 || original.length !== count * 4 || relit.length !== count * 4)
    throw new Error('Die Lichtvorlage passt nicht zum Foto.');
  const before = new Float32Array(count);
  const gain = new Float32Array(count);
  const originalChannels = [0, 1, 2].map(() => new Float32Array(count));
  const relitChannels = [0, 1, 2].map(() => new Float32Array(count));
  for (let index = 0; index < count; index++) {
    const pixel = index * 4;
    for (let channel = 0; channel < 3; channel++) {
      originalChannels[channel]![index] = LINEAR[original[pixel + channel]!]!;
      relitChannels[channel]![index] = LINEAR[relit[pixel + channel]!]!;
    }
    const light = (channels: readonly Float32Array[]) =>
      luminance(channels[0]![index]!, channels[1]![index]!, channels[2]![index]!);
    before[index] = tone(light(originalChannels));
    gain[index] = clamp(tone(light(relitChannels)) - before[index]!, -2, 2);
  }

  // Kantentreu: Der Zusammenhang zwischen Originalton und Aufhellung gilt je Umgebung.
  const edge = Math.max(width, height);
  const near = Math.max(1, Math.round(edge * 0.07));
  const mean = (values: Float32Array, radius = near) => boxMean(values, width, height, radius);
  const product = (left: Float32Array, right: Float32Array) =>
    left.map((value, index) => value * right[index]!);
  const toneMean = mean(before);
  const gainMean = mean(gain);
  const toneSquare = mean(product(before, before));
  const toneGain = mean(product(before, gain));
  const slope = new Float32Array(count);
  const offset = new Float32Array(count);
  for (let index = 0; index < count; index++) {
    const variance = toneSquare[index]! - toneMean[index]! ** 2;
    slope[index] = clamp(
      (toneGain[index]! - toneMean[index]! * gainMean[index]!) / (variance + TEXTURE_VARIANCE),
      -0.6,
      0.4,
    );
    offset[index] = gainMean[index]! - slope[index]! * toneMean[index]!;
  }

  // Farbstiche von Lampen sind großflächig. Örtliche Farbunterschiede wären ein umgefärbter Artikel.
  const wide = Math.max(1, Math.round(edge * 0.3));
  const shifts = originalChannels.map((channel, index) => {
    const from = mean(channel, wide);
    const to = mean(relitChannels[index]!, wide);
    return from.map((value, position) => tone(to[position]!) - tone(value));
  });
  const tint = shifts.map((shift) =>
    shift.map((value, index) =>
      clamp(
        value - luminance(shifts[0]![index]!, shifts[1]![index]!, shifts[2]![index]!),
        -MAX_TINT,
        MAX_TINT,
      ),
    ),
  );
  return {
    width,
    height,
    slope: mean(slope),
    offset: mean(offset),
    tint: [tint[0]!, tint[1]!, tint[2]!],
  };
}

/** Belichtet einen waagerechten Streifen des Originals neu; `top` ist seine erste Bildzeile. */
export function applyStudioLight(
  pixels: Uint8ClampedArray,
  photoWidth: number,
  photoHeight: number,
  map: StudioLightMap,
  top = 0,
): void {
  const rows = pixels.length / 4 / photoWidth;
  const fields = [map.slope, map.offset, ...map.tint];
  const values = [0, 0, 0, 0, 0];
  for (let row = 0; row < rows; row++) {
    const mapY = clamp(((top + row + 0.5) / photoHeight) * map.height - 0.5, 0, map.height - 1);
    const upper = Math.floor(mapY);
    const lower = Math.min(map.height - 1, upper + 1);
    const down = mapY - upper;
    for (let column = 0; column < photoWidth; column++) {
      const mapX = clamp(((column + 0.5) / photoWidth) * map.width - 0.5, 0, map.width - 1);
      const left = Math.floor(mapX);
      const right = Math.min(map.width - 1, left + 1);
      const across = mapX - left;
      for (let field = 0; field < fields.length; field++) {
        const source = fields[field]!;
        const above =
          source[upper * map.width + left]! * (1 - across) +
          source[upper * map.width + right]! * across;
        const below =
          source[lower * map.width + left]! * (1 - across) +
          source[lower * map.width + right]! * across;
        values[field] = above * (1 - down) + below * down;
      }
      const pixel = (row * photoWidth + column) * 4;
      const red = LINEAR[pixels[pixel]!]!;
      const green = LINEAR[pixels[pixel + 1]!]!;
      const blue = LINEAR[pixels[pixel + 2]!]!;
      const light = clamp(
        values[0]! * tone(luminance(red, green, blue)) + values[1]!,
        MIN_LIGHT,
        MAX_LIGHT,
      );
      const tintedRed = red * Math.exp(values[2]!);
      const tintedGreen = green * Math.exp(values[3]!);
      const tintedBlue = blue * Math.exp(values[4]!);
      // Helle Stellen behalten Zeichnung und Farbton, statt in reines Weiß auszubrechen.
      const brightest = Math.max(tintedRed, tintedGreen, tintedBlue, DARKEST);
      const gain = Math.min(Math.exp(light), Math.max(1, 1 / brightest), 4096);
      pixels[pixel] = ENCODED[Math.min(4096, Math.round(tintedRed * gain * 4096))]!;
      pixels[pixel + 1] = ENCODED[Math.min(4096, Math.round(tintedGreen * gain * 4096))]!;
      pixels[pixel + 2] = ENCODED[Math.min(4096, Math.round(tintedBlue * gain * 4096))]!;
    }
  }
}
