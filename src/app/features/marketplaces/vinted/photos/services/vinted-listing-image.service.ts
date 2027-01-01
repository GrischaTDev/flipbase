import type {
  VintedListingPhotoBackgroundCalm,
  VintedListingPhotoOptions,
} from '../models/vinted-listing-photo-options';
import type { ImageCrop } from '../../../../../core/models/image-crop';
import type {
  VintedListingPhotoAdjustment,
  VintedListingPhotoLook,
} from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import { isAddedPhoto } from '../models/vinted-added-listing-photo';
import type { VintedPhotoSeriesLook } from '../models/vinted-photo-series-look';
import {
  renderVintedListingPhoto,
  type VintedListingPhotoRenderInput,
} from '../../../../../../../supabase/functions/_shared/vinted-listing-photo-renderer.mjs';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import type { ListingImageDraft } from '../../../../../shared/components/listing-image-editor/listing-image-draft';
import {
  listingIdentifier,
  listingResponse,
  parseVintedListingDraft,
  type VintedListingDraft,
} from '../../listings/models/vinted-listing-draft';
import {
  type StoredImagePreviewSize,
  StoredImagePreviewService,
} from '../../../../../core/services/stored-image-preview.service';
import { VINTED_LISTING_MEDIA_BUCKET } from './vinted-listing-original-photo.service';
import { MarketplaceSignedUrlCacheService } from '../../../shared/services/marketplace-signed-url-cache.service';
import { VintedPhotoBackgroundMaskService } from './vinted-photo-background-mask.service';

const MAX_REPLACEMENT_BYTES = 15 * 1024 * 1024;

/** Fertige Datei für ein bestehendes Inserat. Ein Ausschnitt wird zum Original, die Optik nicht. */
export interface VintedStagedPhoto {
  readonly file: File;
  readonly crop?: ImageCrop;
  readonly look?: VintedPhotoSeriesLook;
  /** Gleichzeitig neu zugeschnittenes Original ohne Optik. */
  readonly original?: { readonly file: File; readonly crop: ImageCrop };
  /** Eigene Farbwerte eines zusätzlichen Fotos; es hat vor dem Hochladen noch keine Bildkennung. */
  readonly ownAdjustment?: VintedListingPhotoAdjustment;
}

export function vintedDraftImageError(file: File): string | null {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    return 'Wähle ein JPG-, PNG- oder WebP-Foto.';
  if (file.size < 1 || file.size > 52428800)
    return 'Das Foto muss zwischen 1 Byte und 50 MB groß sein.';
  return null;
}
@Injectable({ providedIn: 'root' })
export class VintedListingImageService {
  private readonly client = inject(SupabaseService).client;
  private readonly signedUrlCache = inject(MarketplaceSignedUrlCacheService);
  private readonly storedPreviews = inject(StoredImagePreviewService);
  private readonly masks = inject(VintedPhotoBackgroundMaskService);
  private readonly bucket = VINTED_LISTING_MEDIA_BUCKET;
  private readonly backgroundBucket = 'marketplace-listing-backgrounds';

  async readBackgroundReplacement(workspaceId: string, id: string): Promise<Blob> {
    const { data, error } = await this.client.storage
      .from(this.backgroundBucket)
      .download(`${workspaceId}/${id}.png`);
    if (
      error ||
      !data ||
      !data.size ||
      data.size > MAX_REPLACEMENT_BYTES ||
      data.type !== 'image/png'
    )
      throw new Error('Das bearbeitete Foto konnte nicht geladen werden.');
    return data;
  }

