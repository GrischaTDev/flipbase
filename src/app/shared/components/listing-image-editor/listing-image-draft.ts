import type { ImageCrop } from '../../../core/models/image-crop';
/** Darstellende Bildauswahl ohne Datenbank- oder Marktplatzbezug. */
export interface ListingImageDraft {
  readonly originalFile?: File | null;
  readonly originalByteSize?: number;
  readonly originalPreviewUrl?: string;
  readonly crop?: ImageCrop | null;
  readonly key: string;
  readonly storagePath: string | null;
  /** Vorlagenfoto, das noch nicht zum neuen Entwurf gehört. null bezeichnet ein Anbieterfoto. */
  readonly sourceStoragePath?: string | null;
  readonly file: File | null;
  readonly fileName: string;
  readonly previewUrl: string;
}
