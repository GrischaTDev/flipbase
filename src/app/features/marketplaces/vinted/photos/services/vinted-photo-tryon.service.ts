import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { MarketplaceSignedUrlCacheService } from '../../../shared/services/marketplace-signed-url-cache.service';
import type {
  VintedPhotoTryonGenerateRequest,
  VintedPhotoTryonTemplate,
  VintedPhotoTryonTemplateSaveInput,
  VintedTryonFraming,
  VintedTryonGarmentSlot,
  VintedTryonSetting,
  VintedTryonStyle,
} from '../models/vinted-photo-tryon';

const TRYON_TEMPLATE_BUCKET = 'marketplace-listing-tryon-templates';
const MAX_TEMPLATE_BYTES = 15 * 1024 * 1024;
const ALLOWED_TEMPLATE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

interface TryonFunctionResponse {
  readonly imageBase64?: string;
  readonly imageMimeType?: string;
  readonly error?: string;
}

function extensionForMime(mimeType: string): 'png' | 'jpg' | 'webp' {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

function decodeBase64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Das Foto konnte nicht gelesen werden.'));
    };
    reader.onerror = () => reject(new Error('Das Foto konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function formatTryonError(code: string | undefined): string {
  switch (code) {
    case 'credit_limit':
      return 'Dein monatliches KI-Kontingent ist ausgeschöpft.';
    case 'provider_timeout':
      return 'Die KI-Erstellung hat zu lange gedauert. Versuche es bitte erneut.';
    case 'provider_rate_limited':
      return 'Die Bild-KI ist kurzzeitig ausgelastet. Warte einen Moment und versuche es erneut.';
    case 'provider_rejected':
      return 'Die Anfrage wurde von der Bild-KI abgelehnt. Prüfe Foto und Hinweise.';
    case 'not_configured':
      return 'Die KI-Tragebildfunktion ist auf dem Server noch nicht eingerichtet.';
    case 'forbidden':
      return 'Du hast keine Berechtigung für dieses Konto.';
    default:
      return 'Das KI-Tragebild konnte gerade nicht erstellt werden. Versuche es bitte erneut.';
  }
}

@Injectable({ providedIn: 'root' })
export class VintedPhotoTryonService {
  private readonly client = inject(SupabaseService).client;
  private readonly signedUrlCache = inject(MarketplaceSignedUrlCacheService);

  async listTemplates(workspaceId: string): Promise<readonly VintedPhotoTryonTemplate[]> {
    const { data, error } = await this.client
      .from('marketplace_photo_tryon_templates')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });
    if (error) throw new Error('Die Tragebild-Vorlagen konnten nicht geladen werden.');
    const rows = data ?? [];
    if (!rows.length) return [];

    const urls = await this.signedUrlCache.signPaths(
      TRYON_TEMPLATE_BUCKET,
      rows.map((row) => row.storage_path),
      { ignoreErrors: true },
    );

    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      garmentSlot: row.garment_slot as VintedTryonGarmentSlot,
      framing: row.framing as VintedTryonFraming,
      style: row.style as VintedTryonStyle,
      setting: row.setting as VintedTryonSetting,
      notes: row.notes,
      storagePath: row.storage_path,
      mimeType: row.mime_type as 'image/png' | 'image/jpeg' | 'image/webp',
      byteSize: row.byte_size,
      previewUrl: urls.get(row.storage_path) ?? null,
      createdAt: row.created_at,
    }));
  }

  async saveTemplate(
    workspaceId: string,
    file: Blob,
    input: VintedPhotoTryonTemplateSaveInput,
  ): Promise<VintedPhotoTryonTemplate> {
    const name = input.name.trim();
    if (!name || name.length > 80) {
      throw new Error('Vergib bitte einen Namen mit 1 bis 80 Zeichen.');
    }
    if (
      !ALLOWED_TEMPLATE_TYPES.includes(file.type as (typeof ALLOWED_TEMPLATE_TYPES)[number]) ||
      file.size < 1 ||
      file.size > MAX_TEMPLATE_BYTES
    ) {
      throw new Error('Wähle ein JPG-, PNG- oder WebP-Bild bis 15 MB als Vorlage.');
    }

    const id = crypto.randomUUID();
    const ext = extensionForMime(file.type);
    const storagePath = `${workspaceId}/${id}.${ext}`;
    const { error: uploadError } = await this.client.storage
      .from(TRYON_TEMPLATE_BUCKET)
      .upload(storagePath, file, { contentType: file.type, upsert: false });
    if (uploadError) {
      throw new Error('Das Vorlagenbild konnte nicht gespeichert werden.');
    }

    const { data, error: insertError } = await this.client
      .from('marketplace_photo_tryon_templates')
      .insert({
        id,
        workspace_id: workspaceId,
        name,
        garment_slot: input.garmentSlot,
        framing: input.framing,
        style: input.style,
        setting: input.setting,
        notes: (input.notes ?? '').trim().slice(0, 300),
        storage_path: storagePath,
        mime_type: file.type,
        byte_size: file.size,
      })
      .select('*')
      .single();

    if (insertError || !data) {
      await this.client.storage.from(TRYON_TEMPLATE_BUCKET).remove([storagePath]);
      throw new Error('Die Tragebild-Vorlage konnte nicht gespeichert werden.');
    }

    const { data: signed } = await this.client.storage
      .from(TRYON_TEMPLATE_BUCKET)
      .createSignedUrl(storagePath, 3600);
    if (signed?.signedUrl)
      this.signedUrlCache.remember(TRYON_TEMPLATE_BUCKET, storagePath, signed.signedUrl);

    return {
      id: data.id,
      workspaceId: data.workspace_id,
      name: data.name,
      garmentSlot: data.garment_slot as VintedTryonGarmentSlot,
      framing: data.framing as VintedTryonFraming,
      style: data.style as VintedTryonStyle,
      setting: data.setting as VintedTryonSetting,
      notes: data.notes,
      storagePath: data.storage_path,
      mimeType: data.mime_type as 'image/png' | 'image/jpeg' | 'image/webp',
      byteSize: data.byte_size,
      previewUrl: signed?.signedUrl ?? null,
      createdAt: data.created_at,
    };
  }

  async deleteTemplate(template: VintedPhotoTryonTemplate): Promise<void> {
    const { error } = await this.client
      .from('marketplace_photo_tryon_templates')
      .delete()
      .eq('id', template.id)
      .eq('workspace_id', template.workspaceId);
    if (error) throw new Error('Die Tragebild-Vorlage konnte nicht gelöscht werden.');
    this.signedUrlCache.invalidate(TRYON_TEMPLATE_BUCKET, [template.storagePath]);
    await this.client.storage
      .from(TRYON_TEMPLATE_BUCKET)
      .remove([template.storagePath])
      .catch(() => undefined);
  }

  async downloadTemplate(storagePath: string): Promise<Blob> {
    const { data, error } = await this.client.storage
      .from(TRYON_TEMPLATE_BUCKET)
      .download(storagePath);
    if (error || !data || !data.size) {
      throw new Error('Das Vorlagenbild konnte nicht geladen werden.');
    }
    return data;
  }

  async generateTryon(request: VintedPhotoTryonGenerateRequest): Promise<Blob> {
    const imageDataUrl = await blobToDataUrl(request.productBlob);
    const templateImageDataUrl = request.templateBlob
      ? await blobToDataUrl(request.templateBlob)
      : undefined;

    const { data, error } = await this.client.functions.invoke<TryonFunctionResponse>(
      'vinted-photo-background-mask',
      {
        body: {
          action: 'generate-tryon',
          workspaceId: request.workspaceId,
          requestId: crypto.randomUUID(),
          imageDataUrl,
          ...(templateImageDataUrl ? { templateImageDataUrl } : {}),
          garmentSlot: request.garmentSlot,
          framing: request.framing,
          style: request.style,
          setting: request.setting,
          mirrorSelfie: request.mirrorSelfie ?? false,
          customPrompt: (request.customPrompt ?? '').trim(),
          size: '1024x1536',
        },
      },
    );

    if (error) {
      let code = data?.error;
      if (!code && typeof error === 'object' && error !== null && 'context' in error) {
        const context = (error as { context?: { json?: () => Promise<{ error?: string }> } })
          .context;
        const parsed = await context?.json?.().catch(() => null);
        code = parsed?.error;
      }
      throw new Error(formatTryonError(code));
    }

    if (!data?.imageBase64) {
      throw new Error(formatTryonError(data?.error));
    }
    return decodeBase64ToBlob(data.imageBase64, data.imageMimeType ?? 'image/png');
  }
}
