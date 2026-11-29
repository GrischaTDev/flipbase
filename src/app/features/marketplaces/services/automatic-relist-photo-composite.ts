import type { AutomaticRelistPhotoFrame } from '../models/automatic-relist-photo-frame';
import {
  analysisGeometry,
  hasNativeSceneDetail,
  rasterPhoto,
  renderComposite,
  type PhotoRectangle,
  type RelistBackgroundDetail,
} from './automatic-relist-photo-canvases';

export interface AutomaticRelistPhotoImages {
  readonly original: Blob;
  readonly cutout: Blob;
  readonly scene: Blob;
  readonly frame?: AutomaticRelistPhotoFrame;
}

export interface AutomaticRelistPhotoRaster {
  readonly original: ImageData;
  readonly cutout: ImageData;
  readonly scene: ImageData;
  readonly photo: PhotoRectangle;
  readonly keepSceneDetail: boolean;
}

export interface AutomaticRelistPhotoAnalysis {
  readonly background: ImageData;
  readonly alpha: ImageData;
  readonly detail?: RelistBackgroundDetail;
}

export type AutomaticRelistPhotoInput =
  | AutomaticRelistPhotoImages
  | { readonly raster: AutomaticRelistPhotoRaster }
  | { readonly probe: true };

export type AutomaticRelistPhotoOutput =
  | { readonly image: Blob }
  | { readonly analysis: AutomaticRelistPhotoAnalysis }
  | { readonly supported: boolean; readonly offscreen: boolean }
  | { readonly error: string };

const browserSupportError = () =>
  new Error(
    'Die automatische Bildbearbeitung ist in diesem Browser nicht verfügbar. Du kannst den Artikel markieren.',
  );

let photoWorkerMode: 'offscreen' | 'canvas' | undefined;

export async function assertAutomaticRelistPhotoSupport(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (photoWorkerMode) return;
  if (typeof Worker === 'undefined') throw browserSupportError();
  const output = await runPhotoWorker({ probe: true }, signal);
  if (!('supported' in output) || !output.supported) throw browserSupportError();
  if (output.offscreen) {
    photoWorkerMode = 'offscreen';
  } else {
    if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
      throw browserSupportError();
    }
    const context = windowSurface(1, 1);
    if (typeof context.canvas.toBlob !== 'function') throw browserSupportError();
    photoWorkerMode = 'canvas';
  }
}

export async function composeAutomaticRelistPhoto(
  original: Blob,
  cutout: Blob,
  scene: Blob,
  signal?: AbortSignal,
  frame?: AutomaticRelistPhotoFrame,
): Promise<File> {
  await assertAutomaticRelistPhotoSupport(signal);
  const output =
    photoWorkerMode === 'offscreen'
      ? await runPhotoWorker({ original, cutout, scene, frame }, signal)
      : { image: await composeUsingWindowCanvas({ original, cutout, scene, frame }, signal) };
  if (!('image' in output)) throw browserSupportError();
  return new File([output.image], 'relist-background.png', { type: 'image/png' });
}

function windowSurface(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw browserSupportError();
  return context;
}

async function composeUsingWindowCanvas(
  input: AutomaticRelistPhotoImages,
  signal?: AbortSignal,
): Promise<Blob> {
  const [original, cutout, scene] = await Promise.all([
    createImageBitmap(input.original),
    createImageBitmap(input.cutout),
    createImageBitmap(input.scene),
  ]);
  try {
    signal?.throwIfAborted();
    const { width, height, photo } = analysisGeometry(original, cutout, scene, input.frame);
    const raster: AutomaticRelistPhotoRaster = {
      original: rasterPhoto(
        windowSurface,
        original,
        width,
        height,
        input.frame ? photo : undefined,
      ),
      cutout: rasterPhoto(windowSurface, cutout, width, height),
      scene: rasterPhoto(windowSurface, scene, width, height),
      photo,
      keepSceneDetail: hasNativeSceneDetail(original, scene),
    };
    const output = await runPhotoWorker({ raster }, signal, [
      raster.original.data.buffer,
      raster.cutout.data.buffer,
      raster.scene.data.buffer,
    ]);
    if (!('analysis' in output)) throw browserSupportError();
    const image = await renderComposite(
      windowSurface,
      original,
      output.analysis.background,
      output.analysis.alpha,
      photo,
      output.analysis.detail ? { bitmap: scene, detail: output.analysis.detail } : undefined,
      async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal?.throwIfAborted();
      },
    );
    signal?.throwIfAborted();
    return image;
  } finally {
    original.close();
    cutout.close();
    scene.close();
  }
}

function runPhotoWorker(
  input: AutomaticRelistPhotoInput,
  signal?: AbortSignal,
  transfer: readonly Transferable[] = [],
): Promise<AutomaticRelistPhotoOutput> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('./automatic-relist-photo-composite.worker', import.meta.url),
      {
        type: 'module',
      },
    );
    const dispose = () => {
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => {
      dispose();
      reject(signal?.reason);
    };
    const workerError = () => {
      dispose();
      reject(new Error('Die automatische Bildbearbeitung konnte nicht gestartet werden.'));
    };
    worker.addEventListener('message', ({ data }: MessageEvent<AutomaticRelistPhotoOutput>) => {
      dispose();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data);
    });
    worker.addEventListener('error', workerError);
    worker.addEventListener('messageerror', workerError);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      worker.postMessage(input, { transfer: [...transfer] });
    } catch (error) {
      dispose();
      reject(error);
    }
  });
}
