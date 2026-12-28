import { Injectable } from '@angular/core';
import { detectLabelCrop } from '../models/shipping-label-crop';
import {
  FULL_PAGE_CROP,
  type LabelRotation,
  type NormalizedCropRect,
} from '../models/shipping-label-formats';

export interface AnalyzedLabelPage {
  readonly pageIndex: number;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly detectedCrop: NormalizedCropRect;
}

export interface RenderCroppedLabelOptions {
  readonly crop: NormalizedCropRect;
  readonly rotation: LabelRotation;
  readonly targetWidthPx: number;
  readonly targetHeightPx: number;
  /** Weißer Schutzrand rund um das Etikett in Pixeln (Standard 0). */
  readonly marginPx?: number;
}

type PdfJsModule = typeof import('pdfjs-dist');

const PDF_WORKER_SRC = '/pdfjs/pdf.worker.min.mjs';
const ANALYSIS_MAX_EDGE_PX = 900;
const RENDER_MAX_SOURCE_EDGE_PX = 2600;

/**
 * Rendert Versandschein-PDFs CSP-konform im Browser (ohne eval, mit lokalem Worker)
 * für automatische Zuschnitt-Erkennung, Vorschau, Systemdruck und Bluetooth-TSPL-Raster.
 */
@Injectable({ providedIn: 'root' })
export class ShippingLabelRendererService {
  private pdfJsPromise: Promise<PdfJsModule> | null = null;

  private async loadPdfJs(): Promise<PdfJsModule> {
    if (!this.pdfJsPromise) {
      this.pdfJsPromise = import('pdfjs-dist').then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
        return pdfjs;
      });
    }
    return this.pdfJsPromise;
  }

  async analyzePdfPages(pdfBytes: Uint8Array): Promise<readonly AnalyzedLabelPage[]> {
    const pdfjs = await this.loadPdfJs();
    // Kopie übergeben, weil PDF.js den ArrayBuffer an den Worker transferiert.
    const loadingTask = pdfjs.getDocument({
      data: pdfBytes.slice(),
      useWorkerFetch: false,
    });
    const document = await loadingTask.promise;
    try {
      const results: AnalyzedLabelPage[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
        const page = await document.getPage(pageNumber);
        try {
          const baseViewport = page.getViewport({ scale: 1 });
          const longestEdge = Math.max(baseViewport.width, baseViewport.height, 1);
          const scale = Math.min(2, ANALYSIS_MAX_EDGE_PX / longestEdge);
          const viewport = page.getViewport({ scale });

          const canvas = this.createCanvas(
            Math.max(1, Math.round(viewport.width)),
            Math.max(1, Math.round(viewport.height)),
          );
          const context = this.get2dContext(canvas);
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({ canvas, canvasContext: context, viewport }).promise;
          const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
          const detectedCrop = detectLabelCrop(imageData.data, canvas.width, canvas.height);

          results.push({
            pageIndex: pageNumber - 1,
            pageWidthPt: baseViewport.width,
            pageHeightPt: baseViewport.height,
            detectedCrop,
          });
        } finally {
          page.cleanup();
        }
      }
      return results;
    } finally {
      await loadingTask.destroy();
    }
  }

  async renderCroppedPdfPage(
    pdfBytes: Uint8Array,
    pageIndex: number,
    options: RenderCroppedLabelOptions,
  ): Promise<HTMLCanvasElement> {
    const pdfjs = await this.loadPdfJs();
    const loadingTask = pdfjs.getDocument({
      data: pdfBytes.slice(),
      useWorkerFetch: false,
    });
    const document = await loadingTask.promise;
    try {
      const page = await document.getPage(pageIndex + 1);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const crop = options.crop ?? FULL_PAGE_CROP;
        const rotated = options.rotation === 90 || options.rotation === 270;
        const neededCropW = rotated ? options.targetHeightPx : options.targetWidthPx;
        const neededCropH = rotated ? options.targetWidthPx : options.targetHeightPx;

        const cropPtW = Math.max(1, baseViewport.width * Math.max(0.05, crop.width));
        const cropPtH = Math.max(1, baseViewport.height * Math.max(0.05, crop.height));
        const desiredScale = Math.max(neededCropW / cropPtW, neededCropH / cropPtH) * 1.15;
        const maxScale =
          RENDER_MAX_SOURCE_EDGE_PX / Math.max(baseViewport.width, baseViewport.height, 1);
        const renderScale = Math.max(1, Math.min(desiredScale, maxScale));

        const viewport = page.getViewport({ scale: renderScale });
        const sourceCanvas = this.createCanvas(
          Math.max(1, Math.round(viewport.width)),
          Math.max(1, Math.round(viewport.height)),
        );
        const sourceContext = this.get2dContext(sourceCanvas);
        sourceContext.fillStyle = '#ffffff';
        sourceContext.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);

        await page.render({ canvas: sourceCanvas, canvasContext: sourceContext, viewport }).promise;
        return this.composeTargetCanvas(sourceCanvas, options);
      } finally {
        page.cleanup();
      }
    } finally {
      await loadingTask.destroy();
    }
  }

  async canvasToBlobUrl(canvas: HTMLCanvasElement): Promise<string> {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error('Vorschaubild konnte nicht erzeugt werden.'));
      }, 'image/png');
    });
    return URL.createObjectURL(blob);
  }

  private composeTargetCanvas(
    sourceCanvas: HTMLCanvasElement,
    options: RenderCroppedLabelOptions,
  ): HTMLCanvasElement {
    const { crop, rotation, targetWidthPx, targetHeightPx } = options;
    const margin = Math.max(0, options.marginPx ?? 0);

    const sx = Math.max(0, Math.floor(crop.x * sourceCanvas.width));
    const sy = Math.max(0, Math.floor(crop.y * sourceCanvas.height));
    const sw = Math.max(
      1,
      Math.min(sourceCanvas.width - sx, Math.ceil(crop.width * sourceCanvas.width)),
    );
    const sh = Math.max(
      1,
      Math.min(sourceCanvas.height - sy, Math.ceil(crop.height * sourceCanvas.height)),
    );

    const rotated = rotation === 90 || rotation === 270;
    const effectiveW = rotated ? sh : sw;
    const effectiveH = rotated ? sw : sh;

    const availableW = Math.max(1, targetWidthPx - margin * 2);
    const availableH = Math.max(1, targetHeightPx - margin * 2);
    const scale = Math.min(availableW / effectiveW, availableH / effectiveH);

    const drawW = sw * scale;
    const drawH = sh * scale;

    const target = this.createCanvas(targetWidthPx, targetHeightPx);
    const ctx = this.get2dContext(target);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    ctx.translate(target.width / 2, target.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    return target;
  }

  private createCanvas(width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  private get2dContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Zeichenfläche für das Etikett konnte nicht erstellt werden.');
    return context;
  }
}
