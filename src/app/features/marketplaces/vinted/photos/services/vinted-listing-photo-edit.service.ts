import { Injectable, inject } from '@angular/core';
import type { ImageCrop } from '../../../../../core/models/image-crop';
import type { ProductImageDraft } from '../../../../../core/models/product-media.models';
import type { VintedListingPhotoEdit } from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import type { VintedListingPhotoArrangement } from '../../../../../../../supabase/functions/_shared/vinted-listing-edit-form.mjs';
import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import {
  FULL_PHOTO_CROP,
  NEUTRAL_PHOTO_LOOK,
  isNeutralPhotoLook,
  photoLook,
  photosWithChangedLook,
  storedPhotoSeriesLook,
  type VintedPhotoSeriesLook,
} from '../models/vinted-photo-series-look';
import { isAddedPhoto } from '../models/vinted-added-listing-photo';
import { VintedListingImageService, type VintedStagedPhoto } from './vinted-listing-image.service';

/** Beim Speichern festgehaltene Fotoänderungen eines veröffentlichten Inserats. */
export interface VintedListingPhotoChanges {
  readonly entry: MarketplaceEntry;
  readonly base: readonly string[];
  readonly desired: readonly string[];
  readonly cropped: Readonly<Record<string, ProductImageDraft>>;
  /** Fotos aus `cropped`, die als fertige KI-Datei vorliegen, einschließlich zusätzlicher Fotos. */
  readonly aiKeys: readonly string[];
  readonly savedLook: VintedPhotoSeriesLook;
  readonly look: VintedPhotoSeriesLook;
}

/** Ein KI-Hintergrund ist fertig gerendert und behält seine Farben, bis er neu zugeschnitten wird. */
export function photosWithEditedLook({
  entry,
  desired,
  cropped,
  savedLook,
  look,
}: Omit<VintedListingPhotoChanges, 'base' | 'aiKeys'>): readonly string[] {
  return photosWithChangedLook(savedLook, look, desired).filter(
    (key) => cropped[key] || !entry.localPhotoOptions?.backgroundReplacements?.[key.slice(3)],
  );
}

/** Erzeugt die fertigen Dateien für Vinted. Nur ein neuer Ausschnitt wird zum Flipbase-Original. */
@Injectable({ providedIn: 'root' })
export class VintedListingPhotoEditService {
  private readonly images = inject(VintedListingImageService);

  /** Liefert `null`, wenn Auswahl, Ausschnitte und Optik unverändert sind. */
  async prepare(changes: VintedListingPhotoChanges): Promise<VintedListingPhotoArrangement | null> {
    const { base, desired, cropped, entry, aiKeys } = changes;
    const looks = photosWithEditedLook(changes);
    const edited = desired.filter((key) => cropped[key] || looks.includes(key));
    const arrangement = { base, desired };
    if (!edited.length)
      return base.length === desired.length && base.every((key, index) => key === desired[index])
        ? null
        : arrangement;
    if (!base[0]?.startsWith('fb:')) {
      const crops = edited.filter((key) => !aiKeys.includes(key));
      const assets: Record<string, string> = {};
      for (const key of edited.filter((key) => aiKeys.includes(key)))
        assets[key] = await this.images.uploadEditAsset(
          entry.workspaceId,
          await this.images.renderLook(
            this.finishedFile(changes, key),
            photoLook(changes.look, key),
            null,
            entry.workspaceId,
          ),
        );
      return {
        ...arrangement,
        ...(crops.length
          ? {
              crops: Object.fromEntries(crops.map((key) => [key, this.importedEdit(changes, key)])),
            }
          : {}),
        ...(Object.keys(assets).length ? { assets } : {}),
      };
    }
    const files: Record<string, VintedStagedPhoto> = {};
    for (const key of edited) files[key] = await this.localFile(changes, key);
    const staged = await this.images.stageEditImages(
      { workspaceId: entry.workspaceId, connectionId: entry.connectionId, entryId: entry.id },
      files,
    );
    const replacements = Object.entries(staged).filter(([key]) => !isAddedPhoto(key));
    return {
      base,
      // Zusätzliche Fotos stehen ab hier mit der Kennung ihrer hochgeladenen Datei in der Reihe.
      desired: desired.map((key) => (isAddedPhoto(key) ? staged[key]! : key)),
      ...(replacements.length ? { replacements: Object.fromEntries(replacements) } : {}),
    };
  }

