import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPreloadedImages,
  isImagePreloaded,
  isImageUnavailable,
  preloadImage,
} from './preload-image';

describe('Bilder vor dem Anzeigen laden', () => {
  const requested: string[] = [];
  let online: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    requested.length = 0;
    vi.useFakeTimers({ toFake: ['Date'] });
    online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.stubGlobal(
      'Image',
      class {
        complete = true;
        onload?: () => void;
        onerror?: () => void;
        set src(url: string) {
          requested.push(url);
          queueMicrotask(() => (url.includes('missing') ? this.onerror?.() : this.onload?.()));
        }
      },
    );
  });
  afterEach(() => {
    clearPreloadedImages();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('merkt sich ein nicht ladbares Bild für kurze Zeit', async () => {
    await preloadImage('https://img.test/missing.jpg');
    await preloadImage('https://img.test/missing.jpg');
    expect(requested).toHaveLength(1);
    expect(isImageUnavailable('https://img.test/missing.jpg')).toBe(true);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(isImageUnavailable('https://img.test/missing.jpg')).toBe(false);
  });

  it('hält ein Bild ohne Internetverbindung nicht für fehlend', async () => {
    online.mockReturnValue(false);
    await preloadImage('https://img.test/missing.jpg');
    expect(isImageUnavailable('https://img.test/missing.jpg')).toBe(false);
  });

  it('vergisst beim Abmelden geladene und fehlende Bilder', async () => {
    await preloadImage('https://img.test/ok.jpg');
    await preloadImage('https://img.test/missing.jpg');
    expect(isImagePreloaded('https://img.test/ok.jpg')).toBe(true);
    clearPreloadedImages();
    expect(isImagePreloaded('https://img.test/ok.jpg')).toBe(false);
    expect(isImageUnavailable('https://img.test/missing.jpg')).toBe(false);
  });
});
