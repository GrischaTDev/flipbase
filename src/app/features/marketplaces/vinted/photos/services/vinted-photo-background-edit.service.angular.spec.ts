import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MissingPhotoBackgroundError } from './vinted-ai-photo-request';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  assertAutomaticRelistPhotoSupport,
  composeAutomaticRelistPhoto,
} from './automatic-relist-photo-composite';
import {
  RelistPhotoSeriesUnavailableError,
  VintedPhotoBackgroundEditService,
} from './vinted-photo-background-edit.service';

vi.mock('./automatic-relist-photo-composite', () => ({
  assertAutomaticRelistPhotoSupport: vi.fn(),
  composeAutomaticRelistPhoto: vi.fn(),
}));

function providerResponse(label: string) {
  return {
    data: { imageMimeType: 'image/png', imageBase64: btoa(label) },
    error: null,
  };
}

function bitmap(width: number, height: number): ImageBitmap {
  return { width, height, close: vi.fn() };
}

describe('VintedPhotoBackgroundEditService', () => {
  const original = new Blob(['original-webp'], { type: 'image/webp' });
  const result = new File(['result-png'], 'relist-background.png', { type: 'image/png' });
  const workspaceId = 'workspace-a';
  const background = 'Grauer Steinboden';
  let service: VintedPhotoBackgroundEditService;
  let invoke: ReturnType<typeof vi.fn>;
  let decode: ReturnType<typeof vi.fn>;
  let draw: ReturnType<typeof vi.fn>;
  let fill: ReturnType<typeof vi.fn>;
  let clear: ReturnType<typeof vi.fn>;
  let pixels: Uint8ClampedArray;
  const readPixels = vi.fn(() => ({ data: pixels }));

  beforeEach(() => {
    invoke = vi.fn();
    decode = vi.fn().mockResolvedValueOnce(bitmap(533, 800)).mockResolvedValue(bitmap(2, 1));
    vi.stubGlobal('createImageBitmap', decode);
    draw = vi.fn();
    fill = vi.fn();
    clear = vi.fn();
    pixels = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return {
        canvas: this,
        drawImage: draw,
        fillRect: fill,
        clearRect: clear,
        getImageData: readPixels,
      } as unknown as CanvasRenderingContext2D;
    });
    vi.mocked(assertAutomaticRelistPhotoSupport).mockResolvedValue();
    vi.mocked(composeAutomaticRelistPhoto).mockResolvedValue(result);
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: { functions: { invoke } } } }],
    });
    service = TestBed.inject(VintedPhotoBackgroundEditService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('erkennt zuerst aus dem unveränderten WebP und erzeugt danach die Szene derselben Fotoquelle', async () => {
    invoke
      .mockResolvedValueOnce(providerResponse('cutout'))
      .mockResolvedValueOnce(providerResponse('background'));
    const signal = new AbortController().signal;
    const sceneStarted = vi.fn(() => expect(invoke).toHaveBeenCalledTimes(1));
    const variants = await service.generateAutomatically(
      workspaceId,
      original,
      background,
      signal,
      sceneStarted,
    );
    expect(variants.file).toBe(vi.mocked(composeAutomaticRelistPhoto).mock.calls[0]![2]);
    expect(variants.faithful).toBe(result);

    const request = {
      photoRequestId: invoke.mock.calls[0]![1].body.photoRequestId,
      runId: invoke.mock.calls[0]![1].body.runId,
      workspaceId,
      size: '1024x1536',
      imageDataUrl: `data:image/webp;base64,${btoa('original-webp')}`,
    };
    expect(invoke).toHaveBeenNthCalledWith(1, 'vinted-photo-background-mask', {
      body: { ...request, action: 'extract-foreground' },
      timeout: 135_000,
      signal,
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'vinted-photo-background-mask', {
      body: { ...request, action: 'generate-background', backgroundPrompt: background },
      timeout: 135_000,
      signal,
    });
    expect(sceneStarted).toHaveBeenCalledOnce();
    expect(composeAutomaticRelistPhoto).toHaveBeenCalledExactlyOnceWith(
      original,
      new Blob(['cutout'], { type: 'image/png' }),
      new Blob(['background'], { type: 'image/png' }),
      signal,
      undefined,
    );
  });

  it('ordnet ein technisches Hintergrundlimit nicht den KI-Credits oder OpenAI zu', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: { context: Response.json({ error: 'mask_limit' }, { status: 429 }) },
    });

    const edit = service.generateAutomatically(workspaceId, original, background);
    await expect(edit).rejects.toBeInstanceOf(RelistPhotoSeriesUnavailableError);
    await expect(edit).rejects.toThrow(
      'Für dieses Konto ist das technische Limit für KI-Hintergründe erreicht. Deine Credits sind davon unabhängig. Versuche es später erneut.',
    );
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('holt nach lokal abgewiesener Zuordnung eine neue Variante, ohne den Cache regulärer Aufrufe zu ändern', async () => {
    invoke.mockResolvedValue(providerResponse('png'));
    vi.mocked(composeAutomaticRelistPhoto).mockRejectedValueOnce(
      new Error('Der Artikel konnte auf diesem Foto nicht sicher zugeordnet werden.'),
    );
    await expect(service.generateAutomatically(workspaceId, original, background)).rejects.toThrow(
      'nicht sicher',
    );
    decode.mockResolvedValueOnce(bitmap(533, 800)).mockResolvedValue(bitmap(2, 1));
    await service.generateAutomatically(workspaceId, original, background);
    const bodies = invoke.mock.calls.map((call) => call[1].body);
    expect(bodies[0].photoRequestId).toEqual(expect.any(String));
    expect(bodies[0].photoRequestId).not.toBe(bodies[2].photoRequestId);
    expect(bodies[2].photoRequestId).toBe(bodies[3].photoRequestId);
    expect(bodies[0].retryId).toBeUndefined();
    expect(bodies[2].retryId).toEqual(expect.any(String));
    expect(bodies[3].retryId).toBe(bodies[2].retryId);
    expect(bodies[0].runId).toBe(bodies[1].runId);
    expect(bodies[2].runId).not.toBe(bodies[0].runId);
  });

  it('fordert bei einer vollständig transparenten Maske keine Szene an', async () => {
    pixels.fill(0);
    invoke.mockResolvedValueOnce(providerResponse('invalid-cutout'));
    await expect(service.generateAutomatically(workspaceId, original, background)).rejects.toThrow(
      'Der Artikel konnte nicht eindeutig erkannt werden.',
    );
    expect(invoke).toHaveBeenCalledOnce();
    expect(composeAutomaticRelistPhoto).not.toHaveBeenCalled();
  });

  it.each([95, 100])(
    'überspringt bei %i Prozent Artikelanteil die zweite KI-Anfrage',
    async (coverage) => {
      pixels = new Uint8ClampedArray(400);
      pixels.fill(255, 0, coverage * 4);
      invoke.mockResolvedValueOnce(providerResponse('close-up'));
      await expect(
        service.generateAutomatically(workspaceId, original, background),
      ).rejects.toBeInstanceOf(MissingPhotoBackgroundError);
      expect(invoke).toHaveBeenCalledOnce();
      expect(composeAutomaticRelistPhoto).not.toHaveBeenCalled();
    },
  );

  it('verarbeitet ein Foto mit einem sichtbaren Rand unterhalb der Schwelle', async () => {
    pixels = new Uint8ClampedArray(400);
    pixels.fill(255, 0, 94 * 4);
    invoke.mockResolvedValue(providerResponse('image'));
    await service.generateAutomatically(workspaceId, original, background);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('übernimmt das Überspringen vom Bilddienst ohne weitere Anfrage', async () => {
    invoke.mockResolvedValueOnce({ data: { skipped: 'no_background' } });
    await expect(
      service.generateAutomatically(workspaceId, original, background),
    ).rejects.toBeInstanceOf(MissingPhotoBackgroundError);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('überspringt die Szene bei weniger als zwei Prozent sicherem Vordergrund', async () => {
    pixels = new Uint8ClampedArray(400);
    pixels[3] = 235;
    decode.mockResolvedValue(bitmap(100, 1));
    invoke.mockResolvedValueOnce(providerResponse('invalid-cutout'));
    await expect(service.generateAutomatically(workspaceId, original, background)).rejects.toThrow(
      'Der Artikel konnte nicht eindeutig erkannt werden.',
    );
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('fordert nach Abbruch während der ersten Anfrage keine Szene an', async () => {
    const controller = new AbortController();
    invoke.mockImplementationOnce(async () => {
      controller.abort();
      return providerResponse('cutout');
    });
    await expect(
      service.generateAutomatically(workspaceId, original, background, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(invoke).toHaveBeenCalledOnce();
    expect(composeAutomaticRelistPhoto).not.toHaveBeenCalled();
  });

  it('überspringt Anbieteranfragen, wenn der Worker nicht unterstützt wird', async () => {
    vi.mocked(assertAutomaticRelistPhotoSupport).mockRejectedValueOnce(
      new Error(
        'Die automatische Bildbearbeitung ist nicht verfügbar. Du kannst den Artikel markieren.',
      ),
    );
    await expect(service.generateAutomatically(workspaceId, original, background)).rejects.toThrow(
      'Du kannst den Artikel markieren.',
    );
    expect(invoke).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  it('verkleinert große transparente Bilder im ganzen Bildrahmen und komponiert mit dem Original', async () => {
    decode.mockReset().mockResolvedValueOnce(bitmap(2400, 1600)).mockResolvedValue(bitmap(2, 1));
    const resized = new Blob(['resized-transparent-png'], { type: 'image/png' });
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      callback: BlobCallback,
      type?: string,
    ) {
      expect([this.width, this.height]).toEqual([1600, 1067]);
      expect(type).toBe('image/png');
      callback(resized);
    });
    invoke
      .mockResolvedValueOnce(providerResponse('cutout'))
      .mockResolvedValueOnce(providerResponse('background'));

    await service.generateAutomatically(workspaceId, original, background);

    expect(encode).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenNthCalledWith(1, 'vinted-photo-background-mask', {
      body: {
        workspaceId,
        size: '1536x1024',
        runId: expect.any(String),
        photoRequestId: expect.any(String),
        action: 'extract-foreground',
        imageDataUrl: `data:image/png;base64,${btoa('resized-transparent-png')}`,
      },
      timeout: 135_000,
      signal: undefined,
    });
    expect(vi.mocked(composeAutomaticRelistPhoto).mock.calls[0]?.[0]).toBe(original);
  });

  it('verwendet das kompakte Titelbild bei jedem Folgefoto nur für den Hintergrund', async () => {
    const cover = new Blob(['confirmed-title'], { type: 'image/png' });
    const coverBitmap = bitmap(2048, 1536);
    decode
      .mockReset()
      .mockImplementation(async (image: Blob) =>
        image === cover ? coverBitmap : image === original ? bitmap(533, 800) : bitmap(2, 1),
      );
    const sizes: number[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      callback: BlobCallback,
      type?: string,
    ) {
      expect(type).toBe('image/jpeg');
      sizes.push([this.width, this.height]);
      callback(
        new Blob([sizes.length === 1 ? new Uint8Array(640 * 1024 + 1) : 'title-reference'], {
          type,
        }),
      );
    });
    invoke.mockResolvedValue(providerResponse('image'));

    for (let attempt = 0; attempt < 2; attempt++) {
      await service.generateAutomatically(
        workspaceId,
        original,
        background,
        undefined,
        undefined,
        cover,
      );
    }
    expect(sizes).toEqual([
      [768, 576],
      [614, 461],
    ]);
    expect(coverBitmap.close).toHaveBeenCalledOnce();
    expect(invoke.mock.calls.map((call) => call[1].body.action)).toEqual([
      'extract-foreground',
      'generate-series-background',
      'extract-foreground',
      'generate-series-background',
    ]);
    expect(invoke.mock.calls.map((call) => call[1].body.backgroundReferenceDataUrl)).toEqual([
      undefined,
      `data:image/jpeg;base64,${btoa('title-reference')}`,
      undefined,
      `data:image/jpeg;base64,${btoa('title-reference')}`,
    ]);
    for (const call of invoke.mock.calls) {
      expect(call[1].body.imageDataUrl).toEqual(`data:image/webp;base64,${btoa('original-webp')}`);
    }
    for (const call of vi.mocked(composeAutomaticRelistPhoto).mock.calls)
      expect(call[0]).toBe(original);
  });

  it('pausiert die Serie, wenn eine ältere Edge-Funktion den Serienauftrag nicht kennt', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
      callback(new Blob(['title-reference'], { type: 'image/jpeg' })),
    );
    invoke.mockResolvedValueOnce(providerResponse('cutout')).mockResolvedValueOnce({
      error: { context: Response.json({ error: 'invalid_input' }, { status: 400 }) },
    });
    await expect(
      service.generateAutomatically(
        workspaceId,
        original,
        background,
        undefined,
        undefined,
        result,
      ),
    ).rejects.toBeInstanceOf(RelistPhotoSeriesUnavailableError);
    expect(composeAutomaticRelistPhoto).not.toHaveBeenCalled();
  });

  it.each([
    ['mask_limit', 429, true],
    ['not_configured', 503, true],
    ['forbidden', 403, true],
    ['foreground_uncertain', 422, false],
    ['provider_rejected', 502, false],
  ] as const)(
    'unterscheidet den Fehler %s für die Fortsetzung der Serie',
    async (code, status, blocksSeries) => {
      invoke.mockResolvedValue({ error: { context: Response.json({ error: code }, { status }) } });
      const failure: unknown = await service
        .generateAutomatically(workspaceId, original, background)
        .catch((error) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(failure instanceof RelistPhotoSeriesUnavailableError).toBe(blocksSeries);
    },
  );

  it.each([
    { width: 400, height: 300, x: 85, y: 0, fittedWidth: 1365, fittedHeight: 1024 },
    { width: 1280, height: 720, x: 0, y: 80, fittedWidth: 1536, fittedHeight: 864 },
  ])(
    'bettet $width × $height ohne Beschnitt in dasselbe Querformat für beide Aufrufe ein',
    async ({ width, height, x, y, fittedWidth, fittedHeight }) => {
      const source = bitmap(width, height);
      decode.mockReset().mockResolvedValueOnce(source).mockResolvedValue(bitmap(2, 1));
      const encoded = new Blob(['full-frame-png'], { type: 'image/png' });
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
        this: HTMLCanvasElement,
        callback: BlobCallback,
        type?: string,
      ) {
        expect([this.width, this.height]).toEqual([1536, 1024]);
        expect(type).toBe('image/png');
        callback(encoded);
      });
      invoke
        .mockResolvedValueOnce(providerResponse('cutout'))
        .mockResolvedValueOnce(providerResponse('background'));

      await service.generateAutomatically(workspaceId, original, background);

      expect(fill).toHaveBeenCalledExactlyOnceWith(0, 0, 1536, 1024);
      expect(clear).toHaveBeenCalledExactlyOnceWith(x, y, fittedWidth, fittedHeight);
      expect(readPixels).toHaveBeenLastCalledWith(x, y, fittedWidth, fittedHeight);
      // Die Fünf-Argumente-Variante von drawImage übernimmt alle Randpixel der Quelle.
      expect(draw).toHaveBeenNthCalledWith(1, source, x, y, fittedWidth, fittedHeight);
      const imageDataUrl = `data:image/png;base64,${btoa('full-frame-png')}`;
      for (const call of invoke.mock.calls) {
        expect(call[1].body).toMatchObject({ size: '1536x1024', imageDataUrl });
      }
      expect(vi.mocked(composeAutomaticRelistPhoto).mock.calls[0]?.[4]).toEqual({
        x,
        y,
        width: fittedWidth,
        height: fittedHeight,
        frameWidth: 1536,
        frameHeight: 1024,
      });
    },
  );

  it('wählt bei einem im Browser hochkant orientierten JPEG das Hochformat und sendet orientierte Pixel', async () => {
    const jpeg = new Blob(['original-jpeg'], { type: 'image/jpeg' });
    const oriented = bitmap(533, 800);
    decode.mockReset().mockResolvedValueOnce(oriented).mockResolvedValue(bitmap(2, 1));
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      expect(type).toBe('image/jpeg');
      callback(new Blob(['oriented-jpeg'], { type: 'image/jpeg' }));
    });
    invoke
      .mockResolvedValueOnce(providerResponse('cutout'))
      .mockResolvedValueOnce(providerResponse('background'));

    await service.generateAutomatically(workspaceId, jpeg, background);

    expect(decode).toHaveBeenNthCalledWith(1, jpeg, { imageOrientation: 'from-image' });
    expect(draw).toHaveBeenNthCalledWith(1, oriented, 0, 0, 533, 800);
    expect(invoke.mock.calls[0]?.[1].body).toMatchObject({
      size: '1024x1536',
      imageDataUrl: `data:image/jpeg;base64,${btoa('oriented-jpeg')}`,
    });
    expect(vi.mocked(composeAutomaticRelistPhoto).mock.calls[0]?.[0]).toBe(jpeg);
  });
});
