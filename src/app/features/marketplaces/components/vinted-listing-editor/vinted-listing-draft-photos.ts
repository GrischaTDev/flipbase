import { computed, effect, inject, signal, untracked } from '@angular/core';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import { VintedListingPhotoSourceService } from '../../services/vinted-listing-photo-source.service';
import {
  emptyVintedListingPhotoAdjustment,
  isNeutralVintedListingPhotoAdjustment,
  isNeutralVintedListingPhotoOptions,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoBackgroundCalm,
  type VintedListingPhotoOptions,
  type VintedListingPhotoFilter,
  type VintedListingPhotoBorder,
} from '../../models/vinted-listing-photo-options';
import type { MarketplaceEntry } from '../../models/marketplace-read.models';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import type { VintedListingDraft, VintedListingImage } from '../../models/vinted-listing-draft';
import { isVintedTryonFileName } from '../../models/vinted-photo-tryon';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';

export class VintedListingDraftPhotos {
  readonly photoSources = inject(VintedListingPhotoSourceService);
  readonly imageApi = inject(VintedListingImageService);

  constructor(private readonly session: VintedListingEditorSession) {}

  readonly photoFilter = signal<VintedListingPhotoFilter>('none');
  readonly photoBorder = signal<VintedListingPhotoBorder>('none');
  private readonly backgroundReplacementUrls = signal<Readonly<Record<string, string>>>({});
  private readonly loadingReplacementIds = new Set<string>();
  readonly galleryPreviewOverrides = computed<Readonly<Record<string, string>>>(() => {
    const replacements = this.photoBackgroundReplacements();
    const urls = this.backgroundReplacementUrls();
    const overrides: Record<string, string> = {};
    for (const [photoKey, replacementId] of Object.entries(replacements)) {
      const url = urls[replacementId];
      if (url) overrides[photoKey] = url;
    }
    return overrides;
  });
  readonly hasPhotoStudioEdits = computed(
    () =>
      !isNeutralVintedListingPhotoOptions(this.photoOptions()) ||
      this.photoStudioReplacedCount() > 0,
  );
  readonly photoStudioReplacedCount = computed(() => {
    const keys = new Set(this.images().map((image) => image.key));
    const replaced = new Set<string>();
    for (const key of Object.keys(this.photoBackgroundReplacements())) {
      if (keys.has(key)) replaced.add(key);
    }
    for (const key of Object.keys(this.directBackgroundOriginals())) {
      if (keys.has(key)) replaced.add(key);
    }
    return replaced.size;
  });
  readonly photoSize = signal<number | null>(null);
  readonly photoScope = computed(() => {
    const entry = this.session.activeSource()?.entry ?? this.session.templateEntry();
    return entry
      ? { workspaceId: entry.workspaceId, connectionId: entry.connectionId, entryId: entry.id }
      : null;
  });
  readonly selectedPhotoIndex = signal(0);
  readonly photoEditTarget = signal<'all' | 'current'>('all');
  readonly photoAdjustments = signal<VintedListingPhotoAdjustment>(
    emptyVintedListingPhotoAdjustment(),
  );
  readonly perPhotoAdjustments = signal<Readonly<Record<string, VintedListingPhotoAdjustment>>>({});
  readonly photoBackgroundCalm = signal<Readonly<Record<string, VintedListingPhotoBackgroundCalm>>>(
    {},
  );
  readonly photoBackgroundReplacements = signal<Readonly<Record<string, string>>>({});
  /** In der laufenden Sitzung direkt ersetzte Fotos für ein sofortiges Rückgängig vor dem Speichern. */
  readonly directBackgroundOriginals = signal<Readonly<Record<string, ListingImageDraft>>>({});
  readonly backgroundSourceDigests = new Map<string, string>();
  readonly activePhotoBackgroundReplacement = computed(() => {
    const photo = this.selectedPhoto();
    if (!photo) return undefined;
    return (
      this.photoBackgroundReplacements()[photo.key] ??
      (this.directBackgroundOriginals()[photo.key] ? 'direct' : undefined)
    );
  });
  readonly hasPhotosWithoutBackgroundReplacement = computed(() => {
    const replacements = this.photoBackgroundReplacements();
    return this.images().some((photo) => !replacements[photo.key]);
  });
  readonly canAdjustSelectedPhoto = computed(() => {
    const photo = this.selectedPhoto();
    return !!photo && !this.photoBackgroundReplacements()[photo.key];
  });
  readonly canAdjustPhotoTarget = computed(() =>
    this.photoEditTarget() === 'current'
      ? this.canAdjustSelectedPhoto()
      : this.hasPhotosWithoutBackgroundReplacement(),
  );
  readonly selectedPhoto = computed<ListingImageDraft | null>(() => {
    const list = this.images();
    if (!list.length) return null;
    const idx = Math.min(list.length - 1, Math.max(0, this.selectedPhotoIndex()));
    return list[idx] ?? null;
  });
  readonly backgroundSeriesPhotos = computed(() =>
    this.images().filter((photo) => !isVintedTryonFileName(photo.fileName)),
  );
  readonly backgroundSeriesPhotoKeys = computed(() =>
    this.backgroundSeriesPhotos().map(({ key }) => key),
  );
  readonly backgroundTitleReplacement = computed<
    | { readonly kind: 'file'; readonly file: File }
    | { readonly kind: 'legacy'; readonly id: string }
    | undefined
  >(() => {
    const title = this.images()[0];
    if (!title || title !== this.backgroundSeriesPhotos()[0]) return undefined;
    if (this.directBackgroundOriginals()[title.key]) {
      const file = title.originalFile ?? title.file;
      if (file) return { kind: 'file', file };
    }
    const legacyId = this.photoBackgroundReplacements()[title.key];
    return legacyId ? { kind: 'legacy', id: legacyId } : undefined;
  });
  readonly activePhotoAdjustment = computed<VintedListingPhotoAdjustment>(() => {
    if (this.photoEditTarget() === 'current') {
      const current = this.selectedPhoto();
      if (current && this.perPhotoAdjustments()[current.key]) {
        return this.perPhotoAdjustments()[current.key]!;
      }
    }
    return this.photoAdjustments();
  });
  readonly canResetPhotoEdits = computed<boolean>(() => {
    if (this.photoEditTarget() === 'current') {
      const current = this.selectedPhoto();
      if (!current) return false;
      return (
        !!current.crop ||
        !isNeutralVintedListingPhotoAdjustment(this.perPhotoAdjustments()[current.key]) ||
        !!this.photoBackgroundCalm()[current.key] ||
        !!this.photoBackgroundReplacements()[current.key] ||
        !!this.directBackgroundOriginals()[current.key]
      );
    }
    return (
      !isNeutralVintedListingPhotoOptions(this.photoOptions()) ||
      this.photoStudioReplacedCount() > 0
    );
  });

