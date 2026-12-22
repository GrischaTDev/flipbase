import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { MarketplaceSignedUrlCacheService } from './marketplace-signed-url-cache.service';
import { VintedWorkspaceCacheService } from './vinted-workspace-cache.service';
import { MarketplaceApiError } from './marketplace-api.service';
import {
  EMPTY_VINTED_MEDIA_USAGE,
  VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
  VINTED_MEDIA_LIBRARY_MAX_FILE_BYTES,
  normalizeMediaFolderName,
  type VintedMediaAsset,
  type VintedMediaFolder,
  type VintedMediaFolderKind,
  type VintedMediaSource,
  type VintedMediaUsage,
} from '../models/vinted-media-library';

const BUCKET = 'vinted-media-library';
const MAX_MEDIA_EDGE = 1600;
const WEBP_QUALITY = 0.88;
const JPEG_QUALITY = 0.9;
const SIGNED_URL_TTL_SECONDS = 3600;
const ALLOWED_MIME_TYPES = new Set(['image/webp', 'image/jpeg', 'image/png']);

interface CompressedMediaPhoto {
  readonly blob: Blob;
  readonly mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  readonly extension: 'webp' | 'jpg' | 'png';
  readonly width: number | null;
  readonly height: number | null;
}

export interface VintedMediaLibrarySnapshot {
  readonly folders: readonly VintedMediaFolder[];
  readonly items: readonly VintedMediaAsset[];
  readonly usage: VintedMediaUsage;
}

export interface VintedMediaSaveOutcome {
  readonly saved: boolean;
  readonly asset?: VintedMediaAsset;
  readonly quotaExceeded?: boolean;
}

function extensionForMime(
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png',
): 'webp' | 'jpg' | 'png' {
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/jpeg') return 'jpg';
  return 'png';
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

export async function compressForVintedMediaLibrary(input: Blob): Promise<CompressedMediaPhoto> {
  const inputMime = ALLOWED_MIME_TYPES.has(input.type)
    ? (input.type as 'image/webp' | 'image/jpeg' | 'image/png')
    : 'image/jpeg';

  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return {
      blob: input,
      mimeType: inputMime,
      extension: extensionForMime(inputMime),
      width: null,
      height: null,
    };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(input, { imageOrientation: 'from-image' });
    const longestEdge = Math.max(bitmap.width, bitmap.height);
    const scale = longestEdge > MAX_MEDIA_EDGE ? MAX_MEDIA_EDGE / longestEdge : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      return {
        blob: input,
        mimeType: inputMime,
        extension: extensionForMime(inputMime),
        width: bitmap.width,
        height: bitmap.height,
      };
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);

    const webp = await canvasToBlob(canvas, 'image/webp', WEBP_QUALITY);
    if (webp && webp.type === 'image/webp' && webp.size > 0) {
      if (scale === 1 && inputMime === 'image/webp' && input.size <= webp.size) {
        return { blob: input, mimeType: 'image/webp', extension: 'webp', width, height };
      }
      return { blob: webp, mimeType: 'image/webp', extension: 'webp', width, height };
    }

    const jpeg = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
    if (jpeg && jpeg.type === 'image/jpeg' && jpeg.size > 0) {
      if (scale === 1 && inputMime === 'image/jpeg' && input.size <= jpeg.size) {
        return { blob: input, mimeType: 'image/jpeg', extension: 'jpg', width, height };
      }
      return { blob: jpeg, mimeType: 'image/jpeg', extension: 'jpg', width, height };
    }

    return {
      blob: input,
      mimeType: inputMime,
      extension: extensionForMime(inputMime),
      width: bitmap.width,
      height: bitmap.height,
    };
  } catch {
    return {
      blob: input,
      mimeType: inputMime,
      extension: extensionForMime(inputMime),
      width: null,
      height: null,
    };
  } finally {
    bitmap?.close();
  }
}

function normalizeLabel(label: string, fallback: string): string {
  const cleaned = label.replace(/\s+/g, ' ').trim();
  return (cleaned || fallback).slice(0, 120);
}

