import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDeviceViews } from '../utils/clear-device-views';
import { StoredImagePreviewService } from './stored-image-preview.service';
import { SupabaseService } from './supabase.service';

type AuthListener = (event: string, session: { user: { id: string } } | null) => void;

const BUCKET = 'marketplace-listing-media';

/** Gerätespeicher des Browsers, soweit die Vorschaubilder ihn nutzen. */
function deviceCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    async open(name: string) {
      const entries = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, entries);
      return {
        match: async (key: string) => entries.get(key)?.clone(),
        put: async (key: string, response: Response) => void entries.set(key, response),
        delete: async (key: string) => entries.delete(key),
        keys: async () => [...entries.keys()],
      };
    },
    delete: async (name: string) => stores.delete(name),
  };
}

describe('Vorschaubilder gespeicherter Fotos', () => {
  const download = vi.fn();
  const createSignedUrl = vi.fn();
  const revoke = vi.fn();
  let caches: ReturnType<typeof deviceCaches>;
  let changeUser: AuthListener;
  let injectors: { destroy(): void }[];

  beforeEach(() => {
    vi.useFakeTimers();
    caches = deviceCaches();
    vi.stubGlobal('caches', caches);
    let count = 0;
    URL.createObjectURL = vi.fn(() => `blob:${++count}`);
    URL.revokeObjectURL = revoke;
    revoke.mockReset();
    download.mockReset().mockImplementation(async () => ({
      data: new Blob(['klein'], { type: 'image/webp' }),
      error: null,
    }));
    createSignedUrl.mockReset().mockResolvedValue({
      data: { signedUrl: 'https://images.test/original' },
      error: null,
    });
    injectors = [];
  });
  afterEach(() => {
    injectors.forEach((injector) => injector.destroy());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Entspricht einem Start der App mit gespeicherter Sitzung. */
  function start(userId: string | null = 'user-1') {
    const client = {
      auth: {
        onAuthStateChange: (listener: AuthListener) => {
          changeUser = listener;
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        },
      },
      storage: {
        from: () => ({ setHeader: () => ({ download }), createSignedUrl }),
      },
    };
    const injector = Injector.create({
      providers: [{ provide: SupabaseService, useValue: { client, storedUserId: () => userId } }],
    });
    injectors.push(injector);
    return runInInjectionContext(injector, () => new StoredImagePreviewService());
  }
  const settle = () => vi.advanceTimersByTimeAsync(50);
  const requestedPaths = () => download.mock.calls.map(([path]) => path);

  it('lädt ein Foto einmal verkleinert und zeigt es danach ohne weitere Anfrage', async () => {
    const service = start();
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBeNull();
    service.request(BUCKET, ['a.jpg', 'a.jpg'], 'card');
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBe('blob:1');
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(download).toHaveBeenCalledExactlyOnceWith('a.jpg', {
      transform: { width: 600, height: 1200, resize: 'contain', quality: 75 },
    });
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('zeigt Fotos nach einem Neustart vom Gerät, aber nicht für eine andere Person', async () => {
    const first = start();
    first.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    download.mockClear();

    const restarted = start();
    restarted.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(restarted.url(BUCKET, 'a.jpg', 'card')).toMatch(/^blob:/);
    expect(download).not.toHaveBeenCalled();

    const other = start('user-2');
    other.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(download).toHaveBeenCalledOnce();
  });

  it('entfernt beim Abmelden alle Bilder aus Ansicht und Gerätespeicher', async () => {
    const service = start();
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    let finish!: (value: unknown) => void;
    download.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    service.request(BUCKET, ['b.jpg'], 'card');
    await settle();

    clearDeviceViews();
    changeUser('SIGNED_OUT', null);
    finish({ data: new Blob(['spät'], { type: 'image/webp' }), error: null });
    await settle();
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBeNull();
    expect(service.url(BUCKET, 'b.jpg', 'card')).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:1');
    expect([...caches.stores.values()].flatMap((entries) => [...entries.keys()])).toEqual([]);
  });

  it('zeigt das Original, wenn der Server nicht verkleinern kann, und erneuert dessen Adresse', async () => {
    download.mockResolvedValue({ data: null, error: new Error('nicht verfügbar') });
    const service = start();
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBe('https://images.test/original');
    expect(caches.stores.get('flipbase-image-previews')?.size ?? 0).toBe(0);

    createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://images.test/erneuert' },
      error: null,
    });
    await vi.advanceTimersByTimeAsync(46 * 60_000);
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBe('https://images.test/original');
    await settle();
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBe('https://images.test/erneuert');
  });

  it('fragt nach einem Fehler nicht sofort wieder, später aber erneut', async () => {
    download.mockResolvedValue({ data: null, error: new Error('offline') });
    createSignedUrl.mockResolvedValue({ data: null, error: new Error('offline') });
    const service = start();
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(download).toHaveBeenCalledOnce();
    expect(service.url(BUCKET, 'a.jpg', 'card')).toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    service.request(BUCKET, ['a.jpg'], 'card');
    await settle();
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('lädt Bilder der geöffneten Seite vor allen nur vorsorglich angeforderten', async () => {
    const waiting: (() => void)[] = [];
    download.mockImplementation(
      () =>
        new Promise((resolve) =>
          waiting.push(() =>
            resolve({ data: new Blob(['klein'], { type: 'image/webp' }), error: null }),
          ),
        ),
    );
    const service = start();
    let preloaded = false;
    void service
      .preload(BUCKET, ['v1', 'v2', 'v3', 'v4', 'v5'], 'card')
      .then(() => (preloaded = true));
    await settle();
    expect(requestedPaths()).toEqual(['v1', 'v2', 'v3']);

    service.request(BUCKET, ['s1', 's2'], 'card');
    await settle();
    expect(requestedPaths()).toEqual(['v1', 'v2', 'v3', 's1', 's2']);
    while (waiting.length) {
      expect(preloaded).toBe(false);
      waiting.splice(0).forEach((finish) => finish());
      await settle();
    }
    expect(requestedPaths()).toEqual(['v1', 'v2', 'v3', 's1', 's2', 'v4', 'v5']);
    expect(preloaded).toBe(true);
  });

  it('vergisst gelöschte Fotos auch auf dem Gerät', async () => {
    const service = start();
    service.request(BUCKET, ['a.jpg', 'b.jpg'], 'tile');
    await settle();
    service.forget(BUCKET, ['a.jpg']);
    await settle();
    expect(service.url(BUCKET, 'a.jpg', 'tile')).toBeNull();
    expect(service.url(BUCKET, 'b.jpg', 'tile')).not.toBeNull();
    const stored = [...(caches.stores.get('flipbase-image-previews')?.keys() ?? [])];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toContain('b.jpg');
  });
});
