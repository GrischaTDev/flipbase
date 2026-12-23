import { Injectable, inject, effect, computed, signal } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  listingResponse,
  parseVintedListingDraft,
  parseVintedListingImages,
  type VintedListingDraft,
  type VintedListingImage,
} from '../models/vinted-listing-draft';
import type { MarketplaceEntry } from '../models/marketplace-read.models';
import {
  parseVintedListingPhotoOptions,
  type VintedListingPhotoOptions,
} from '../models/vinted-listing-photo-options';
import { MarketplaceSignedUrlCacheService } from './marketplace-signed-url-cache.service';
import { VintedListingImageService } from './vinted-listing-image.service';
import { VintedWorkspaceCacheService } from './vinted-workspace-cache.service';
import type { ListingImageDraft } from '../../../shared/components/listing-image-editor/listing-image-draft';
interface PhotoScope {
  readonly workspaceId: string;
  readonly connectionId: string;
}
interface PhotoSource {
  readonly draft: VintedListingDraft;
  readonly currentImages: readonly VintedListingImage[] | null;
  readonly currentPhotoOptions: VintedListingPhotoOptions;
}

@Injectable({ providedIn: 'root' })
export class VintedListingOriginalPhotoService {
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  private readonly client = inject(SupabaseService).client;
  private readonly images = inject(VintedListingImageService);
  private readonly signedUrlCache = inject(MarketplaceSignedUrlCacheService);

