import { PDFDocument, degrees, type PDFPage } from 'pdf-lib';
import {
  mmToPdfPoints,
  normalizeLabelRotation,
  resolveLabelTargetSizeMm,
  type LabelRotation,
  type NormalizedCropRect,
  type ShippingLabelFormatId,
} from './shipping-label-formats';

export type ShippingLabelPdfPageLayout =
  | {
      readonly kind?: 'pdf';
      readonly pdfBytes: Uint8Array;
      readonly pageIndex: number;
      /** Zuschnitt bezogen auf die sichtbar (nach PDF-Seitenrotation) angezeigte Seite. */
      readonly crop: NormalizedCropRect;
      /** Zusätzliche Drehung im Uhrzeigersinn (0, 90, 180 oder 270 Grad). */
      readonly rotation: LabelRotation;
    }
  | {
      readonly kind: 'png-sheet';
      /** Bereits zugeschnittene und gedrehte PNG-Seite im Ziel-Seitenverhältnis. */
      readonly pngBytes: Uint8Array;
      readonly targetWidthMm: number;
      readonly targetHeightMm: number;
    };

/** Sicherheitsrand in mm auf dem Ziel-Etikett, damit Rahmen und Barcodes nicht am Rand kleben. */
const THERMAL_MARGIN_MM = 1.5;

interface RawBoundingBox {
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly top: number;
}

/**
 * Rechnet ein visuelles Zuschnitt-Rechteck (Ursprung oben links, nach PDF-Rotation)
 * in den rohen Seitenkoordinatenraum (Ursprung unten links) um.
 */
function visualCropToRawPdfBox(page: PDFPage, crop: NormalizedCropRect): RawBoundingBox {
  const box = page.getCropBox();
  const rawRotation = normalizeLabelRotation(page.getRotation().angle);
  const x0 = Math.min(1, Math.max(0, crop.x));
  const y0 = Math.min(1, Math.max(0, crop.y));
  const x1 = Math.min(1, Math.max(x0 + 0.01, crop.x + crop.width));
  const y1 = Math.min(1, Math.max(y0 + 0.01, crop.y + crop.height));

  let uMin: number;
  let uMax: number;
  let vMin: number;
  let vMax: number;

  // u = 0..1 von links nach rechts im rohen PDF, v = 0..1 von unten nach oben im rohen PDF.
  switch (rawRotation) {
    case 90:
      // Visuell (vx, vy) stammt von u = vy, v = x (gespiegelt nach 90° CW):
      // Bei 90° CW liegt rohes unten-links visuell oben-links: vx = 1 - v, vy = u
      uMin = y0;
      uMax = y1;
      vMin = 1 - x1;
      vMax = 1 - x0;
      break;
    case 180:
      uMin = 1 - x1;
      uMax = 1 - x0;
      vMin = y0;
      vMax = y1;
      break;
    case 270:
      uMin = 1 - y1;
      uMax = 1 - y0;
      vMin = x0;
      vMax = x1;
      break;
    case 0:
    default:
      uMin = x0;
      uMax = x1;
      vMin = 1 - y1;
      vMax = 1 - y0;
      break;
  }

  return {
    left: box.x + uMin * box.width,
    right: box.x + uMax * box.width,
    bottom: box.y + vMin * box.height,
    top: box.y + vMax * box.height,
  };
}

/**
 * Erzeugt ein verlustfreies Vektor-PDF im gewählten Etikettenformat aus einer oder mehreren
 * zugeschnittenen Versandschein-Seiten.
 */
