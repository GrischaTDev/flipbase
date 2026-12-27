import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import type { ProductImageDraft } from '../../../../../../core/models/product-media.models';
import { ProductMediaEditorComponent } from '../../../../../../shared/components/product-media-editor/product-media-editor.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { vintedDraftImageError } from '../../../photos/services/vinted-listing-image.service';
import { prepareVintedListingPhoto } from '../../../photos/services/vinted-photo-compression';

/** Verbindet die Artikelgalerie mit den Speicherreferenzen des Inseratentwurfs. */
@Component({
  selector: 'app-vinted-listing-media',
  host: { class: 'relative block' },
  imports: [ProductMediaEditorComponent],
  templateUrl: './vinted-listing-media.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingMediaComponent {
  readonly images = input<readonly ListingImageDraft[]>([]);
  readonly invalidImageKeys = input<ReadonlySet<string>>(new Set());
  readonly previewOverrides = input<Readonly<Record<string, string>>>({});
  readonly disabled = input(false);
  readonly readCropFile = input<((image: ListingImageDraft) => Promise<File>) | null>(null);
  readonly imagesChange = output<readonly ListingImageDraft[]>();
  readonly editingChange = output<boolean>();
  readonly preparing = model(false);
  readonly prepareFile = prepareVintedListingPhoto;
  readonly validateFile = vintedDraftImageError;
  readonly media = computed<readonly ProductImageDraft[]>(() => {
    const overrides = this.previewOverrides();
    return this.images().map((image) => ({
      key: image.key,
      media: null,
      file: image.file,
      originalFile: image.originalFile,
      originalPreviewUrl: image.originalPreviewUrl,
      crop: image.crop,
      previewCrop:
        !overrides[image.key] &&
        (!image.originalPreviewUrl || image.originalPreviewUrl === image.previewUrl)
          ? image.crop
          : null,
      previewUrl: overrides[image.key] || image.previewUrl,
      fileName: image.fileName,
    }));
  });
  readonly cropFileReader = computed(() => {
    const read = this.readCropFile();
    return read
      ? (image: ProductImageDraft) => {
          const listingImage = this.images().find(({ key }) => key === image.key);
          if (!listingImage) throw new Error('Das Foto wurde aus der Galerie entfernt.');
          return read(listingImage);
        }
      : null;
  });
  change(images: readonly ProductImageDraft[]): void {
    this.imagesChange.emit(
      images.map((image) => {
        const previous = this.images().find((entry) => entry.key === image.key);
        const fileName = image.fileName ?? image.file?.name ?? previous?.fileName ?? 'Foto.jpg';
        const file =
          image.file && image.file.name !== fileName
            ? new File([image.file], fileName, {
                type: image.file.type,
                lastModified: image.file.lastModified,
              })
            : image.file;
        const keepOriginalPreview =
          previous &&
          this.previewOverrides()[image.key] === image.previewUrl &&
          image.file === previous.file;
        return {
          key: image.key,
          sourceStoragePath: previous?.sourceStoragePath,
          originalFile: image.originalFile,
          ...(!file && previous?.originalByteSize !== undefined
            ? { originalByteSize: previous.originalByteSize }
            : {}),
          originalPreviewUrl: image.originalPreviewUrl,
          crop: image.crop,
          file,
          fileName,
          previewUrl: keepOriginalPreview ? previous.previewUrl : image.previewUrl,
          storagePath: file && !image.crop ? null : (previous?.storagePath ?? null),
        };
      }),
    );
  }
}