  /** Verkleinerte erste Fotos je Entwurf; noch fehlende Fotos bleiben ohne Eintrag. */
  coverPreviews(drafts: readonly VintedListingDraft[]): ReadonlyMap<string, string> {
    return new Map(
      drafts.flatMap(({ id, images }) => {
        const url = images[0] && this.coverPreview(images[0].storagePath, 'card');
        return url ? [[id, url] as const] : [];
      }),
    );
  }
  coverPreview(path: string, size: StoredImagePreviewSize): string | null {
    return this.storedPreviews.url(this.bucket, path, size);
  }
  requestCoverPreviews(paths: readonly string[], size: StoredImagePreviewSize): void {
    this.storedPreviews.request(this.bucket, paths, size);
  }
  /** Lädt die Originaldatei über ihren Storage-Pfad frisch herunter, auch nach Ablauf signierter Vorschau-Links. */
  async downloadOriginal(storagePath: string): Promise<Blob> {
    if (!storagePath || storagePath.includes('..'))
      throw new Error('Das Originalfoto konnte nicht geladen werden. Versuche es erneut.');
    const { data, error } = await this.client.storage.from(this.bucket).download(storagePath);
    if (
      error ||
      !data ||
      data.size < 1 ||
      data.size > 52_428_800 ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(data.type)
    )
      throw new Error('Das Originalfoto konnte nicht geladen werden. Versuche es erneut.');
    return data;
  }
  async renamedFile(draft: VintedListingDraft, imageId: string, name: string): Promise<File> {
    const image = draft.images.find((entry) => entry.id === imageId);
    if (!image || !name.trim() || name.length > 255)
      throw new Error('Das Foto konnte nicht zum Umbenennen zugeordnet werden.');
    const { data, error } = await this.client.storage.from(this.bucket).download(image.storagePath);
    if (error || !data || data.size !== image.byteSize || data.type !== image.mimeType)
      throw new Error('Das Originalfoto konnte nicht geladen werden. Versuche es erneut.');
    return new File([data], name.trim(), { type: image.mimeType });
  }
  async previews(draft: VintedListingDraft): Promise<readonly ListingImageDraft[]> {
    if (!draft.images.length) return [];
    const urls = await this.signedUrlCache.signPaths(
      this.bucket,
      draft.images.map((image) => image.storagePath),
      { errorMessage: 'Die Fotos konnten nicht geladen werden. Versuche es erneut.' },
    );
    if (draft.images.some((image) => !urls.get(image.storagePath)))
      throw new Error('Ein gespeichertes Foto konnte nicht geladen werden. Lade die Fotos erneut.');
    return draft.images.map((image) => ({
      key: image.id,
      crop: draft.photoOptions?.crops[image.id] ?? null,
      storagePath: image.storagePath,
      originalByteSize: image.byteSize,
      file: null,
      fileName: image.fileName,
      previewUrl: urls.get(image.storagePath)!,
    }));
  }
  /** Erst beim erneuten Speichern einen nur als Koordinaten gemerkten Ausschnitt erzeugen. */
  async renderSavedCrop(storagePath: string, crop: ImageCrop): Promise<File> {
    const blob = await this.downloadOriginal(storagePath);
    return this.render(blob, 'ausschnitt.jpg', { crop, resize: 1200 });
  }

  /** Nur die Ausgabe für Vinted; das übergebene Original bleibt unverändert. */
  async renderLook(
    source: Blob,
    look: VintedListingPhotoLook,
    crop: ImageCrop | null,
    workspaceId: string,
    calm?: VintedListingPhotoBackgroundCalm,
  ): Promise<File> {
    const output = { ...look, crop, ...(await this.calmMask(workspaceId, calm)) };
    const file = await this.render(source, 'foto.jpg', output);
    return file.size > MAX_REPLACEMENT_BYTES && look.resize === null
      ? this.render(source, 'foto.jpg', { ...output, resize: 2400 })
      : file;
  }

  /** Eine alte Vordergrundmaske passt nur zum unbeschnittenen Bild. Beide gemeinsam ausgeben. */
  async renderDraftCrop(
    source: File,
    crop: ImageCrop,
    workspaceId: string,
    calm?: VintedListingPhotoBackgroundCalm,
  ): Promise<File> {
    return this.render(source, source.name, {
      crop,
      resize: null,
      ...(await this.calmMask(workspaceId, calm)),
    });
  }

  private async calmMask(workspaceId: string, calm?: VintedListingPhotoBackgroundCalm) {
    if (!calm || calm.strength <= 0) return {};
    const mask = await this.masks.loadStoredMask(workspaceId, calm.maskId);
    return {
      maskBase64: mask.base64,
      maskMimeType: mask.mimeType,
      backgroundCalm: calm.strength,
    };
  }

