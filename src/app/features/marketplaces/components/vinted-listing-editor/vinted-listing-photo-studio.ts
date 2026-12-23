import { moveItemInArray } from '@angular/cdk/drag-drop';
import { ElementRef, inject, signal } from '@angular/core';
import type { CroppedImageResult } from '../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { vintedListingPhotoDigest } from '../../models/vinted-listing-source';
import {
  emptyVintedListingPhotoAdjustment,
  isNeutralVintedListingPhotoAdjustment,
  type VintedListingPhotoAdjustment,
} from '../../models/vinted-listing-photo-options';
import type {
  RelistBackgroundPhoto,
  RelistBackgroundReplacement,
} from '../../models/relist-photo-background-style';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { formatAiListingFolderName } from '../../models/vinted-media-library';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import type { VintedPhotoStudioTab } from '../vinted-photo-studio/vinted-photo-studio.component';
import type { VintedMediaPickerResult } from '../vinted-media-library/vinted-media-picker-modal.component';
import type { VintedPhotoMove } from '../vinted-photo-studio/vinted-photo-order.component';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import type { VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';

export class VintedListingPhotoStudio {
  readonly mediaLibrary = inject(VintedMediaLibraryService);
  private readonly store = inject(MarketplaceAccountStore);
  private readonly toast = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });

  constructor(
    private readonly session: VintedListingEditorSession,
    private readonly fields: VintedListingDraftFields,
    private readonly photos: VintedListingDraftPhotos,
    private readonly publicationOpen: () => boolean,
  ) {}

  readonly photoStudioOpen = signal(false);
  readonly photoStudioInitialTab = signal<VintedPhotoStudioTab>('background');
  readonly mediaLibraryPickerOpen = signal(false);
  readonly photoSizeOptions = [
    { value: 'none' as const, label: 'Keine Änderung' },
    { value: 1200, label: '1200 Pixel' },
    { value: 1600, label: '1600 Pixel' },
    { value: 2400, label: '2400 Pixel' },
  ];
  readonly photoFilterOptions = [
    { value: 'none' as const, label: 'Keine Änderung' },
    { value: 'natural' as const, label: 'Natürlich' },
    { value: 'lighter' as const, label: 'Heller' },
    { value: 'darker' as const, label: 'Dunkler' },
    { value: 'contrast' as const, label: 'Kontrast' },
    { value: 'soft' as const, label: 'Weicher' },
  ];
  readonly photoBorderOptions = [
    { value: 'none' as const, label: 'Kein Rahmen' },
    { value: 'small' as const, label: 'Klein' },
    { value: 'medium' as const, label: 'Mittel' },
    { value: 'large' as const, label: 'Groß' },
  ];
  readonly photoAdjustmentSliders = [
    { key: 'exposure' as const, label: 'Belichtung', min: -50, max: 50, step: 1, unit: '' },
    { key: 'contrast' as const, label: 'Kontrast', min: -50, max: 50, step: 1, unit: '' },
    { key: 'warmth' as const, label: 'Farbtemperatur', min: -50, max: 50, step: 1, unit: '' },
    { key: 'saturation' as const, label: 'Sättigung', min: -50, max: 50, step: 1, unit: '' },
    { key: 'sharpness' as const, label: 'Schärfe', min: 0, max: 100, step: 1, unit: '' },
    { key: 'denoise' as const, label: 'Rauschminderung', min: 0, max: 100, step: 1, unit: '' },
    { key: 'straighten' as const, label: 'Ausrichtung', min: -15, max: 15, step: 0.5, unit: '°' },
  ] as const;
  private photoStudioOriginals = new WeakMap<ListingImageDraft, Blob>();
  readonly backgroundEditor = signal<{
    photo: ListingImageDraft;
    photoLabel: string;
    source: Blob;
    workspaceId: string;
    seriesPhotos: readonly RelistBackgroundPhoto[];
    titlePhotoKey: string | undefined;
    loadTitleReplacement?: () => Promise<Blob>;
    uploadedFiles: WeakMap<Blob, string>;
  } | null>(null);
  readonly loadingBackgroundPhoto = signal(false);
  readonly savingBackgroundPhoto = signal(false);
  readonly backgroundPhotoError = signal<string | null>(null);
  readonly backgroundPhotoStatus = signal('');
  readonly croppingPhotoKey = signal<string | null>(null);
  readonly croppingPhotoFile = signal<File | null>(null);
  readonly loadingCropPhoto = signal(false);
  readonly cropPhotoError = signal<string | null>(null);
  private readonly sliderWheelAccumulator = new Map<string, number>();
  private readonly aiListingFolderId = signal<string | null>(null);
  private aiListingFolderPromise: Promise<string | null> | null = null;
  readonly currentAiListingFolderId = this.aiListingFolderId.asReadonly();
  readonly prepareStudioBackground = (targetKeys: readonly string[] | null) =>
    this.openBackgroundEditor(targetKeys);

  selectPhotoSize(value: number | string | null): void {
    this.photos.photoSize.set(
      typeof value === 'number' && [1200, 1600, 2400].includes(value) ? value : null,
    );
  }

  selectRelistPhoto(index: number): void {
    const list = this.photos.images();
    if (index < 0 || index >= list.length) return;
    this.backgroundPhotoError.set(null);
    this.cropPhotoError.set(null);
    this.photos.selectedPhotoIndex.set(index);
  }

  reorderStudioPhotos({ photoKey, offset }: VintedPhotoMove): void {
    const photos = [...this.photos.images()];
    const from = photos.findIndex((photo) => photo.key === photoKey);
    const to = from + offset;
    if (
      from === to ||
      !photos[from] ||
      !photos[to] ||
      this.session.saving() ||
      this.session.preparingPhotos() ||
      this.savingBackgroundPhoto() ||
      this.loadingBackgroundPhoto() ||
      this.croppingPhotoFile() ||
      this.loadingCropPhoto()
    )
      return;
    const selectedKey = this.photos.selectedPhoto()?.key;
    moveItemInArray(photos, from, to);
    this.changeImages(photos);
    this.photos.selectedPhotoIndex.set(photos.findIndex((photo) => photo.key === selectedKey));
  }

  openPhotoStudio(tab: VintedPhotoStudioTab = 'background'): void {
    if (
      !this.photos.images().length ||
      this.session.saving() ||
      this.session.preparingPhotos() ||
      this.session.preparingTemplatePhotos() ||
      this.publicationOpen()
    )
      return;
    if (!this.photoStudioOpen()) this.photoStudioOriginals = new WeakMap();
    this.photos.selectedPhotoIndex.update((index) =>
      Math.min(index, this.photos.images().length - 1),
    );
    this.photoStudioInitialTab.set(tab);
    this.photoStudioOpen.set(true);
  }

  addStudioPhoto(file: File): void {
    const list = this.photos.images();
    if (list.length >= 20 || this.session.saving() || this.session.preparingPhotos()) return;
    const added = { ...this.photos.createPhoto(file), originalFile: file };
    this.photos.images.set([...list, added]);
    this.photos.selectedPhotoIndex.set(list.length);
    this.fields.markChanged();
    this.toast.success('Tragebild als zusätzliches Foto hinzugefügt.');
  }

  openMediaLibraryPicker(): void {
    if (
      !this.session.workspaceId() ||
      !this.store.canManage() ||
      this.session.saving() ||
      this.session.preparingTemplatePhotos() ||
      this.photos.images().length >= 20
    )
      return;
    this.mediaLibraryPickerOpen.set(true);
  }

  closeMediaLibraryPicker(): void {
    this.mediaLibraryPickerOpen.set(false);
  }

  addMediaLibraryPhotos(result: VintedMediaPickerResult): void {
    this.mediaLibraryPickerOpen.set(false);
    const remaining = Math.max(0, 20 - this.photos.images().length);
    const files = result.files.slice(0, remaining);
    if (!files.length) return;
    const added = files.map((file) => ({ ...this.photos.createPhoto(file), originalFile: file }));
    this.photos.images.update((current) => [...current, ...added]);
    this.fields.markChanged();
    this.toast.success(
      added.length === 1
        ? '1 Bild aus der Mediathek hinzugefügt.'
        : `${added.length} Bilder aus der Mediathek hinzugefügt.`,
    );
  }

  closePhotoStudio(): void {
    if (this.savingBackgroundPhoto() || this.loadingBackgroundPhoto() || this.loadingCropPhoto())
      return;
    this.closeBackgroundEditor();
    this.croppingPhotoKey.set(null);
    this.croppingPhotoFile.set(null);
    this.cropPhotoError.set(null);
    this.photoStudioOpen.set(false);
    this.photoStudioOriginals = new WeakMap();
    setTimeout(() =>
      this.host?.nativeElement
        .querySelector<HTMLElement>('[data-photo-studio-opener] button')
        ?.focus(),
    );
  }

  readonly readStudioOriginal = async (
    photo: ListingImageDraft,
    scope = this.photos.photoScope(),
  ): Promise<Blob> => {
    // Solange ein KI-Ersatz in derselben Sitzung noch ungespeichert ist, bleibt das Original für weitere KI-Läufe die Quelle.
    const source = this.photos.directBackgroundOriginals()[photo.key] ?? photo;
    const originals = this.photoStudioOriginals;
    const generation = this.session.generation;
    const canReuse = () =>
      this.photoStudioOpen() &&
      this.session.current(generation) &&
      this.photos.photoScope() === scope &&
      this.photoStudioOriginals === originals;
    const cached = canReuse() ? originals.get(source) : undefined;
    if (cached) return cached;

    const original = await this.photos.readDraftPhoto(source, scope);
    if (canReuse()) originals.set(source, original);
    return original;
  };

  async openBackgroundEditor(targetKeys: readonly string[] | null = null) {
    const workspaceId = this.session.workspaceId();
    const selected = this.photos.selectedPhoto();
    const eligible = this.photos.backgroundSeriesPhotos();
    const series = targetKeys ? eligible.filter(({ key }) => targetKeys.includes(key)) : eligible;
    const photo = targetKeys && (!selected || !series.includes(selected)) ? series[0] : selected;
    if (
      !workspaceId ||
      !photo ||
      this.session.saving() ||
      this.session.preparingPhotos() ||
      this.loadingBackgroundPhoto() ||
      this.savingBackgroundPhoto()
    )
      return null;
    const generation = this.session.generation;
    const context = this.session.loadedContext;
    const photos = this.photos.images();
    const scope = this.photos.photoScope();
    const readOriginal = (image: ListingImageDraft) => this.readStudioOriginal(image, scope);
    this.backgroundPhotoError.set(null);
    this.backgroundPhotoStatus.set('');
    this.loadingBackgroundPhoto.set(true);
    try {
      const blob = await readOriginal(photo);
      if (this.session.current(generation, context) && this.photos.selectedPhoto() === selected) {
        const titleReplacement = this.photos.backgroundTitleReplacement();
        const photoLabel = (image: ListingImageDraft) => {
          const index = photos.indexOf(image);
          return index === 0 ? 'Titelbild' : `Foto ${index + 1}`;
        };
        const seriesPhotos = series.map((image) => ({
          key: image.key,
          label: photoLabel(image),
          loadOriginal: () => (image === photo ? Promise.resolve(blob) : readOriginal(image)),
        }));
        this.backgroundEditor.set({
          photo,
          photoLabel: photoLabel(photo),
          source: blob,
          workspaceId,
          seriesPhotos,
          titlePhotoKey: eligible[0]?.key,
          loadTitleReplacement: titleReplacement
            ? titleReplacement.kind === 'file'
              ? () => Promise.resolve(titleReplacement.file)
              : () =>
                  this.photos.imageApi.readBackgroundReplacement(workspaceId, titleReplacement.id)
            : undefined,
          uploadedFiles: new WeakMap(),
        });
        return this.backgroundEditor();
      }
    } catch (error) {
      if (this.session.current(generation, context) && this.photos.selectedPhoto() === selected)
        this.backgroundPhotoError.set(
          error instanceof Error ? error.message : 'Das Originalfoto konnte nicht geladen werden.',
        );
    } finally {
      if (this.session.current(generation, context)) this.loadingBackgroundPhoto.set(false);
    }
    return null;
  }

  async acceptBackgroundReplacement(photo: Blob): Promise<void> {
    const editor = this.backgroundEditor();
    if (!editor) return;
    await this.acceptStudioBackground({
      key: editor.photo.key,
      source: editor.source,
      file: photo,
    });
  }

  async acceptStudioBackground(photo: RelistBackgroundReplacement): Promise<void> {
    const index = this.photos.images().findIndex(({ key }) => key === photo.key);
    if (index < 0) return;
    const label = index ? `Foto ${index + 1}` : 'Titelbild';
    await this.saveBackgroundReplacements([photo], `KI-Hintergrund für ${label} übernommen.`);
  }

  async acceptBackgroundSeries(photos: readonly RelistBackgroundReplacement[]): Promise<void> {
    const editor = this.backgroundEditor();
    if (!editor) return;
    const total = editor.seriesPhotos.length;
    const usingExistingTitle =
      !!editor.loadTitleReplacement &&
      editor.seriesPhotos[0]?.key === editor.titlePhotoKey &&
      photos.every((photo) => photo.key !== editor.titlePhotoKey);
    const completed = photos.length + Number(usingExistingTitle);
    const count = `${total} ${total === 1 ? 'Foto' : 'Fotos'}`;
    const all = total > 1 && total === this.photos.backgroundSeriesPhotos().length ? 'alle ' : '';
    const status =
      completed === total
        ? `KI-Hintergrund für ${all}${count} übernommen.`
        : `KI-Hintergrund für ${completed} von ${total} Fotos übernommen.`;
    await this.saveBackgroundReplacements(photos, status);
  }

  private async saveBackgroundReplacements(
    photos: readonly RelistBackgroundReplacement[],
    status: string,
  ): Promise<void> {
    const editor = this.backgroundEditor();
    if (!editor || !photos.length || this.savingBackgroundPhoto()) return;
    const generation = this.session.generation;
    const context = this.session.loadedContext;
    const active = () =>
      this.session.current(generation, context) && this.backgroundEditor() === editor;
    const needsDigest = this.session.activeSource()?.mode === 'relist';
    this.savingBackgroundPhoto.set(true);
    this.backgroundPhotoError.set(null);
    try {
      const shouldGroup =
        photos.length > 1 || editor.seriesPhotos.length > 1 || this.aiListingFolderId() !== null;
      const folderId = shouldGroup ? await this.ensureAiListingFolder(editor.workspaceId) : null;
      if (!active()) return;
      const replacements: { key: string; file: Blob; digest?: string }[] = [];
      for (const { key, file, source } of photos) {
        if (
          !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
          file.size < 1 ||
          file.size > 15 * 1024 * 1024
        ) {
          throw new Error('Das bearbeitete Foto konnte nicht gespeichert werden.');
        }
        const existingDigest = this.photos.backgroundSourceDigests.get(key);
        const digest = needsDigest
          ? (existingDigest ?? (await vintedListingPhotoDigest(source)))
          : undefined;
        if (!active()) return;
        const title = this.fields.form.controls.title.value.trim();
        void this.mediaLibrary.saveBestEffort(editor.workspaceId, file, {
          source: 'ai_background',
          label: title ? `KI-Hintergrund · ${title}` : 'KI-Hintergrund',
          ...(folderId ? { folderId } : {}),
        });
        replacements.push({ key, file, ...(digest ? { digest } : {}) });
      }
      this.photos.replaceWithAiBackgrounds(replacements);
      this.backgroundEditor.set(null);
      this.backgroundPhotoStatus.set(status);
      this.fields.markChanged();
    } catch (error) {
      if (active())
        this.backgroundPhotoError.set(
          error instanceof Error
            ? error.message
            : 'Das bearbeitete Foto konnte nicht gespeichert werden.',
        );
    } finally {
      if (this.session.current(generation, context)) this.savingBackgroundPhoto.set(false);
    }
  }

  closeBackgroundEditor(): void {
    if (this.savingBackgroundPhoto()) return;
    this.backgroundEditor.set(null);
    this.backgroundPhotoError.set(null);
  }

  removeBackgroundReplacement(): void {
    const photo = this.photos.selectedPhoto();
    if (!photo || !this.photos.activePhotoBackgroundReplacement() || this.session.saving()) return;
    this.photos.clearBackgroundReplacement(photo.key);
    this.backgroundPhotoStatus.set('KI-Hintergrund entfernt.');
    this.fields.markChanged();
  }

  setPhotoEditTarget(target: 'all' | 'current'): void {
    this.photos.photoEditTarget.set(target);
  }

  onPhotoSlider(key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>, rawValue: string): void {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    const spec = this.photoAdjustmentSliders.find((s) => s.key === key);
    if (!spec) return;
    const clamped = Math.min(spec.max, Math.max(spec.min, parsed));
    const value = spec.step === 0.5 ? Math.round(clamped * 2) / 2 : Math.round(clamped);
    this.updatePhotoAdjustment({ [key]: value === 0 ? 0 : value });
  }

  onPhotoSliderWheel(
    key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>,
    event: WheelEvent,
  ): void {
    if (!this.photos.canAdjustPhotoTarget()) return;
    const step = this.stepFromWheel(`adj:${key}`, event);
    if (step === null) return;
    const spec = this.photoAdjustmentSliders.find((s) => s.key === key);
    if (!spec) return;
    const next = this.photos.activePhotoAdjustment()[key] + step * spec.step;
    const clamped = Math.min(spec.max, Math.max(spec.min, next));
    const rounded = spec.step === 0.5 ? Math.round(clamped * 2) / 2 : Math.round(clamped);
    this.updatePhotoAdjustment({ [key]: rounded === 0 ? 0 : rounded });
  }

  private stepFromWheel(accumulatorKey: string, event: WheelEvent): number | null {
    if (this.session.saving() || this.session.preparingPhotos()) return null;
    const rawDelta = event.deltaY !== 0 ? event.deltaY : event.shiftKey ? event.deltaX : 0;
    if (rawDelta === 0) return null;
    event.preventDefault();
    const normalized =
      event.deltaMode === 1 ? rawDelta * 33 : event.deltaMode === 2 ? rawDelta * 120 : rawDelta;
    const accumulated = (this.sliderWheelAccumulator.get(accumulatorKey) ?? 0) + normalized;
    if (Math.abs(accumulated) < 40) {
      this.sliderWheelAccumulator.set(accumulatorKey, accumulated);
      return null;
    }
    this.sliderWheelAccumulator.set(accumulatorKey, 0);
    return (accumulated < 0 ? 1 : -1) * (event.shiftKey ? 5 : 1);
  }

  resetSinglePhotoSlider(key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>): void {
    if (this.session.saving() || this.session.preparingPhotos()) return;
    this.updatePhotoAdjustment({ [key]: 0 });
  }

  formatPhotoSliderValue(
    key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>,
    unit: string,
  ): string {
    const value = this.photos.activePhotoAdjustment()[key];
    const prefix = value > 0 && key !== 'sharpness' && key !== 'denoise' ? '+' : '';
    return `${prefix}${value}${unit}`;
  }

  togglePhotoFlipX(): void {
    this.updatePhotoAdjustment({ flipX: !this.photos.activePhotoAdjustment().flipX });
  }

  private updatePhotoAdjustment(patch: Partial<VintedListingPhotoAdjustment>): void {
    if (!this.photos.canAdjustPhotoTarget()) return;
    if (this.photos.photoEditTarget() === 'current') {
      const current = this.photos.selectedPhoto();
      if (!current) return;
      const base = this.photos.perPhotoAdjustments()[current.key] ?? this.photos.photoAdjustments();
      const next: VintedListingPhotoAdjustment = { ...base, ...patch };
      this.photos.perPhotoAdjustments.update((map) => {
        const copy = { ...map };
        if (isNeutralVintedListingPhotoAdjustment(next)) {
          delete copy[current.key];
        } else {
          copy[current.key] = next;
        }
        return copy;
      });
    } else {
      this.photos.photoAdjustments.update((current) => ({ ...current, ...patch }));
    }
    this.fields.markChanged();
  }

  rotateSelectedPhoto90(): void {
    const current = this.photos.selectedPhoto();
    if (!current || !this.photos.canAdjustSelectedPhoto()) return;
    const baseCrop = current.crop ?? { x: 0, y: 0, width: 1, height: 1, rotation: 0 as const };
    const nextRotation = ((baseCrop.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    const isNeutralCrop =
      nextRotation === 0 &&
      baseCrop.x === 0 &&
      baseCrop.y === 0 &&
      baseCrop.width === 1 &&
      baseCrop.height === 1;
    this.setPhotoCrop(
      current.key,
      isNeutralCrop ? undefined : { ...baseCrop, rotation: nextRotation },
    );
  }

  async openSelectedPhotoCropper(): Promise<void> {
    const current = this.photos.selectedPhoto();
    if (
      !current ||
      !this.photos.canAdjustSelectedPhoto() ||
      this.loadingCropPhoto() ||
      this.session.saving() ||
      this.session.preparingPhotos()
    )
      return;
    this.cropPhotoError.set(null);
    const showCropper = (blob: Blob) => {
      const type = blob.type || 'image/jpeg';
      const extension = type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length);
      this.croppingPhotoKey.set(current.key);
      // Vinted-Importe können einen .jpg-Anzeigenamen mit PNG- oder WebP-Bytes haben.
      this.croppingPhotoFile.set(new File([blob], `foto.${extension}`, { type }));
    };
    const existingFile = current.originalFile ?? current.file;
    if (existingFile) {
      showCropper(existingFile);
      return;
    }
    const generation = this.session.generation;
    const context = this.session.loadedContext;
    const stillSelected = () =>
      this.session.current(generation, context) && this.photos.selectedPhoto()?.key === current.key;
    this.loadingCropPhoto.set(true);
    try {
      const blob = await this.photos.readDraftPhoto(current);
      if (!stillSelected()) return;
      showCropper(blob);
    } catch (error) {
      if (stillSelected())
        this.cropPhotoError.set(
          error instanceof Error
            ? error.message
            : 'Das Foto konnte nicht zum Zuschneiden geladen werden.',
        );
    } finally {
      if (this.session.current(generation, context)) this.loadingCropPhoto.set(false);
    }
  }

  applySelectedPhotoCrop(result: CroppedImageResult): void {
    const key = this.croppingPhotoKey();
    if (!key) return;
    const crop = result.crop;
    const isNeutral =
      !crop ||
      (crop.rotation === 0 &&
        crop.x === 0 &&
        crop.y === 0 &&
        crop.width === 1 &&
        crop.height === 1);
    this.setPhotoCrop(key, isNeutral ? undefined : crop, isNeutral ? undefined : result);
    this.closeSelectedPhotoCropper();
  }

  private setPhotoCrop(
    key: string,
    crop: ListingImageDraft['crop'],
    result?: CroppedImageResult,
  ): void {
    this.photos.images.update((list) =>
      list.map((item) => {
        if (item.key !== key) return item;
        if (!crop) return resetCrop(item);
        const source = item.originalFile ?? (item.crop ? null : item.file) ?? result?.sourceFile;
        const originalPreviewUrl = item.originalPreviewUrl ?? item.previewUrl;
        return {
          ...item,
          originalFile: source,
          originalPreviewUrl,
          previewUrl: result?.dataUrl ?? originalPreviewUrl,
          file: result?.file ?? source ?? null,
          crop,
        };
      }),
    );
    this.fields.markChanged();
  }

  closeSelectedPhotoCropper(): void {
    this.croppingPhotoKey.set(null);
    this.croppingPhotoFile.set(null);
    setTimeout(() =>
      this.host?.nativeElement
        .querySelector<HTMLElement>('[data-vinted-crop-opener] button')
        ?.focus(),
    );
  }

  resetPhotoEdits(): void {
    if (this.photos.photoEditTarget() === 'current') {
      const current = this.photos.selectedPhoto();
      if (!current) return;
      this.photos.perPhotoAdjustments.update((map) => {
        const copy = { ...map };
        delete copy[current.key];
        return copy;
      });
      this.photos.photoBackgroundCalm.update((map) => {
        const copy = { ...map };
        delete copy[current.key];
        return copy;
      });
      this.photos.clearBackgroundReplacement(current.key);
      this.photos.images.update((list) =>
        list.map((item) => (item.key === current.key ? resetCrop(item) : item)),
      );
      this.fields.markChanged();
      return;
    }
    this.photos.photoSize.set(null);
    this.photos.photoFilter.set('none');
    this.photos.photoBorder.set('none');
    this.photos.photoAdjustments.set(emptyVintedListingPhotoAdjustment());
    this.photos.perPhotoAdjustments.set({});
    this.photos.photoBackgroundReplacements.set({});
    this.photos.restoreAllDirectBackgroundOriginals();
    this.photos.backgroundSourceDigests.clear();
    this.photos.photoBackgroundCalm.set({});
    this.photos.images.update((list) => list.map((item) => (item.crop ? resetCrop(item) : item)));
    this.fields.markChanged();
  }

  changeImages(images: readonly ListingImageDraft[]): void {
    const previous = this.photos.images();
    const changed =
      images.length !== previous.length ||
      images.some(
        (image, index) =>
          image.key !== previous[index]?.key ||
          image.file !== previous[index]?.file ||
          image.storagePath !== previous[index]?.storagePath ||
          image.fileName !== previous[index]?.fileName,
      );
    this.photos.images.set(images);
    if (changed) this.fields.markChanged();
  }

  setImageEditing(editing: boolean): void {
    this.session.imageEditing.set(editing);
  }

  private async ensureAiListingFolder(workspaceId: string): Promise<string | null> {
    const existing = this.aiListingFolderId();
    if (existing) return existing;
    if (this.aiListingFolderPromise) return this.aiListingFolderPromise;
    const generation = this.session.generation;
    const context = this.session.loadedContext;
    const folderName = formatAiListingFolderName(this.fields.form.controls.title.value);
    const pending = Promise.resolve(
      this.mediaLibrary.createFolderBestEffort?.(workspaceId, folderName, 'ai_listing') ?? null,
    )
      .then((folder) => {
        const id = folder?.id ?? null;
        if (id && this.session.current(generation, context)) {
          this.aiListingFolderId.set(id);
        }
        return id;
      })
      .finally(() => {
        if (this.aiListingFolderPromise === pending) {
          this.aiListingFolderPromise = null;
        }
      });
    this.aiListingFolderPromise = pending;
    return pending;
  }

  resetForLoad(): void {
    this.aiListingFolderId.set(null);
    this.aiListingFolderPromise = null;
    this.backgroundEditor.set(null);
    this.loadingBackgroundPhoto.set(false);
    this.savingBackgroundPhoto.set(false);
    this.backgroundPhotoError.set(null);
    this.backgroundPhotoStatus.set('');
    this.croppingPhotoKey.set(null);
    this.croppingPhotoFile.set(null);
    this.loadingCropPhoto.set(false);
    this.cropPhotoError.set(null);
  }
}

function resetCrop(item: ListingImageDraft): ListingImageDraft {
  return {
    ...item,
    crop: undefined,
    file: item.storagePath ? null : (item.originalFile ?? (item.crop ? null : item.file)),
    originalFile: item.storagePath ? null : item.originalFile,
    previewUrl: item.originalPreviewUrl ?? item.previewUrl,
  };
}
