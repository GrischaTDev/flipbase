import { DestroyRef, Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  listingResponse,
  parseVintedListingDraft,
  type VintedListingDraft,
} from '../models/vinted-listing-draft';
import type { MarketplaceEntry } from '../models/marketplace-read.models';
import { VintedListingImageService } from './vinted-listing-image.service';
import type { ListingImageDraft } from '../../../shared/components/listing-image-editor/listing-image-draft';
interface PhotoScope {
  readonly workspaceId: string;
  readonly connectionId: string;
}
const SIGNED_URL_TTL_SECONDS = 3600;
const SIGNED_URL_CACHE_MS = 45 * 60_000;
const MAX_CACHED_SIGNED_URLS = 2000;
const SIGNED_URL_BATCH_SIZE = 100;

@Injectable({ providedIn: 'root' })
export class VintedListingOriginalPhotoService {
  private readonly client = inject(SupabaseService).client;
  private readonly images = inject(VintedListingImageService);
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
        this.clearSignedUrlCache();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      subscription?.data?.subscription?.unsubscribe();
      this.clearSignedUrlCache();
    });
  }

  private clearSignedUrlCache(): void {
    this.cacheGeneration++;
    this.signedUrls.clear();
    this.pendingUrls.clear();
  }

  private rememberSignedUrl(path: string, url: string, expiresAt: number): void {
    this.signedUrls.delete(path);
    this.signedUrls.set(path, { url, expiresAt });
    while (this.signedUrls.size > MAX_CACHED_SIGNED_URLS) {
      const oldest = this.signedUrls.keys().next().value;
      if (oldest === undefined) break;
      this.signedUrls.delete(oldest);
    }
  }

  /** Signiert Originalfotos stabil, damit Folgeabrufe keinen Browser-Neulauf auslösen. */
  private async signPaths(paths: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const unique = [...new Set(paths)];
    if (!unique.length) return new Map();
    const now = Date.now();
    const urls = new Map<string, string>();
    const awaited: (readonly [string, Promise<string | undefined>])[] = [];
    const missing: string[] = [];

    for (const path of unique) {
      const cached = this.signedUrls.get(path);
      if (cached && cached.expiresAt > now) {
        this.signedUrls.delete(path);
        this.signedUrls.set(path, cached);
        urls.set(path, cached.url);
        continue;
      }
      if (cached) this.signedUrls.delete(path);
      const pending = this.pendingUrls.get(path);
      if (pending) awaited.push([path, pending]);
      else missing.push(path);
    }

    const generation = this.cacheGeneration;
    for (let index = 0; index < missing.length; index += SIGNED_URL_BATCH_SIZE) {
      const batch = missing.slice(index, index + SIGNED_URL_BATCH_SIZE);
      const batchPromise = this.client.storage
        .from('marketplace-listing-media')
        .createSignedUrls(batch, SIGNED_URL_TTL_SECONDS)
        .then((result) => {
          if (result.error) throw new Error('Die Originalfotos konnten nicht geladen werden.');
          const resolved = new Map<string, string>();
          for (const image of result.data ?? []) {
            if (!image.error && image.path && image.signedUrl)
              resolved.set(image.path, image.signedUrl);
          }
          if (generation === this.cacheGeneration) {
            const expiresAt = Date.now() + SIGNED_URL_CACHE_MS;
            for (const [path, url] of resolved) this.rememberSignedUrl(path, url, expiresAt);
          }
          return resolved;
        });

      for (const path of batch) {
        const entryPromise = batchPromise.then((resolved) => resolved.get(path));
        const cleanup = () => {
          if (this.pendingUrls.get(path) === entryPromise) this.pendingUrls.delete(path);
        };
        entryPromise.then(cleanup, cleanup);
        this.pendingUrls.set(path, entryPromise);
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
    return urls;
  }
  private async sources(
    scope: PhotoScope,
    externalIds: readonly string[],
  ): Promise<ReadonlyMap<string, VintedListingDraft>> {
    const unique = [...new Set(externalIds)];
    if (unique.length > 50) {
      const groups = [];
      for (let index = 0; index < unique.length; index += 50)
        groups.push(this.sources(scope, unique.slice(index, index + 50)));
      return new Map((await Promise.all(groups)).flatMap((group) => [...group]));
    }
    if (!unique.length) return new Map();
    const result = listingResponse(
      await this.client.rpc('marketplace_read_listing_photo_sources', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_external_ids: [...new Set(externalIds)],
      }),
    );
    if (
      !result ||
      typeof result !== 'object' ||
      Array.isArray(result) ||
      !('items' in result) ||
      !Array.isArray(result.items)
    )
      throw new Error('Die Originalfotos konnten nicht geladen werden.');
    const sources = new Map<string, VintedListingDraft>();
    for (const row of result.items) {
      if (
        !row ||
        typeof row !== 'object' ||
        Array.isArray(row) ||
        typeof row.externalId !== 'string' ||
        !externalIds.includes(row.externalId) ||
        sources.has(row.externalId)
      )
        throw new Error('Die Originalfotos konnten nicht sicher zugeordnet werden.');
      const draft = parseVintedListingDraft(row.draft, scope.workspaceId);
      if (
        draft.connectionId !== scope.connectionId ||
        !draft.images.length ||
        draft.images.length > 20
      )
        throw new Error('Die Originalfotos gehören nicht zum gewählten Konto.');
      sources.set(row.externalId, draft);
    }
    return sources;
  }
  async read(scope: PhotoScope, externalId: string): Promise<readonly ListingImageDraft[] | null> {
    const source = await this.readSource(scope, externalId);
    return source ? this.images.previews(source) : null;
  }
  async readSource(scope: PhotoScope, externalId: string): Promise<VintedListingDraft | null> {
    return (await this.sources(scope, [externalId])).get(externalId) ?? null;
  }
  async entries(
    scope: PhotoScope,
    entries: readonly MarketplaceEntry[],
  ): Promise<readonly MarketplaceEntry[]> {
    const ids = entries.flatMap((entry) =>
      entry.externalId && /^[1-9][0-9]{0,31}$/.test(entry.externalId) ? [entry.externalId] : [],
    );
    if (!ids.length) return entries;
    const sources = await this.sources(scope, ids);
    const paths = [
      ...new Set(
        entries.flatMap((entry) =>
          entry.externalId && !entry.listingPhotosEdited
            ? (sources.get(entry.externalId)?.images.map((image) => image.storagePath) ?? [])
            : [],
        ),
      ),
    ];
    const urls = await this.signPaths(paths);
    return entries.map((entry) => {
      const draft = entry.externalId ? sources.get(entry.externalId) : null;
      if (!draft) return entry;
      if (entry.listingPhotosEdited) {
        return { ...entry, listingContent: entry.listingContent ?? draft.content };
      }
      const imageUrls = draft.images.map((image) => {
        const url = urls.get(image.storagePath);
        if (!url) throw new Error('Ein Originalfoto konnte nicht geladen werden.');
        return url;
      });
      return {
        ...entry,
        providerImageUrls:
          entry.providerImageUrls ??
          (entry.imageUrls?.length ? entry.imageUrls : entry.imageUrl ? [entry.imageUrl] : []),
        listingContent: entry.listingContent ?? draft.content,
        imageUrl: imageUrls[0] ?? null,
        imageUrls,
      };
    });
  }
}