export async function buildCroppedLabelsPdf(
  pages: readonly ShippingLabelPdfPageLayout[],
  formatId: ShippingLabelFormatId,
): Promise<Uint8Array> {
  if (!pages.length) throw new Error('Keine Versandscheine zum Erstellen vorhanden.');

  const output = await PDFDocument.create();
  const loadedDocs = new Map<Uint8Array, PDFDocument>();

  for (const spec of pages) {
    if (spec.kind === 'png-sheet') {
      const image = await output.embedPng(spec.pngBytes);
      const pageWidthPt = mmToPdfPoints(spec.targetWidthMm);
      const pageHeightPt = mmToPdfPoints(spec.targetHeightMm);
      const targetPage = output.addPage([pageWidthPt, pageHeightPt]);
      targetPage.drawImage(image, {
        x: 0,
        y: 0,
        width: pageWidthPt,
        height: pageHeightPt,
      });
      continue;
    }

    let sourceDoc = loadedDocs.get(spec.pdfBytes);
    if (!sourceDoc) {
      sourceDoc = await PDFDocument.load(spec.pdfBytes, { updateMetadata: false });
      loadedDocs.set(spec.pdfBytes, sourceDoc);
    }
    const sourcePage = sourceDoc.getPage(spec.pageIndex);
    const sourceRotation = normalizeLabelRotation(sourcePage.getRotation().angle);
    const rawCropBox = visualCropToRawPdfBox(sourcePage, spec.crop);
    const rawCropWidth = Math.max(1, rawCropBox.right - rawCropBox.left);
    const rawCropHeight = Math.max(1, rawCropBox.top - rawCropBox.bottom);

    const visualCropWidth =
      sourceRotation === 90 || sourceRotation === 270 ? rawCropHeight : rawCropWidth;
    const visualCropHeight =
      sourceRotation === 90 || sourceRotation === 270 ? rawCropWidth : rawCropHeight;

    const totalCwRotation = normalizeLabelRotation(sourceRotation + spec.rotation);
    const drawnWidth =
      totalCwRotation === 90 || totalCwRotation === 270 ? rawCropHeight : rawCropWidth;
    const drawnHeight =
      totalCwRotation === 90 || totalCwRotation === 270 ? rawCropWidth : rawCropHeight;

    const targetSizeMm = resolveLabelTargetSizeMm(
      formatId,
      spec.rotation === 90 || spec.rotation === 270 ? visualCropHeight : visualCropWidth,
      spec.rotation === 90 || spec.rotation === 270 ? visualCropWidth : visualCropHeight,
    );
    const pageWidthPt = mmToPdfPoints(targetSizeMm.widthMm);
    const pageHeightPt = mmToPdfPoints(targetSizeMm.heightMm);
    const marginPt = formatId === 'original' ? 0 : mmToPdfPoints(THERMAL_MARGIN_MM);

    const availableWidth = Math.max(10, pageWidthPt - marginPt * 2);
    const availableHeight = Math.max(10, pageHeightPt - marginPt * 2);
    const scale = Math.min(availableWidth / drawnWidth, availableHeight / drawnHeight);

    const embedded = await output.embedPage(sourcePage, rawCropBox);
    const targetPage = output.addPage([pageWidthPt, pageHeightPt]);

    const scaledRawWidth = rawCropWidth * scale;
    const scaledRawHeight = rawCropHeight * scale;
    const finalBoxWidth = drawnWidth * scale;
    const finalBoxHeight = drawnHeight * scale;

    const offsetX = (pageWidthPt - finalBoxWidth) / 2;
    const offsetY = (pageHeightPt - finalBoxHeight) / 2;

    // PDF-lib dreht gegen den Uhrzeigersinn (CCW). Unsere UI-Drehung ist im Uhrzeigersinn (CW).
    // Deshalb ist der CCW-Winkel = (360 - totalCwRotation) % 360.
    let drawX: number;
    let drawY: number;
    let ccwDegrees: number;

    switch (totalCwRotation) {
      case 90:
        ccwDegrees = 270;
        drawX = offsetX;
        drawY = offsetY + finalBoxHeight;
        break;
      case 180:
        ccwDegrees = 180;
        drawX = offsetX + finalBoxWidth;
        drawY = offsetY + finalBoxHeight;
        break;
      case 270:
        ccwDegrees = 90;
        drawX = offsetX + finalBoxWidth;
        drawY = offsetY;
        break;
      case 0:
      default:
        ccwDegrees = 0;
        drawX = offsetX;
        drawY = offsetY;
        break;
    }

    targetPage.drawPage(embedded, {
      x: drawX,
      y: drawY,
      width: scaledRawWidth,
      height: scaledRawHeight,
      rotate: degrees(ccwDegrees),
    });
  }

  return output.save();
}
