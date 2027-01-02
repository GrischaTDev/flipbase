import { describe, expect, it } from 'vitest';
import { applyStudioLight, measureStudioLight } from './vinted-photo-studio-light';

const WIDTH = 96;
const HEIGHT = 96;
type Color = readonly [number, number, number];

function picture(color: (x: number, y: number) => Color): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) pixels.set([...color(x, y), 255], (y * WIDTH + x) * 4);
  return pixels;
}
const at = (pixels: Uint8ClampedArray, x: number, y: number): number[] =>
  Array.from(pixels.slice((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3));
function relight(original: Uint8ClampedArray, template: Uint8ClampedArray): Uint8ClampedArray {
  const result = original.slice();
  applyStudioLight(result, WIDTH, HEIGHT, measureStudioLight(original, template, WIDTH, HEIGHT));
  return result;
}

describe('Studiolicht', () => {
  it('lässt das Foto ohne Lichtunterschied unverändert', () => {
    const original = picture((x, y) => [(x * 2) % 256, (y * 2) % 256, 120]);
    const result = relight(original, original);
    const difference = Math.max(
      ...result.map((value, index) => Math.abs(value - original[index]!)),
    );
    expect(difference).toBeLessThanOrEqual(1);
  });

  it('hellt ein dunkles Foto auf und nimmt den warmen Farbstich heraus', () => {
    const original = picture(() => [110, 90, 66]);
    const result = at(
      relight(
        original,
        picture(() => [190, 190, 190]),
      ),
      48,
      48,
    );
    expect(Math.min(...result)).toBeGreaterThan(155);
    expect(Math.max(...result) - Math.min(...result)).toBeLessThan(25);
  });

  it('gleicht eine dunkle Bildhälfte aus', () => {
    const original = picture((x) => (x < 48 ? [60, 60, 60] : [150, 150, 150]));
    const result = relight(
      original,
      picture(() => [180, 180, 180]),
    );
    expect(at(result, 10, 48)[0]! - at(original, 10, 48)[0]!).toBeGreaterThan(40);
    expect(at(result, 86, 48)[0]! - at(result, 10, 48)[0]!).toBeLessThan(70);
  });

  it('übernimmt keine von der KI gemalten oder entfernten Einzelheiten', () => {
    const stripe = (x: number): Color => (x % 8 < 2 ? [70, 70, 75] : [120, 120, 125]);
    const original = picture((x, y) => (Math.hypot(x - 30, y - 30) < 2 ? [60, 35, 20] : stripe(x)));
    // Die Vorlage hat Streifen und Fleck geglättet und dafür ein Logo erfunden.
    const template = picture((x, y) =>
      Math.abs(x - 70) < 3 && Math.abs(y - 70) < 3 ? [200, 20, 20] : [170, 170, 176],
    );
    const result = relight(original, template);
    const contrast = (pixels: Uint8ClampedArray, y: number) =>
      at(pixels, 52, y)[0]! - at(pixels, 48, y)[0]!;
    expect(contrast(result, 20)).toBeGreaterThan(contrast(original, 20) * 0.7);
    expect(at(result, 30, 30)[0]!).toBeLessThan(at(result, 36, 30)[0]! - 15);
    const logo = at(result, 70, 70);
    expect(logo[0]! - logo[1]!).toBeLessThan(12);
  });

  it('färbt einen roten Artikel nicht um und brennt Weiß nicht aus', () => {
    const inside = (x: number, y: number) => Math.abs(x - 48) < 20 && Math.abs(y - 48) < 20;
    const original = picture((x, y) => (inside(x, y) ? [130, 30, 34] : [215, 214, 210]));
    const template = picture((x, y) => (inside(x, y) ? [60, 60, 190] : [255, 255, 255]));
    const result = relight(original, template);
    const [red, green, blue] = at(result, 48, 48);
    expect(red!).toBeGreaterThan(green! * 2);
    expect(red!).toBeGreaterThan(blue! * 1.6);
    expect(at(result, 4, 4)[0]!).toBeGreaterThan(at(original, 4, 4)[0]!);
  });

  it('belichtet Streifen genauso wie das ganze Foto', () => {
    const original = picture((x, y) => [40 + x, 60 + y, 90]);
    const map = measureStudioLight(
      original,
      picture(() => [180, 180, 180]),
      WIDTH,
      HEIGHT,
    );
    const whole = original.slice();
    applyStudioLight(whole, WIDTH, HEIGHT, map);
    const split = 32 * WIDTH * 4;
    const upper = original.slice(0, split);
    const lower = original.slice(split);
    applyStudioLight(upper, WIDTH, HEIGHT, map);
    applyStudioLight(lower, WIDTH, HEIGHT, map, 32);
    expect([...upper, ...lower]).toEqual([...whole]);
  });

  it('weist eine Vorlage mit anderen Maßen ab', () => {
    expect(() =>
      measureStudioLight(
        picture(() => [1, 1, 1]),
        new Uint8ClampedArray(16),
        WIDTH,
        HEIGHT,
      ),
    ).toThrow();
  });
});
