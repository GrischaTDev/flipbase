import { afterEach, expect, it, vi } from 'vitest';
import {
  compressForVintedMediaLibrary,
  prepareVintedListingPhoto,
} from './vinted-photo-compression';

function mockPhoto(width: number, height: number, encoded: Blob | null) {
  const close = vi.fn();
  const bitmap = { width, height, close };
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
    callback(encoded),
  );
  return { close, drawImage, bitmap };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('behält im Editor mehr Platz zum Zuschneiden als in der Mediathek', async () => {
  const file = new File(['original'], 'Jacke.92.JPG', { type: 'image/jpeg', lastModified: 123 });
  const { close, drawImage, bitmap } = mockPhoto(
    2268,
    4032,
    new Blob(['webp'], { type: 'image/webp' }),
  );
  const result = await prepareVintedListingPhoto(file);
  expect(result).toMatchObject({
    name: 'Jacke.92.webp',
    type: 'image/webp',
    size: 4,
    lastModified: 123,
  });
  expect(createImageBitmap).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' });
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1440, 2560);
  expect(await compressForVintedMediaLibrary(file)).toMatchObject({ width: 900, height: 1600 });
  expect(close).toHaveBeenCalledTimes(2);
});

it('vergrößert kleine Dateien nicht und erhält die Transparenz ohne WebP-Encoder', async () => {
  const file = new File(['png'], 'Jacke.png', { type: 'image/png' });
  const { drawImage, bitmap } = mockPhoto(800, 400, new Blob(['larger'], { type: 'image/webp' }));
  expect(await prepareVintedListingPhoto(file)).toBe(file);
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 800, 400);
  bitmap.width = 3200;
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) =>
    callback(new Blob(['rgba'], { type: 'image/png' })),
  );
  expect(await prepareVintedListingPhoto(file)).toMatchObject({ type: 'image/png', size: 4 });
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 2560, 320);
});

it('lässt bei einem Encoderfehler keine zu großen Originale in den Entwurf durch', async () => {
  const file = new File(['jpeg'], 'Jacke.jpg', { type: 'image/jpeg' });
  const { close } = mockPhoto(4096, 3072, null);
  await expect(prepareVintedListingPhoto(file)).rejects.toThrow();
  expect(close).toHaveBeenCalledOnce();
  expect((await compressForVintedMediaLibrary(file)).blob).toBe(file);
});
