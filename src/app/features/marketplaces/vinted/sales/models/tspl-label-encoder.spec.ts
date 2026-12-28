import { describe, expect, it } from 'vitest';
import { concatByteArrays, encodeTsplBitmapLabel } from './tspl-label-encoder';

function makeRgba(pixels: readonly (0 | 1)[]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(pixels.length * 4);
  for (let i = 0; i < pixels.length; i++) {
    const value = pixels[i] === 1 ? 0 : 255; // 1 = schwarz, 0 = weiß
    rgba[i * 4] = value;
    rgba[i * 4 + 1] = value;
    rgba[i * 4 + 2] = value;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

describe('encodeTsplBitmapLabel', () => {
  it('kodiert Header, Roh-Bitmap (0=schwarz, 1=weiß) und PRINT-Abschluss korrekt', () => {
    // 8×2 Pixel: Zeile 0 = schwarz, weiß, schwarz, weiß, weiß, weiß, weiß, weiß (Bits: 01011111 = 0x5F)
    //            Zeile 1 = komplett weiß (Bits: 11111111 = 0xFF)
    const rgba = makeRgba([1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

    const encoded = encodeTsplBitmapLabel({
      rgba,
      widthDots: 8,
      heightDots: 2,
      widthMm: 100,
      heightMm: 150,
    });

    const expectedHeader =
      'SIZE 100 mm,150 mm\r\nGAP 3 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP 0,0,1,2,0,';
    const expectedFooter = '\r\nPRINT 1,1\r\n';
    const decoder = new TextDecoder();

    expect(decoder.decode(encoded.slice(0, expectedHeader.length))).toBe(expectedHeader);
    expect(encoded[expectedHeader.length]).toBe(0x5f);
    expect(encoded[expectedHeader.length + 1]).toBe(0xff);
    expect(decoder.decode(encoded.slice(expectedHeader.length + 2))).toBe(expectedFooter);
  });

  it('unterstützt invertierte Polarität (1=schwarz, 0=weiß) optional', () => {
    const rgba = makeRgba([1, 0, 0, 0, 0, 0, 0, 1]);
    const encoded = encodeTsplBitmapLabel({
      rgba,
      widthDots: 8,
      heightDots: 1,
      widthMm: 100,
      heightMm: 100,
      invertPolarity: true,
    });

    const headerLen =
      'SIZE 100 mm,100 mm\r\nGAP 3 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP 0,0,1,1,0,'
        .length;
    expect(encoded[headerLen]).toBe(0x81);
  });

  it('verkettet mehrere TSPL-Etiketten für den Sammeldruck', () => {
    const combined = concatByteArrays([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
    expect([...combined]).toEqual([1, 2, 3, 4, 5]);
  });
});
