import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_AVATAR_MAX_BYTES, validateProfileAvatar } from './profile-avatar-validation';

const pngHeader = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const bitmap = { width: 400, height: 300, close: vi.fn() };

beforeEach(() => {
  bitmap.width = 400;
  bitmap.height = 300;
  bitmap.close.mockReset();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe('validateProfileAvatar', () => {
  it.each([
    ['image/png', pngHeader, 'png'],
    ['image/jpeg', new Uint8Array([255, 216, 255, 224]), 'jpg'],
    ['image/webp', new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]), 'webp'],
  ] as const)('prüft Bytes und Lesbarkeit von %s', async (type, bytes, extension) => {
    const file = new File([bytes], 'profil', { type });
    await expect(validateProfileAvatar(file)).resolves.toEqual({ extension });
    expect(createImageBitmap).toHaveBeenCalledWith(file);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('lehnt SVG sowie ein nur als PNG bezeichnetes SVG ab', async () => {
    await expect(
      validateProfileAvatar(new File(['<svg/>'], 'bild.svg', { type: 'image/svg+xml' })),
    ).rejects.toThrow('PNG, JPEG oder WebP');
    await expect(
      validateProfileAvatar(new File(['<svg/>'], 'bild.png', { type: 'image/png' })),
    ).rejects.toThrow('Bildformat');
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('lehnt leere und zu große Dateien vor dem Dekodieren ab', async () => {
    await expect(
      validateProfileAvatar(new File([], 'leer.png', { type: 'image/png' })),
    ).rejects.toThrow('leer');
    const file = new File([pngHeader], 'gross.png', { type: 'image/png' });
    Object.defineProperty(file, 'size', { value: PROFILE_AVATAR_MAX_BYTES + 1 });
    await expect(validateProfileAvatar(file)).rejects.toThrow('5 MiB');
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('lehnt beschädigte Bilder sowie übergroße Abmessungen ab', async () => {
    const file = new File([pngHeader], 'bild.png', { type: 'image/png' });
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('decode failed'));
    await expect(validateProfileAvatar(file)).rejects.toThrow('nicht gelesen');
    bitmap.width = 9000;
    await expect(validateProfileAvatar(file)).rejects.toThrow('8192');
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
