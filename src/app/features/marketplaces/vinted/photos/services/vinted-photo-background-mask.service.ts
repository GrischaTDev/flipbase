import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
export interface ForegroundPhotoMask {
  readonly base64: string;
  readonly mimeType: 'image/png';
}

function readBlobAsDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Das Foto konnte nicht gelesen werden.'));
    reader.onerror = () => reject(new Error('Das Foto konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return readBlobAsDataUri(blob).then((dataUri) => {
    const index = dataUri.indexOf(',');
    if (index < 0) throw new Error('Die Fotomaske ist ungültig.');
    return dataUri.slice(index + 1);
  });
}

// Bereits gespeicherte Glättungen bleiben auch ohne die frühere Generierung renderbar.
@Injectable({ providedIn: 'root' })
export class VintedPhotoBackgroundMaskService {
  private readonly supabase = inject(SupabaseService);
  private readonly masksById = new Map<string, ForegroundPhotoMask>();
  private readonly inflightLoads = new Map<string, Promise<ForegroundPhotoMask>>();

  cachedMask(maskId: string): ForegroundPhotoMask | null {
    return this.masksById.get(maskId) ?? null;
  }

  async loadStoredMask(workspaceId: string, maskId: string): Promise<ForegroundPhotoMask> {
    const cached = this.masksById.get(maskId);
    if (cached) return cached;
    const pending = this.inflightLoads.get(maskId);
    if (pending) return pending;

    const load = (async () => {
      const { data, error } = await this.supabase.client.storage
        .from('marketplace-listing-masks')
        .download(`${workspaceId}/${maskId}.png`);
      if (error || !data) {
        throw new Error('Die gespeicherte Vordergrundmaske konnte nicht geladen werden.');
      }
      const base64 = await readBlobAsBase64(data);
      const mask: ForegroundPhotoMask = { base64, mimeType: 'image/png' };
      this.masksById.set(maskId, mask);
      return mask;
    })().finally(() => {
      this.inflightLoads.delete(maskId);
    });
    this.inflightLoads.set(maskId, load);
    return load;
  }
}
