import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../core/services/supabase.service';
import { MarketplaceSignedUrlCacheService } from './marketplace-signed-url-cache.service';

afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
});

describe('MarketplaceSignedUrlCacheService', () => {
  function setup() {
    let notifyAuth:
      ((event: string, session: { user?: { id?: string } } | null) => void) | undefined;
    const unsubscribe = vi.fn();
    let token = 0;
    const createSignedUrls = vi.fn(async (paths: string[]) => ({
      data: paths.map((path) => ({
        path,
        signedUrl: `https://storage.example.test/${path}?token=${++token}`,
        error: null,
      })),
      error: null,
    }));
    const from = vi.fn(() => ({ createSignedUrls }));

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SupabaseService,
          useValue: {
            client: {
              storage: { from },
              auth: {
                onAuthStateChange: (
                  callback: (event: string, session: { user?: { id?: string } } | null) => void,
                ) => {
                  notifyAuth = callback;
                  return { data: { subscription: { unsubscribe } } };
                },
              },
            },
          },
        },
      ],
    });

    return {
      service: TestBed.inject(MarketplaceSignedUrlCacheService),
      createSignedUrls,
      from,
      unsubscribe,
      notifyAuth: (event: string, session: { user?: { id?: string } } | null) =>
        notifyAuth?.(event, session),
    };
  }

  it('hält signierte URLs je Bucket stabil, bündelt parallele Abrufe und erneuert nach Ablauf oder Nutzerwechsel', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
    const f = setup();

    const [first, second] = await Promise.all([
      f.service.signPaths('marketplace-listing-media', ['ws-1/draft-1/a.jpg']),
      f.service.signPaths('marketplace-listing-media', ['ws-1/draft-1/a.jpg']),
    ]);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(first.get('ws-1/draft-1/a.jpg')).toBe(
      'https://storage.example.test/ws-1/draft-1/a.jpg?token=1',
    );
    expect(second.get('ws-1/draft-1/a.jpg')).toBe(first.get('ws-1/draft-1/a.jpg'));

    // Unterschiedliche Buckets teilen denselben Pfad nicht.
    const mediaLib = await f.service.signPaths('vinted-media-library', ['ws-1/draft-1/a.jpg']);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(2);
    expect(mediaLib.get('ws-1/draft-1/a.jpg')).not.toBe(first.get('ws-1/draft-1/a.jpg'));

    // Token-Refresh derselben Nutzerin leert den Cache nicht.
    f.notifyAuth('INITIAL_SESSION', { user: { id: 'user-1' } });
    f.notifyAuth('TOKEN_REFRESHED', { user: { id: 'user-1' } });
    const afterRefresh = await f.service.signPaths('marketplace-listing-media', [
      'ws-1/draft-1/a.jpg',
    ]);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(2);
    expect(afterRefresh.get('ws-1/draft-1/a.jpg')).toBe(first.get('ws-1/draft-1/a.jpg'));

    // Nach 45 Minuten wird neu signiert.
    vi.advanceTimersByTime(45 * 60_000 + 1);
    const renewed = await f.service.signPaths('marketplace-listing-media', ['ws-1/draft-1/a.jpg']);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(3);
    expect(renewed.get('ws-1/draft-1/a.jpg')).not.toBe(first.get('ws-1/draft-1/a.jpg'));

    // Abmeldung und Nutzerwechsel leeren den Cache vollständig.
    f.notifyAuth('SIGNED_OUT', null);
    await f.service.signPaths('marketplace-listing-media', ['ws-1/draft-1/a.jpg']);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(4);

    f.notifyAuth('SIGNED_IN', { user: { id: 'user-2' } });
    await f.service.signPaths('marketplace-listing-media', ['ws-1/draft-1/a.jpg']);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(5);
  });

  it('verwirft Antworten nach dem Löschen eines Bilds oder der Abmeldung', async () => {
    const f = setup();
    const first = f.service.signPaths('library', ['a', 'b']);
    f.service.invalidate('library', ['a']);
    expect((await first).has('a')).toBe(false);
    await f.service.signPaths('library', ['a', 'b']);
    expect(f.createSignedUrls).toHaveBeenLastCalledWith(['a'], 3600);
    const second = f.service.signPaths('library', ['b', 'c']);
    f.notifyAuth('SIGNED_OUT', null);
    expect((await second).size).toBe(0);
    await f.service.signPaths('library', ['c']);
    expect(f.createSignedUrls).toHaveBeenLastCalledWith(['c'], 3600);
  });

  it('unterstützt remember und invalidate für hochgeladene und gelöschte Dateien', async () => {
    const f = setup();
    f.service.remember('vinted-media-library', 'ws-1/img.webp', 'https://cached.example/img.webp');
    const cached = await f.service.signPaths('vinted-media-library', ['ws-1/img.webp']);
    expect(cached.get('ws-1/img.webp')).toBe('https://cached.example/img.webp');
    expect(f.createSignedUrls).not.toHaveBeenCalled();

    f.service.invalidate('vinted-media-library', ['ws-1/img.webp']);
    const fresh = await f.service.signPaths('vinted-media-library', ['ws-1/img.webp']);
    expect(f.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(fresh.get('ws-1/img.webp')).toBe('https://storage.example.test/ws-1/img.webp?token=1');
  });
});