  replaceWithAiBackgrounds(
    replacements: readonly {
      readonly key: string;
      readonly file: Blob;
      readonly digest?: string;
    }[],
  ): void {
    const byKey = new Map(replacements.map((entry) => [entry.key, entry]));
    const currentOriginals = this.directBackgroundOriginals();
    const nextOriginals: Record<string, ListingImageDraft> = { ...currentOriginals };
    const nextImages = this.images().map((photo) => {
      const replacement = byKey.get(photo.key);
      if (!replacement) return photo;
      if (!nextOriginals[photo.key]) nextOriginals[photo.key] = photo;
      const baseName = photo.fileName.replace(/\.[^.]+$/, '') || 'foto';
      const type = replacement.file.type || 'image/png';
      const extension = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png';
      const file = new File([replacement.file], `${baseName}.${extension}`, { type });
      const previewUrl = URL.createObjectURL(file);
      this.photoUrls.add(previewUrl);
      if (replacement.digest) this.backgroundSourceDigests.set(photo.key, replacement.digest);
      return {
        key: photo.key,
        storagePath: null,
        file,
        originalFile: file,
        fileName: file.name,
        previewUrl,
      } satisfies ListingImageDraft;
    });
    this.directBackgroundOriginals.set(nextOriginals);
    this.images.set(nextImages);
    this.perPhotoAdjustments.update((map) => {
      const copy = { ...map };
      for (const { key } of replacements) delete copy[key];
      return copy;
    });
    this.photoBackgroundCalm.update((map) => {
      const copy = { ...map };
      for (const { key } of replacements) delete copy[key];
      return copy;
    });
    this.photoBackgroundReplacements.update((map) => {
      const copy = { ...map };
      for (const { key } of replacements) delete copy[key];
      return copy;
    });
  }

  clearDirectBackgroundOriginal(photoKey: string): void {
    if (!this.directBackgroundOriginals()[photoKey]) return;
    this.directBackgroundOriginals.update((map) => {
      const remaining = { ...map };
      delete remaining[photoKey];
      return remaining;
    });
  }

  clearBackgroundReplacement(photoKey: string): void {
    this.backgroundSourceDigests.delete(photoKey);
    const previous = this.directBackgroundOriginals()[photoKey];
    if (previous) {
      this.images.update((list) =>
        list.map((image) => (image.key === photoKey ? previous : image)),
      );
      this.clearDirectBackgroundOriginal(photoKey);
    }
    this.photoBackgroundReplacements.update((map) => {
      const remaining = { ...map };
      delete remaining[photoKey];
      return remaining;
    });
  }