  private async render(
    blob: Blob,
    name: string,
    output: Omit<VintedListingPhotoRenderInput, 'base64' | 'mimeType'>,
  ): Promise<File> {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]!);
      reader.onerror = () => reject(new Error('Das Original konnte nicht gelesen werden.'));
      reader.readAsDataURL(blob);
    });
    const result = await renderVintedListingPhoto({ ...output, base64, mimeType: blob.type });
    return new File(
      [Uint8Array.from(atob(result), (char) => char.charCodeAt(0))],
      name.replace(/\.[^/.]+$/, '') + '.jpg',
      { type: 'image/jpeg' },
    );
  }

  private async validateImage(file: File): Promise<void> {
    const error = vintedDraftImageError(file);
    if (error) throw new Error(error);
    try {
      const bitmap = await createImageBitmap(file);
      const readable = bitmap.width > 0 && bitmap.height > 0;
      bitmap.close();
      if (!readable) throw new Error('Empty image');
    } catch {
      throw new Error('Das Foto kann nicht gelesen werden. Wähle eine gültige Bilddatei.');
    }
  }

  private async discardImage(id: string, path: string): Promise<void> {
    // Nur den Pfad löschen, den die Datenbank für diese unbenutzte Reservierung freigibt.
    try {
      const discarded = listingResponse(
        await this.client.rpc('marketplace_discard_listing_image', { p_image_id: id }),
      );
      if (discarded === path) await this.client.storage.from(this.bucket).remove([path]);
    } catch {
      /* Ein bestätigtes Foto oder eine unklare Antwort darf keinen Löschversuch auslösen. */
    }
  }

  /** Reserviert fertige Fotos erst beim Speichern. Nach der Übergabe entscheidet der Server. */
  async stageEditImages(
    scope: { workspaceId: string; connectionId: string; entryId: string },
    photos: Readonly<Record<string, VintedStagedPhoto>>,
  ): Promise<Readonly<Record<string, string>>> {
    const staged = new Map<string, string>();
    const replacements: Record<string, string> = {};
    try {
      for (const [key, { file, crop, look, original, ownAdjustment }] of Object.entries(photos)) {
        if (!isAddedPhoto(key)) {
          if (!key.startsWith('fb:'))
            throw new Error('Das Foto konnte nicht sicher zugeordnet werden.');
          listingIdentifier(key.slice(3));
        }
        const originalId =
          original &&
          (await this.stageEditImage(scope, original.file, staged, { p_crop: original.crop }));
        replacements[key] =
          'fb:' +
          (await this.stageEditImage(scope, file, staged, {
            ...(crop ? { p_crop: crop } : {}),
            ...(look
              ? {
                  p_look:
                    originalId && ownAdjustment
                      ? {
                          ...look,
                          photoAdjustments: {
                            ...look.photoAdjustments,
                            [originalId]: ownAdjustment,
                          },
                        }
                      : look,
                }
              : {}),
            ...(originalId ? { p_original_image_id: originalId } : {}),
          }));
      }
      return replacements;
    } catch (error) {
      await Promise.all([...staged].map(([id, path]) => this.discardImage(id, path)));
      throw error;
    }
  }

  /** Fertiges JPEG für ein importiertes Inserat; der Dienst lädt es erst beim Speichern. */
  async uploadEditAsset(workspaceId: string, file: File): Promise<string> {
    await this.validateEditFile(file);
    const id = crypto.randomUUID();
    const { error } = await this.client.storage
      .from(this.backgroundBucket)
      .upload(`${workspaceId}/${id}.jpg`, file, { contentType: file.type, upsert: false });
    if (error) throw new Error('Das fertige Foto konnte nicht hochgeladen werden.');
    return id;
  }

  private async validateEditFile(file: File): Promise<void> {
    if (file.type !== 'image/jpeg' || file.size > MAX_REPLACEMENT_BYTES)
      throw new Error('Das fertige Foto muss als JPEG mit höchstens 15 MB vorliegen.');
    await this.validateImage(file);
  }

  private async stageEditImage(
    scope: { workspaceId: string; connectionId: string; entryId: string },
    file: File,
    staged: Map<string, string>,
    details: {
      readonly p_crop?: ImageCrop;
      readonly p_look?: VintedPhotoSeriesLook;
      readonly p_original_image_id?: string;
    },
  ): Promise<string> {
    await this.validateEditFile(file);
    const reservation = listingResponse(
      await this.client.rpc('marketplace_reserve_listing_edit_image', {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_entry_id: scope.entryId,
        p_file_name: file.name,
        p_mime_type: file.type,
        p_byte_size: file.size,
        ...JSON.parse(JSON.stringify(details)),
      }),
    );
    if (!reservation || typeof reservation !== 'object' || Array.isArray(reservation))
      throw new Error('Die Fotoreservierung ist ungültig.');
    const row = reservation as Record<string, unknown>;
    const id = listingIdentifier(row['id']);
    const path = row['storagePath'];
    if (
      typeof path !== 'string' ||
      !path.startsWith(scope.workspaceId + '/') ||
      !/^[1-9]\d{0,18}\/[a-zA-Z0-9_-]+\.jpg$/.test(path.slice(scope.workspaceId.length + 1)) ||
      staged.has(id)
    )
      throw new Error('Der Upload konnte nicht sicher zugeordnet werden.');
    staged.set(id, path);
    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw new Error('Das fertige Foto konnte nicht hochgeladen werden.');
    return id;
  }

  async upload(
    draft: VintedListingDraft,
    file: File,
    replaceImageId?: string,
    isCrop = false,
  ): Promise<VintedListingDraft> {
    await this.validateImage(file);
    const reservation = listingResponse(
      await this.client.rpc('marketplace_reserve_listing_image', {
        p_draft_id: draft.id,
        p_file_name: file.name,
        p_mime_type: file.type,
        p_byte_size: file.size,
      }),
    );
    if (!reservation || typeof reservation !== 'object' || Array.isArray(reservation))
      throw new Error('Die Bildreservierung ist ungültig.');
    const row = reservation as Record<string, unknown>;
    const id = listingIdentifier(row['id']);
    const path = row['storagePath'];
    if (
      typeof path !== 'string' ||
      !path.startsWith(`${draft.workspaceId}/${draft.id}/`) ||
      path.split('/').length !== 3 ||
      path.includes('..')
    )
      throw new Error('Der Upload konnte nicht sicher zugeordnet werden.');
    try {
      const upload = await this.client.storage
        .from(this.bucket)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (upload.error)
        throw new Error('Das Foto konnte nicht hochgeladen werden. Deine Auswahl bleibt erhalten.');
      return parseVintedListingDraft(
        listingResponse(
          await this.client.rpc('marketplace_commit_listing_image', {
            p_draft_id: draft.id,
            p_expected_revision: draft.revision,
            p_image_id: id,
            ...(replaceImageId ? { p_replace_image_id: listingIdentifier(replaceImageId) } : {}),
            ...(isCrop ? { p_is_crop: true } : {}),
          }),
        ),
        draft.workspaceId,
        draft.id,
      );
    } catch (error) {
      await this.discardImage(id, path);
      throw error;
    }
  }
  async savePhotoOptions(
    draft: VintedListingDraft,
    options: VintedListingPhotoOptions,
  ): Promise<VintedListingDraft> {
    return parseVintedListingDraft(
      listingResponse(
        await this.client.rpc('marketplace_set_listing_photo_options', {
          p_draft_id: draft.id,
          p_expected_revision: draft.revision,
          p_options: JSON.parse(JSON.stringify(options)),
        }),
      ),
      draft.workspaceId,
      draft.id,
    );
  }
  async setOrder(draft: VintedListingDraft, ids: readonly string[]): Promise<VintedListingDraft> {
    return parseVintedListingDraft(
      listingResponse(
        await this.client.rpc('marketplace_set_listing_image_order', {
          p_draft_id: draft.id,
          p_expected_revision: draft.revision,
          p_image_ids: [...ids],
        }),
      ),
      draft.workspaceId,
      draft.id,
    );
  }
}
