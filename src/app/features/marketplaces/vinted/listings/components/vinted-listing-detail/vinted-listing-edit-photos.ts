import { DestroyRef, computed, inject, signal, type Signal } from '@angular/core';
import type { ProductImageDraft } from '../../../../../../core/models/product-media.models';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import type { VintedPhotoEdit } from '../../../photos/models/vinted-local-photo-edit';
import {
  FULL_PHOTO_CROP,
  type VintedPhotoSeriesLook,
} from '../../../photos/models/vinted-photo-series-look';
import { withoutPhotoAdjustment } from '../../../photos/models/vinted-photo-adjustment-sliders';
import { isAddedPhoto, newAddedPhotoKey } from '../../../photos/models/vinted-added-listing-photo';
import { VintedListingImageService } from '../../../photos/services/vinted-listing-image.service';
import {
  isNewPhotoCrop,
  photoCropValues,
  type VintedListingPhotoChanges,
} from '../../../photos/services/vinted-listing-photo-edit.service';
import {
  VintedListingPhotoSourceService,
  type VintedListingPhotoScope,
} from '../../../photos/services/vinted-listing-photo-source.service';
import { VintedListingEditLook } from './vinted-listing-edit-look';

const MAX_PHOTOS = 20;

/** Noch nicht gespeichertes KI-Bild: Ersatz für ein Foto des Inserats oder zusätzliches Foto. */
interface VintedEditAiPhoto {
  readonly draft: ProductImageDraft;
  /** Ausschnitt, den das KI-Bild abgelöst hat. */
  readonly previousCrop?: ProductImageDraft;
  /** Stand vor einem neuen Hintergrund; weitere Hintergründe beginnen wieder dort. */
  readonly beforeBackground?: ProductImageDraft;
}

/** Fotos der geöffneten Bearbeitung: Reihenfolge, Ausschnitte, KI-Bilder und Optik. */
export class VintedListingEditPhotos {
  readonly look: VintedListingEditLook;
  private readonly source = inject(VintedListingPhotoSourceService);
  private readonly images = inject(VintedListingImageService);
  /** In der Bearbeitung geänderte Fotoreihenfolge; `null`, solange nichts geändert wurde. */
  private readonly arranged = signal<readonly string[] | null>(null);
  /** Zugeschnittene Fotos je Bildschlüssel. Nur die fertigen Kopien werden hochgeladen. */
  private readonly cropped = signal<Readonly<Record<string, ProductImageDraft>>>({});
  private readonly aiPhotos = signal<Readonly<Record<string, VintedEditAiPhoto>>>({});