  restoreAllDirectBackgroundOriginals(): void {
    const originals = this.directBackgroundOriginals();
    if (!Object.keys(originals).length) return;
    this.images.update((list) => list.map((image) => originals[image.key] ?? image));
    this.directBackgroundOriginals.set({});
  }

  private readonly photoUrls = new Set<string>();
  readonly images = signal<readonly ListingImageDraft[]>([]);

  /** Eine neue Vorschau allein (z. B. aus dem Fotostudio) ist kein zugeschnittenes JPEG. */
  preparedCrop(image: ListingImageDraft): File | null {
    return image.crop &&
      image.file?.type === 'image/jpeg' &&
      image.file !== image.originalFile &&
      (image.originalFile || image.originalPreviewUrl) &&
      image.previewUrl !== image.originalPreviewUrl &&
      !this.photoBackgroundCalm()[image.key]?.strength &&
      !this.photoBackgroundReplacements()[image.key]
      ? image.file
      : null;
  }

  /** Nach jedem einzelnen bestätigten Upload kann ein erneuter Speicherversuch hier fortsetzen. */
  acceptUpload(image: ListingImageDraft, stored: VintedListingImage, croppedFile?: File): void {
    const previewUrl = croppedFile ? this.createPhoto(croppedFile).previewUrl : image.previewUrl;
    this.images.update((images) =>
      images.map((entry) =>
        entry.key === image.key && entry.file === image.file
          ? {
              key: stored.id,
              storagePath: stored.storagePath,
              fileName: stored.fileName,
              originalByteSize: stored.byteSize,
              previewUrl,
              crop: null,
              file: null,
              originalFile: null,
            }
          : entry,
      ),
    );
    this.clearDirectBackgroundOriginal(image.key);
    this.backgroundSourceDigests.delete(image.key);
    const move = <T>(
      map: Readonly<Record<string, T>>,
      keep = true,
    ): Readonly<Record<string, T>> => {
      if (!Object.hasOwn(map, image.key)) return map;
      const copy = { ...map };
      delete copy[image.key];
      if (keep) copy[stored.id] = map[image.key]!;
      return copy;
    };
    this.perPhotoAdjustments.update(move);
    this.photoBackgroundCalm.update((map) => move(map, !croppedFile));
    this.photoBackgroundReplacements.update(move);
  }

  readPhoto(url: string): Promise<Blob> {
    return this.photoSources.read(url, this.photoScope());
  }

  /** Lädt ein gespeichertes Original bei abgelaufener Vorschau-URL frisch aus dem privaten Storage. */
  async readDraftPhoto(image: ListingImageDraft, scope = this.photoScope()): Promise<Blob> {
    const local = image.originalFile ?? (image.crop ? null : image.file);
    if (local) return local;
    const url = image.originalPreviewUrl ?? image.previewUrl;
    try {
      return await this.photoSources.read(url, scope);
    } catch (error) {
      const path = image.storagePath ?? image.sourceStoragePath;
      if (!path || !this.imageApi.downloadOriginal) throw error;
      return this.imageApi.downloadOriginal(path);
    }
  }

  readonly readTemplatePhoto = async (image: ListingImageDraft): Promise<File> => {
    const blob = await this.readDraftPhoto(image);
    return new File([blob], image.fileName, { type: blob.type || 'image/jpeg' });
  };

  readonly readCropPhoto = async (image: ListingImageDraft): Promise<File> => {
    const blob = await this.readDraftPhoto(image);
    return new File([blob], image.fileName, { type: blob.type || 'image/jpeg' });
  };

  entryPhotos(entry: MarketplaceEntry, providerUrls?: readonly string[]) {
    const urls =
      providerUrls ??
      (entry.imageUrls?.length ? entry.imageUrls : entry.imageUrl ? [entry.imageUrl] : []);
    return urls.map((previewUrl, index) => ({ previewUrl, fileName: `photo-${index + 1}.jpg` }));
  }

  setListingSourcePhotos(
    photos: readonly (Pick<
      ListingImageDraft,
      'previewUrl' | 'fileName' | 'originalByteSize' | 'crop'
    > & { storagePath?: string | null })[],
  ): void {
    this.images.set(
      photos.map((photo) => ({
        ...(photo.originalByteSize !== undefined
          ? { originalByteSize: photo.originalByteSize }
          : {}),
        ...(photo.crop ? { crop: photo.crop } : {}),
        key: crypto.randomUUID(),
        storagePath: null,
        sourceStoragePath: photo.storagePath ?? null,
        file: null,
        fileName: photo.fileName,
        previewUrl: photo.previewUrl,
      })),
    );
  }

