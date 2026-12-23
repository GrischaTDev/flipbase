import { describe, expect, it, vi } from 'vitest';
import { drawCropPreview } from './image-crop-preview.directive';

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
