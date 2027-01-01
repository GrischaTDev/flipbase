import { inject } from '@angular/core';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import {
  formatAiListingFolderName,
  mediaSourceBadgeLabel,
  type VintedMediaSource,
} from '../models/vinted-media-library';
import { VintedMediaLibraryService } from './vinted-media-library.service';

/** Ein fertiges KI-Bild, unabhängig davon, ob es später ins Inserat kommt. */
export interface VintedStudioResult {
  readonly file: Blob;
  readonly source: Exclude<VintedMediaSource, 'upload'>;
  /** Gehört zu einem Lauf über mehrere Fotos und damit in einen gemeinsamen Ordner. */
  readonly series: boolean;
}

/** Legt jedes bezahlte KI-Bild sofort in der Mediathek ab, damit keines verloren geht. */
export class VintedPhotoStudioArchive {
  private readonly mediaLibrary = inject(VintedMediaLibraryService);
  private readonly toast = inject(ToastService);
  private folder: { readonly workspaceId: string; readonly id: Promise<string | null> } | null =
    null;
  private warned = false;

  /** Ein anderes Inserat bekommt einen eigenen Ordner. */
  reset(): void {
    this.folder = null;
    this.warned = false;
  }

  async store(
    workspaceId: string,
    listingTitle: string,
    { file, source, series }: VintedStudioResult,
  ): Promise<void> {
    const title = listingTitle.trim();
    if (this.folder?.workspaceId !== workspaceId) this.folder = null;
    if (!this.folder && series)
      this.folder = {
        workspaceId,
        id: this.mediaLibrary
          .createFolderBestEffort(workspaceId, formatAiListingFolderName(title), 'ai_listing')
          .then((folder) => folder?.id ?? null),
      };
    const folderId = (await this.folder?.id) ?? null;
    const label = mediaSourceBadgeLabel(source);
    const { saved, quotaExceeded } = await this.mediaLibrary.saveBestEffort(workspaceId, file, {
      source,
      label: title ? `${label} · ${title}` : label,
      ...(folderId ? { folderId } : {}),
    });
    if (saved || this.warned) return;
    this.warned = true;
    this.toast.error(
      quotaExceeded
        ? 'Deine Mediathek ist voll. Das KI-Bild wurde dort nicht gespeichert.'
        : 'Das KI-Bild konnte nicht in der Mediathek gespeichert werden.',
    );
  }
}
