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
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import type { RelistBackgroundReplacement } from '../../models/relist-photo-background-style';
import {
  emptyVintedListingPhotoAdjustment,
  isPhotoAdjustmentOverride,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import {
  PhotoSliderWheel,
  adjustPhotoSeries,
  photoSliderValue,
  withoutPhotoAdjustment,
  type VintedPhotoSliderKey,
} from '../../models/vinted-photo-adjustment-sliders';
import {
  NEUTRAL_PHOTO_LOOK,
  isNeutralPhotoLook,
  type VintedPhotoSeriesLook,
} from '../../models/vinted-photo-series-look';
import type { VintedListingPhotoScope } from '../../services/vinted-listing-photo-source.service';
import {
  VintedPhotoStudioArchive,
  type VintedStudioResult,
} from '../../services/vinted-photo-studio-archive';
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
  /** Fotos, die in dieser Bearbeitung durch ein KI-Bild ersetzt sind. */
  readonly replacedKeys = input<readonly string[]>([]);
  /** Aktueller Stand des Fotos einschließlich noch ungespeicherter Änderungen. */
  readonly readCurrent = input.required<(image: { readonly key: string }) => Promise<Blob>>();
  /** Foto ohne einen in dieser Bearbeitung erzeugten Hintergrund. */
  readonly readBeforeBackground =
    input.required<(image: { readonly key: string }) => Promise<Blob>>();
  readonly listingTitle = input('');
  readonly look = input.required<VintedPhotoSeriesLook>();
  /** Bestehende KI-Hintergründe je Bildschlüssel; ihre fertigen Farben bleiben unverändert. */
  readonly backgroundReplacements = input<Readonly<Record<string, string>>>({});
  readonly lookChange = output<VintedPhotoSeriesLook>();
  readonly backgroundsAccepted = output<readonly RelistBackgroundReplacement[]>();
  readonly lightAccepted = output<readonly RelistBackgroundReplacement[]>();
  readonly replacementRemoved = output<string>();
  readonly photoAdded = output<File>();
  readonly closed = output<void>();

  private readonly archive = new VintedPhotoStudioArchive();
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  protected readonly photoOptions = computed<VintedListingPhotoOptions>(() => ({
    ...this.look(),
    crops: Object.fromEntries(
      this.photos().flatMap(({ key, file, crop, previewCrop }) => {
        // Eine fertige Datei enthält ihren Ausschnitt bereits.
        if (file) return [];
        const pending = key.startsWith('fb:') ? previewCrop : (crop ?? previewCrop);
        return pending ? [[key, pending]] : [];
      }),
    ),
    backgroundReplacements: this.backgroundReplacements(),
  }));
  protected readonly editTarget = signal<'all' | 'current'>('all');
  private readonly sliderWheel = new PhotoSliderWheel();
  private readonly series = computed(() => ({
    adjustments: this.look().adjustments ?? emptyVintedListingPhotoAdjustment(),
    photoAdjustments: this.look().photoAdjustments ?? {},
  }));
  protected readonly adjustment = computed(() => {
    const { adjustments, photoAdjustments } = this.series();
    const photo = this.targetPhoto();
    return (photo && photoAdjustments[photo]) || adjustments;
  });
  protected readonly canAdjustSelected = computed(() => {
    const photo = this.selectedPhoto();
    return !!photo && !this.backgroundReplacements()[photo.key];
  });
  protected readonly hasAdjustablePhoto = computed(() =>
    this.images().some(({ key }) => !this.backgroundReplacements()[key]),
  );
  protected readonly canAdjustTarget = computed(() =>
    this.editTarget() === 'current' ? this.canAdjustSelected() : this.hasAdjustablePhoto(),
  );
  protected readonly canReset = computed(() => {
    const photo = this.targetPhoto();
    if (!photo) return !isNeutralPhotoLook(this.look());
    const { adjustments, photoAdjustments } = this.series();
    return isPhotoAdjustmentOverride(photoAdjustments[photo], adjustments);
  });
  protected readonly selectedIndex = signal(0);
  protected readonly images = computed<readonly ListingImageDraft[]>(() =>
    this.photos().map(({ key, previewUrl, fileName, file }, index) => ({
      key,
      previewUrl,
      originalPreviewUrl: file || key.startsWith('fb:') ? previewUrl : key,
      fileName: fileName ?? `Foto ${index + 1}`,
      storagePath: null,
      file,
    })),
  );
  protected readonly selectedPhoto = computed<ListingImageDraft | null>(
    () => this.images()[this.selectedIndex()] ?? null,
  );
  protected readonly photoKeys = computed(() => this.images().map(({ key }) => key));
  protected readonly activeReplacement = computed(() => {
    const key = this.selectedPhoto()?.key;
    return key && this.replacedKeys().includes(key) ? 'direct' : undefined;
  });
  protected readonly status = signal('');

  protected readonly storeResult = (result: VintedStudioResult): void =>
    void this.archive.store(this.scope().workspaceId, this.listingTitle(), result);

  protected readonly prepareBackground = async (
    targetKeys: readonly string[] | null,
  ): Promise<RelistBackgroundSource | null> => {
    const scope = this.scope();
    const images = this.photos();
    const targets = targetKeys ? images.filter(({ key }) => targetKeys.includes(key)) : images;
    const selected = images[this.selectedIndex()];
    const photo = selected && targets.includes(selected) ? selected : targets[0];
    if (!photo) return null;
    const read = async (image: Pick<ListingImageDraft, 'key'>) => {
      if (this.destroy.destroyed || this.scope() !== scope)
        throw new Error('Das Foto kann diesem Konto nicht zugeordnet werden.');
      return this.readBeforeBackground()(image);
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

  private targetPhoto(): string | null {
    return this.editTarget() === 'current' ? (this.selectedPhoto()?.key ?? null) : null;
  }

  protected changeLook(patch: Partial<VintedPhotoSeriesLook>): void {
    this.lookChange.emit({ ...this.look(), ...patch });
  }

  protected changePhotoSize(value: number | string | null): void {
    this.changeLook({ resize: typeof value === 'number' ? value : null });
  }

  protected adjust(patch: Partial<VintedListingPhotoAdjustment>): void {
    if (this.canAdjustTarget())
      this.changeLook(adjustPhotoSeries(this.series(), patch, this.targetPhoto()));
  }

  protected changeSlider(key: VintedPhotoSliderKey, value: string): void {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) this.adjust({ [key]: photoSliderValue(key, parsed) });
  }

  protected scrollSlider(key: VintedPhotoSliderKey, event: WheelEvent): void {
    if (!this.canAdjustTarget()) return;
    const steps = this.sliderWheel.steps(key, event);
    if (steps !== null)
      this.adjust({ [key]: photoSliderValue(key, (this.adjustment()[key] ?? 0) + steps) });
  }

  protected resetLook(): void {
    const photo = this.targetPhoto();
    this.lookChange.emit(
      photo
        ? {
            ...this.look(),
            photoAdjustments: withoutPhotoAdjustment(this.series().photoAdjustments, photo),
          }
        : NEUTRAL_PHOTO_LOOK,
    );
  }

  protected selectPhoto(index: number): void {
    this.selectedIndex.set(index);
    this.status.set('');
  }

  protected acceptBackgrounds(results: readonly RelistBackgroundReplacement[]): void {
    if (!results.length) return;
    this.backgroundsAccepted.emit(results);
    this.status.set(
      results.length === 1
        ? 'KI-Hintergrund übernommen.'
        : `KI-Hintergrund für ${results.length} Fotos übernommen.`,
    );
  }

  protected removeReplacement(): void {
    const key = this.selectedPhoto()?.key;
    if (!key) return;
    this.replacementRemoved.emit(key);
    this.status.set('');
  }

  protected addPhoto(photo: File): void {
    this.photoAdded.emit(photo);
    this.toast.success('Tragebild als zusätzliches Foto hinzugefügt.');
  }
}
