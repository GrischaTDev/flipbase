import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { ProductImageDraft } from '../../../../../../core/models/product-media.models';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import type { RelistBackgroundReplacement } from '../../models/relist-photo-background-style';
import {
  emptyVintedListingPhotoAdjustment,
  emptyVintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import type { VintedListingPhotoScope } from '../../services/vinted-listing-photo-source.service';
import { formatAiListingFolderName } from '../../models/vinted-media-library';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import {
  RelistPhotoBackgroundEditorComponent,
  type RelistBackgroundSource,
} from '../relist-photo-background-editor/relist-photo-background-editor.component';
import { VintedPhotoStudioComponent } from './vinted-photo-studio.component';

@Component({
  selector: 'app-vinted-existing-listing-photo-studio',
  imports: [RelistPhotoBackgroundEditorComponent, VintedPhotoStudioComponent],
  templateUrl: './vinted-existing-listing-photo-studio.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedExistingListingPhotoStudioComponent {
  readonly scope = input.required<VintedListingPhotoScope>();
  readonly photos = input.required<readonly ProductImageDraft[]>();
  readonly readOriginal = input.required<(image: ProductImageDraft) => Promise<Blob>>();
  readonly listingTitle = input('');
  readonly closed = output<void>();

  private readonly mediaLibrary = inject(VintedMediaLibraryService);
  private readonly destroy = inject(DestroyRef);
  private readonly saved = new WeakSet<Blob>();
  private aiListingFolderScope: VintedListingPhotoScope | null = null;
  private aiListingFolderId: string | null = null;
  protected readonly photoOptions = computed(() => ({
    ...emptyVintedListingPhotoOptions(),
    crops: Object.fromEntries(
      this.photos().flatMap(({ key, previewCrop }) => (previewCrop ? [[key, previewCrop]] : [])),
    ),
  }));
  protected readonly adjustment = emptyVintedListingPhotoAdjustment();
  protected readonly selectedIndex = signal(0);
  protected readonly images = computed<readonly ListingImageDraft[]>(() =>
    this.photos().map(({ key, previewUrl, fileName, file }, index) => ({
      key,
      previewUrl,
      originalPreviewUrl: key.startsWith('fb:') ? previewUrl : key,
      fileName: fileName ?? `Foto ${index + 1}`,
      storagePath: null,
      file: key.startsWith('fb:') ? file : null,
    })),
  );
  protected readonly selectedPhoto = computed<ListingImageDraft | null>(
    () => this.images()[this.selectedIndex()] ?? null,
  );
  protected readonly photoKeys = computed(() => this.images().map(({ key }) => key));
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);
  protected readonly status = signal('');

  protected readonly prepareBackground = async (
    targetKeys: readonly string[] | null,
  ): Promise<RelistBackgroundSource | null> => {
    const scope = this.scope();
    const images = this.photos();
    const targets = targetKeys ? images.filter(({ key }) => targetKeys.includes(key)) : images;
    const selected = images[this.selectedIndex()];
    const photo = selected && targets.includes(selected) ? selected : targets[0];
    if (!photo) return null;
    const read = async (image: ProductImageDraft) => {
      if (this.destroy.destroyed || this.scope() !== scope)
        throw new Error('Das Foto kann diesem Konto nicht zugeordnet werden.');
      return image.key.startsWith('fb:') && image.file ? image.file : this.readOriginal()(image);
    };
    const source = await read(photo);
    if (this.destroy.destroyed || this.scope() !== scope) return null;
    return {
      source,
      workspaceId: scope.workspaceId,
      seriesPhotos: targets.map((target) => {
        const index = images.indexOf(target);
        return {
          key: target.key,
          label: index === 0 ? 'Titelbild' : `Foto ${index + 1}`,
          loadOriginal: () => (target === photo ? Promise.resolve(source) : read(target)),
        };
      }),
    } satisfies RelistBackgroundSource;
  };

  protected selectPhoto(index: number): void {
    this.selectedIndex.set(index);
    this.clearFeedback();
  }

  protected clearFeedback(): void {
    this.saveError.set(null);
    this.status.set('');
  }

  protected async saveBackgrounds(results: readonly RelistBackgroundReplacement[]): Promise<void> {
    if (!results.length || this.saving()) return;
    const scope = this.scope();
    const title = this.listingTitle().trim();
    const isCurrent = () => !this.destroy.destroyed && this.scope() === scope;
    this.clearFeedback();
    this.saving.set(true);
    try {
      if (this.aiListingFolderScope !== scope) {
        this.aiListingFolderScope = scope;
        this.aiListingFolderId = null;
      }
      if (!this.aiListingFolderId && results.length > 1) {
        const folder = await this.mediaLibrary.createFolderBestEffort?.(
          scope.workspaceId,
          formatAiListingFolderName(title),
          'ai_listing',
        );
        if (!isCurrent()) return;
        this.aiListingFolderId = folder?.id ?? null;
      }
      const folderId = this.aiListingFolderId;
      for (const { file } of results) {
        if (!isCurrent()) return;
        if (this.saved.has(file)) continue;
        await this.mediaLibrary.save(scope.workspaceId, file, {
          source: 'ai_background',
          label: title ? `KI-Hintergrund · ${title}` : 'KI-Hintergrund',
          ...(folderId ? { folderId } : {}),
        });
        this.saved.add(file);
      }
      if (isCurrent())
        this.status.set(
          results.length === 1
            ? 'Bild in der Mediathek gespeichert.'
            : `${results.length} Bilder in der Mediathek gespeichert.`,
        );
    } catch (error) {
      if (isCurrent())
        this.saveError.set(
          error instanceof Error ? error.message : 'Das Bild konnte nicht gespeichert werden.',
        );
    } finally {
      if (isCurrent()) this.saving.set(false);
    }
  }
}
