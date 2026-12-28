import { PDFDocument, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { FULL_PAGE_CROP, mmToPdfPoints } from './shipping-label-formats';
import { buildCroppedLabelsPdf } from './shipping-label-pdf-layout';

async function createSampleA4Pdf(pages = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawRectangle({
      x: 30,
      y: 420,
      width: 260,
      height: 380,
      color: rgb(0.1, 0.1, 0.1),
    });
  }
  return doc.save();
}

describe('buildCroppedLabelsPdf', () => {
  it('erzeugt ein 100×150-mm-PDF aus einem zugeschnittenen A4-Versandschein', async () => {
    const sourceBytes = await createSampleA4Pdf();
    const resultBytes = await buildCroppedLabelsPdf(
      [
        {
          pdfBytes: sourceBytes,
          pageIndex: 0,
          crop: { x: 0.04, y: 0.04, width: 0.48, height: 0.48 },
          rotation: 90,
        },
      ],
      'thermal-100x150',
    );

    const output = await PDFDocument.load(resultBytes);
    expect(output.getPageCount()).toBe(1);
    const { width, height } = output.getPage(0).getSize();
    expect(width).toBeCloseTo(mmToPdfPoints(100), 1);
    expect(height).toBeCloseTo(mmToPdfPoints(150), 1);
  });

  it('fasst mehrere Etiketten in einem gemeinsamen DIN-A6-Sammel-PDF zusammen', async () => {
    const first = await createSampleA4Pdf();
    const second = await createSampleA4Pdf(2);

    const resultBytes = await buildCroppedLabelsPdf(
      [
        { pdfBytes: first, pageIndex: 0, crop: FULL_PAGE_CROP, rotation: 0 },
        { pdfBytes: second, pageIndex: 1, crop: FULL_PAGE_CROP, rotation: 0 },
      ],
      'a6-105x148',
    );

    const output = await PDFDocument.load(resultBytes);
    expect(output.getPageCount()).toBe(2);
    for (const page of output.getPages()) {
      expect(page.getWidth()).toBeCloseTo(mmToPdfPoints(105), 1);
      expect(page.getHeight()).toBeCloseTo(mmToPdfPoints(148), 1);
    }
  });

  it('behält im Originalformat die Größe des sichtbaren Ausschnitts bei', async () => {
    const sourceBytes = await createSampleA4Pdf();
    const resultBytes = await buildCroppedLabelsPdf(
      [{ pdfBytes: sourceBytes, pageIndex: 0, crop: FULL_PAGE_CROP, rotation: 0 }],
      'original',
    );

    const output = await PDFDocument.load(resultBytes);
    const { width, height } = output.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 0);
    expect(height).toBeCloseTo(841.89, 0);
  });
});
