import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ImageCroppedEvent, LoadedImage } from 'ngx-image-cropper';
import imageCompression from 'browser-image-compression';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageCropperModalComponent } from './image-cropper-modal.component';
import { imageFileError } from './image-file';

vi.mock('browser-image-compression', () => ({
  default: Object.assign(
    vi.fn(async (file: File) => file),
    {
      getDataUrlFromFile: vi.fn(async () => 'data:image/jpeg;base64,preview'),
    },
  ),
}));

function cropEvent(blob: Blob): ImageCroppedEvent {
  return {
    blob,
    objectUrl: 'blob:crop',
    width: 20,
    height: 20,
    imagePosition: { x1: 0, y1: 0, x2: 20, y2: 20 },
    cropperPosition: { x1: 0, y1: 0, x2: 20, y2: 20 },
  };
}

describe('ImageCropperModalComponent', () => {
  let component: ImageCropperModalComponent;
  const initialFile = signal<File | null>(null);
  const initialData = signal<string | null>(null);
  const initialUrl = signal<string | null>(null);
  const file = new File(['picture'], 'photo.png', { type: 'image/png' });
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    initialFile.set(null);
    initialData.set(null);
    initialUrl.set(null);
    fetchMock = vi.fn(
      async () =>
        new Response(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = vi.fn(() => 'blob:remote-fallback');
        static override revokeObjectURL = vi.fn();
      },
    );
    TestBed.configureTestingModule({});
    component = TestBed.runInInjectionContext(() => new ImageCropperModalComponent());
    Object.assign(component, {
      initialImageFile: initialFile,
      initialImageDataUrl: initialData,
      initialImageUrl: initialUrl,
    });
    TestBed.tick();
  });

  it('setzt die letzte Auswahl in der tatsächlichen Größe des Cropper-Rahmens und behält sie bei Rundung', () => {
    const crop = { x: 0.25, y: 0.1, width: 0.5, height: 0.8, rotation: 90 as const };
    Object.assign(component, { initialCrop: signal(crop) });
    initialFile.set(file);
    TestBed.tick();
    component.imageLoaded({
      original: {},
      transformed: { size: { width: 101, height: 100 } },
    } as LoadedImage);
    component.restoreCrop({ width: 200, height: 100 });
    expect(component.position()).toEqual({ x1: 50, x2: 150, y1: 10, y2: 90 });
    const stale = cropEvent(new Blob(['default']));
    component.imageCropped(stale);
    expect(component.croppedBlob()).toBeNull();
    component.imageCropped({
      ...cropEvent(file),
      cropperPosition: component.position()!,
      imagePosition: { x1: 25, y1: 10, x2: 76, y2: 90 },
    });
    component.imageCropped(stale);
    expect(component.croppedBlob()).toBe(file);
    expect(component['crop']()).toEqual(crop);
    expect(component.transform().rotate).toBe(90);
    component.frameChanged(stale.cropperPosition);
    expect(component.croppedBlob()).toBeNull();
    component.imageCropped(stale);
    expect(component.croppedBlob()).toBe(stale.blob);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it('übernimmt erst nach Konstruktion gebundene Dateien und setzt einen alten Zuschnitt zurück', () => {
    initialFile.set(file);
    TestBed.tick();
    expect(component.imageFile()).toBe(file);
    component.imageCropped(cropEvent(new Blob(['crop'])));
    initialFile.set(new File(['next'], 'next.webp', { type: 'image/webp' }));
    TestBed.tick();
    expect(component.imageFile()?.name).toBe('next.webp');
    expect(component.croppedBlob()).toBeNull();
    expect(component.maintainAspectRatio()).toBe(true);
  });

  it('lädt Data-URLs und gespeicherte Bild-URLs über getrennte Cropper-Eingänge', () => {
    initialUrl.set('https://example.test/photo.jpg');
    TestBed.tick();
    expect(component.imageUrl()).toBe('https://example.test/photo.jpg');
    initialData.set('data:image/png;base64,aA==');
    TestBed.tick();
    expect(component.imageBase64()).toBe('data:image/png;base64,aA==');
    expect(component.imageUrl()).toBeNull();
    initialFile.set(file);
    TestBed.tick();
    expect(component.imageBase64()).toBeNull();
    expect(component.imageFile()).toBe(file);
  });

  it('akzeptiert Datei-Drops ohne ein künstliches input-change-Ereignis', () => {
    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: { files: [file] },
    };
    component.onDrop(event as unknown as DragEvent);
    expect(component.imageFile()).toBe(file);
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it('weist ungültige, leere und zu große Dateien zurück', () => {
    expect(imageFileError(new File(['svg'], 'image.svg', { type: 'image/svg+xml' }))).toContain(
      'JPG',
    );
    expect(imageFileError(new File([], 'photo.png', { type: 'image/png' }))).toContain('leer');
    const huge = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
    Object.defineProperty(huge, 'size', { value: 51 * 1024 * 1024 });
    expect(imageFileError(huge)).toContain('50 MB');
    initialFile.set(new File(['bad'], 'photo.txt', { type: 'image/png' }));
    TestBed.tick();
    expect(component.imageFile()).toBeNull();
    expect(component.errorMessage()).toContain('JPG');
  });

  it('blockiert Übernehmen nach Ladefehlern und gibt Cropper-URLs frei', async () => {
    component.imageCropped(cropEvent(new Blob(['crop'])));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:crop');
    component.loadImageFailed();
    await component.applyCropAndCompress();
    expect(imageCompression).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('geladen');
  });

  it('liefert die bisherige Ergebnis-API mit einem echten benannten JPEG zurück', async () => {
    initialFile.set(file);
    TestBed.tick();
    component.imageCropped(cropEvent(new Blob(['crop'], { type: 'image/jpeg' })));
    const result = vi.fn();
    const close = vi.fn();
    component.imageReady.subscribe(result);
    component.closed.subscribe(close);
    await component.applyCropAndCompress();
    expect(result).toHaveBeenCalledOnce();
    expect(result.mock.calls[0][0]).toMatchObject({
      file: expect.any(File),
      dataUrl: 'data:image/jpeg;base64,preview',
      originalSize: file.size,
    });
    expect(result.mock.calls[0][0].file.name).toBe('photo.jpg');
    expect(close).toHaveBeenCalledOnce();
  });

  it('sendet nach Abbrechen kein verspätetes Ergebnis und verhindert Doppelübernahme', async () => {
    let complete!: (file: File) => void;
    vi.mocked(imageCompression).mockImplementationOnce(
      () =>
        new Promise<File>((resolve) => {
          complete = resolve;
        }),
    );
    component.imageCropped(cropEvent(new Blob(['crop'])));
    const result = vi.fn();
    component.imageReady.subscribe(result);
    const pending = component.applyCropAndCompress();
    await component.applyCropAndCompress();
    expect(imageCompression).toHaveBeenCalledOnce();
    component.close();
    complete(file);
    await pending;
    expect(result).not.toHaveBeenCalled();
  });

  it('behält bei Verarbeitungsfehlern den Zuschnitt für einen erneuten Versuch', async () => {
    const blob = new Blob(['crop']);
    component.imageCropped(cropEvent(blob));
    vi.mocked(imageCompression).mockRejectedValueOnce(new Error('encoder failed'));
    await component.applyCropAndCompress();
    expect(component.errorMessage()).toContain('erneut');
    expect(component.isProcessing()).toBe(false);
    expect(component.croppedBlob()).toBe(blob);
  });

  it('räumt die geladenen Objekt-URLs beim Dialogabbau auf', () => {
    component.imageLoaded({
      original: { objectUrl: 'blob:original' },
      transformed: { objectUrl: 'blob:transformed' },
    } as LoadedImage);
    TestBed.resetTestingModule();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:original');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:transformed');
  });
  it('liefert den Ausschnitt als Parameter relativ zum unveränderten Original', async () => {
    initialFile.set(file);
    TestBed.tick();
    const image = new Image();
    component.imageLoaded({
      original: { objectUrl: 'blob:raw', image, size: { width: 40, height: 40 } },
      transformed: { objectUrl: 'blob:raw', image, size: { width: 40, height: 40 } },
      exifTransform: { rotate: 0, flip: false },
    });
    component.imageCropped(cropEvent(new Blob(['crop'], { type: 'image/jpeg' })));
    const ready = vi.spyOn(component.imageReady, 'emit');
    await component.applyCropAndCompress();
    expect(ready).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceFile: file,
        crop: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 },
      }),
    );
  });

  it('lädt gespeicherte Remote-Bild-URLs am Browser-Cache vorbei und behält sourceUrl unverändert', async () => {
    const signedUrl = 'https://api.flipbase.de/storage/v1/object/sign/bucket/photo.jpg?token=abc';
    initialUrl.set(signedUrl);
    TestBed.tick();
    expect(component.isLoadingSource()).toBe(true);
    expect(component.cropperUrl()).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      signedUrl,
      expect.objectContaining({
        credentials: 'omit',
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      }),
    );
    await vi.waitFor(() => expect(component.isLoadingSource()).toBe(false));
    expect(component.cropperFile()).toBeInstanceOf(File);
    expect(component.cropperFile()?.type).toBe('image/jpeg');
    expect(component.imageFile()).toBeNull();
    expect(component.imageUrl()).toBe(signedUrl);

    const image = new Image();
    component.imageLoaded({
      original: { objectUrl: 'blob:raw', image, size: { width: 40, height: 40 } },
      transformed: { objectUrl: 'blob:raw', image, size: { width: 40, height: 40 } },
      exifTransform: { rotate: 0, flip: false },
    });
    component.imageCropped(cropEvent(new Blob(['crop'], { type: 'image/jpeg' })));
    const ready = vi.spyOn(component.imageReady, 'emit');
    await component.applyCropAndCompress();
    expect(ready).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceFile: null,
        sourceUrl: signedUrl,
        crop: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 },
      }),
    );
  });

  it('meldet einen Ladefehler, wenn das Nachladen einer Remote-Bild-URL scheitert', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    initialUrl.set('https://api.flipbase.de/storage/v1/object/sign/bucket/missing.jpg');
    TestBed.tick();
    await vi.waitFor(() => expect(component.isLoadingSource()).toBe(false));
    expect(component.cropperFile()).toBeNull();
    expect(component.cropperUrl()).toBeNull();
    expect(component.errorMessage()).toContain('geladen');
  });

  it('bricht laufendes Remote-Laden beim Wechsel auf eine lokale Datei ab', async () => {
    let signalUsed: AbortSignal | undefined;
    let resolveFetch!: (response: Response) => void;
    fetchMock.mockImplementationOnce((_url: string, init?: RequestInit) => {
      signalUsed = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });
    initialUrl.set('https://api.flipbase.de/storage/v1/object/sign/bucket/slow.jpg');
    TestBed.tick();
    expect(component.isLoadingSource()).toBe(true);
    initialFile.set(file);
    TestBed.tick();
    expect(signalUsed?.aborted).toBe(true);
    expect(component.isLoadingSource()).toBe(false);
    expect(component.cropperFile()).toBe(file);
    resolveFetch(
      new Response(new Blob(['late'], { type: 'image/jpeg' }), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    );
    await Promise.resolve();
    expect(component.cropperFile()).toBe(file);
    expect(component.errorMessage()).toBeNull();
  });

  it('reicht lokale Blob-URLs direkt weiter und räumt Fallback-Objekt-URLs auf', async () => {
    initialUrl.set('blob:https://app.flipbase.de/local-preview');
    TestBed.tick();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(component.isLoadingSource()).toBe(false);
    expect(component.cropperUrl()).toBe('blob:https://app.flipbase.de/local-preview');

    fetchMock.mockResolvedValueOnce(
      new Response(new Blob(['raw-bytes'], { type: 'application/octet-stream' }), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    initialUrl.set('https://api.flipbase.de/storage/v1/object/sign/bucket/no-mime');
    TestBed.tick();
    await vi.waitFor(() => expect(component.isLoadingSource()).toBe(false));
    expect(component.cropperUrl()).toBe('blob:remote-fallback');
    TestBed.resetTestingModule();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:remote-fallback');
  });
});
