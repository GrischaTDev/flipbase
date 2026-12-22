import { DestroyRef, Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';

const SIGNED_URL_TTL_SECONDS = 3600;
const SIGNED_URL_CACHE_MS = 45 * 60_000;
const MAX_CACHED_SIGNED_URLS = 2000;
const SIGNED_URL_BATCH_SIZE = 100;

export interface SignStoragePathsOptions {
  readonly errorMessage?: string;
  readonly ignoreErrors?: boolean;
}

/**
 * Hält signierte Storage-Adressen innerhalb einer Sitzung stabil, damit der Browser-HTTP-Cache
 * Bilder über Seitenwechsel hinweg wiederverwendet statt bei jedem Besuch neue Tokens abzurufen.
 */
@Injectable({ providedIn: 'root' })
export class MarketplaceSignedUrlCacheService {
  private readonly client = inject(SupabaseService).client;
  private readonly signedUrls = new Map<
    string,
    { readonly url: string; readonly expiresAt: number }
  >();
  private readonly pendingUrls = new Map<string, Promise<string | undefined>>();
  private cacheGeneration = 0;
  private cachedUserId: string | null = null;

  constructor() {
    const subscription = this.client.auth?.onAuthStateChange?.((event, session) => {
      const nextUserId = session?.user?.id ?? null;
      if (event === 'INITIAL_SESSION' && this.cachedUserId === null && nextUserId !== null) {
        this.cachedUserId = nextUserId;
        return;
      }
      if (event === 'SIGNED_OUT' || nextUserId !== this.cachedUserId) {
        this.cachedUserId = nextUserId;
        this.clear();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      subscription?.data?.subscription?.unsubscribe();
      this.clear();
    });
  }

  clear(): void {
    this.cacheGeneration++;
    this.signedUrls.clear();
    this.pendingUrls.clear();
  }

  remember(bucket: string, path: string, url: string): void {
    if (!bucket || !path || !url) return;
    this.storeEntry(this.entryKey(bucket, path), url, Date.now() + SIGNED_URL_CACHE_MS);
  }

  cachedUrl(bucket: string, path: string): string | undefined {
    const entry = this.signedUrls.get(this.entryKey(bucket, path));
    return entry && entry.expiresAt > Date.now() ? entry.url : undefined;
  }

  invalidate(bucket: string, paths: readonly string[]): void {
    for (const path of paths) {
      const key = this.entryKey(bucket, path);
      this.signedUrls.delete(key);
      this.pendingUrls.delete(key);
    }
  }

  async signPaths(
    bucket: string,
    paths: readonly string[],
    options: SignStoragePathsOptions = {},
  ): Promise<ReadonlyMap<string, string>> {
    const unique = [...new Set(paths.filter(Boolean))];
    if (!unique.length) return new Map();

    const now = Date.now();
    const urls = new Map<string, string>();
    const awaited: (readonly [string, Promise<string | undefined>])[] = [];
    const missing: string[] = [];

    for (const path of unique) {
      const key = this.entryKey(bucket, path);
      const cached = this.signedUrls.get(key);
      if (cached && cached.expiresAt > now) {
        this.signedUrls.delete(key);
        this.signedUrls.set(key, cached);
        urls.set(path, cached.url);
        continue;
      }
      if (cached) this.signedUrls.delete(key);
      const pending = this.pendingUrls.get(key);
      if (pending) awaited.push([path, pending]);
      else missing.push(path);
    }

    const generation = this.cacheGeneration;
    for (let index = 0; index < missing.length; index += SIGNED_URL_BATCH_SIZE) {
      const batch = missing.slice(index, index + SIGNED_URL_BATCH_SIZE);
      const batchPromise = this.client.storage
        .from(bucket)
        .createSignedUrls(batch, SIGNED_URL_TTL_SECONDS)
        .then((result) => {
          if (result.error) {
            if (options.ignoreErrors) return new Map<string, string>();
            throw new Error(options.errorMessage ?? 'Die Bilder konnten nicht geladen werden.');
          }
          const resolved = new Map<string, string>();
          for (const image of result.data ?? []) {
            if (!image.error && image.path && image.signedUrl)
              resolved.set(image.path, image.signedUrl);
          }
          return resolved;
        })
        .catch((error: unknown) => {
          if (options.ignoreErrors) return new Map<string, string>();
          throw error;
        });

      for (const path of batch) {
        const key = this.entryKey(bucket, path);
        const entryPromise: Promise<string | undefined> = batchPromise.then((resolved) => {
          if (this.pendingUrls.get(key) !== entryPromise) return undefined;
          const url = resolved.get(path);
          if (url) this.storeEntry(key, url, now + SIGNED_URL_CACHE_MS);
          return url;
        });
        const cleanup = () => {
          if (this.pendingUrls.get(key) === entryPromise) this.pendingUrls.delete(key);
        };
        entryPromise.then(cleanup, cleanup);
        this.pendingUrls.set(key, entryPromise);
        awaited.push([path, entryPromise]);
      }
    }

    if (awaited.length) {
      const settled = await Promise.all(
        awaited.map(async ([path, promise]) => [path, await promise] as const),
      );
      for (const [path, url] of settled) {
        if (url) urls.set(path, url);
      }
    }
    return generation === this.cacheGeneration ? urls : new Map();
  }

  private entryKey(bucket: string, path: string): string {
    return `${bucket}\0${path}`;
  }

  private storeEntry(key: string, url: string, expiresAt: number): void {
    this.signedUrls.delete(key);
    this.signedUrls.set(key, { url, expiresAt });
    while (this.signedUrls.size > MAX_CACHED_SIGNED_URLS) {
      const oldest = this.signedUrls.keys().next().value;
      if (oldest === undefined) break;
      this.signedUrls.delete(oldest);
    }
  }
}