  constructor(
    private readonly listing: {
      readonly entry: Signal<MarketplaceEntry | null>;
      readonly scope: Signal<VintedListingPhotoScope | null>;
      /** Beim Öffnen gelesene Fotoschlüssel; `null`, solange nichts bearbeitet wird. */
      readonly base: Signal<readonly string[] | null>;
      readonly canArrange: Signal<boolean>;
    },
  ) {
    this.look = new VintedListingEditLook({
      entry: listing.entry,
      photos: this.keys,
      cropped: this.edited,
    });
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  readonly keys = computed<readonly string[]>(() => {
    const entry = this.listing.entry();
    // Beim Bearbeiten bleiben die Schlüssel auch nach einer erneuten Signatur gleich.
    const base = this.listing.base();
    if (base) return this.arranged() ?? base;
    return entry?.imageUrls?.length ? entry.imageUrls : entry?.imageUrl ? [entry.imageUrl] : [];
  });
  /** Alle Fotos, für die eine neue Datei zu Vinted muss. */
  private readonly edited = computed<Readonly<Record<string, ProductImageDraft>>>(() => ({
    ...Object.fromEntries(
      Object.entries(this.aiPhotos()).map(([key, { draft }]) => [
        key,
        { ...draft, crop: FULL_PHOTO_CROP },
      ]),
    ),
    ...this.cropped(),
  }));
  /** Lokale Bildkennungen und Adressen importierter Vinted-Fotos bleiben voneinander getrennt. */
  readonly drafts = computed<readonly ProductImageDraft[]>(() =>
    this.keys().map((url, index) => {
      const edited = this.listing.base()
        ? (this.cropped()[url] ?? this.aiPhotos()[url]?.draft)
        : undefined;
      if (edited)
        return {
          ...edited,
          fileName: isAddedPhoto(url) ? edited.fileName : 'Foto ' + (index + 1),
        };
      const entry = this.listing.entry();
      const originalIndex = url.startsWith('fb:')
        ? (entry?.localImageIds?.indexOf(url.slice(3)) ?? -1)
        : (entry?.providerImageUrls?.indexOf(url) ?? -1);
      return {
        key: url,
        media: null,
        file: null,
        crop: url.startsWith('fb:') ? entry?.localImageCrops?.[url.slice(3)] : null,
        previewCrop: entry?.imageCrops?.[originalIndex],
        fileName: 'Foto ' + (index + 1),
        previewUrl: originalIndex < 0 ? url : (entry?.imageUrls?.[originalIndex] ?? url),
      };
    }),
  );
  /** Ersetzte Fotos lassen sich bis zum Speichern wieder zurücksetzen. */
  readonly replacedKeys = computed(() =>
    this.keys().filter((key) => this.aiPhotos()[key] && !isAddedPhoto(key)),
  );
  readonly changed = computed(
    () =>
      this.arranged() !== null ||
      Object.keys(this.cropped()).length > 0 ||
      this.replacedKeys().length > 0 ||
      this.look.changed(),
  );
  /** Änderungen, deren Zuordnung an den beim Öffnen gelesenen Fotos hängt. */
  get touched(): boolean {
    return (
      this.arranged() !== null ||
      this.look.edited() !== null ||
      Object.keys(this.edited()).length > 0
    );
  }

  /** Ausgangsbild für den Zuschnitt. Ein KI-Bild wird selbst zugeschnitten. */
  readonly readForCrop = async (image: ProductImageDraft): Promise<File> =>
    this.aiPhotos()[image.key]?.draft.file ?? this.readStored(image);

  /** Aktueller Stand des Fotos einschließlich eines noch ungespeicherten KI-Bilds. */
  readonly readCurrent = async ({ key }: { readonly key: string }): Promise<Blob> => {
    const photo = this.drafts().find((draft) => draft.key === key);
    if (!photo) throw new Error('Das Foto gehört nicht mehr zum Inserat.');
    return photo.file ?? this.readStored(photo);
  };

  /** Foto ohne einen in dieser Bearbeitung erzeugten Hintergrund. */
  readonly readBeforeBackground = async (image: { readonly key: string }): Promise<Blob> => {
    const before = this.aiPhotos()[image.key]?.beforeBackground;
    return before ? (before.file ?? this.readStored(before)) : this.readCurrent(image);
  };

  /** Lokale Originale bleiben auch nach Ablauf der signierten Vorschau verfügbar. */
  private async readStored(image: ProductImageDraft): Promise<File> {
    const scope = this.listing.scope();
    if (!scope) throw new Error('Das Foto kann diesem Konto nicht zugeordnet werden.');
    const local = image.key.startsWith('fb:');
    const path = local && this.listing.entry()?.localImagePaths?.[image.key.slice(3)];
    const blob = path
      ? await this.images.downloadOriginal(path)
      : await this.source.read(local ? image.previewUrl : image.key, scope);
    const extension =
      blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], 'vinted-foto.' + extension, { type: blob.type });
  }

  /** Übernimmt Reihenfolge und Auswahl ausschließlich für die Bilder dieses Inserats. */
  arrange(drafts: readonly ProductImageDraft[]): void {
    const base = this.listing.base();
    if (!base || !this.listing.canArrange()) return;
    const next = drafts.map((draft) => draft.key);
    const added = this.keys().filter(isAddedPhoto);
    if (
      next.length < 1 ||
      new Set(next).size !== next.length ||
      next.some((key) => !base.includes(key) && !added.includes(key))
    )
      return;
    this.setOrder(base, next);
    const saved = this.listing.entry()?.localImageCrops;
    this.cropped.set(
      Object.fromEntries(
        drafts
          .filter(({ key, crop }) =>
            isNewPhotoCrop(
              crop,
              key.startsWith('fb:') && !this.aiPhotos()[key] ? saved?.[key.slice(3)] : null,
            ),
          )
          .map((draft) => [draft.key, draft]),
      ),
    );
  }

  changeLook(look: VintedPhotoSeriesLook): void {
    if (this.listing.canArrange()) this.look.edited.set(look);
  }

  /** KI-Bilder ersetzen ihre Fotos sofort in der Bearbeitung, bei Vinted erst beim Speichern. */
  replaceWithAiPhotos(
    photos: readonly { readonly key: string; readonly file: Blob }[],
    kind: 'background' | 'light',
  ): void {
    if (!this.listing.canArrange()) return;
    const drafts = new Map(this.drafts().map((draft) => [draft.key, draft]));
    const next = { ...this.aiPhotos() };
    const cropped = { ...this.cropped() };
    for (const { key, file } of photos) {
      const current = drafts.get(key);
      if (!current) continue;
      const previous = next[key];
      const beforeBackground =
        previous?.beforeBackground ?? (kind === 'background' ? current : undefined);
      const previousCrop = previous ? previous.previousCrop : cropped[key];
      next[key] = {
        draft: this.aiDraft(key, file, current.fileName),
        ...(previousCrop ? { previousCrop } : {}),
        ...(beforeBackground ? { beforeBackground } : {}),
      };
      delete cropped[key];
      this.clearOwnLook(key);
    }
    this.aiPhotos.set(next);
    this.cropped.set(cropped);
  }

  addAiPhoto(file: Blob): boolean {
    const base = this.listing.base();
    if (!base || !this.listing.canArrange() || this.keys().length >= MAX_PHOTOS) return false;
    const key = newAddedPhotoKey();
    const draft = this.aiDraft(key, file, file instanceof File ? file.name : undefined);
    this.aiPhotos.update((photos) => ({ ...photos, [key]: { draft } }));
    this.setOrder(base, [...this.keys(), key]);
    return true;
  }

  /** Stellt das Foto samt früherem Ausschnitt wieder her. */
  restoreReplaced(key: string): void {
    if (!this.listing.canArrange() || isAddedPhoto(key)) return;
    const { [key]: removed, ...remaining } = this.aiPhotos();
    if (!removed) return;
    this.aiPhotos.set(remaining);
    this.cropped.update(({ [key]: _, ...others }) =>
      removed.previousCrop ? { ...others, [key]: removed.previousCrop } : others,
    );
  }

  /** Stellt nach einem Fehler Reihenfolge, Ausschnitte und Optik wieder her. */
  restoreFailed(failed: VintedPhotoEdit): void {
    this.arranged.set(failed.arranged);
    this.look.edited.set(failed.look ?? null);
    const crops: Record<string, ProductImageDraft> = {};
    for (const draft of this.drafts()) {
      const crop = failed.crops[draft.key];
      if (crop) crops[draft.key] = { ...draft, crop, previewCrop: crop };
    }
    this.cropped.set(crops);
  }

  /** Hält die Änderungen zum Speichern fest. */
  changes(): VintedListingPhotoChanges | null {
    const entry = this.listing.entry();
    const base = this.listing.base();
    return entry && base
      ? {
          entry,
          base,
          desired: this.arranged() ?? base,
          cropped: this.edited(),
          aiKeys: Object.keys(this.aiPhotos()),
          savedLook: this.look.saved(),
          look: this.look.current(),
        }
      : null;
  }

  /** Nach einem Fehler wiederherstellbarer Teil. KI-Bilder liegen zusätzlich in der Mediathek. */
  restorableEdit(): VintedPhotoEdit | undefined {
    const base = this.listing.base();
    if (!base?.[0]?.startsWith('fb:') || !this.changed()) return;
    const arranged = this.arranged()?.filter((key) => !isAddedPhoto(key)) ?? null;
    const crops = Object.fromEntries(
      Object.entries(photoCropValues(this.cropped())).filter(([key]) => !this.aiPhotos()[key]),
    );
    return {
      base,
      arranged: arranged?.length ? arranged : null,
      crops,
      ...(this.look.changed() ? { look: this.look.current() } : {}),
    };
  }

  /** `keptPreview` zeigt die laufende Speicherung weiterhin als Titelbild. */
  reset(keptPreview?: string): void {
    for (const { draft } of Object.values(this.aiPhotos()))
      if (draft.previewUrl !== keptPreview) URL.revokeObjectURL(draft.previewUrl);
    this.arranged.set(null);
    this.cropped.set({});
    this.aiPhotos.set({});
    this.look.edited.set(null);
  }

  private aiDraft(key: string, photo: Blob, fileName?: string): ProductImageDraft {
    const file =
      photo instanceof File ? photo : new File([photo], 'ki-bild.png', { type: photo.type });
    const previewUrl = URL.createObjectURL(file);
    return {
      key,
      media: null,
      file,
      originalFile: file,
      originalPreviewUrl: previewUrl,
      previewUrl,
      ...(fileName ? { fileName } : {}),
    };
  }

  private clearOwnLook(key: string): void {
    const look = this.look.current();
    if (!look.photoAdjustments?.[key]) return;
    this.look.edited.set({
      ...look,
      photoAdjustments: withoutPhotoAdjustment(look.photoAdjustments, key),
    });
  }

  private setOrder(base: readonly string[], next: readonly string[]): void {
    const unchanged =
      next.length === base.length && next.every((key, index) => key === base[index]);
    this.arranged.set(unchanged ? null : next);
  }
}