  readonly photoOptions = computed<VintedListingPhotoOptions>(() => {
    const globalAdj = this.photoAdjustments();
    const currentImages = this.images();
    const calmMap = this.photoBackgroundCalm();
    const replacements = this.photoBackgroundReplacements();
    const perPhoto = Object.fromEntries(
      currentImages.flatMap((image) => {
        const adj = this.perPhotoAdjustments()[image.key];
        return adj && !isNeutralVintedListingPhotoAdjustment(adj) ? [[image.key, adj]] : [];
      }),
    );
    const backgroundCalm = Object.fromEntries(
      currentImages.flatMap((image) => {
        const calm = calmMap[image.key];
        return calm && calm.strength > 0 ? [[image.key, calm]] : [];
      }),
    );
    const backgroundReplacements = Object.fromEntries(
      currentImages.flatMap((image) => {
        const replacement = replacements[image.key];
        return replacement ? [[image.key, replacement]] : [];
      }),
    );
    return {
      resize: this.photoSize(),
      ...(this.photoFilter() !== 'none' ? { filter: this.photoFilter() } : {}),
      ...(this.photoBorder() !== 'none' ? { border: this.photoBorder() } : {}),
      crops: Object.fromEntries(
        currentImages.flatMap((image) => (image.crop ? [[image.key, image.crop]] : [])),
      ),
      ...(!isNeutralVintedListingPhotoAdjustment(globalAdj) ? { adjustments: globalAdj } : {}),
      ...(Object.keys(perPhoto).length ? { photoAdjustments: perPhoto } : {}),
      ...(Object.keys(backgroundCalm).length ? { backgroundCalm } : {}),
      ...(Object.keys(backgroundReplacements).length ? { backgroundReplacements } : {}),
    };
  });

  rememberBackgroundReplacementPreview(id: string, blob: Blob): void {
    if (this.backgroundReplacementUrls()[id]) return;
    const url = URL.createObjectURL(blob);
    this.photoUrls.add(url);
    this.backgroundReplacementUrls.update((current) => ({ ...current, [id]: url }));
  }

  trackReplacementPreviews(): void {
    effect(() => {
      const workspaceId = this.session.workspaceId();
      const replacements = this.photoBackgroundReplacements();
      if (!workspaceId) return;
      const missingIds = [...new Set(Object.values(replacements))].filter(
        (id) => !this.backgroundReplacementUrls()[id] && !this.loadingReplacementIds.has(id),
      );
      if (!missingIds.length) return;
      untracked(() => {
        for (const id of missingIds) {
          this.loadingReplacementIds.add(id);
          void this.imageApi
            .readBackgroundReplacement(workspaceId, id)
            .then((blob) => {
              if (!this.session.destroyRef.destroyed)
                this.rememberBackgroundReplacementPreview(id, blob);
            })
            .catch(() => undefined)
            .finally(() => this.loadingReplacementIds.delete(id));
        }
      });
    });
  }

  resetForLoad(): void {
    this.photoSize.set(null);
    this.photoFilter.set('none');
    this.photoBorder.set('none');
    this.photoAdjustments.set(emptyVintedListingPhotoAdjustment());
    this.perPhotoAdjustments.set({});
    this.photoBackgroundCalm.set({});
    this.photoBackgroundReplacements.set({});
    this.directBackgroundOriginals.set({});
    this.backgroundSourceDigests.clear();
    this.selectedPhotoIndex.set(0);
    this.photoEditTarget.set('all');
    this.images.set([]);
  }

  createPhoto(file: File): ListingImageDraft {
    const previewUrl = URL.createObjectURL(file);
    this.photoUrls.add(previewUrl);
    return { key: crypto.randomUUID(), storagePath: null, file, fileName: file.name, previewUrl };
  }

  releaseUrls(): void {
    this.photoUrls.forEach((url) => URL.revokeObjectURL(url));
    this.photoUrls.clear();
  }

  restoreDraftPhotos(draft: VintedListingDraft, images: readonly ListingImageDraft[]): void {
    this.images.set(images);
    this.photoSize.set(draft.photoOptions?.resize ?? null);
    this.photoFilter.set(draft.photoOptions?.filter ?? 'none');
    this.photoBorder.set(draft.photoOptions?.border ?? 'none');
    this.photoAdjustments.set(
      draft.photoOptions?.adjustments ?? emptyVintedListingPhotoAdjustment(),
    );
    this.perPhotoAdjustments.set(draft.photoOptions?.photoAdjustments ?? {});
    this.photoBackgroundCalm.set(draft.photoOptions?.backgroundCalm ?? {});
    this.photoBackgroundReplacements.set(draft.photoOptions?.backgroundReplacements ?? {});
    this.directBackgroundOriginals.set({});
  }
}
