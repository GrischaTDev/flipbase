export interface TsplBitmapLabelInput {
  /** RGBA-Pixel im Zielraster (Zeilenweise, oben links beginnend). */
  readonly rgba: Uint8ClampedArray;
  readonly widthDots: number;
  readonly heightDots: number;
  readonly widthMm: number;
  readonly heightMm: number;
  /** Etikettenabstand in mm (typisch 2–3 mm für Thermorollen mit Lücke). */
  readonly gapMm?: number;
  /** Luminanz-Schwellwert (0..255): dunklere Pixel werden schwarz gedruckt. */
  readonly threshold?: number;
  /**
   * Standard-TSPL2 (TSC / Munbyn RW403B): Bit 0 = schwarz (Druckpunkt), Bit 1 = weiß.
   * Bei seltenen Fremd-Firmwares kann invertPolarity = true umkehren.
   */
  readonly invertPolarity?: boolean;
  readonly copies?: number;
}

const DEFAULT_GAP_MM = 3;
const DEFAULT_THRESHOLD = 185;
const asciiEncoder = new TextEncoder();

function formatMm(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Kodiert eine RGBA-Rastergrafik in ein 1-Bit-TSPL2-BITMAP-Paket für Thermodrucker
 * (z. B. Munbyn RW403B, RW402B, ITPP130B, ITPP941B).
 */
export function encodeTsplBitmapLabel(input: TsplBitmapLabelInput): Uint8Array {
  const { rgba, widthDots, heightDots, widthMm, heightMm } = input;
  if (widthDots <= 0 || heightDots <= 0 || rgba.length < widthDots * heightDots * 4) {
    throw new Error('Ungültige Etiketten-Rasterdaten für den Thermodruck.');
  }

  const gapMm = input.gapMm ?? DEFAULT_GAP_MM;
  const threshold = input.threshold ?? DEFAULT_THRESHOLD;
  const invertPolarity = input.invertPolarity ?? false;
  const copies = Math.max(1, Math.floor(input.copies ?? 1));

  const widthBytes = Math.ceil(widthDots / 8);
  const bitmap = new Uint8Array(widthBytes * heightDots);
  // Standard-TSPL2: leeres Papier = Bit 1 (0xFF), Druckpunkt = Bit 0.
  bitmap.fill(invertPolarity ? 0x00 : 0xff);

  for (let y = 0; y < heightDots; y++) {
    const rowByteStart = y * widthBytes;
    const rowPixelStart = y * widthDots * 4;
    for (let x = 0; x < widthDots; x++) {
      const offset = rowPixelStart + x * 4;
      const alpha = rgba[offset + 3] ?? 255;
      const blend = alpha / 255;
      const r = rgba[offset] ?? 255;
      const g = rgba[offset + 1] ?? 255;
      const b = rgba[offset + 2] ?? 255;
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) * blend + 255 * (1 - blend);
      const isBlack = luminance < threshold;

      if (!isBlack) continue;

      const byteIndex = rowByteStart + (x >> 3);
      const bitMask = 0x80 >> (x & 7);
      if (invertPolarity) {
        bitmap[byteIndex] |= bitMask;
      } else {
        bitmap[byteIndex] &= ~bitMask;
      }
    }
  }

  const header = asciiEncoder.encode(
    [
      `SIZE ${formatMm(widthMm)} mm,${formatMm(heightMm)} mm`,
      `GAP ${formatMm(gapMm)} mm,0 mm`,
      'DIRECTION 1',
      'REFERENCE 0,0',
      'CLS',
      `BITMAP 0,0,${widthBytes},${heightDots},0,`,
    ].join('\r\n'),
  );
  const footer = asciiEncoder.encode(`\r\nPRINT 1,${copies}\r\n`);

  return concatByteArrays([header, bitmap, footer]);
}

export function concatByteArrays(parts: readonly Uint8Array[]): Uint8Array {
  let totalLength = 0;
  for (const part of parts) totalLength += part.length;
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }
  return combined;
}
