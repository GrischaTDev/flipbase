import type { ImageCrop } from '../../../../../core/models/image-crop';
import type { MarketplaceEntry } from '../../../shared/models/marketplace-read.models';
import {
  parseVintedImageCrop,
  parseVintedListingPhotoOptions,
} from './vinted-listing-photo-options';
import type { VintedPhotoSeriesLook } from './vinted-photo-series-look';

export interface VintedPhotoEdit {
  readonly base: readonly string[];
  readonly arranged: readonly string[] | null;
  readonly crops: Readonly<Record<string, ImageCrop>>;
  /** Nur bei geänderter Optik. */
  readonly look?: VintedPhotoSeriesLook;
}

/** Ausschließlich Koordinaten, Reglerwerte und Bildkennungen. Keine Dateien oder signierten Vorschauen. */
export function photoEditKey(userId: string, entry: MarketplaceEntry): string {
  return (
    'flipbase:vinted:photo-edit:' +
    JSON.stringify([userId, entry.workspaceId, entry.connectionId, entry.id, entry.externalId])
  );
}

export function readPhotoEdit(key: string, base: readonly string[]): VintedPhotoEdit | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const value: unknown = JSON.parse(raw);
    if (
      !value ||
      typeof value !== 'object' ||
      !('base' in value) ||
      !('arranged' in value) ||
      !('crops' in value)
    )
      return;
    if (
      !base.length ||
      !base.every((id) => /^fb:[1-9][0-9]{0,18}$/.test(id)) ||
      JSON.stringify(base) !== JSON.stringify(value.base)
    ) {
      sessionStorage.removeItem(key);
      return;
    }
    const arranged = value.arranged;
    if (
      arranged !== null &&
      (!Array.isArray(arranged) ||
        !arranged.length ||
        arranged.some((id) => !base.includes(id)) ||
        new Set(arranged).size !== arranged.length)
    )
      return;
    if (!value.crops || typeof value.crops !== 'object' || Array.isArray(value.crops)) return;
    const crops: Record<string, ImageCrop> = {};
    for (const [id, rawCrop] of Object.entries(value.crops)) {
      const crop = parseVintedImageCrop(rawCrop);
      if (!crop || !(arranged ?? base).includes(id)) return;
      crops[id] = crop;
    }
    if (!('look' in value)) return { base, arranged, crops };
    const look = value.look;
    if (!look || typeof look !== 'object' || 'crops' in look) return;
    const { crops: _, ...parsed } = parseVintedListingPhotoOptions({ ...look, crops: {} }, base);
    return { base, arranged, crops, look: parsed };
  } catch {
    return;
  }
}

export function storePhotoEdit(key: string, photoEdit?: VintedPhotoEdit): void {
  try {
    if (!photoEdit) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(photoEdit));
  } catch {
    // Private Browser können den Sitzungsspeicher sperren.
  }
}
