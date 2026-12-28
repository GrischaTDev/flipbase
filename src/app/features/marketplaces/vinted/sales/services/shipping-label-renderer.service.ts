import { Injectable } from '@angular/core';
import { detectLabelCrop } from '../models/shipping-label-crop';
import {
  FULL_PAGE_CROP,
  type LabelRotation,
  type NormalizedCropRect,
} from '../models/shipping-label-formats';
import type { VintedShippingLabel } from '../models/vinted-shipping-label';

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
type PdfDocumentProxy = Awaited<ReturnType<PdfJsModule['getDocument']>['promise']>;

const ANALYSIS_MAX_EDGE_PX = 900;
const RENDER_MAX_SOURCE_EDGE_PX = 2600;
const IMAGE_FALLBACK_DPI = 150;

/**
 * Rendert Versandscheine (PDF, PNG und JPEG) im Browser für automatische Zuschnitt-Erkennung,
 * Vorschau, Systemdruck und Bluetooth-TSPL-Raster. Der PDF.js-Worker wird über Angular als
 * reguläre gehashte `.js`-Datei gebündelt und bleibt damit Nginx-, PWA- und CSP-konform.
 */
@Injectable({ providedIn: 'root' })
export class ShippingLabelRendererService {
  private pdfJsPromise: Promise<PdfJsModule> | null = null;

  private async loadPdfJs(): Promise<PdfJsModule> {
    if (!this.pdfJsPromise) {
      this.pdfJsPromise = import('pdfjs-dist');
    }
    return this.pdfJsPromise;
  }

  private async withPdfDocument<T>(
    pdfBytes: Uint8Array,
    task: (document: PdfDocumentProxy) => Promise<T>,
  ): Promise<T> {
    const pdfjs = await this.loadPdfJs();
    const port =
      typeof Worker !== 'undefined'
        ? new Worker(new URL('./shipping-label-pdf.worker', import.meta.url), {
            type: 'module',
          })
        : null;
    const worker = port ? pdfjs.PDFWorker.create({ port }) : undefined;
    // Kopie übergeben, weil PDF.js den ArrayBuffer an den Worker transferiert.
    const loadingTask = pdfjs.getDocument({
      data: pdfBytes.slice(),
      useWorkerFetch: false,
      disableWorkerRendering: true,
      ...(worker ? { worker } : {}),
    });
    try {
      const document = await loadingTask.promise;
      return await task(document);
    } finally {
      await loadingTask.destroy().catch(() => undefined);
      worker?.destroy();
      port?.terminate();
    }
  }

  async analyzeDocument(
    bytes: Uint8Array,
    mimeType: VintedShippingLabel['mimeType'],
  ): Promise<readonly AnalyzedLabelPage[]> {
    if (mimeType === 'application/pdf') {
      return this.analyzePdfPages(bytes);
    }
    return this.analyzeImage(bytes, mimeType);
  }

  async renderCroppedPage(
    bytes: Uint8Array,
    mimeType: VintedShippingLabel['mimeType'],
    pageIndex: number,
    options: RenderCroppedLabelOptions,
  ): Promise<HTMLCanvasElement> {
    if (mimeType === 'application/pdf') {
      return this.renderCroppedPdfPage(bytes, pageIndex, options);
    }
    return this.renderCroppedImage(bytes, mimeType, options);
  }

  async analyzePdfPages(pdfBytes: Uint8Array): Promise<readonly AnalyzedLabelPage[]> {
    return this.withPdfDocument(pdfBytes, async (document) => {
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
    });
  }

  async renderCroppedPdfPage(
    pdfBytes: Uint8Array,
    pageIndex: number,
    options: RenderCroppedLabelOptions,
  ): Promise<HTMLCanvasElement> {
    return this.withPdfDocument(pdfBytes, async (document) => {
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
    });
  }

  async canvasToBlobUrl(canvas: HTMLCanvasElement): Promise<string> {
    const blob = await this.canvasToPngBlob(canvas);
    return URL.createObjectURL(blob);
  }

  async canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
    const blob = await this.canvasToPngBlob(canvas);
    return new Uint8Array(await blob.arrayBuffer());
  }

  private canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error('Vorschaubild konnte nicht erzeugt werden.'));
      }, 'image/png');
    });
  }

  private async analyzeImage(
    bytes: Uint8Array,
    mimeType: 'image/png' | 'image/jpeg',
  ): Promise<readonly AnalyzedLabelPage[]> {
    const sourceCanvas = await this.decodeImageToCanvas(bytes, mimeType);
    const longestEdge = Math.max(sourceCanvas.width, sourceCanvas.height, 1);
    const scale = Math.min(1, ANALYSIS_MAX_EDGE_PX / longestEdge);
    const analysisCanvas =
      scale < 1
        ? this.scaleCanvas(
            sourceCanvas,
            Math.max(1, Math.round(sourceCanvas.width * scale)),
            Math.max(1, Math.round(sourceCanvas.height * scale)),
          )
        : sourceCanvas;
    const context = this.get2dContext(analysisCanvas);
    const imageData = context.getImageData(0, 0, analysisCanvas.width, analysisCanvas.height);
    const detectedCrop = detectLabelCrop(
      imageData.data,
      analysisCanvas.width,
      analysisCanvas.height,
    );

    return [
      {
        pageIndex: 0,
        pageWidthPt: (sourceCanvas.width / IMAGE_FALLBACK_DPI) * 72,
        pageHeightPt: (sourceCanvas.height / IMAGE_FALLBACK_DPI) * 72,
        detectedCrop,
      },
    ];
  }

  private async renderCroppedImage(
    bytes: Uint8Array,
    mimeType: 'image/png' | 'image/jpeg',
    options: RenderCroppedLabelOptions,
  ): Promise<HTMLCanvasElement> {
    const sourceCanvas = await this.decodeImageToCanvas(bytes, mimeType);
    return this.composeTargetCanvas(sourceCanvas, options);
  }

  private async decodeImageToCanvas(
    bytes: Uint8Array,
    mimeType: 'image/png' | 'image/jpeg',
  ): Promise<HTMLCanvasElement> {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () =>
          reject(new Error('Das Versandschein-Bild konnte nicht geladen werden.'));
        element.src = url;
      });
      const width = Math.max(1, image.naturalWidth || image.width);
      const height = Math.max(1, image.naturalHeight || image.height);
      const canvas = this.createCanvas(width, height);
      const ctx = this.get2dContext(canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private scaleCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
    const target = this.createCanvas(width, height);
    const ctx = this.get2dContext(target);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return target;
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