function parseUsage(raw: unknown): VintedMediaUsage {
  if (!raw || typeof raw !== 'object') return EMPTY_VINTED_MEDIA_USAGE;
  const record = raw as Record<string, unknown>;
  return {
    usedBytes: Number(record['usedBytes']) || 0,
    limitBytes: Number(record['limitBytes']) || VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
    totalCount: Number(record['totalCount']) || 0,
    aiCount: Number(record['aiCount']) || 0,
    uploadCount: Number(record['uploadCount']) || 0,
  };
}

function mapFolderRow(row: {
  readonly id: string;
  readonly workspace_id: string;
  readonly kind: string;
  readonly name: string;
  readonly created_at: string;
  readonly updated_at: string;
}): VintedMediaFolder {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    kind: row.kind === 'ai_listing' ? 'ai_listing' : 'custom',
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isQuotaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === '53100' ||
    Boolean(error.message && /500\s*MB|Speicherlimit/i.test(error.message))
  );
}

@Injectable({ providedIn: 'root' })
export class VintedMediaLibraryService {
  private readonly client = inject(SupabaseService).client;
  private readonly signedUrlCache = inject(MarketplaceSignedUrlCacheService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);

  stageForNewListing(assets: readonly VintedMediaAsset[]): void {
    this.workspaceCache.stagedMedia = assets;
  }

  consumeStagedForNewListing(): readonly VintedMediaAsset[] {
    const assets = this.workspaceCache.stagedMedia;
    this.workspaceCache.stagedMedia = [];
    return assets;
  }

  load(workspaceId: string): Promise<VintedMediaLibrarySnapshot> {
    return this.workspaceCache.readOnce(['media', workspaceId], () =>
      this.loadMetadata(workspaceId),
    );
  }

  cachedItems(items: readonly VintedMediaAsset[]): readonly VintedMediaAsset[] {
    return items.map((item) => ({
      ...item,
      previewUrl: this.signedUrlCache.cachedUrl(BUCKET, item.storagePath) ?? '',
    }));
  }

  previewUrls(paths: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.signedUrlCache.signPaths(BUCKET, paths, { ignoreErrors: true });
  }

