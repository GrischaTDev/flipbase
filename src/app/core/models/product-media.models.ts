import type { ImageCrop } from './image-crop';
import { CatalogProductMedia } from './flipbase.models';

/** Reihenfolge entspricht der Galerie; das erste Bild ist das Hauptbild. */
export interface ProductImageDraft {
  /** Nur für Vorschauen, die noch das unbeschnittene Bild zeigen. */
  readonly previewCrop?: ImageCrop | null;
  readonly originalFile?: File | null;
  readonly originalPreviewUrl?: string;
  readonly crop?: ImageCrop | null;
  readonly key: string;
  readonly media: CatalogProductMedia | null;
  readonly file: File | null;
  readonly previewUrl: string;
  /** Sichtbarer Bildname; die gespeicherte Datei und ihr Pfad bleiben unverändert. */
  readonly fileName?: string;
  readonly altText?: string;
}

export interface ProductMediaDetails {
  readonly fileName: string;
  readonly altText: string;
}
