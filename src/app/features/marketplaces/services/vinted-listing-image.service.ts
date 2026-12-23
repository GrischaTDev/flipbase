import type {
  VintedListingPhotoBackgroundCalm,
  VintedListingPhotoOptions,
} from '../models/vinted-listing-photo-options';
import type { ImageCrop } from '../../../core/models/image-crop';
import { renderVintedListingPhoto } from '../../../../../supabase/functions/_shared/vinted-listing-photo-renderer.mjs';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import type { ListingImageDraft } from '../../../shared/components/listing-image-editor/listing-image-draft';
import {
  listingIdentifier,
  listingResponse,
  parseVintedListingDraft,
  type VintedListingDraft,
} from '../models/vinted-listing-draft';
import { MarketplaceSignedUrlCacheService } from './marketplace-signed-url-cache.service';
import { VintedPhotoBackgroundMaskService } from './vinted-photo-background-mask.service';

const MAX_REPLACEMENT_BYTES = 15 * 1024 * 1024;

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
  private readonly masks = inject(VintedPhotoBackgroundMaskService);
  private readonly bucket = 'marketplace-listing-media';
  private readonly backgroundBucket = 'marketplace-listing-backgrounds';

  async uploadBackgroundReplacement(workspaceId: string, photo: Blob): Promise<string> {
    if (photo.type !== 'image/png' || photo.size < 1 || photo.size > MAX_REPLACEMENT_BYTES)
      throw new Error('Das bearbeitete Foto konnte nicht gespeichert werden.');
    const id = crypto.randomUUID();
    const { error } = await this.client.storage
      .from(this.backgroundBucket)
      .upload(`${workspaceId}/${id}.png`, photo, { contentType: photo.type, upsert: false });
    if (error) throw new Error('Das bearbeitete Foto konnte nicht gespeichert werden.');
    return id;
  }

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

  cachedThumbnails(drafts: readonly VintedListingDraft[]): ReadonlyMap<string, string> {
    const urls = new Map<string, string>();
    for (const draft of drafts) {
      const cover = draft.images[0];
      const url = cover && this.signedUrlCache.cachedUrl(this.bucket, cover.storagePath);
      if (url) urls.set(draft.id, url);
    }
    return urls;
  }
  async thumbnailUrls(drafts: readonly VintedListingDraft[]): Promise<ReadonlyMap<string, string>> {
    const covers = drafts.flatMap((draft) =>
      draft.images[0] ? [{ id: draft.id, path: draft.images[0].storagePath }] : [],
    );
    if (!covers.length) return new Map();
    const urls = await this.signedUrlCache.signPaths(
      this.bucket,
      covers.map((cover) => cover.path),
      { errorMessage: 'Die Vorschaubilder konnten nicht geladen werden.' },
    );
    return new Map(
      covers.flatMap((cover) => {
        const url = urls.get(cover.path);
        return url ? [[cover.id, url] as const] : [];
      }),
    );
  }
  /** Signiert erste Entwurfsfotos für Vorschaubilder; fehlende Fotos bleiben ohne Eintrag. */
  async coverUrls(paths: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.signedUrlCache.signPaths(this.bucket, paths, { ignoreErrors: true });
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
    return this.renderCrop(blob, 'ausschnitt.jpg', crop, 1200);
  }

  /** Eine alte Vordergrundmaske passt nur zum unbeschnittenen Bild. Beide gemeinsam ausgeben. */
  async renderDraftCrop(
    source: File,
    crop: ImageCrop,
    workspaceId: string,
    calm?: VintedListingPhotoBackgroundCalm,
  ): Promise<File> {
    const mask =
      calm && calm.strength > 0
        ? await this.masks.loadStoredMask(workspaceId, calm.maskId)
        : undefined;
    return this.renderCrop(
      source,
      source.name,
      crop,
      null,
      mask && {
        maskBase64: mask.base64,
        maskMimeType: mask.mimeType,
        backgroundCalm: calm!.strength,
      },
    );
  }

  private async renderCrop(
    blob: Blob,
    name: string,
    crop: ImageCrop,
    resize: number | null,
    mask?: { maskBase64: string; maskMimeType: string; backgroundCalm: number },
  ): Promise<File> {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]!);
      reader.onerror = () => reject(new Error('Das Original konnte nicht gelesen werden.'));
      reader.readAsDataURL(blob);
    });
    const result = await renderVintedListingPhoto({
      base64,
      mimeType: blob.type,
      crop,
      resize,
      ...mask,
    });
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

  /** Reserviert fertige Ausschnitte erst beim Speichern. Nach der Übergabe entscheidet der Server. */
  async stageEditImages(
    scope: { workspaceId: string; connectionId: string; entryId: string },
    files: Readonly<Record<string, File>>,
    crops: Readonly<Record<string, ImageCrop>> = {},
  ): Promise<Readonly<Record<string, string>>> {
    const staged = new Map<string, string>();
    const replacements: Record<string, string> = {};
    try {
      for (const [key, file] of Object.entries(files)) {
        if (
          !key.startsWith('fb:') ||
          file.type !== 'image/jpeg' ||
          file.size > MAX_REPLACEMENT_BYTES
        )
          throw new Error('Der Ausschnitt muss als JPEG mit höchstens 15 MB vorliegen.');
        listingIdentifier(key.slice(3));
        await this.validateImage(file);
        const reservation = listingResponse(
          await this.client.rpc('marketplace_reserve_listing_edit_image', {
            p_workspace_id: scope.workspaceId,
            p_connection_id: scope.connectionId,
            p_entry_id: scope.entryId,
            ...(crops[key] ? { p_crop: { ...crops[key] } } : {}),
            p_file_name: file.name,
            p_mime_type: file.type,
            p_byte_size: file.size,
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
        if (error) throw new Error('Der Bildausschnitt konnte nicht hochgeladen werden.');
        replacements[key] = 'fb:' + id;
      }
      return replacements;
    } catch (error) {
      await Promise.all([...staged].map(([id, path]) => this.discardImage(id, path)));
      throw error;
    }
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