  private async loadMetadata(workspaceId: string): Promise<VintedMediaLibrarySnapshot> {
    const [rowsResult, foldersResult, usageResult] = await Promise.all([
      this.client
        .from('vinted_media_library')
        .select(
          'id,workspace_id,folder_id,source,label,storage_path,mime_type,byte_size,width,height,created_at',
        )
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(500),
      this.client
        .from('vinted_media_folders')
        .select('id,workspace_id,kind,name,created_at,updated_at')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false }),
      this.client.rpc('vinted_media_library_usage', { p_workspace_id: workspaceId }),
    ]);

    if (
      [rowsResult.error, foldersResult.error, usageResult.error].some(
        (error) => error?.code === '42501' || error?.code === 'PGRST301',
      )
    )
      throw new MarketplaceApiError('forbidden');
    if (rowsResult.error || foldersResult.error) {
      throw new Error('Die Vinted-Mediathek konnte nicht geladen werden.');
    }

    const rows = rowsResult.data ?? [];
    if (
      rows.some(
        (row) =>
          row.workspace_id !== workspaceId || !row.storage_path.startsWith(workspaceId + '/'),
      ) ||
      foldersResult.data?.some((row) => row.workspace_id !== workspaceId)
    )
      throw new Error('Die Bilder konnten nicht zugeordnet werden.');

    const folders: VintedMediaFolder[] = (foldersResult.data ?? []).map(mapFolderRow);

    const items: VintedMediaAsset[] = rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      folderId: row.folder_id ?? null,
      source: row.source as VintedMediaSource,
      label: row.label,
      storagePath: row.storage_path,
      mimeType: row.mime_type as 'image/webp' | 'image/jpeg' | 'image/png',
      byteSize: row.byte_size,
      width: row.width,
      height: row.height,
      createdAt: row.created_at,
      previewUrl: this.signedUrlCache.cachedUrl(BUCKET, row.storage_path) ?? '',
    }));

    const usage = usageResult.error
      ? {
          usedBytes: items.reduce((sum, item) => sum + item.byteSize, 0),
          limitBytes: VINTED_MEDIA_LIBRARY_LIMIT_BYTES,
          totalCount: items.length,
          aiCount: items.filter((item) => item.source !== 'upload').length,
          uploadCount: items.filter((item) => item.source === 'upload').length,
        }
      : parseUsage(usageResult.data);

    return { folders, items, usage };
  }

  async createFolder(
    workspaceId: string,
    name: string,
    kind: VintedMediaFolderKind = 'custom',
  ): Promise<VintedMediaFolder> {
    const normalized = normalizeMediaFolderName(name);
    if (!normalized) {
      throw new Error('Bitte gib einen Ordnernamen ein.');
    }
    const { data, error } = await this.client
      .from('vinted_media_folders')
      .insert({
        workspace_id: workspaceId,
        kind,
        name: normalized,
      })
      .select('id,workspace_id,kind,name,created_at,updated_at')
      .single();
    if (error || !data) {
      throw new Error('Der Ordner konnte nicht angelegt werden.');
    }
    return mapFolderRow(data);
  }

  /** Legt automatische KI-Inseratsordner an, ohne die laufende Bildspeicherung zu blockieren. */
  async createFolderBestEffort(
    workspaceId: string,
    name: string,
    kind: VintedMediaFolderKind = 'ai_listing',
  ): Promise<VintedMediaFolder | null> {
    try {
      return await this.createFolder(workspaceId, name, kind);
    } catch {
      return null;
    }
  }

  async renameFolder(
    workspaceId: string,
    folderId: string,
    name: string,
  ): Promise<VintedMediaFolder> {
    const normalized = normalizeMediaFolderName(name);
    if (!normalized) {
      throw new Error('Bitte gib einen Ordnernamen ein.');
    }
    const { data, error } = await this.client
      .from('vinted_media_folders')
      .update({
        name: normalized,
        updated_at: new Date().toISOString(),
      })
      .eq('workspace_id', workspaceId)
      .eq('id', folderId)
      .select('id,workspace_id,kind,name,created_at,updated_at')
      .single();
    if (error || !data) {
      throw new Error('Der Ordner konnte nicht umbenannt werden.');
    }
    return mapFolderRow(data);
  }

  async deleteFolder(workspaceId: string, folderId: string): Promise<void> {
    const { error } = await this.client
      .from('vinted_media_folders')
      .delete()
      .eq('workspace_id', workspaceId)
      .eq('id', folderId);
    if (error) {
      throw new Error('Der Ordner konnte nicht entfernt werden.');
    }
  }

  async moveManyToFolder(
    workspaceId: string,
    assetIds: readonly string[],
    folderId: string | null,
  ): Promise<void> {
    if (!assetIds.length) return;
    const { error } = await this.client
      .from('vinted_media_library')
      .update({ folder_id: folderId })
      .eq('workspace_id', workspaceId)
      .in('id', [...assetIds]);
    if (error) {
      throw new Error('Die ausgewählten Bilder konnten nicht verschoben werden.');
    }
  }

  async save(
    workspaceId: string,
    photo: Blob,
    options: {
      readonly source: VintedMediaSource;
      readonly label?: string;
      readonly folderId?: string | null;
    },
  ): Promise<VintedMediaAsset> {
    if (!photo.size) throw new Error('Das Bild ist leer.');
    const prepared = await compressForVintedMediaLibrary(photo);
    if (prepared.blob.size < 1 || prepared.blob.size > VINTED_MEDIA_LIBRARY_MAX_FILE_BYTES) {
      throw new Error('Das Bild überschreitet die maximale Dateigröße von 15 MB.');
    }

    const id = crypto.randomUUID();
    const storagePath = `${workspaceId}/${id}.${prepared.extension}`;
    const label = normalizeLabel(
      options.label ?? (photo instanceof File ? photo.name : ''),
      options.source === 'ai_background'
        ? 'KI-Hintergrund'
        : options.source === 'ai_tryon'
          ? 'KI-Tragebild'
          : 'Foto',
    );

    const upload = await this.client.storage.from(BUCKET).upload(storagePath, prepared.blob, {
      contentType: prepared.mimeType,
      upsert: false,
    });
    if (upload.error) {
      throw new Error('Das Bild konnte nicht in der Mediathek gespeichert werden.');
    }

    const inserted = await this.client
      .from('vinted_media_library')
      .insert({
        id,
        workspace_id: workspaceId,
        folder_id: options.folderId ?? null,
        source: options.source,
        label,
        storage_path: storagePath,
        mime_type: prepared.mimeType,
        byte_size: prepared.blob.size,
        width: prepared.width,
        height: prepared.height,
      })
      .select(
        'id,workspace_id,folder_id,source,label,storage_path,mime_type,byte_size,width,height,created_at',
      )
      .single();

    if (inserted.error || !inserted.data) {
      await this.client.storage
        .from(BUCKET)
        .remove([storagePath])
        .catch(() => undefined);
      if (isQuotaError(inserted.error)) {
        throw new Error(
          'Das Speicherlimit deiner Vinted-Mediathek (500 MB) ist erreicht. Lösche nicht mehr benötigte Bilder, um Platz freizugeben.',
        );
      }
      throw new Error('Das Bild konnte nicht in der Mediathek gespeichert werden.');
    }

    const { data: signed } = await this.client.storage
      .from(BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
    if (signed?.signedUrl) this.signedUrlCache.remember(BUCKET, storagePath, signed.signedUrl);

    return {
      id: inserted.data.id,
      workspaceId: inserted.data.workspace_id,
      folderId: inserted.data.folder_id ?? null,
      source: inserted.data.source as VintedMediaSource,
      label: inserted.data.label,
      storagePath: inserted.data.storage_path,
      mimeType: inserted.data.mime_type as 'image/webp' | 'image/jpeg' | 'image/png',
      byteSize: inserted.data.byte_size,
      width: inserted.data.width,
      height: inserted.data.height,
      createdAt: inserted.data.created_at,
      previewUrl: signed?.signedUrl ?? '',
    };
  }

  /** Sichert frisch erzeugte KI-Bilder ohne die laufende Bearbeitung zu blockieren. */
  async saveBestEffort(
    workspaceId: string,
    photo: Blob,
    options: {
      readonly source: VintedMediaSource;
      readonly label?: string;
      readonly folderId?: string | null;
    },
  ): Promise<VintedMediaSaveOutcome> {
    try {
      const asset = await this.save(workspaceId, photo, options);
      return { saved: true, asset };
    } catch (error) {
      const quotaExceeded = error instanceof Error && /500\s*MB|Speicherlimit/i.test(error.message);
      return { saved: false, quotaExceeded };
    }
  }

  async downloadAsFile(asset: VintedMediaAsset): Promise<File> {
    const { data, error } = await this.client.storage.from(BUCKET).download(asset.storagePath);
    if (error || !data || !data.size) {
      throw new Error('Das Bild konnte nicht aus der Mediathek geladen werden.');
    }
    const ext = extensionForMime(asset.mimeType);
    const baseName = asset.label
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9äöüÄÖÜß_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    const fileName =
      asset.source === 'ai_tryon'
        ? `tragebild-${asset.id}.${ext}`
        : `${baseName || 'vinted-mediathek'}.${ext}`;
    return new File([data], fileName, { type: asset.mimeType });
  }

  async removeMany(workspaceId: string, assets: readonly VintedMediaAsset[]): Promise<void> {
    if (!assets.length) return;
    const ids = assets.map((asset) => asset.id);
    const paths = assets.map((asset) => asset.storagePath);
    const { error } = await this.client
      .from('vinted_media_library')
      .delete()
      .eq('workspace_id', workspaceId)
      .in('id', ids);
    if (error) {
      throw new Error('Die ausgewählten Bilder konnten nicht gelöscht werden.');
    }
    this.signedUrlCache.invalidate(BUCKET, paths);
    await this.client.storage
      .from(BUCKET)
      .remove(paths)
      .catch(() => undefined);
  }
}
