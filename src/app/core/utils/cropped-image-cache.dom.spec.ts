import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCroppedImages,
  croppedImage,
  drawCropPreview,
  loadCroppedImage,
} from './cropped-image-cache';

function previewContext() {
  return {
    canvas: { width: 0, height: 0 },
    fillRect: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

describe('Vorschau älterer Zuschnitte', () => {
  it('zeichnet den gespeicherten Hochformatausschnitt in eine passende Fläche', () => {
    const context = previewContext();
    const source = { naturalWidth: 2268, naturalHeight: 4032 } as HTMLImageElement;
    drawCropPreview(context, source, {
      x: 0.014109347442680775,
      y: 0.13541666666666666,
      width: 0.8536155202821869,
      height: 0.7202380952380952,
      rotation: 0,
    });
    expect(context.canvas).toEqual({ width: 800, height: 1200 });
    expect(context.drawImage).toHaveBeenCalledWith(source, -1134, -2016);
  });
  it('dreht den Ausschnitt um die Mitte ohne kleine Bilder hochzuskalieren', () => {
    const context = previewContext();
    const source = { naturalWidth: 1200, naturalHeight: 600 } as HTMLImageElement;
    drawCropPreview(context, source, { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 90 });
    expect(context.canvas).toEqual({ width: 600, height: 600 });
    expect(context.translate).toHaveBeenCalledWith(300, 300);
    expect(context.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(context.drawImage).toHaveBeenCalledWith(source, -600, -300);
  });
});

describe('Fertige Zuschnitte', () => {
  const crop = { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 0 } as const;
  let number = 0;
  let loadable = true;

  beforeEach(() => {
    loadable = true;
    vi.stubGlobal(
      'Image',
      class {
        onload?: () => void;
        onerror?: () => void;
        naturalWidth = 100;
        naturalHeight = 100;
        set src(_: string) {
          queueMicrotask(() => (loadable ? this.onload?.() : this.onerror?.()));
        }
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        Object.assign(previewContext(), {
          canvas: { toBlob: (done: (blob: Blob) => void) => done(new Blob(['x'])) },
        }) as never,
    );
    URL.createObjectURL = vi.fn(() => `blob:${++number}`);
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    clearCroppedImages();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('liefert denselben Ausschnitt nach einer Aktualisierung ohne neues Laden', async () => {
    const [first, parallel] = await Promise.all([
      loadCroppedImage('a.jpg', crop),
      loadCroppedImage('a.jpg', { ...crop }),
    ]);
    expect(first).toMatch(/^blob:/);
    expect(parallel).toBe(first);
    expect(croppedImage('a.jpg', { ...crop })).toBe(first);
    expect(croppedImage('a.jpg', { ...crop, rotation: 90 })).toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
  });

  it('gibt Bilder beim Abmelden frei und verwirft noch laufende', async () => {
    const first = await loadCroppedImage('a.jpg', crop);
    const pending = loadCroppedImage('b.jpg', crop);
    clearCroppedImages();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    expect(await pending).toBeNull();
    expect(croppedImage('a.jpg', crop)).toBeNull();
    expect(croppedImage('b.jpg', crop)).toBeNull();
  });

  it('meldet ein nicht ladbares Bild und versucht es später erneut', async () => {
    loadable = false;
    expect(await loadCroppedImage('a.jpg', crop)).toBeNull();
    loadable = true;
    expect(await loadCroppedImage('a.jpg', crop)).toMatch(/^blob:/);
  });
});