  /** Signiert Originalfotos stabil, damit Folgeabrufe keinen Browser-Neulauf auslösen. */
  private signPaths(paths: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.signedUrlCache.signPaths('marketplace-listing-media', paths, {
      errorMessage: 'Die Originalfotos konnten nicht geladen werden.',
    });
  }
  private sources(
    scope: PhotoScope,
    externalIds: readonly string[],
  ): Promise<ReadonlyMap<string, PhotoSource>> {
    const unique = [...new Set(externalIds)];
    if (unique.length > 50) {
      const groups = [];
      for (let index = 0; index < unique.length; index += 50)
        groups.push(this.sources(scope, unique.slice(index, index + 50)));
      return Promise.all(groups).then((results) => new Map(results.flatMap((group) => [...group])));
    }
    if (!unique.length) return Promise.resolve(new Map());
    return this.workspaceCache.readOnce(
      ['originals', scope.workspaceId, scope.connectionId, unique],
      () => this.loadSources(scope, unique),
    );
  }
  private async loadSources(
    scope: PhotoScope,
    externalIds: readonly string[],
  ): Promise<ReadonlyMap<string, PhotoSource>> {
    const result = listingResponse(
      await this.client.rpc('marketplace_read_listing_photo_sources', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_external_ids: [...externalIds],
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
    const sources = new Map<string, PhotoSource>();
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
      const currentImages =
        row.currentImages == null
          ? null
          : parseVintedListingImages(row.currentImages, scope.workspaceId, draft.id, true);
      if (currentImages && (!currentImages.length || currentImages.length > 20))
        throw new Error('Die aktuelle Fotoreihe ist ungültig.');
      const currentIds = (currentImages ?? draft.images).map((image) => image.id);
      const currentPhotoOptions = parseVintedListingPhotoOptions(
        row.currentPhotoOptions ?? (currentImages ? null : draft.photoOptions),
        currentIds,
      );
      if (
        currentImages?.some(
          (image) =>
            image.originalImageId &&
            !image.originalImage &&
            !draft.images.some((original) => original.id === image.originalImageId),
        )
      )
        throw new Error('Das Originalfoto gehört nicht zu diesem Inserat.');
      sources.set(row.externalId, { draft, currentImages, currentPhotoOptions });
    }
    return sources;
  }
  async read(
    scope: PhotoScope,
    externalId: string,
    current = false,
  ): Promise<readonly ListingImageDraft[] | null> {
    const source = await this.readSource(scope, externalId, current);
    return source ? this.images.previews(source) : null;
  }
  async readSource(
    scope: PhotoScope,
    externalId: string,
    current = false,
  ): Promise<VintedListingDraft | null> {
    const source = (await this.sources(scope, [externalId])).get(externalId);
    if (!source || !current) return source?.draft ?? null;
    const { draft, currentImages, currentPhotoOptions } = source;
    const crops = { ...currentPhotoOptions.crops };
    const images = (currentImages ?? draft.images).map((image) => {
      if (!image.originalImageId || !image.originalCrop) return image;
      const original =
        draft.images.find((item) => item.id === image.originalImageId) ?? image.originalImage!;
      crops[original.id] = image.originalCrop;
      return original;
    });
    return { ...draft, images, photoOptions: { resize: null, crops } };
  }
  async entries(
    scope: PhotoScope,
    entries: readonly MarketplaceEntry[],
    fresh = false,
  ): Promise<readonly MarketplaceEntry[]> {
    const ids = entries.flatMap((entry) =>
      entry.externalId && /^[1-9][0-9]{0,31}$/.test(entry.externalId) ? [entry.externalId] : [],
    );
    if (!ids.length) return entries;
    const sources =
      fresh && ids.length === 1
        ? await this.loadSources(scope, ids)
        : await this.sources(scope, ids);
    // Frühere Änderungen direkt bei Vinted haben keine zuordenbare lokale Bildreihe.
    const gallery = (entry: MarketplaceEntry) => {
      const source = entry.externalId ? sources.get(entry.externalId) : null;
      return source?.currentImages ?? (entry.listingPhotosEdited ? null : source?.draft.images);
    };
    const paths = [
      ...new Set(
        entries.flatMap((entry) => {
          const draft = entry.externalId ? sources.get(entry.externalId)?.draft : null;
          return (
            gallery(entry)?.flatMap((image) => {
              const original =
                image.originalImageId &&
                (draft?.images.find((item) => item.id === image.originalImageId) ??
                  image.originalImage);
              return original ? [image.storagePath, original.storagePath] : [image.storagePath];
            }) ?? []
          );
        }),
      ),
    ];
    const urls = await this.signPaths(paths);
    return entries.map((entry) => {
      const source = entry.externalId ? sources.get(entry.externalId) : null;
      if (!source) return entry;
      const { draft, currentPhotoOptions } = source;
      const images = gallery(entry);
      if (!images) {
        return { ...entry, listingContent: entry.listingContent ?? draft.content };
      }
      const imageUrls = images.map((image) => {
        const url = urls.get(image.storagePath);
        if (!url) throw new Error('Ein Originalfoto konnte nicht geladen werden.');
        return url;
      });
      const imageCrops = images.map((image) =>
        image.originalCrop ? null : (currentPhotoOptions.crops[image.id] ?? null),
      );
      const localImageCrops = { ...currentPhotoOptions.crops };
      const localImagePaths: Record<string, string> = {};
      const localOriginalUrls: Record<string, string> = {};
      for (const image of images) {
        if (image.originalCrop) localImageCrops[image.id] = image.originalCrop;
        const original =
          draft.images.find((item) => item.id === image.originalImageId) ?? image.originalImage;
        localImagePaths[image.id] = original?.storagePath ?? image.storagePath;
        const url = original && urls.get(original.storagePath);
        if (url) localOriginalUrls[image.id] = url;
      }
      return {
        ...entry,
        providerImageUrls:
          entry.providerImageUrls ??
          (entry.localImageIds || entry.originalCoverPath
            ? []
            : entry.imageUrls?.length
              ? entry.imageUrls
              : entry.imageUrl
                ? [entry.imageUrl]
                : []),
        listingContent: entry.listingContent ?? draft.content,
        imageUrl: imageUrls[0] ?? null,
        originalCoverPath: images[0].storagePath,
        localImageIds: images.map((image) => image.id),
        localImagePaths,
        localOriginalUrls,
        localImageCrops,
        imageCrops,
        coverCrop: imageCrops[0],
        imageUrls,
      };
    });
  }
}

/** Eine ältere Lesekopie darf nur noch gültige Signaturen für ihre gespeicherten Titelbilder verwenden. */
export function withVintedCoverUrls<
  T extends { imageUrl: string | null; originalCoverPath?: string },
>(rows: () => readonly T[]) {
  const cache = inject(MarketplaceSignedUrlCacheService);
  const bucket = 'marketplace-listing-media';
  const revision = signal(0);
  effect((onCleanup) => {
    const missing = rows().flatMap(({ originalCoverPath: path }) =>
      path && !cache.cachedUrl(bucket, path) ? [path] : [],
    );
    if (!missing.length) return;
    let active = true;
    onCleanup(() => (active = false));
    void cache.signPaths(bucket, missing, { ignoreErrors: true }).then((urls) => {
      if (active && urls.size) revision.update((value) => value + 1);
    });
  });
  return computed(() => {
    revision();
    return rows().map((row) => {
      if (!row.originalCoverPath) return row;
      const imageUrl = cache.cachedUrl(bucket, row.originalCoverPath) ?? null;
      return row.imageUrl === imageUrl ? row : { ...row, imageUrl };
    });
  });
}
