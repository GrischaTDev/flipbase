import { describe, expect, it } from 'vitest';
import {
  MUNBYN_HEAD_WIDTH_DOTS,
  MUNBYN_STATUS_BUSY,
  MUNBYN_STATUS_FRAME_BYTES,
  buildMunbynCancelFrame,
  buildMunbynEndFrame,
  buildMunbynPrintFrame,
  buildMunbynStatusFrame,
  describeMunbynStatusError,
  munbynPacketCount,
  munbynSectionCount,
  parseMunbynReport,
  rgbaToMunbynRaster,
  type MunbynLabelRaster,
} from './munbyn-ble-protocol';

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

describe('munbyn-ble-protocol', () => {
  it('erzeugt bit-identische Print-Frames (Golden-FNV-32-Hash für 832×2520 Raster)', () => {
    const pixels = new Uint8Array(104 * 2520);
    for (let i = 0; i < pixels.length; i++) {
      pixels[i] = (i * 7 + (i >> 8) + (i >> 16)) & 0xff;
    }
    const raster: MunbynLabelRaster = {
      width: 832,
      height: 2520,
      rowBytes: 104,
      pixels,
    };

    let fnv = 0x811c9dc5;
    const sections = munbynSectionCount(raster);
    for (let s = 0; s < sections; s++) {
      const packets = munbynPacketCount(raster, s);
      for (let p = 0; p < packets; p++) {
        const frame = buildMunbynPrintFrame(raster, s, p);
        for (const byte of frame) {
          fnv = Math.imul(fnv ^ byte, 0x01000193) >>> 0;
        }
      }
    }

    expect(fnv).toBe(0xff1c23d4);
  });

  it('erzeugt gültige Status-, Cancel- und End-Frames', () => {
    const status = buildMunbynStatusFrame();
    expect(status.byteLength).toBe(MUNBYN_STATUS_FRAME_BYTES);
    expect(status[0]).toBe(0x55);

    const cancel = buildMunbynCancelFrame();
    expect(cancel[0]).toBe(0x55);
    expect(cancel[cancel.length - 1]).toBe(5);

    const end = buildMunbynEndFrame();
    expect(end[0]).toBe(0x55);
    expect(end[end.length - 1]).toBe(10);
  });

  it('liest echte Munbyn-RW403B-Status-, Section-ACK-, Cancel- und Fehler-Reports', () => {
    const sectionAck = parseMunbynReport(fromHex('550c80b1080610c8011a05080b120132'));
    expect(sectionAck).toEqual({
      sectionTaken: true,
      cancelled: false,
      statusKnown: false,
      failed: false,
      status: 0,
    });

    const idle = parseMunbynReport(fromHex('551400c4080110c8011a0d1a06312e312e343120014a0130'));
    expect(idle.statusKnown).toBe(true);
    expect(idle.status).toBe(0);
    expect(idle.failed).toBe(false);

    const busy = parseMunbynReport(fromHex('551400c4080110c8011a0d1a06312e312e343120014a0131'));
    expect(busy.statusKnown).toBe(true);
    expect(busy.status).toBe(MUNBYN_STATUS_BUSY);
    expect(busy.failed).toBe(false);

    const noPaper = parseMunbynReport(fromHex('551400c4080110c8011a0d1a06312e312e343120014a0132'));
    expect(noPaper.failed).toBe(true);
    expect(noPaper.status).toBe(2);
    expect(describeMunbynStatusError(noPaper.status)).toContain('Kein Etikettenpapier');

    const coverOpen = parseMunbynReport(fromHex('550c80b9080610c8011a05080a120138'));
    expect(coverOpen.failed).toBe(true);
    expect(describeMunbynStatusError(coverOpen.status)).toContain('Deckel');

    const cancelled = parseMunbynReport(fromHex('550c80b1080510c8011a05080b120132'));
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.sectionTaken).toBe(false);
    expect(cancelled.failed).toBe(false);

    const refused = parseMunbynReport(fromHex('550500b9080510f403'));
    expect(refused.failed).toBe(true);
    expect(refused.cancelled).toBe(false);
  });

  it('wandelt RGBA mit 1=schwarz / 0=weiß um und zentriert schmale Etiketten auf 832 Dots', () => {
    const rgba = new Uint8ClampedArray(8 * 2 * 4).fill(255);
    // Pixel (0, 0) schwarz
    rgba[0] = 0;
    rgba[1] = 0;
    rgba[2] = 0;
    const raster = rgbaToMunbynRaster(rgba, 8, 2, { headWidthDots: 16 });
    // offsetX = (16 - 8) / 2 = 4 → Pixel landet bei Bit 4 im ersten Byte (= 0x08).
    expect(raster.width).toBe(16);
    expect(raster.rowBytes).toBe(2);
    expect(raster.pixels[0]).toBe(0x08);
    expect(raster.pixels[1]).toBe(0x00);
    expect(raster.pixels[2]).toBe(0x00);
    expect(MUNBYN_HEAD_WIDTH_DOTS).toBe(832);
  });
});