  private finishedFile({ cropped }: VintedListingPhotoChanges, key: string): File {
    const file = cropped[key]?.file;
    if (!file) throw new Error('Das fertige KI-Bild fehlt.');
    return file;
  }

  /** Importierte Vinted-Fotos haben kein privates Original; der Dienst bearbeitet sie beim Speichern. */
  private importedEdit(
    { cropped, look }: VintedListingPhotoChanges,
    key: string,
  ): VintedListingPhotoEdit {
    const output = photoLook(look, key);
    const crop = cropped[key]?.crop;
    return {
      ...(crop ? cropValues(crop) : FULL_PHOTO_CROP),
      ...(isNeutralPhotoLook(output) ? {} : { look: output }),
    };
  }

  private async localFile(
    { entry, base, cropped, savedLook, look }: VintedListingPhotoChanges,
    key: string,
  ): Promise<VintedStagedPhoto> {
    const id = key.slice(3);
    const path = entry.localImagePaths?.[id];
    const draft = cropped[key];
    const output = photoLook(look, key);
    const stored = storedPhotoSeriesLook(look, base);
    if (!draft) {
      if (!path) throw new Error('Das Originalfoto fehlt.');
      return {
        file: await this.images.renderLook(
          await this.images.downloadOriginal(path),
          output,
          entry.localImageCrops?.[id] ?? null,
          entry.workspaceId,
          entry.localPhotoOptions?.backgroundCalm?.[id],
        ),
        look: stored,
      };
    }
    const crop = draft.crop && cropValues(draft.crop);
    const source =
      draft.file ?? (path && crop ? await this.images.renderSavedCrop(path, crop) : null);
    // KI-Bilder kommen auch als PNG; das neue Original ist wie jeder Ausschnitt ein JPEG.
    const file =
      source && source.type !== 'image/jpeg'
        ? await this.images.renderLook(source, NEUTRAL_PHOTO_LOOK, null, entry.workspaceId)
        : source;
    if (!file || !crop) throw new Error('Der fertige Bildausschnitt fehlt.');
    if (isNeutralPhotoLook(savedLook) && isNeutralPhotoLook(look)) return { file, crop };
    const ownAdjustment = look.photoAdjustments?.[key];
    return {
      file: await this.images.renderLook(file, output, null, entry.workspaceId),
      look: stored,
      original: { file, crop },
      ...(isAddedPhoto(key) && ownAdjustment ? { ownAdjustment } : {}),
    };
  }
}

function cropValues({ x, y, width, height, rotation }: ImageCrop): ImageCrop {
  return { x, y, width, height, rotation };
}

export function photoCropValues(
  photos: Readonly<Record<string, ProductImageDraft>>,
): Readonly<Record<string, ImageCrop>> {
  return Object.fromEntries(
    Object.entries(photos).flatMap(([key, { crop }]) => (crop ? [[key, cropValues(crop)]] : [])),
  );
}

/** Beim Sortieren mitgelieferte Bestandsausschnitte sind keine neuen Bearbeitungen. */
export function isNewPhotoCrop(
  crop: ImageCrop | null | undefined,
  previous: ImageCrop | null | undefined,
): boolean {
  if (!crop) return false;
  const { x, y, width, height, rotation } = previous ?? FULL_PHOTO_CROP;
  const tolerance = previous ? 1e-6 : 0;
  return (
    crop.rotation !== rotation ||
    Math.abs(crop.x - x) > tolerance ||
    Math.abs(crop.y - y) > tolerance ||
    Math.abs(crop.width - width) > tolerance ||
    Math.abs(crop.height - height) > tolerance
  );
}
