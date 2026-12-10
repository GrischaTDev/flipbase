import { moveItemInArray } from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { FormFieldComponent } from '../../../../shared/components/form-field/form-field.component';
import { DatePickerComponent } from '../../../../shared/components/date-picker/date-picker.component';
import {
  deviceTimeZone,
  selectVintedListingSchedule,
  vintedListingScheduleWallTime,
} from '../../models/vinted-listing-schedule';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import {
  vintedListingPhotoDigest,
  vintedListingSourceContent,
  VintedListingRelistNavigation,
  VintedListingRelistPlanNavigation,
  VintedListingTemplateNavigation,
  type VintedListingEditorSource,
} from '../../models/vinted-listing-source';
import { VintedRelistingSubmissionService } from '../../services/vinted-relisting-submission.service';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { VintedListingPhotoSourceService } from '../../services/vinted-listing-photo-source.service';
import {
  VintedPhotoBackgroundMaskService,
  type ForegroundPhotoMask,
} from '../../services/vinted-photo-background-mask.service';
import {
  emptyVintedListingPhotoAdjustment,
  emptyVintedListingPhotoOptions,
  isNeutralVintedListingPhotoAdjustment,
  isNeutralVintedListingPhotoOptions,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoBackgroundCalm,
  type VintedListingPhotoOptions,
  type VintedListingPhotoFilter,
  type VintedListingPhotoBorder,
} from '../../models/vinted-listing-photo-options';
import {
  ImageCropperModalComponent,
  type CroppedImageResult,
} from '../../../../shared/components/image-cropper-modal/image-cropper-modal.component';
import { VintedListingOriginalPhotoService } from '../../services/vinted-listing-original-photo.service';
import { VintedSoldItemCopyService } from '../../services/vinted-sold-item-copy.service';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { VintedListingPhotoPreviewComponent } from './vinted-listing-photo-preview.component';
import { RelistPhotoBackgroundEditorComponent } from '../relist-photo-background-editor/relist-photo-background-editor.component';
import type {
  RelistBackgroundPhoto,
  RelistBackgroundReplacement,
} from '../../models/relist-photo-background-style';
import {
  VintedListingScheduleDialogComponent,
  type VintedListingScheduleSelection,
} from '../vinted-listing-schedule-dialog/vinted-listing-schedule-dialog.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../shared/components/entry-page-layout/entry-page-layout.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { TwoColumnLayoutComponent } from '../../../../shared/components/two-column-layout/two-column-layout.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CategoryPickerComponent } from '../../../../shared/components/category-picker/category-picker.component';
import { VintedListingMediaComponent } from './vinted-listing-media.component';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import type { VintedCategory } from '../../../../core/models/vinted-category.model';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import type { MarketplaceEntry } from '../../models/marketplace-read.models';
import { MarketplaceApiService } from '../../services/marketplace-api.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedFavoriteMessageApiService } from '../../services/vinted-favorite-message-api.service';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import {
  VintedListingImageService,
  vintedDraftImageError,
} from '../../services/vinted-listing-image.service';
import {
  emptyVintedListingContent,
  missingVintedListingVariables,
  parseVintedListingContent,
  parseVintedListingPrice,
  type VintedListingContent,
} from '../../models/vinted-listing-content';
import {
  VintedListingStorageError,
  type VintedListingDraft,
} from '../../models/vinted-listing-draft';
import {
  validateFavoriteOffer,
  type ListingFavoriteDiscount,
} from '../../models/vinted-favorite-messages';
import { VintedFavoriteDiscountFieldComponent } from '../vinted-favorite-discount-field/vinted-favorite-discount-field.component';
import { VintedListingTemplatePanelComponent } from '../vinted-listing-template-panel/vinted-listing-template-panel.component';
import { VintedListingBrandDialogComponent } from '../vinted-listing-brand-dialog/vinted-listing-brand-dialog.component';
import { VintedListingFieldsDialogComponent } from '../vinted-listing-fields-dialog/vinted-listing-fields-dialog.component';
import {
  VintedListingPublicationPreviewComponent,
  type VintedListingPublicationCorrection,
} from '../vinted-listing-publication-preview/vinted-listing-publication-preview.component';
import { vintedListingCategorySource } from '../../models/vinted-listing-category-source';
import type { MarketplaceConnection } from '../../models/marketplace.models';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import {
  applyVintedListingFieldSelection,
  type VintedListingFieldSelection,
  type VintedListingSelectionField,
} from '../../models/vinted-listing-field-selection';
import {
  validVintedListingBrand,
  type VintedListingBrandSelection,
} from '../../models/vinted-listing-brand-selection';
import {
  validateVintedListingEditor,
  vintedListingAccountIssue,
} from '../../models/vinted-listing-editor-validation';
import {
  flipbaseVintedListingFields,
  prepareFlipbaseVintedListingContent,
  recommendedVintedPackageSizeId,
} from '../../models/flipbase-vinted-listing-form';

const textOptions = { nonNullable: true as const, validators: [Validators.maxLength(20000)] };
const labels = (text: string) =>
  text
    .split(/[,·]/)
    .map((value) => value.trim())
    .filter(Boolean);
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
import { VintedPhotoStudioLauncherComponent } from '../vinted-photo-studio/vinted-photo-studio-launcher.component';
import { VintedListingAiComponent } from '../vinted-listing-ai/vinted-listing-ai.component';
import { VintedListingHealthCardComponent } from '../vinted-listing-health-card/vinted-listing-health-card.component';
import {
  VintedPhotoStudioComponent,
  type VintedPhotoStudioTab,
} from '../vinted-photo-studio/vinted-photo-studio.component';
import { evaluateVintedListingHealth } from '../../models/vinted-listing-health';
import type {
  ListingAiInput,
  ListingAiMode,
  ListingAiPatch,
} from '../../services/vinted-listing-ai.service';
import { VintedListingExtraFieldsComponent } from '../vinted-listing-extra-fields/vinted-listing-extra-fields.component';
import {
  VintedMediaPickerModalComponent,
  type VintedMediaPickerResult,
} from '../vinted-media-library/vinted-media-picker-modal.component';
import { isVintedTryonFileName } from '../../models/vinted-photo-tryon';
import type { VintedPhotoMove } from '../vinted-photo-studio/vinted-photo-order.component';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import {
  vintedListingExtraFieldErrors,
  withVintedListingExtraValues,
} from '../../models/vinted-listing-catalog-fields';
@Component({
  selector: 'app-vinted-listing-editor',
  templateUrl: './vinted-listing-editor.component.html',
  imports: [
    NgTemplateOutlet,
    DatePickerComponent,
    FormFieldComponent,
    ReactiveFormsModule,
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    VintedListingPhotoPreviewComponent,
    RelistPhotoBackgroundEditorComponent,
    ImageCropperModalComponent,
    CustomCheckboxComponent,
    EntryPageLayoutComponent,
    TextFieldComponent,
    TwoColumnLayoutComponent,
    NoticeBannerComponent,
    CategoryPickerComponent,
    VintedListingMediaComponent,
    VintedFavoriteDiscountFieldComponent,
    VintedListingTemplatePanelComponent,
    VintedListingBrandDialogComponent,
    VintedListingFieldsDialogComponent,
    VintedListingExtraFieldsComponent,
    VintedPhotoStudioLauncherComponent,
    VintedListingAiComponent,
    VintedListingHealthCardComponent,
    VintedPhotoStudioComponent,
    VintedMediaPickerModalComponent,
    VintedListingPublicationPreviewComponent,
    VintedListingScheduleDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [VintedListingCategoryService],
  host: { class: 'block min-w-0', '(window:beforeunload)': 'beforeUnload($event)' },
})
export class VintedListingEditorComponent {
  readonly modalActions = input(false);
  readonly plannedJob = input<VintedListingJob | null>(null);
  readonly waitingPlan = signal<VintedListingJob | null>(null);
  readonly photoFilter = signal<VintedListingPhotoFilter>('none');
  readonly photoBorder = signal<VintedListingPhotoBorder>('none');
  readonly relistTiming = signal<'now' | 'delay' | 'scheduled'>('now');
  readonly relistMinutes = signal(5);
  readonly relistTimingOptions = [
    { value: 'now' as const, label: 'Sofort relisten' },
    { value: 'delay' as const, label: 'Verzögert relisten' },
    { value: 'scheduled' as const, label: 'Relisting planen' },
  ];
  readonly relistMinuteOptions = [1, 2, 3, 5, 10].map((value) => ({
    value,
    label: `${value} Min.`,
  }));
  readonly relistScheduleForm = new FormGroup({
    date: new FormControl('', { nonNullable: true }),
    time: new FormControl('', { nonNullable: true }),
  });
  private readonly relistScheduleFields = toSignal(this.relistScheduleForm.valueChanges, {
    initialValue: this.relistScheduleForm.getRawValue(),
  });
  private readonly plannedRelistingBaseline = signal<{ draft: string; timing: string } | null>(
    null,
  );
  private readonly plannedRelistingDraftState = computed(() => {
    this.changed();
    return JSON.stringify([
      this.form.getRawValue(),
      this.favoriteDiscountOverride(),
      this.images().map(({ key, storagePath, fileName }) => [key, storagePath, fileName]),
      this.photoOptions(),
    ]);
  });
  private readonly plannedRelistingTimingState = computed(() => {
    const mode = this.relistTiming();
    return JSON.stringify([
      mode,
      mode === 'scheduled'
        ? this.relistScheduleFields()
        : mode === 'delay'
          ? this.relistMinutes()
          : null,
    ]);
  });
  private readonly plannedRelistingDraftChanged = computed(() => {
    const baseline = this.plannedRelistingBaseline();
    return baseline !== null && baseline.draft !== this.plannedRelistingDraftState();
  });
  readonly hasPlannedRelistingChanges = computed(() => {
    const baseline = this.plannedRelistingBaseline();
    return (
      baseline !== null &&
      (this.plannedRelistingDraftChanged() ||
        baseline.timing !== this.plannedRelistingTimingState())
    );
  });
  private readonly jobsApi = inject(VintedListingJobService);
  readonly source = input<VintedListingEditorSource | null>(null);
  private readonly routeRelistSource = signal<VintedListingEditorSource | null>(null);
  private readonly routePlannedJob = signal<VintedListingJob | null>(null);
  readonly activeSource = computed(() => this.source() ?? this.routeRelistSource());
  readonly activePlannedJob = computed(() => this.plannedJob() ?? this.routePlannedJob());
  readonly routeRelisting = computed(
    () => !!this.params().get('connectionId') && !!this.params().get('entryId'),
  );
  readonly routeEditingPlan = computed(() => !!this.params().get('jobId'));
  readonly closed = output<void>();
  readonly publicationReturned = output<void>();
  /**
   * Die kompakte Relisten-Maske (nur Texte und Fotostudio). „Neu einstellen“ aus dem
   * Kleiderschrank nutzt dagegen immer die volle Maske, auch wenn sein Entwurf das
   * bisherige Inserat ersetzt.
   */
  readonly relisting = computed(
    () =>
      !this.copyingListing() &&
      (this.activeSource()?.mode === 'relist' ||
        !!this.activePlannedJob() ||
        !!this.draft()?.relistExternalId ||
        this.routeRelisting() ||
        this.routeEditingPlan()),
  );
  /** Beim Neu-Einstellen auf demselben Konto wird das bisherige Inserat standardmäßig gelöscht. */
  readonly deleteOriginal = signal(true);
  readonly repostDelayMinutes = signal(0);
  readonly repostDelayOptions = [0, 1, 2, 3, 5, 10].map((value) => ({
    value,
    label: value === 0 ? 'Sofort' : `${value} Min.`,
  }));
  readonly canReplaceOriginal = computed(() => {
    const entry = this.templateEntry();
    const account = this.selectedAccount();
    return (
      this.copyingListing() &&
      !!entry?.externalId &&
      entry.publicationState === 'active' &&
      account?.connectionId === entry.connectionId &&
      account.status === 'connected' &&
      !account.accountBanned
    );
  });
  /** Ein bereits gespeicherter Entwurf legt fest, ob er das bisherige Inserat ersetzt. */
  readonly replacesOriginal = computed(() => {
    const draft = this.draft();
    if (draft && this.copyingListing()) return !!draft.relistExternalId;
    return this.canReplaceOriginal() && this.deleteOriginal();
  });
  readonly relistDelaySeconds = computed(() =>
    this.relisting()
      ? this.relistTiming() === 'delay'
        ? this.relistMinutes() * 60
        : 0
      : this.replacesOriginal()
        ? this.repostDelayMinutes() * 60
        : 0,
  );
  readonly photoStudioOpen = signal(false);
  readonly photoStudioInitialTab = signal<VintedPhotoStudioTab>('background');
  readonly mediaLibraryPickerOpen = signal(false);
  private readonly backgroundReplacementUrls = signal<Readonly<Record<string, string>>>({});
  private readonly loadingReplacementIds = new Set<string>();
  readonly galleryPreviewOverrides = computed<Readonly<Record<string, string>>>(() => {
    const replacements = this.photoBackgroundReplacements();
    const urls = this.backgroundReplacementUrls();
    const overrides: Record<string, string> = {};
    for (const [photoKey, replacementId] of Object.entries(replacements)) {
      const url = urls[replacementId];
      if (url) overrides[photoKey] = url;
    }
    return overrides;
  });
  readonly pageTitle = computed(() =>
    this.activePlannedJob() || this.routeEditingPlan()
      ? 'Geplantes Relisting'
      : this.relisting()
        ? 'Artikel relisten'
        : this.copyingListing()
          ? 'Inserat neu einstellen'
          : this.openedSavedDraft()
            ? 'Entwurf bearbeiten'
            : 'Inserat erstellen',
  );
  readonly pageBackLabel = computed(() =>
    this.relisting() || this.copyingListing()
      ? 'Zum Kleiderschrank'
      : this.copyingSale()
        ? 'Zu Verkäufen'
        : 'Zur Entwurfsübersicht',
  );
  readonly hasPhotoStudioEdits = computed(
    () => !isNeutralVintedListingPhotoOptions(this.photoOptions()),
  );
  readonly photoStudioReplacedCount = computed(
    () => Object.keys(this.photoBackgroundReplacements()).length,
  );
  readonly relistSummaryItems = computed(() => {
    const content = this.content();
    const items: { readonly label: string; readonly value: string }[] = [];
    if (content.priceCents !== null && content.priceCents > 0) {
      items.push({
        label: 'Preis',
        value: `${(content.priceCents / 100).toFixed(2).replace('.', ',')} €`,
      });
    }
    if (content.brandLabel.trim()) items.push({ label: 'Marke', value: content.brandLabel.trim() });
    if (content.sizeLabel.trim()) items.push({ label: 'Größe', value: content.sizeLabel.trim() });
    if (content.conditionLabel.trim())
      items.push({ label: 'Zustand', value: content.conditionLabel.trim() });
    return items;
  });
  readonly photoSize = signal<number | null>(null);
  readonly preparingPhotos = signal(false);
  readonly preparingSource = signal(false);
  readonly preparingTemplatePhotos = signal(false);
  private readonly templateEntry = signal<MarketplaceEntry | null>(null);
  private sourcePrepared = false;
  private sourceDescriptionKnown = false;
  private sourceDescription = '';
  private readonly relistingSubmission = inject(VintedRelistingSubmissionService);
  private readonly photoSources = inject(VintedListingPhotoSourceService);
  readonly photoScope = computed(() => {
    const entry = this.activeSource()?.entry ?? this.templateEntry();
    return entry
      ? { workspaceId: entry.workspaceId, connectionId: entry.connectionId, entryId: entry.id }
      : null;
  });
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
  readonly selectedPhotoIndex = signal(0);
  readonly photoEditTarget = signal<'all' | 'current'>('all');
  readonly photoAdjustments = signal<VintedListingPhotoAdjustment>(
    emptyVintedListingPhotoAdjustment(),
  );
  readonly perPhotoAdjustments = signal<Readonly<Record<string, VintedListingPhotoAdjustment>>>({});
  readonly photoBackgroundCalm = signal<Readonly<Record<string, VintedListingPhotoBackgroundCalm>>>(
    {},
  );
  readonly loadedBackgroundMasks = signal<Readonly<Record<string, ForegroundPhotoMask>>>({});
  readonly calmingBackground = signal(false);
  readonly backgroundCalmError = signal<string | null>(null);
  readonly photoBackgroundReplacements = signal<Readonly<Record<string, string>>>({});
  private readonly backgroundSourceDigests = new Map<string, string>();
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
  readonly activePhotoBackgroundReplacement = computed(() => {
    const photo = this.selectedPhoto();
    return photo ? this.photoBackgroundReplacements()[photo.key] : undefined;
  });
  readonly hasPhotosWithoutBackgroundReplacement = computed(() => {
    const replacements = this.photoBackgroundReplacements();
    return this.images().some((photo) => !replacements[photo.key]);
  });
  readonly canAdjustSelectedPhoto = computed(
    () => !!this.selectedPhoto() && !this.activePhotoBackgroundReplacement(),
  );
  readonly canAdjustPhotoTarget = computed(() =>
    this.photoEditTarget() === 'current'
      ? this.canAdjustSelectedPhoto()
      : this.hasPhotosWithoutBackgroundReplacement(),
  );
  readonly croppingPhotoKey = signal<string | null>(null);
  readonly croppingPhotoFile = signal<File | null>(null);
  readonly loadingCropPhoto = signal(false);
  readonly cropPhotoError = signal<string | null>(null);
  private readonly sliderWheelAccumulator = new Map<string, number>();

  readonly selectedPhoto = computed<ListingImageDraft | null>(() => {
    const list = this.images();
    if (!list.length) return null;
    const idx = Math.min(list.length - 1, Math.max(0, this.selectedPhotoIndex()));
    return list[idx] ?? null;
  });

  readonly activePhotoBackgroundCalm = computed<VintedListingPhotoBackgroundCalm | null>(() => {
    const current = this.selectedPhoto();
    if (!current) return null;
    return this.photoBackgroundCalm()[current.key] ?? null;
  });

  readonly backgroundSeriesPhotos = computed(() =>
    this.images().filter((photo) => !isVintedTryonFileName(photo.fileName)),
  );
  readonly backgroundSeriesPhotoKeys = computed(() =>
    this.backgroundSeriesPhotos().map(({ key }) => key),
  );
  readonly backgroundTitleReplacement = computed(() => {
    const title = this.images()[0];
    return title && title === this.backgroundSeriesPhotos()[0]
      ? this.photoBackgroundReplacements()[title.key]
      : undefined;
  });
  readonly prepareStudioBackground = (targetKeys: readonly string[] | null) =>
    this.openBackgroundEditor(targetKeys);

  readonly hasUnmaskedRelistPhotos = computed<boolean>(() => {
    const list = this.backgroundSeriesPhotos();
    const calm = this.photoBackgroundCalm();
    const replacements = this.photoBackgroundReplacements();
    return list.length > 1 && list.some((item) => !calm[item.key] && !replacements[item.key]);
  });

  readonly activePhotoAdjustment = computed<VintedListingPhotoAdjustment>(() => {
    if (this.photoEditTarget() === 'current') {
      const current = this.selectedPhoto();
      if (current && this.perPhotoAdjustments()[current.key]) {
        return this.perPhotoAdjustments()[current.key]!;
      }
    }
    return this.photoAdjustments();
  });

  readonly canResetPhotoEdits = computed<boolean>(() => {
    if (this.photoEditTarget() === 'current') {
      const current = this.selectedPhoto();
      if (!current) return false;
      return (
        !!current.crop ||
        !isNeutralVintedListingPhotoAdjustment(this.perPhotoAdjustments()[current.key]) ||
        !!this.photoBackgroundCalm()[current.key] ||
        !!this.photoBackgroundReplacements()[current.key]
      );
    }
    return !isNeutralVintedListingPhotoOptions(this.photoOptions());
  });

  selectPhotoSize(value: number | string | null): void {
    this.photoSize.set(
      typeof value === 'number' && [1200, 1600, 2400].includes(value) ? value : null,
    );
  }

  selectRelistPhoto(index: number): void {
    const list = this.images();
    if (index < 0 || index >= list.length) return;
    this.backgroundPhotoError.set(null);
    this.cropPhotoError.set(null);
    this.selectedPhotoIndex.set(index);
  }

  reorderStudioPhotos({ photoKey, offset }: VintedPhotoMove): void {
    const photos = [...this.images()];
    const from = photos.findIndex((photo) => photo.key === photoKey);
    const to = from + offset;
    if (
      from === to ||
      !photos[from] ||
      !photos[to] ||
      this.saving() ||
      this.preparingPhotos() ||
      this.savingBackgroundPhoto() ||
      this.loadingBackgroundPhoto() ||
      this.croppingPhotoFile() ||
      this.loadingCropPhoto()
    )
      return;
    const selectedKey = this.selectedPhoto()?.key;
    moveItemInArray(photos, from, to);
    this.changeImages(photos);
    this.selectedPhotoIndex.set(photos.findIndex((photo) => photo.key === selectedKey));
  }

  openPhotoStudio(tab: VintedPhotoStudioTab = 'background'): void {
    if (
      !this.images().length ||
      this.saving() ||
      this.preparingPhotos() ||
      this.preparingTemplatePhotos() ||
      this.publication()
    )
      return;
    if (!this.photoStudioOpen()) this.photoStudioOriginals = new WeakMap();
    this.selectedPhotoIndex.update((index) => Math.min(index, this.images().length - 1));
    this.photoStudioInitialTab.set(tab);
    this.photoStudioOpen.set(true);
  }

  addStudioPhoto(file: File): void {
    const list = this.images();
    if (list.length >= 20 || this.saving() || this.preparingPhotos()) return;
    const previewUrl = URL.createObjectURL(file);
    this.photoUrls.add(previewUrl);
    const added: ListingImageDraft = {
      key: crypto.randomUUID(),
      storagePath: null,
      file,
      originalFile: file,
      fileName: file.name,
      previewUrl,
    };
    this.images.set([...list, added]);
    this.selectedPhotoIndex.set(list.length);
    this.markChanged();
    this.toast.success('Tragebild als zusätzliches Foto hinzugefügt.');
  }

  openMediaLibraryPicker(): void {
    if (
      !this.workspaceId() ||
      !this.store.canManage() ||
      this.saving() ||
      this.preparingTemplatePhotos() ||
      this.images().length >= 20
    )
      return;
    this.mediaLibraryPickerOpen.set(true);
  }

  closeMediaLibraryPicker(): void {
    this.mediaLibraryPickerOpen.set(false);
  }

  addMediaLibraryPhotos(result: VintedMediaPickerResult): void {
    this.mediaLibraryPickerOpen.set(false);
    const remaining = Math.max(0, 20 - this.images().length);
    const files = result.files.slice(0, remaining);
    if (!files.length) return;
    const added: ListingImageDraft[] = files.map((file) => {
      const previewUrl = URL.createObjectURL(file);
      this.photoUrls.add(previewUrl);
      return {
        key: crypto.randomUUID(),
        storagePath: null,
        file,
        originalFile: file,
        fileName: file.name,
        previewUrl,
      };
    });
    this.images.update((current) => [...current, ...added]);
    this.markChanged();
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
    scope = this.photoScope(),
  ): Promise<Blob> => {
    const originals = this.photoStudioOriginals;
    const generation = this.generation;
    const canReuse = () =>
      this.photoStudioOpen() &&
      this.current(generation) &&
      this.photoScope() === scope &&
      this.photoStudioOriginals === originals;
    const cached = canReuse() ? originals.get(photo) : undefined;
    if (cached) return cached;

    const original = await this.photoSources.read(
      photo.originalFile ??
        (photo.crop ? null : photo.file) ??
        photo.originalPreviewUrl ??
        photo.previewUrl,
      scope,
    );
    if (canReuse()) originals.set(photo, original);
    return original;
  };

  async openBackgroundEditor(targetKeys: readonly string[] | null = null) {
    const workspaceId = this.workspaceId();
    const selected = this.selectedPhoto();
    const eligible = this.backgroundSeriesPhotos();
    const series = targetKeys ? eligible.filter(({ key }) => targetKeys.includes(key)) : eligible;
    const photo = targetKeys && (!selected || !series.includes(selected)) ? series[0] : selected;
    if (
      !workspaceId ||
      !photo ||
      this.saving() ||
      this.preparingPhotos() ||
      this.calmingBackground() ||
      this.loadingBackgroundPhoto() ||
      this.savingBackgroundPhoto()
    )
      return null;
    const generation = this.generation;
    const context = this.loadedContext;
    const photos = this.images();
    const scope = this.photoScope();
    const readOriginal = (image: ListingImageDraft) => this.readStudioOriginal(image, scope);
    this.backgroundPhotoError.set(null);
    this.backgroundPhotoStatus.set('');
    this.loadingBackgroundPhoto.set(true);
    try {
      const blob = await readOriginal(photo);
      if (this.current(generation, context) && this.selectedPhoto() === selected) {
        const titleId = this.backgroundTitleReplacement();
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
          loadTitleReplacement: titleId
            ? () => this.imageApi.readBackgroundReplacement(workspaceId, titleId)
            : undefined,
          uploadedFiles: new WeakMap(),
        });
        return this.backgroundEditor();
      }
    } catch (error) {
      if (this.current(generation, context) && this.selectedPhoto() === selected)
        this.backgroundPhotoError.set(
          error instanceof Error ? error.message : 'Das Originalfoto konnte nicht geladen werden.',
        );
    } finally {
      if (this.current(generation, context)) this.loadingBackgroundPhoto.set(false);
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
    const index = this.images().findIndex(({ key }) => key === photo.key);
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
    const all = total > 1 && total === this.backgroundSeriesPhotos().length ? 'alle ' : '';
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
    const generation = this.generation;
    const context = this.loadedContext;
    const active = () => this.current(generation, context) && this.backgroundEditor() === editor;
    const needsDigest = this.activeSource()?.mode === 'relist';
    this.savingBackgroundPhoto.set(true);
    this.backgroundPhotoError.set(null);
    try {
      const replacements: Record<string, string> = {};
      const digests = new Map<string, string>();
      for (const { key, file, source } of photos) {
        if (needsDigest) digests.set(key, await vintedListingPhotoDigest(source));
        if (!active()) return;
        let id = editor.uploadedFiles.get(file);
        if (!id) {
          id = await this.imageApi.uploadBackgroundReplacement(editor.workspaceId, file);
          if (!active()) return;
          editor.uploadedFiles.set(file, id);
          const title = this.form.controls.title.value.trim();
          void this.mediaLibrary.saveBestEffort(editor.workspaceId, file, {
            source: 'ai_background',
            label: title ? `KI-Hintergrund · ${title}` : 'KI-Hintergrund',
          });
        }
        this.rememberBackgroundReplacementPreview(id, file);
        replacements[key] = id;
      }
      for (const [key, digest] of digests) this.backgroundSourceDigests.set(key, digest);
      this.photoBackgroundReplacements.update((map) => ({ ...map, ...replacements }));
      this.backgroundEditor.set(null);
      this.backgroundPhotoStatus.set(status);
      this.markChanged();
    } catch (error) {
      if (active())
        this.backgroundPhotoError.set(
          error instanceof Error
            ? error.message
            : 'Das bearbeitete Foto konnte nicht gespeichert werden.',
        );
    } finally {
      if (this.current(generation, context)) this.savingBackgroundPhoto.set(false);
    }
  }

  closeBackgroundEditor(): void {
    if (this.savingBackgroundPhoto()) return;
    this.backgroundEditor.set(null);
    this.backgroundPhotoError.set(null);
  }

  removeBackgroundReplacement(): void {
    const photo = this.selectedPhoto();
    if (!photo || !this.photoBackgroundReplacements()[photo.key] || this.saving()) return;
    this.clearBackgroundReplacement(photo.key);
    this.backgroundPhotoStatus.set('KI-Hintergrund entfernt.');
    this.markChanged();
  }

  private clearBackgroundReplacement(photoKey: string): void {
    this.backgroundSourceDigests.delete(photoKey);
    this.photoBackgroundReplacements.update((map) => {
      const remaining = { ...map };
      delete remaining[photoKey];
      return remaining;
    });
  }

  setPhotoEditTarget(target: 'all' | 'current'): void {
    this.photoEditTarget.set(target);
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
    if (!this.canAdjustPhotoTarget()) return;
    const step = this.stepFromWheel(`adj:${key}`, event);
    if (step === null) return;
    const spec = this.photoAdjustmentSliders.find((s) => s.key === key);
    if (!spec) return;
    const next = this.activePhotoAdjustment()[key] + step * spec.step;
    const clamped = Math.min(spec.max, Math.max(spec.min, next));
    const rounded = spec.step === 0.5 ? Math.round(clamped * 2) / 2 : Math.round(clamped);
    this.updatePhotoAdjustment({ [key]: rounded === 0 ? 0 : rounded });
  }

  private stepFromWheel(accumulatorKey: string, event: WheelEvent): number | null {
    if (this.saving() || this.preparingPhotos()) return null;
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

  async calmSelectedPhotoBackground(applyAll = false): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || this.calmingBackground() || this.saving() || this.preparingPhotos()) return;
    const selected = this.selectedPhoto();
    const replacements = this.photoBackgroundReplacements();
    const calm = this.photoBackgroundCalm();
    const candidates = applyAll ? this.backgroundSeriesPhotos() : selected ? [selected] : [];
    const targets = candidates.filter(
      (photo) => !replacements[photo.key] && (!applyAll || !calm[photo.key]),
    );
    if (!targets.length) return;
    const expectedContext = this.loadedContext;
    const defaultStrength = this.activePhotoBackgroundCalm()?.strength ?? 70;
    this.calmingBackground.set(true);
    this.backgroundCalmError.set(null);
    let updated = false;
    try {
      for (const target of targets) {
        const result = await this.backgroundMaskApi.createMask(
          workspaceId,
          target,
          this.photoScope(),
        );
        if (this.loadedContext !== expectedContext) return;
        this.loadedBackgroundMasks.update((map) => ({ ...map, [result.maskId]: result.mask }));
        this.photoBackgroundCalm.update((map) => ({
          ...map,
          [target.key]: {
            maskId: result.maskId,
            strength: map[target.key]?.strength ?? defaultStrength,
          },
        }));
        updated = true;
      }
      if (updated) this.markChanged();
    } catch (error) {
      if (this.loadedContext === expectedContext) {
        this.backgroundCalmError.set(
          error instanceof Error
            ? error.message
            : 'Der Untergrund konnte gerade nicht beruhigt werden.',
        );
      }
    } finally {
      if (this.loadedContext === expectedContext) {
        this.calmingBackground.set(false);
      }
    }
  }

  onBackgroundCalmSlider(rawValue: string): void {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    this.setActiveBackgroundCalmStrength(Math.min(100, Math.max(1, Math.round(parsed))));
  }

  onBackgroundCalmWheel(event: WheelEvent): void {
    const current = this.activePhotoBackgroundCalm();
    if (!current || !this.canAdjustSelectedPhoto()) return;
    const step = this.stepFromWheel('backgroundCalm', event);
    if (step === null) return;
    this.setActiveBackgroundCalmStrength(Math.min(100, Math.max(1, current.strength + step)));
  }

  resetBackgroundCalmSlider(): void {
    if (this.saving() || this.preparingPhotos()) return;
    this.setActiveBackgroundCalmStrength(70);
  }

  removeBackgroundCalm(): void {
    if (this.saving() || this.preparingPhotos()) return;
    if (this.photoEditTarget() === 'all') {
      if (!Object.keys(this.photoBackgroundCalm()).length) return;
      this.photoBackgroundCalm.set({});
      this.backgroundCalmError.set(null);
      this.markChanged();
      return;
    }
    const current = this.selectedPhoto();
    if (!current || !this.photoBackgroundCalm()[current.key]) return;
    this.photoBackgroundCalm.update((map) => {
      const copy = { ...map };
      delete copy[current.key];
      return copy;
    });
    this.backgroundCalmError.set(null);
    this.markChanged();
  }

  private setActiveBackgroundCalmStrength(strength: number): void {
    const current = this.selectedPhoto();
    if (!current || !this.canAdjustSelectedPhoto()) return;
    const replacements = this.photoBackgroundReplacements();
    this.photoBackgroundCalm.update((map) => {
      if (this.photoEditTarget() === 'all') {
        const copy = { ...map };
        for (const [key, entry] of Object.entries(copy)) {
          if (!replacements[key]) copy[key] = { ...entry, strength };
        }
        return copy;
      }
      const existing = map[current.key];
      return existing ? { ...map, [current.key]: { ...existing, strength } } : map;
    });
    this.markChanged();
  }

  resetSinglePhotoSlider(key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>): void {
    if (this.saving() || this.preparingPhotos()) return;
    this.updatePhotoAdjustment({ [key]: 0 });
  }

  formatPhotoSliderValue(
    key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>,
    unit: string,
  ): string {
    const value = this.activePhotoAdjustment()[key];
    const prefix = value > 0 && key !== 'sharpness' && key !== 'denoise' ? '+' : '';
    return `${prefix}${value}${unit}`;
  }

  togglePhotoFlipX(): void {
    this.updatePhotoAdjustment({ flipX: !this.activePhotoAdjustment().flipX });
  }

  private updatePhotoAdjustment(patch: Partial<VintedListingPhotoAdjustment>): void {
    if (!this.canAdjustPhotoTarget()) return;
    if (this.photoEditTarget() === 'current') {
      const current = this.selectedPhoto();
      if (!current) return;
      const base = this.perPhotoAdjustments()[current.key] ?? this.photoAdjustments();
      const next: VintedListingPhotoAdjustment = { ...base, ...patch };
      this.perPhotoAdjustments.update((map) => {
        const copy = { ...map };
        if (isNeutralVintedListingPhotoAdjustment(next)) {
          delete copy[current.key];
        } else {
          copy[current.key] = next;
        }
        return copy;
      });
    } else {
      this.photoAdjustments.update((current) => ({ ...current, ...patch }));
    }
    this.markChanged();
  }

  rotateSelectedPhoto90(): void {
    const current = this.selectedPhoto();
    if (!current || !this.canAdjustSelectedPhoto()) return;
    const baseCrop = current.crop ?? { x: 0, y: 0, width: 1, height: 1, rotation: 0 as const };
    const nextRotation = ((baseCrop.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    const isNeutralCrop =
      nextRotation === 0 &&
      baseCrop.x === 0 &&
      baseCrop.y === 0 &&
      baseCrop.width === 1 &&
      baseCrop.height === 1;
    this.images.update((list) =>
      list.map((item) =>
        item.key === current.key
          ? { ...item, crop: isNeutralCrop ? undefined : { ...baseCrop, rotation: nextRotation } }
          : item,
      ),
    );
    this.markChanged();
  }

  async openSelectedPhotoCropper(): Promise<void> {
    const current = this.selectedPhoto();
    if (
      !current ||
      !this.canAdjustSelectedPhoto() ||
      this.loadingCropPhoto() ||
      this.saving() ||
      this.preparingPhotos()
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
    const generation = this.generation;
    const context = this.loadedContext;
    const stillSelected = () =>
      this.current(generation, context) && this.selectedPhoto()?.key === current.key;
    this.loadingCropPhoto.set(true);
    try {
      const blob = await this.readPhoto(current.originalPreviewUrl ?? current.previewUrl);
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
      if (this.current(generation, context)) this.loadingCropPhoto.set(false);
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
    this.images.update((list) =>
      list.map((item) =>
        item.key === key ? { ...item, crop: isNeutral ? undefined : crop } : item,
      ),
    );
    this.closeSelectedPhotoCropper();
    this.markChanged();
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
    if (this.photoEditTarget() === 'current') {
      const current = this.selectedPhoto();
      if (!current) return;
      this.perPhotoAdjustments.update((map) => {
        const copy = { ...map };
        delete copy[current.key];
        return copy;
      });
      this.photoBackgroundCalm.update((map) => {
        const copy = { ...map };
        delete copy[current.key];
        return copy;
      });
      this.clearBackgroundReplacement(current.key);
      this.images.update((list) =>
        list.map((item) => (item.key === current.key ? { ...item, crop: undefined } : item)),
      );
      this.markChanged();
      return;
    }
    this.photoSize.set(null);
    this.photoFilter.set('none');
    this.photoBorder.set('none');
    this.photoAdjustments.set(emptyVintedListingPhotoAdjustment());
    this.perPhotoAdjustments.set({});
    this.photoBackgroundReplacements.set({});
    this.backgroundSourceDigests.clear();
    this.photoBackgroundCalm.set({});
    this.loadedBackgroundMasks.set({});
    this.calmingBackground.set(false);
    this.backgroundCalmError.set(null);
    this.photoBackgroundCalm.set({});
    this.backgroundCalmError.set(null);
    this.images.update((list) =>
      list.map((item) => (item.crop ? { ...item, crop: undefined } : item)),
    );
    this.markChanged();
  }
  private readonly photoUrls = new Set<string>();
  readonly store = inject(MarketplaceAccountStore);
  private readonly auth = inject(AuthService);
  private readonly operations = inject(VintedListingOperationStore);
  private readonly workspace = inject(WorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly templateNavigation = this.router.currentNavigation()?.extras.info;
  private readonly marketplaceApi = inject(MarketplaceApiService);
  private readonly toast = inject(ToastService);
  private readonly api = inject(VintedListingDraftService);
  private readonly favoriteMessageApi = inject(VintedFavoriteMessageApiService);
  private readonly imageApi = inject(VintedListingImageService);
  private readonly originals = inject(VintedListingOriginalPhotoService);
  private readonly liveCategoryApi = inject(VintedListingCategoryService);
  private readonly backgroundMaskApi = inject(VintedPhotoBackgroundMaskService);
  private readonly categoryFields = inject(VintedCategoryFieldStore);
  protected readonly colorSwatches = this.categoryFields.colorSwatches;
  private readonly dialog = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly copyingSale = computed(() => this.query().has('copySaleId'));
  readonly copyingListing = computed(() => this.query().has('templateListingId'));
  private readonly soldItems = inject(VintedSoldItemCopyService);
  private readonly mediaLibrary = inject(VintedMediaLibraryService);
  private readonly context = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at && this.store.canManage()
      ? JSON.stringify([
          user.id,
          workspace.id,
          this.params().get('draftId'),
          this.params().get('connectionId'),
          this.params().get('entryId'),
          this.params().get('jobId'),
          this.plannedJob()?.id,
          this.source()?.entry.connectionId,
          this.source()?.entry.id,
          this.source()?.mode,
          this.query().get('copySaleId'),
          this.query().get('copyItemId'),
          this.query().get('templateListingId'),
          this.copyingSale() || this.copyingListing() ? this.query().get('connectionId') : null,
          this.copyingSale() || this.copyingListing() ? this.query().get('workspaceId') : null,
        ])
      : null;
  });
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);
  readonly draft = signal<VintedListingDraft | null>(null);
  private readonly favoriteDiscountLoadVersion = signal(0);
  private readonly favoriteDiscountOverride = signal<number | null | undefined>(undefined);
  private readonly favoriteDiscountSettings = signal<
    (ListingFavoriteDiscount & { readonly scopeKey: string }) | null
  >(null);
  /** Über die Entwurfsliste geöffnet; „Inserat erstellen“ behält seinen Titel auch nach dem Speichern. */
  readonly openedSavedDraft = computed(() => this.params().get('draftId') !== null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly imageEditing = signal(false);
  readonly dirty = signal(false);
  readonly error = signal<string | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly copyPhotoError = signal<string | null>(null);
  readonly conflict = signal(false);
  readonly progress = signal('');
  readonly publicationAttempted = signal(false);
  readonly saveAttempted = signal(false);
  readonly images = signal<readonly ListingImageDraft[]>([]);
  readonly categories = signal<readonly VintedCategory[]>([]);
  private readonly publicationCategoryIds = signal<ReadonlySet<number>>(new Set());
  private readonly publicationCorrections = signal<{
    fields: readonly VintedListingPublicationCorrection[];
    content: VintedListingContent;
    connectionId: string | undefined;
  } | null>(null);
  readonly categoryError = signal<string | null>(null);
  readonly categoryLoading = signal(false);
  readonly brandSelectionContext = signal<string | null>(null);
  readonly publication = signal<{
    readonly scopeKey: string;
    readonly userId: string;
    readonly draft: VintedListingDraft;
    readonly account: MarketplaceConnection;
    readonly images: readonly ListingImageDraft[];
  } | null>(null);
  readonly publicationBusy = signal(false);
  readonly publicationIntentLocked = signal(false);
  readonly publicationSchedule = signal<VintedListingScheduleSelection | null>(null);
  readonly planningPublication = signal(false);
  readonly publicationAnnouncement = signal('');
  readonly jobRefresh = signal(0);
  readonly fieldSelection = signal<{
    readonly scopeKey: string;
    readonly connectionId: string;
    readonly categoryId: number;
    readonly content: VintedListingContent;
  } | null>(null);
  private readonly selectedFields = signal<
    (VintedListingFieldSelection & { localIds: boolean }) | null
  >(null);
  private readonly selectedBrand = signal<
    (VintedListingBrandSelection & { categoryId: number | null }) | null
  >(null);
  private readonly lastConfirmedBrand = signal<VintedListingBrandSelection | null>(null);
  private brandEdited = false;
  private readonly referenceContent = signal(emptyVintedListingContent());
  private categoryOrigin: VintedListingContent | null = null;
  private previousCategoryId: number | null = null;
  private readonly changed = signal(0);
  private loadedContext: string | null = null;
  private generation = 0;
  private activeSave: Promise<void> | null = null;
  private requestId = crypto.randomUUID();
  readonly validateImage = vintedDraftImageError;
  readonly form = new FormGroup({
    aiPhoto: new FormControl(false, { nonNullable: true }),
    title: new FormControl('', textOptions),
    description: new FormControl('', textOptions),
    price: new FormControl('', textOptions),
    categoryId: new FormControl<string | null>(null),
    brand: new FormControl('', textOptions),
    size: new FormControl('', textOptions),
    condition: new FormControl('', textOptions),
    colors: new FormControl('', textOptions),
    materials: new FormControl('', textOptions),
    connectionId: new FormControl<string | null>(null),
  });
  readonly relistAccountOptions = computed(() =>
    this.store
      .connections()
      .filter(
        (account) => account.marketplace === 'vinted' && account.workspaceId === this.workspaceId(),
      )
      .map((account) => ({
        value: account.connectionId,
        label: account.displayName,
        badge:
          account.accountBanned && account.status !== 'disconnected'
            ? { text: 'Konto gesperrt', tone: 'critical' as const }
            : undefined,
      })),
  );
  readonly accountOptions = computed(() => [
    { value: null, label: 'Noch kein Konto auswählen' },
    ...this.relistAccountOptions(),
  ]);
  readonly relistingOnDifferentAccount = computed(() => {
    const source = this.activeSource();
    const selected = this.selectedAccount();
    return (
      source?.mode === 'relist' && !!selected && selected.connectionId !== source.entry.connectionId
    );
  });
  readonly selectedAccount = computed(() => {
    this.changed();
    return this.store
      .connections()
      .find((account) => account.connectionId === this.form.controls.connectionId.value);
  });
  private readonly catalogScope = computed(() => {
    this.changed();
    const categoryId = this.currentCategoryId();
    const account = this.selectedAccount();
    return account && categoryId
      ? JSON.stringify([
          this.context(),
          account.connectionId,
          account.externalAccountId,
          categoryId,
        ])
      : null;
  });
  private readonly loadedCatalogScope = signal<string | null>(null);
  private readonly catalogLoading = computed(
    () => !!this.catalogScope() && this.loadedCatalogScope() !== this.catalogScope(),
  );
  private readonly categoryAccount = computed(() => {
    const account = this.selectedAccount();
    return account
      ? JSON.stringify([
          account.connectionId,
          account.externalAccountId,
          account.status,
          account.executionMode,
        ])
      : null;
  });
  private readonly loadedCategoryAccount = signal<string | null>(null);
  readonly accountIssue = computed(() =>
    vintedListingAccountIssue(this.selectedAccount(), this.workspaceId()),
  );
  private readonly favoriteDiscountConnectionId = computed(() => {
    const account = this.selectedAccount();
    return account?.marketplace === 'vinted' && account.workspaceId === this.workspaceId()
      ? account.connectionId
      : null;
  });
  private readonly relistingDiscountItemId = computed(() => {
    const source = this.activeSource();
    return source?.mode === 'relist'
      ? (source.entry.externalId ?? undefined)
      : (this.draft()?.relistExternalId ?? undefined);
  });
  private readonly favoriteDiscountScopeKey = computed(() => {
    const context = this.context();
    const connectionId = this.favoriteDiscountConnectionId();
    return context &&
      connectionId &&
      !this.loading() &&
      !this.loadError() &&
      !this.preparingSource()
      ? JSON.stringify([
          context,
          connectionId,
          this.relistingDiscountItemId(),
          this.favoriteDiscountLoadVersion(),
        ])
      : null;
  });
  readonly favoriteDiscountAccount = computed(() => {
    const settings = this.favoriteDiscountSettings();
    return settings?.enabled && settings.scopeKey === this.favoriteDiscountScopeKey()
      ? settings
      : null;
  });
  readonly favoriteDiscountPercent = computed(() => {
    const override = this.favoriteDiscountOverride();
    return override === undefined
      ? (this.favoriteDiscountAccount()?.discountPercent ?? null)
      : override;
  });
  readonly favoriteDiscountPriceCents = computed(() => {
    this.changed();
    try {
      return parseVintedListingPrice(this.form.controls.price.value);
    } catch {
      return null;
    }
  });
  private readonly hasInvalidFavoriteDiscount = computed(() => {
    const value = this.favoriteDiscountOverride();
    return value != null && !validateFavoriteOffer({ type: 'percentage', value });
  });
  private readonly hasVisibleInvalidFavoriteDiscount = computed(
    () => this.favoriteDiscountAccount() !== null && this.hasInvalidFavoriteDiscount(),
  );
  readonly categorySource = computed(() =>
    this.selectedAccount()
      ? vintedListingCategorySource(
          this.categories(),
          this.categoryAccount() === this.loadedCategoryAccount()
            ? this.publicationCategoryIds()
            : new Set(),
        )
      : null,
  );
  readonly priceError = computed(() => {
    this.changed();
    try {
      const price = parseVintedListingPrice(this.form.controls.price.value);
      return price === null
        ? 'Ergänze bitte: Verkaufspreis.'
        : price <= 0
          ? 'Der Verkaufspreis muss größer als 0 € sein.'
          : null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Ungültiger Verkaufspreis.';
    }
  });
  readonly content = computed(() => {
    this.changed();
    try {
      return this.contentSnapshot(true);
    } catch {
      return this.referenceContent();
    }
  });
  readonly contentError = computed(() => {
    this.changed();
    try {
      this.contentSnapshot();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Eine Artikelangabe ist ungültig.';
    }
  });
  readonly missingVariables = computed(() => missingVintedListingVariables(this.content()));
  readonly status = computed(() =>
    this.copyingSale() && this.preparingSource()
      ? 'Verkaufsartikel wird übernommen …'
      : this.saving()
        ? this.progress() || 'Entwurf wird gespeichert …'
        : this.conflict()
          ? 'Versionskonflikt'
          : this.hasUnsavedChanges()
            ? 'Änderungen noch nicht gespeichert'
            : this.draft()
              ? 'Entwurf gespeichert'
              : 'Noch kein Entwurf angelegt',
  );
  readonly hasUnsavedChanges = computed(() =>
    this.activePlannedJob() ? this.hasPlannedRelistingChanges() : this.dirty(),
  );
  readonly canSave = computed(
    () =>
      this.store.canManage() &&
      !this.loading() &&
      !this.catalogLoading() &&
      !this.loadError() &&
      !this.saving() &&
      !this.imageEditing() &&
      !this.preparingPhotos() &&
      !this.preparingSource() &&
      !this.preparingTemplatePhotos() &&
      !this.conflict() &&
      !this.hasVisibleInvalidFavoriteDiscount() &&
      this.dirty(),
  );
  readonly canSelectBrand = computed(
    () =>
      this.store.canManage() &&
      !this.loading() &&
      !!this.context() &&
      this.context() === this.loadedContext &&
      !this.loadError() &&
      !this.saving() &&
      !this.imageEditing() &&
      !this.preparingPhotos() &&
      !this.preparingSource() &&
      !this.conflict(),
  );
  readonly brandScope = computed(() => this.context() ?? 'unavailable');
  private readonly fieldSelectionScope = computed(() => {
    this.changed();
    const connectionId = this.form.controls.connectionId.value;
    const account = this.store.connections().find((value) => value.connectionId === connectionId);
    return JSON.stringify([
      this.context(),
      connectionId,
      account?.externalAccountId,
      account?.workspaceId,
      account?.status,
      account?.executionMode,
      this.currentCategoryId(),
    ]);
  });
  readonly categorySchema = computed(() => {
    const content = this.content();
    if (this.context() !== this.loadedContext) return null;
    return content.categoryId === null
      ? null
      : flipbaseVintedListingFields(
          content.categoryId,
          content.categoryLabel,
          content,
          this.categoryFields.fields(this.selectedAccount()?.connectionId, content.categoryId),
        );
  });
  /** Zusatzfelder der Kategorie aus dem Vinted-Katalog, etwa Rocklänge oder Maße. */
  readonly extraFields = computed(() => {
    const content = this.content();
    if (this.context() !== this.loadedContext || content.categoryId === null) return [];
    return this.categoryFields.extraFields(content.categoryId);
  });
  /** Ob die Kategorie bei Vinted eine Marke hat; Bücher oder Videospiele haben keine. */
  readonly brandAvailable = computed(
    () => this.categorySchema()?.fields.some((field) => field.field === 'brand') ?? true,
  );
  readonly savedBrand = computed<VintedListingBrandSelection | null>(() => {
    const { brandId, brandLabel } = this.content();
    if (validVintedListingBrand({ brandId, brandLabel })) return { brandId, brandLabel };
    return this.brandAvailable() ? this.lastConfirmedBrand() : null;
  });
  private readonly extraValues = signal<{
    readonly categoryId: number;
    readonly values: Readonly<Record<string, string>>;
  } | null>(null);
  changeExtras(values: Readonly<Record<string, string>>): void {
    const categoryId = this.currentCategoryId();
    if (categoryId === null) return;
    this.extraValues.set({ categoryId, values });
    this.markChanged();
  }
  readonly fieldErrors = computed(() => {
    const stored = this.draft()?.images ?? [];
    const images = this.images();
    const photos = images.flatMap((image) => {
      const saved = stored.find((entry) => entry.id === image.key);
      const file = image.originalFile ?? image.file;
      // Bei Vorlagen und Relists werden die Quelldateien erst beim Speichern gelesen.
      if (!file && !saved && image.previewUrl && this.photoScope()) return [];
      return [
        {
          mimeType: file?.type ?? saved?.mimeType ?? '',
          byteSize: file?.size ?? saved?.byteSize ?? 0,
        },
      ];
    });
    const errors = {
      ...validateVintedListingEditor(
        this.content(),
        photos,
        this.categorySchema(),
        images.length - photos.length,
      ),
      ...vintedListingExtraFieldErrors(this.extraFields(), this.content().attributes),
    };
    const categoryId = this.currentCategoryId();
    if (this.relisting() || categoryId === null) return errors;
    const category = this.categories().find((value) => value.id === categoryId);
    if (this.categoryLoading() || this.categoryAccount() !== this.loadedCategoryAccount())
      return { ...errors, category: 'Die Kategorien werden geladen. Warte bitte kurz.' };
    if (category && this.categories().some((value) => value.parentId === categoryId))
      return {
        ...errors,
        category: `Wähle unter „${category.title}“ eine passende Unterkategorie aus.`,
      };
    if (!category || !this.publicationCategoryIds().has(categoryId))
      return {
        ...errors,
        category:
          this.categoryError() ??
          'Diese Kategorie ist im Vinted-Katalog nicht mehr verfügbar. Wähle eine andere Kategorie.',
      };
    return errors;
  });
  readonly listingHealth = computed(() =>
    evaluateVintedListingHealth({
      content: this.content(),
      photoCount: this.images().length,
      fieldErrors: this.fieldErrors(),
      accountIssue: this.accountIssue(),
      schema: this.categorySchema(),
      brandAvailable: this.brandAvailable(),
      relisting: this.relisting(),
    }),
  );
  readonly additionalFieldErrors = computed(() =>
    Object.entries(this.visibleFieldErrors())
      .filter(
        ([field]) =>
          ![
            'title',
            'description',
            'price',
            'category',
            'photos',
            'brand',
            'accessory_department',
            'size',
            'condition',
            'color',
            'material',
            'package',
            ...this.extraFields().map((extra) => extra.key),
          ].includes(field),
      )
      .map(([, message]) => message),
  );
  readonly activePublicationCorrections = computed(() => {
    const corrections = this.publicationCorrections();
    const content = this.content();
    if (!corrections || this.selectedAccount()?.connectionId !== corrections.connectionId)
      return [];
    return corrections.fields.filter(({ field }) => {
      switch (field) {
        case 'category':
          return content.categoryId === corrections.content.categoryId;
        case 'brand':
          return (
            content.brandId === corrections.content.brandId &&
            content.brandLabel === corrections.content.brandLabel
          );
        case 'size':
          return content.sizeId === corrections.content.sizeId;
        case 'condition':
          return content.conditionId === corrections.content.conditionId;
        case 'package':
          return content.packageSizeId === corrections.content.packageSizeId;
        case 'accessory_department':
          return (
            content.attributes['accessory_department'] ===
            corrections.content.attributes['accessory_department']
          );
        default:
          return same(content, corrections.content);
      }
    });
  });
  readonly visibleFieldErrors = computed<Readonly<Record<string, string>>>(() => ({
    ...(this.publicationAttempted() ? this.fieldErrors() : {}),
    ...Object.fromEntries(
      this.activePublicationCorrections().flatMap(({ field, message }) =>
        field ? [[field, message]] : [],
      ),
    ),
  }));
  readonly publicationHint = computed(
    () =>
      this.accountIssue() ??
      (this.currentCategoryId() === null
        ? 'Wähle eine Kategorie, um die passenden Artikelangaben auszufüllen.'
        : this.categorySchema() === null
          ? 'Ergänze die Artikelangaben. Server- und Kontofreigabe werden vor der Veröffentlichung geprüft.'
          : 'Ergänze die markierten Angaben. Server- und Kontofreigabe werden beim Veröffentlichen geprüft.'),
  );
  readonly canSelectFields = computed(() => {
    this.changed();
    return this.canSelectBrand() && this.currentCategoryId() !== null;
  });
  readonly canPreparePublication = computed(() => {
    const draft = this.draft();
    const account = this.store
      .connections()
      .find((value) => value.connectionId === draft?.connectionId);
    return (
      this.canSelectFields() &&
      this.accountIssue() === null &&
      Object.keys(this.fieldErrors()).length === 0 &&
      !this.dirty() &&
      !!draft &&
      draft.workspaceId === this.workspaceId() &&
      draft.connectionId === this.form.controls.connectionId.value &&
      account?.marketplace === 'vinted'
    );
  });
  readonly canStartPublication = computed(
    () =>
      this.canSelectBrand() &&
      !this.selectedAccount()?.accountBanned &&
      !this.categoryLoading() &&
      !this.catalogLoading() &&
      !this.preparingTemplatePhotos() &&
      !this.publication() &&
      !this.backgroundEditor() &&
      !this.loadingBackgroundPhoto() &&
      (!this.activePlannedJob() || this.hasPlannedRelistingChanges()) &&
      !this.hasVisibleInvalidFavoriteDiscount(),
  );
  private readonly publicationScope = computed(() =>
    JSON.stringify([
      this.fieldSelectionScope(),
      this.draft()?.id,
      this.draft()?.revision,
      this.changed(),
    ]),
  );
  readonly packageLabel = computed(() => {
    const content = this.content();
    if (content.packageSizeId === null) return 'Noch nicht festgelegt';
    const selection = this.selectedFields();
    if (
      selection?.categoryId === content.categoryId &&
      selection.fields.includes('package') &&
      selection.values.packageSizeId === content.packageSizeId
    )
      return selection.packageLabel;
    // Aus dem Katalog vorbelegt, etwa mit Vinteds Vorschlag für die Kategorie.
    const label = this.categorySchema()
      ?.fields.find((field) => field.field === 'package')
      ?.choices.find((choice) => choice.id === content.packageSizeId)?.label;
    if (!label) return 'Bereits festgelegt';
    const recommended = recommendedVintedPackageSizeId(
      content.categoryId,
      this.categoryFields.fields(this.selectedAccount()?.connectionId, content.categoryId),
    );
    return recommended === content.packageSizeId ? `${label} (empfohlen)` : label;
  });

  constructor() {
    effect(() => {
      // Echte Auswahlwerte der gewählten Kategorie aus der Datenbank nachladen.
      const scope = this.catalogScope();
      if (scope) untracked(() => void this.loadCurrentCatalog(scope));
    });
    effect(() => {
      const photoDisabled = this.saving() || this.imageEditing();
      const accountDisabled =
        !!this.activePlannedJob() || this.saving() || this.imageEditing() || this.preparingPhotos();
      untracked(() => {
        const controls = [
          { control: this.form.controls.aiPhoto, disabled: photoDisabled },
          { control: this.form.controls.connectionId, disabled: accountDisabled },
        ];
        for (const { control, disabled } of controls) {
          if (control.disabled === disabled) continue;
          if (disabled) control.disable({ emitEvent: false });
          else control.enable({ emitEvent: false });
        }
      });
    });
    effect(() => {
      const context = this.context();
      untracked(() => void this.load(context));
    });
    effect(() => {
      const scope = this.categoryAccount();
      if (scope !== this.requestedCategoryAccount && !this.relisting() && this.canSelectBrand())
        untracked(() => void this.reloadCategories());
    });
    effect((onCleanup) => {
      const scopeKey = this.favoriteDiscountScopeKey();
      const workspaceId = this.workspaceId();
      const connectionId = this.favoriteDiscountConnectionId();
      const itemId = this.relistingDiscountItemId();
      if (!scopeKey || !workspaceId || !connectionId) return;
      let isCurrent = true;
      onCleanup(() => {
        isCurrent = false;
      });
      this.favoriteDiscountSettings.set(null);
      void this.favoriteMessageApi.readListingDiscount({ workspaceId, connectionId }, itemId).then(
        (settings) => {
          if (isCurrent && this.favoriteDiscountScopeKey() === scopeKey)
            this.favoriteDiscountSettings.set({ ...settings, scopeKey });
        },
        () => {
          if (isCurrent && this.favoriteDiscountScopeKey() === scopeKey)
            this.favoriteDiscountSettings.set(null);
        },
      );
    });
    effect(() => {
      const source = this.activeSource();
      const snapshot = this.store.snapshot();
      if (source?.mode !== 'relist' || !snapshot) return;
      const entry = snapshot.publications.items.find(
        (entry) =>
          entry.id === source.entry.id &&
          entry.connectionId === source.entry.connectionId &&
          entry.workspaceId === source.entry.workspaceId,
      );
      untracked(() => {
        const control = this.form.controls.description;
        if (
          !entry ||
          this.loading() ||
          this.preparingSource() ||
          this.loadedContext !== this.context() ||
          this.sourceDescriptionKnown ||
          control.dirty ||
          control.value !== this.sourceDescription
        )
          return;
        const description =
          this.store.cachedListingDescription(entry.connectionId, entry)?.description ??
          entry.text ??
          entry.listingContent?.description ??
          null;
        if (description === null) return;
        control.setValue(description, { emitEvent: false });
        this.sourceDescriptionKnown = true;
        this.sourceDescription = description;
        this.changed.update((value) => value + 1);
      });
    });
    effect(() => {
      const scope = this.fieldSelectionScope();
      const selection = this.fieldSelection();
      if (selection && selection.scopeKey !== scope) untracked(() => this.closeFieldSelection());
      if (this.canSelectFields() && (!selection || selection.scopeKey !== scope))
        untracked(() => this.openFieldSelection());
    });
    effect(() => {
      const opened = this.publication();
      if (opened && (!this.canPreparePublication() || opened.scopeKey !== this.publicationScope()))
        untracked(() => this.closePublication());
    });
    this.form.controls.categoryId.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      const next = this.currentCategoryId();
      if (next === this.previousCategoryId) return;
      if (this.previousCategoryId !== null) {
        const previousLoaded =
          !this.categoryOrigin || this.categoryOrigin.categoryId === this.previousCategoryId;
        if (previousLoaded) {
          this.categoryOrigin = this.contentSnapshot(true, this.previousCategoryId, true);
        }
      }
      this.brandEdited = false;
      this.previousCategoryId = next;
      if (next !== null && !this.catalogScope()) this.syncCategoryControls();
    });
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.markChanged());
    effect(() => {
      const workspaceId = this.workspaceId();
      const replacements = this.photoBackgroundReplacements();
      if (!workspaceId) return;
      const missingIds = [...new Set(Object.values(replacements))].filter(
        (id) => !this.backgroundReplacementUrls()[id] && !this.loadingReplacementIds.has(id),
      );
      if (!missingIds.length) return;
      untracked(() => {
        for (const id of missingIds) {
          this.loadingReplacementIds.add(id);
          void this.imageApi
            .readBackgroundReplacement(workspaceId, id)
            .then((blob) => {
              if (!this.destroyRef.destroyed) this.rememberBackgroundReplacementPreview(id, blob);
            })
            .catch(() => undefined)
            .finally(() => this.loadingReplacementIds.delete(id));
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      this.generation++;
      this.photoUrls.forEach((url) => URL.revokeObjectURL(url));
    });
  }
  readonly listingAiScope = computed(() =>
    JSON.stringify([this.context(), this.selectedAccount()?.connectionId, this.changed()]),
  );
  private readonly aiCategories = computed(() => {
    const categories = this.categories();
    const parents = new Set(categories.map((category) => category.parentId));
    const publishable = this.publicationCategoryIds();
    return categories.filter(
      (category) => publishable.has(category.id) && !parents.has(category.id),
    );
  });
  readonly listingAiMode = computed<ListingAiMode>(() => {
    if (this.relisting() || this.copyingListing() || this.copyingSale()) return 'optimize';
    const content = this.content();
    return content.title.trim() && content.description.trim() ? 'optimize' : 'complete';
  });
  readonly listingAiInput = computed<ListingAiInput | null>(() => {
    const workspaceId = this.workspaceId();
    if (!workspaceId) return null;
    return {
      workspaceId,
      mode: this.listingAiMode(),
      textOnly: this.relisting(),
      content: this.content(),
      photos: this.images(),
      photoScope: this.photoScope(),
      connectionId: this.selectedAccount()?.connectionId ?? null,
      categories: this.aiCategories(),
    };
  });

  applyListingAi(patch: ListingAiPatch): void {
    if (!this.canSelectBrand() || this.publication()) return;
    const controls = this.form.controls;
    for (const field of ['title', 'description'] as const) {
      const value = patch[field];
      if (value) {
        controls[field].markAsDirty();
        controls[field].setValue(value);
      }
    }
    if (this.relisting()) return;
    if (patch.category && !controls.categoryId.value)
      controls.categoryId.setValue(String(patch.category.id));
    if (patch.brand && !controls.brand.value && this.brandAvailable())
      this.selectInlineBrand({ brandId: patch.brand.id, brandLabel: patch.brand.name });
    if (patch.size && !controls.size.value) controls.size.setValue(patch.size);
    if (patch.color && !controls.colors.value) controls.colors.setValue(patch.color);
    if (patch.material && !controls.materials.value) controls.materials.setValue(patch.material);
  }
  selectRelistTiming(timing: 'now' | 'delay' | 'scheduled'): void {
    this.relistTiming.set(timing);
    const schedule = this.relistScheduleForm.getRawValue();
    // Ein neuer Termin startet heute zu den nächsten vollen fünf Minuten.
    if (timing === 'scheduled' && !schedule.date && !schedule.time) {
      const step = 5 * 60_000;
      this.relistScheduleForm.setValue(
        vintedListingScheduleWallTime(
          Math.ceil((Date.now() + 60_000) / step) * step,
          deviceTimeZone(),
        ),
      );
    }
  }
  publishNow(): void {
    this.publicationSchedule.set(null);
    void this.openPublication();
  }
  changeFavoriteDiscount(percent: number | null): void {
    if (
      !this.favoriteDiscountAccount() ||
      this.saving() ||
      Object.is(this.favoriteDiscountPercent(), percent)
    )
      return;
    this.favoriteDiscountOverride.set(percent);
    this.changed.update((value) => value + 1);
    this.dirty.set(true);
  }
  async submitRelisting(): Promise<void> {
    if (
      this.preparingSource() ||
      this.preparingPhotos() ||
      this.saving() ||
      this.publication() ||
      (this.activePlannedJob() && !this.hasPlannedRelistingChanges())
    )
      return;
    this.error.set(null);
    try {
      const scheduled = this.relistTiming() === 'scheduled';
      this.publicationSchedule.set(
        scheduled
          ? {
              ...selectVintedListingSchedule(
                {
                  ...this.relistScheduleForm.getRawValue(),
                  timeZone: deviceTimeZone(),
                },
                Date.now(),
              ),
              latePolicy: 'pause_after_30_minutes',
            }
          : null,
      );
      const source = this.activeSource();
      if (source?.mode === 'relist') {
        if (!this.canStartPublication()) return;
        this.publicationAttempted.set(true);
        const description = this.form.controls.description;
        const descriptionKnown =
          this.sourceDescriptionKnown ||
          description.dirty ||
          description.value !== this.sourceDescription;
        const errors = this.fieldErrors();
        const targetAccount = this.selectedAccount();
        if (
          !targetAccount ||
          this.accountIssue() ||
          errors['title'] ||
          (descriptionKnown && errors['description']) ||
          this.form.invalid
        ) {
          this.focusFirstIssue();
          return;
        }
        const currentOptions = this.photoOptions();
        const hasPerPhotoOptions =
          Object.keys(currentOptions.crops).length > 0 ||
          Object.keys(currentOptions.photoAdjustments ?? {}).length > 0 ||
          Object.keys(currentOptions.backgroundCalm ?? {}).length > 0 ||
          Object.keys(currentOptions.backgroundReplacements ?? {}).length > 0;
        const additionalPhotos = this.images()
          .filter((image) => image.file !== null)
          .map((image) => image.originalFile ?? image.file!);
        const pending = this.relistingSubmission.start({
          entry: source.entry,
          account: targetAccount,
          title: this.form.controls.title.value,
          description: description.value,
          descriptionKnown,
          aiPhoto: this.form.controls.aiPhoto.value,
          photoOptions: currentOptions,
          ...(hasPerPhotoOptions ? { photoKeys: this.images().map((image) => image.key) } : {}),
          ...(currentOptions.backgroundReplacements
            ? { backgroundSourceDigests: Object.fromEntries(this.backgroundSourceDigests) }
            : {}),
          ...(additionalPhotos.length ? { additionalPhotos } : {}),
          schedule: this.publicationSchedule(),
          delaySeconds: this.relistTiming() === 'delay' ? this.relistMinutes() * 60 : 0,
          requestId: this.requestId,
          favoriteDiscountPercent: this.favoriteDiscountForSave(),
        });
        this.preparingSource.set(true);
        if (this.source()) {
          this.closed.emit();
        } else {
          this.dirty.set(false);
          void this.router.navigate(['/marketplaces/vinted/listings']);
        }
        // Fortschritt und Fehler gehören ab jetzt dem appweiten Auftrag, auch nach Destroy.
        await pending.catch(() => undefined);
        return;
      }
      if (this.activePlannedJob() && !this.plannedRelistingDraftChanged()) this.dirty.set(false);
      await this.openPublication();
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Die Planung konnte nicht gespeichert werden.',
      );
    }
  }
  private readPhoto(url: string): Promise<Blob> {
    return this.photoSources.read(url, this.photoScope());
  }
  readonly readTemplatePhoto = async (image: ListingImageDraft): Promise<File> => {
    const blob = await this.readPhoto(image.originalPreviewUrl ?? image.previewUrl);
    return new File([blob], image.fileName, { type: blob.type });
  };
  openSchedule(): void {
    if (this.canStartPublication()) this.planningPublication.set(true);
  }
  schedulePublication(schedule: VintedListingScheduleSelection): void {
    this.planningPublication.set(false);
    this.publicationSchedule.set(schedule);
    void this.openPublication();
  }
  /** Ungespeicherte Eingaben sichern; der Auftrag startet ohne zusätzlichen Bestätigungsschritt. */
  async openPublication(): Promise<void> {
    if (this.catalogLoading() && !(await this.loadCurrentCatalog(this.catalogScope()!))) return;
    if (!this.canStartPublication()) return;
    this.planningPublication.set(false);
    this.publicationAttempted.set(true);
    this.publicationCorrections.set(null);
    if (!this.conflict()) this.error.set(null);
    const accountIssue = this.accountIssue();
    const contentError = this.contentError();
    const fieldErrors = this.fieldErrors();
    if (
      !this.canSelectFields() ||
      accountIssue ||
      contentError ||
      Object.keys(fieldErrors).length
    ) {
      const categoryError = fieldErrors['category'];
      if (
        !this.relisting() &&
        this.currentCategoryId() !== null &&
        categoryError &&
        !accountIssue &&
        !contentError &&
        !fieldErrors['photos']
      ) {
        this.correctPublication([{ field: 'category', message: categoryError }]);
      } else if (this.relisting()) {
        const hiddenIssue = Object.entries(fieldErrors).find(
          ([field]) => !['title', 'description'].includes(field),
        )?.[1];
        this.error.set(accountIssue ?? contentError ?? hiddenIssue ?? null);
        this.focusFirstIssue();
      } else {
        this.focusFirstIssue(
          accountIssue ??
            contentError ??
            Object.values(fieldErrors)[0] ??
            (this.currentCategoryId() === null ? 'Wähle eine Vinted-Kategorie aus.' : null),
        );
      }
      return;
    }
    // Auch unveränderte ältere Entwürfe müssen vor dem Auftrag die eigene Formularversion sichern.
    if (
      this.draft() &&
      (!same(this.content(), this.draft()!.content) ||
        !same(this.photoOptions(), this.draft()!.photoOptions ?? emptyVintedListingPhotoOptions()))
    )
      this.dirty.set(true);
    if (this.dirty()) {
      if (!this.canStartPublication()) return;
      await this.save();
    }
    if (!this.canPreparePublication()) {
      if (!this.error())
        this.error.set(
          this.dirty()
            ? 'Deine Änderungen konnten nicht gespeichert werden. Speichere den Entwurf und versuche es erneut.'
            : 'Der Entwurf konnte nicht für die Veröffentlichung vorbereitet werden. Lade die Seite neu und versuche es erneut.',
        );
      return;
    }
    const draft = this.draft()!;
    const account = this.store
      .connections()
      .find((value) => value.connectionId === draft.connectionId)!;
    this.photoStudioOpen.set(false);
    this.routeRelistSource.set(null);
    this.routePlannedJob.set(null);
    this.publicationAnnouncement.set('');
    this.publication.set({
      scopeKey: this.publicationScope(),
      userId: this.auth.currentUser()!.id,
      draft: structuredClone(draft),
      account: structuredClone(account),
      images: [...this.images()],
    });
    setTimeout(() => {
      const feedback = this.host?.nativeElement.querySelector<HTMLElement>(
        '[data-publication-review]',
      );
      feedback?.focus({ preventScroll: true });
      feedback?.scrollIntoView({ block: 'nearest' });
    });
  }
  closePublication(): void {
    this.publicationBusy.set(false);
    this.publicationIntentLocked.set(false);
    this.publication.set(null);
  }
  correctPublication(
    fields: readonly VintedListingPublicationCorrection[],
    refreshCategories = false,
  ): void {
    this.closePublication();
    this.publicationCorrections.set({
      fields,
      content: this.content(),
      connectionId: this.selectedAccount()?.connectionId,
    });
    if (refreshCategories && fields.some(({ field }) => field === 'category'))
      void this.reloadCategories();
    setTimeout(() =>
      this.host?.nativeElement.querySelector<HTMLElement>('[data-publication-correction]')?.focus(),
    );
  }
  focusPublicationField(field: string | null): void {
    const target = Array.from(
      this.host?.nativeElement.querySelectorAll<HTMLElement>('[data-publication-field]') ?? [],
    ).find((element) => element.dataset['publicationField'] === field);
    const control = target?.querySelector<HTMLElement>(
      'button:not(:disabled), input:not([hidden]):not([type="hidden"]):not(:disabled), textarea:not(:disabled)',
    );
    if (!control) {
      this.focusFirstIssue();
      return;
    }
    control.focus();
    // Der Klick im Hinweis darf die gerade geöffnete Auswahl nicht als Außenklick schließen.
    if (field === 'category') setTimeout(() => control.isConnected && control.click());
  }
  returnToEditor(): void {
    if (this.publicationBusy() || this.publicationIntentLocked()) return;
    this.closePublication();
    setTimeout(() => {
      if (this.modalActions()) this.publicationReturned.emit();
      else
        this.host?.nativeElement.querySelector<HTMLElement>('[data-review-opener] button')?.focus();
    });
  }
  publicationAccepted(job: VintedListingJob): void {
    const opened = this.publication();
    if (
      !opened ||
      !this.canPreparePublication() ||
      opened.scopeKey !== this.publicationScope() ||
      job.workspaceId !== opened.draft.workspaceId ||
      job.draftId !== opened.draft.id ||
      job.connectionId !== opened.draft.connectionId ||
      job.draftRevision !== opened.draft.revision ||
      job.action !== 'publish'
    )
      return;
    this.closePublication();
    this.publicationAnnouncement.set(
      'Die Veröffentlichung wurde beauftragt. Den aktuellen Stand findest Du unter „Laufende Aktionen“.',
    );
    this.publicationSchedule.set(null);
    this.jobRefresh.update((value) => value + 1);
    if (this.source() || this.plannedJob()) {
      this.waitingPlan.set(null);
      this.closed.emit();
      return;
    }
    if (this.routeRelisting() || this.routeEditingPlan() || this.copyingListing()) {
      const entry = this.templateEntry();
      const userId = this.auth.currentUser()?.id;
      if (this.copyingListing() && entry && userId && job.relistExternalId) {
        try {
          // Der Kleiderschrank zeigt den Artikel bis zur Bestätigung als „wird neu eingestellt“.
          this.operations.acceptRelisting(entry, job, opened.draft, userId);
        } catch {
          // Die Auftragsübersicht zeigt den Stand auch ohne Kleiderschrank-Markierung.
        }
      }
      if (this.copyingListing() && entry && entry.connectionId !== job.connectionId) {
        const source = this.store
          .connections()
          .find((account) => account.connectionId === entry.connectionId);
        // Aus gesperrten Konten neu eingestellte Inserate verschwinden aus dem Kleiderschrank.
        if (source?.accountBanned === true)
          void this.store.markBannedListingReposted(entry).catch(() => undefined);
      }
      this.waitingPlan.set(null);
      this.plannedRelistingBaseline.set(null);
      this.dirty.set(false);
      this.publicationBusy.set(false);
      void this.router.navigate(['/marketplaces/vinted/listings']);
      return;
    }
    // Der Entwurf bleibt in der Übersicht sichtbar und zeigt dort den Stand, bis Vinted bestätigt.
    this.publicationBusy.set(false);
    void this.router.navigate(['/marketplaces/vinted/listing-drafts']);
  }
  openBrandSelection(): void {
    if (this.canSelectBrand()) this.brandSelectionContext.set(this.context());
  }
  openFieldSelection(): void {
    if (!this.canSelectFields()) return;
    this.fieldSelection.set({
      scopeKey: this.fieldSelectionScope(),
      connectionId: this.form.controls.connectionId.value ?? '',
      categoryId: this.currentCategoryId()!,
      content: this.content(),
    });
  }
  closeFieldSelection(): void {
    this.fieldSelection.set(null);
  }
  textLimitHelp(field: 'title' | 'description'): string {
    this.changed();
    const schema = this.categorySchema();
    const maximum = field === 'title' ? schema?.titleMaxLength : schema?.descriptionMaxLength;
    const length = this.form.controls[field].value.length;
    return maximum == null ? `${length} Zeichen` : `${length} von ${maximum} Zeichen.`;
  }
  selectFields(selection: VintedListingFieldSelection, keepOpen = false): void {
    const opened = this.fieldSelection();
    if (!opened || !this.canSelectFields() || opened.scopeKey !== this.fieldSelectionScope())
      return;
    try {
      const content = applyVintedListingFieldSelection(this.content(), selection);
      if (selection.fields.includes('size'))
        this.form.controls.size.setValue(content.sizeLabel, { emitEvent: false });
      if (selection.fields.includes('condition'))
        this.form.controls.condition.setValue(content.conditionLabel, { emitEvent: false });
      if (selection.fields.includes('color'))
        this.form.controls.colors.setValue(content.colorLabels.join(', '), { emitEvent: false });
      if (selection.fields.includes('material'))
        this.form.controls.materials.setValue(content.materialLabels.join(', '), {
          emitEvent: false,
        });
      const previous = this.selectedFields();
      const mergedFields: readonly VintedListingSelectionField[] = [
        ...new Set([
          ...(previous?.categoryId === selection.categoryId ? previous.fields : []),
          ...selection.fields,
        ]),
      ];
      const has = (field: VintedListingSelectionField) => mergedFields.includes(field);
      this.selectedFields.set({
        categoryId: selection.categoryId,
        localIds: !this.categoryFields.fields(
          this.selectedAccount()?.connectionId,
          selection.categoryId,
        ),
        fields: mergedFields,
        values: {
          attributes: has('accessory_department')
            ? Object.fromEntries(
                Object.entries(content.attributes).filter(
                  ([key]) => key === 'accessory_department' || key === 'accessory_department_label',
                ),
              )
            : {},
          sizeId: has('size') ? content.sizeId : null,
          sizeLabel: has('size') ? content.sizeLabel : '',
          conditionId: has('condition') ? content.conditionId : null,
          conditionLabel: has('condition') ? content.conditionLabel : '',
          colorIds: has('color') ? content.colorIds : [],
          colorLabels: has('color') ? content.colorLabels : [],
          materialIds: has('material') ? content.materialIds : [],
          materialLabels: has('material') ? content.materialLabels : [],
          packageSizeId: has('package') ? content.packageSizeId : null,
        },
        packageLabel: selection.fields.includes('package')
          ? selection.packageLabel
          : (previous?.packageLabel ?? ''),
      });
      this.markChanged();
      if (!keepOpen) this.closeFieldSelection();
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Die Auswahl konnte nicht übernommen werden.',
      );
    }
  }
  closeBrandSelection(): void {
    this.brandSelectionContext.set(null);
  }
  selectBrand(selection: VintedListingBrandSelection): void {
    if (
      !this.canSelectBrand() ||
      !this.brandSelectionContext() ||
      this.brandSelectionContext() !== this.context() ||
      !validVintedListingBrand(selection)
    )
      return;
    this.form.controls.brand.setValue(selection.brandLabel, { emitEvent: false });
    this.selectedBrand.set({ ...selection, categoryId: this.currentCategoryId() });
    this.lastConfirmedBrand.set({ brandId: selection.brandId, brandLabel: selection.brandLabel });
    this.brandEdited = false;
    this.markChanged();
    this.closeBrandSelection();
  }
  selectInlineBrand(selection: VintedListingBrandSelection): void {
    this.openBrandSelection();
    this.selectBrand(selection);
  }
  editBrand(label: string): void {
    this.brandEdited = true;
    this.selectedBrand.set(null);
    if (!label) this.lastConfirmedBrand.set(null);
    this.form.controls.brand.setValue(label);
  }
  changeImages(images: readonly ListingImageDraft[]): void {
    const previous = this.images();
    const changed =
      images.length !== previous.length ||
      images.some(
        (image, index) =>
          image.key !== previous[index]?.key ||
          image.file !== previous[index]?.file ||
          image.storagePath !== previous[index]?.storagePath ||
          image.fileName !== previous[index]?.fileName,
      );
    this.images.set(images);
    if (changed) this.markChanged();
  }
  applyTemplate(templateContent: VintedListingContent): void {
    const content = { ...templateContent, aiPhoto: this.form.controls.aiPhoto.value };
    this.referenceContent.set(content);
    this.patch(content, this.form.controls.connectionId.value);
    this.markChanged();
  }
  setImageEditing(editing: boolean): void {
    this.imageEditing.set(editing);
  }
  /** Speichert ausschließlich auf ausdrücklichen Wunsch; die geöffnete Seite bleibt bestehen. */
  async save(): Promise<void> {
    if (this.catalogLoading() && !(await this.loadCurrentCatalog(this.catalogScope()!))) return;
    this.saveAttempted.set(true);
    if (this.activeSave) return this.activeSave;
    if (
      !this.context() ||
      this.loading() ||
      this.loadError() ||
      this.conflict() ||
      this.preparingTemplatePhotos() ||
      this.imageEditing() ||
      this.hasVisibleInvalidFavoriteDiscount() ||
      !this.dirty()
    )
      return;
    const context = this.loadedContext;
    const generation = this.generation;
    const change = this.changed();
    this.saving.set(true);
    this.error.set(null);
    const task = this.persist(generation, change);
    this.activeSave = task;
    await task;
    if (this.activeSave === task) this.activeSave = null;
    if (!this.current(generation, context)) return;
    this.saving.set(false);
    this.progress.set('');
  }
  /**
   * Legt aus einem bereits veröffentlichten Entwurf einen neuen Entwurf mit den aktuellen Eingaben
   * und Originalfotos an. Der bisherige Entwurf und sein Auftrag bleiben unverändert.
   */
  async copyAsNewDraft(): Promise<void> {
    if (this.catalogLoading() && !(await this.loadCurrentCatalog(this.catalogScope()!))) return;
    const original = this.draft();
    if (
      !original ||
      this.activeSource() ||
      this.activePlannedJob() ||
      this.activeSave ||
      this.saving() ||
      this.imageEditing() ||
      this.hasVisibleInvalidFavoriteDiscount() ||
      !this.canSelectBrand()
    )
      return;
    const context = this.loadedContext;
    const generation = this.generation;
    this.saving.set(true);
    this.error.set(null);
    let copyId: string | null = null;
    const task = (async () => {
      const keys = new Map<string, string>();
      const images: ListingImageDraft[] = [];
      for (const [index, image] of this.images().entries()) {
        this.progress.set(`Foto ${index + 1} von ${this.images().length} wird kopiert …`);
        // Gespeichert ist immer das unveränderte Original; Zuschnitt bleibt ein Parameter.
        const file =
          image.originalFile ??
          (image.crop ? null : image.file) ??
          (await this.imageApi.renamedFile(original, image.key, image.fileName));
        if (!this.current(generation, context)) return;
        const key = crypto.randomUUID();
        keys.set(image.key, key);
        images.push({
          ...image,
          key,
          storagePath: null,
          file: image.file ?? file,
          originalFile: file,
        });
      }
      const remapByPhotoKey = <T>(entries: Readonly<Record<string, T>>): Record<string, T> =>
        Object.fromEntries(
          Object.entries(entries).flatMap(([key, value]) =>
            keys.has(key) ? [[keys.get(key)!, value]] : [],
          ),
        );
      this.perPhotoAdjustments.update(remapByPhotoKey);
      this.photoBackgroundCalm.update(remapByPhotoKey);
      this.photoBackgroundReplacements.update(remapByPhotoKey);
      this.backgroundCalmError.set(null);
      this.closePublication();
      this.favoriteDiscountOverride.set(this.favoriteDiscountForSave());
      this.draft.set(null);
      this.form.controls.aiPhoto.setValue(false, { emitEvent: false });
      this.requestId = crypto.randomUUID();
      this.images.set(images);
      this.dirty.set(true);
      this.changed.update((value) => value + 1);
      await this.persist(generation, this.changed());
      const copy = this.draft();
      if (this.current(generation, context) && !this.error() && copy && copy.id !== original.id)
        copyId = copy.id;
    })().catch((error: unknown) => {
      if (this.current(generation, context))
        this.error.set(
          error instanceof Error ? error.message : 'Der Entwurf konnte nicht kopiert werden.',
        );
    });
    this.activeSave = task;
    await task;
    if (this.activeSave === task) this.activeSave = null;
    if (!this.current(generation, context)) return;
    this.saving.set(false);
    this.progress.set('');
    if (copyId) await this.router.navigate(['/marketplaces/vinted/listing-drafts', copyId]);
  }
  async reload(): Promise<void> {
    if (this.saving()) return;
    if (
      this.hasUnsavedChanges() &&
      !(await this.dialog.frage({
        titel: 'Aktuellen Entwurf laden?',
        text: 'Deine noch nicht gespeicherten Eingaben werden durch den gespeicherten Stand ersetzt.',
        bestaetigenText: 'Stand laden',
      }))
    )
      return;
    const context = this.context();
    const id = this.draft()?.id ?? this.params().get('draftId');
    await this.load(context, true, id);
  }
  async canLeave(): Promise<boolean> {
    if (this.publicationBusy() || this.publicationIntentLocked()) return false;
    if (this.activeSave) await this.activeSave;
    if (this.routeRelisting()) return true;
    const confirmed =
      (!this.hasUnsavedChanges() && !this.imageEditing()) ||
      (await this.dialog.frage({
        titel: 'Entwurf verwerfen?',
        text: 'Deine letzten Änderungen sind noch nicht gespeichert. Wenn Du die Seite verlässt, gehen diese Eingaben verloren.',
        bestaetigenText: 'Entwurf verwerfen',
        abbrechenText: 'Weiter bearbeiten',
        keepEditingPrimary: true,
      }));
    if (!confirmed) return false;
    const waiting = this.waitingPlan();
    if (waiting && !this.plannedJob()) {
      try {
        await this.jobsApi.editPlan(waiting, false);
        this.waitingPlan.set(null);
      } catch (error) {
        this.error.set(
          error instanceof Error ? error.message : 'Die Planung konnte nicht fortgesetzt werden.',
        );
        return false;
      }
    }
    return true;
  }
  /** Das Relisting hat keinen gespeicherten Entwurf; Abbrechen verwirft die Eingaben ohne Rückfrage. */
  private async canCloseRelisting(): Promise<boolean> {
    if (this.publicationBusy() || this.publicationIntentLocked()) return false;
    if (this.activeSave) await this.activeSave;
    return true;
  }
  async cancel(): Promise<void> {
    if (this.source() || this.plannedJob()) {
      const closable =
        this.source()?.mode === 'relist' ? await this.canCloseRelisting() : await this.canLeave();
      if (closable) {
        const waiting = this.waitingPlan();
        if (waiting) {
          try {
            await this.jobsApi.editPlan(waiting, false);
            this.waitingPlan.set(null);
          } catch (error) {
            this.error.set(
              error instanceof Error
                ? error.message
                : 'Die Planung konnte nicht fortgesetzt werden.',
            );
            return;
          }
        }
        this.closed.emit();
      }
      return;
    }
    if (this.routeRelisting() || this.routeEditingPlan()) {
      await this.router.navigate(['/marketplaces/vinted/listings']);
      return;
    }
    await this.router.navigate([
      this.copyingListing()
        ? '/marketplaces/vinted/listings'
        : this.copyingSale()
          ? '/marketplaces/vinted/sales'
          : '/marketplaces/vinted/listing-drafts',
    ]);
  }
  beforeUnload(event: BeforeUnloadEvent): void {
    if (
      this.hasUnsavedChanges() ||
      this.saving() ||
      this.imageEditing() ||
      this.publicationBusy() ||
      this.publicationIntentLocked()
    ) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  private categoryConnectionId: string | null = null;
  private requestedCategoryAccount: string | null = null;
  private categoryLoadVersion = 0;
  private markChanged(): void {
    if (!this.loading() && !this.loadError()) {
      const selection = this.selectedBrand();
      if (selection && selection.brandLabel !== this.form.controls.brand.value)
        this.selectedBrand.set(null);
      const fields = this.selectedFields();
      if (fields) {
        if (fields.categoryId !== this.currentCategoryId()) this.selectedFields.set(null);
        else
          this.selectedFields.set({
            ...fields,
            fields: fields.fields.filter((field) => {
              switch (field) {
                case 'accessory_department':
                  return true;
                case 'size':
                  return fields.values.sizeLabel === this.form.controls.size.value;
                case 'condition':
                  return fields.values.conditionLabel === this.form.controls.condition.value;
                case 'color':
                  return same(fields.values.colorLabels, labels(this.form.controls.colors.value));
                case 'material':
                  return same(
                    fields.values.materialLabels,
                    labels(this.form.controls.materials.value),
                  );
                case 'package':
                  return true;
              }
            }),
          });
      }
      this.changed.update((value) => value + 1);
      this.dirty.set(true);
    }
    if (!this.relisting() && this.form.controls.connectionId.value !== this.categoryConnectionId)
      void this.reloadCategories();
  }
  private current(generation: number, context = this.loadedContext): boolean {
    return (
      !this.destroyRef.destroyed &&
      generation === this.generation &&
      context !== null &&
      context === this.context()
    );
  }
  private async load(
    context: string | null,
    force = false,
    idOverride: string | null = null,
  ): Promise<void> {
    if (!force && context === this.loadedContext) return;
    this.loadedContext = context;
    this.closeBrandSelection();
    this.closeFieldSelection();
    this.closePublication();
    this.photoStudioOpen.set(false);
    this.routeRelistSource.set(null);
    this.routePlannedJob.set(null);
    this.publicationAnnouncement.set('');
    this.publicationSchedule.set(null);
    this.planningPublication.set(false);
    this.plannedRelistingBaseline.set(null);
    const generation = ++this.generation;
    this.favoriteDiscountLoadVersion.set(generation);
    this.activeSave = null;
    this.loading.set(true);
    this.publicationAttempted.set(false);
    this.publicationCorrections.set(null);
    this.saveAttempted.set(false);
    this.imageEditing.set(false);
    this.preparingPhotos.set(false);
    this.preparingSource.set(false);
    this.preparingTemplatePhotos.set(false);
    this.templateEntry.set(null);
    this.sourcePrepared = false;
    this.sourceDescriptionKnown = false;
    this.sourceDescription = '';
    this.photoSize.set(null);
    this.photoFilter.set('none');
    this.photoBorder.set('none');
    this.photoAdjustments.set(emptyVintedListingPhotoAdjustment());
    this.perPhotoAdjustments.set({});
    this.photoBackgroundCalm.set({});
    this.photoBackgroundReplacements.set({});
    this.backgroundSourceDigests.clear();
    this.backgroundEditor.set(null);
    this.loadingBackgroundPhoto.set(false);
    this.savingBackgroundPhoto.set(false);
    this.backgroundPhotoError.set(null);
    this.backgroundPhotoStatus.set('');
    this.loadedBackgroundMasks.set({});
    this.calmingBackground.set(false);
    this.backgroundCalmError.set(null);
    this.selectedPhotoIndex.set(0);
    this.photoEditTarget.set('all');
    this.croppingPhotoKey.set(null);
    this.croppingPhotoFile.set(null);
    this.loadingCropPhoto.set(false);
    this.cropPhotoError.set(null);
    this.draft.set(null);
    this.favoriteDiscountOverride.set(undefined);
    this.favoriteDiscountSettings.set(null);
    this.images.set([]);
    this.categories.set([]);
    this.error.set(null);
    this.loadError.set(null);
    this.copyPhotoError.set(null);
    this.categoryError.set(null);
    this.categoryLoading.set(false);
    this.conflict.set(false);
    this.dirty.set(false);
    this.saving.set(false);
    this.referenceContent.set(emptyVintedListingContent());
    this.patch(emptyVintedListingContent(), null);
    this.requestId = crypto.randomUUID();
    if (!context) {
      this.loading.set(false);
      return;
    }
    const workspaceId = this.workspaceId()!;
    try {
      let plan = this.plannedJob();
      const routeJobId = this.params().get('jobId');
      if (!plan && routeJobId) {
        const navigation = this.templateNavigation;
        if (
          navigation instanceof VintedListingRelistPlanNavigation &&
          navigation.userId === this.auth.currentUser()?.id &&
          navigation.job.workspaceId === workspaceId &&
          navigation.job.id === routeJobId
        ) {
          plan = navigation.job;
        } else {
          const plans = await this.jobsApi.listWorkspaceRelistingPlans(workspaceId);
          if (!this.current(generation, context)) return;
          const found = plans.find((candidate) => candidate.job.id === routeJobId);
          if (!found)
            throw new Error(
              'Das geplante Relisting wurde nicht gefunden oder ist bereits abgeschlossen.',
            );
          plan = found.job;
        }
        this.routePlannedJob.set(plan);
      }
      const id = idOverride ?? plan?.draftId ?? this.params().get('draftId');
      if (plan) {
        let paused = this.waitingPlan();
        if (!paused) {
          paused = await this.jobsApi.editPlan(plan, true);
          if (!this.current(generation, context)) {
            await this.jobsApi.editPlan(paused, false);
            return;
          }
          this.waitingPlan.set(paused);
        }
        if (paused.scheduledAt) {
          this.relistTiming.set('scheduled');
          const date = new Date(paused.scheduledAt);
          this.relistScheduleForm.setValue({
            date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
            time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
          });
        } else {
          const delayMinutes = (paused.relistDelaySeconds ?? 0) / 60;
          const delay = this.relistMinuteOptions.some(({ value }) => value === delayMinutes);
          this.relistTiming.set(delay ? 'delay' : 'now');
          this.relistMinutes.set(delay ? delayMinutes : 5);
          this.relistScheduleForm.reset();
        }
      }
      let source = this.source();
      const routeConnectionId = this.params().get('connectionId');
      const routeEntryId = this.params().get('entryId');
      if (!source && !id && routeConnectionId && routeEntryId) {
        const account = this.store
          .connections()
          .find(
            (candidate) =>
              candidate.workspaceId === workspaceId &&
              candidate.connectionId === routeConnectionId &&
              candidate.marketplace === 'vinted',
          );
        if (!account) throw new Error('Das Vinted-Konto dieses Inserats ist nicht mehr verfügbar.');
        const matches = (entry: MarketplaceEntry) =>
          entry.id === routeEntryId &&
          entry.workspaceId === workspaceId &&
          entry.connectionId === account.connectionId;
        const navigation = this.templateNavigation;
        const fromNavigation =
          navigation instanceof VintedListingRelistNavigation &&
          navigation.userId === this.auth.currentUser()?.id &&
          matches(navigation.entry);
        const entry = fromNavigation
          ? navigation.entry
          : await this.marketplaceApi.readPublication(
              { workspaceId, connectionId: account.connectionId },
              routeEntryId,
            );
        if (!this.current(generation, context)) return;
        if (!entry || !matches(entry) || !entry.externalId || entry.publicationState === 'draft')
          throw new Error('Das Inserat konnte nicht zum Relisten geladen werden.');
        source = { entry, mode: 'relist' };
        this.routeRelistSource.set(source);
      }
      if (!id && this.copyingSale()) {
        const connectionId = this.query().get('connectionId');
        const account = this.store
          .connections()
          .find(
            (account) =>
              account.connectionId === connectionId &&
              account.workspaceId === workspaceId &&
              account.status === 'connected' &&
              account.executionMode === 'cloud',
          );
        if (!account || this.query().get('workspaceId') !== workspaceId)
          throw new Error('Wähle das verbundene Vinted-Konto dieses Verkaufs aus.');
        let copied = await this.soldItems.read(
          { workspaceId, connectionId: account.connectionId },
          this.query().get('copySaleId')!,
          this.query().get('copyItemId') ?? '',
        );
        if (!this.current(generation, context)) return;
        this.copyPhotoError.set(copied.photoError ?? null);
        const content = { ...copied.content, aiPhoto: false };
        this.referenceContent.set(content);
        this.patch(content, account.connectionId);
        this.images.set(
          copied.files.map((file) => {
            const previewUrl = URL.createObjectURL(file);
            this.photoUrls.add(previewUrl);
            return {
              key: crypto.randomUUID(),
              storagePath: null,
              file,
              fileName: file.name,
              previewUrl,
            };
          }),
        );
        this.changed.update((value) => value + 1);
        this.dirty.set(true);
        if (copied.needsCurrent) {
          this.loading.set(false);
          this.preparingSource.set(true);
          try {
            const token = this.auth.session()?.access_token;
            if (!token || !account.externalAccountId) throw new Error('Die Kontoverbindung fehlt.');
            copied = await this.soldItems.refresh(
              { workspaceId, connectionId: account.connectionId },
              this.query().get('copySaleId')!,
              this.query().get('copyItemId') ?? '',
              account.externalAccountId,
              token,
              copied,
            );
            if (!this.current(generation, context)) return;
            this.copyPhotoError.set(copied.photoError ?? null);
            const content = { ...copied.content, aiPhoto: this.form.controls.aiPhoto.value };
            this.referenceContent.set(content);
            this.patch(content, account.connectionId);
            this.photoUrls.forEach((url) => URL.revokeObjectURL(url));
            this.photoUrls.clear();
            this.images.set(
              copied.files.map((file) => {
                const previewUrl = URL.createObjectURL(file);
                this.photoUrls.add(previewUrl);
                return {
                  key: crypto.randomUUID(),
                  storagePath: null,
                  file,
                  fileName: file.name,
                  previewUrl,
                };
              }),
            );
            this.changed.update((value) => value + 1);
          } catch (error) {
            if (this.current(generation, context))
              this.error.set(
                error instanceof Error
                  ? error.message
                  : 'Der Verkaufsartikel konnte nicht vollständig geladen werden.',
              );
          } finally {
            if (this.current(generation, context)) this.preparingSource.set(false);
          }
        }
      } else if (!id && this.copyingListing()) {
        const entryId = this.query().get('templateListingId');
        const connectionId = this.query().get('connectionId');
        const account = this.store
          .connections()
          .find(
            (account) =>
              account.workspaceId === workspaceId &&
              account.connectionId === connectionId &&
              account.marketplace === 'vinted',
          );
        if (!entryId || !account || this.query().get('workspaceId') !== workspaceId)
          throw new Error('Das Vinted-Konto dieser Vorlage ist nicht mehr verfügbar.');
        const matches = (entry: MarketplaceEntry) =>
          entry.id === entryId &&
          entry.workspaceId === workspaceId &&
          entry.connectionId === account.connectionId;
        const navigation = this.templateNavigation;
        const fromNavigation =
          navigation instanceof VintedListingTemplateNavigation &&
          navigation.userId === this.auth.currentUser()?.id &&
          matches(navigation.entry);
        const entry = fromNavigation
          ? navigation.entry
          : await this.marketplaceApi.readPublication(
              { workspaceId, connectionId: account.connectionId },
              entryId,
            );
        if (!this.current(generation, context)) return;
        if (!entry || !matches(entry) || entry.publicationState === 'draft')
          throw new Error('Das gespeicherte Inserat konnte nicht als Vorlage geladen werden.');
        this.templateEntry.set(entry);
        const description =
          this.store.cachedListingDescription(account.connectionId, entry)?.description ?? null;
        const content = { ...vintedListingSourceContent(entry, description), aiPhoto: false };
        this.referenceContent.set(content);
        this.patch(content, account.connectionId);
        this.dirty.set(true);
        this.changed.update((value) => value + 1);
        // Navigationsdaten können unvollständig sein oder abgelaufene signierte URLs enthalten.
        if (entry.externalId && (fromNavigation || entry.listingPhotosEdited))
          void this.loadTemplateSource(entry, description, generation, context);
        else this.setListingSourcePhotos(this.entryPhotos(entry));
      } else if (source) {
        if (source.entry.workspaceId !== workspaceId)
          throw new Error('Der Arbeitsbereich hat sich geändert.');
        const description =
          this.store.cachedListingDescription(source.entry.connectionId, source.entry)
            ?.description ?? null;
        const content = {
          ...vintedListingSourceContent(source.entry, description),
          aiPhoto: false,
        };
        this.sourceDescriptionKnown =
          description !== null || source.entry.text !== null || !!source.entry.listingContent;
        this.sourceDescription = content.description;
        this.referenceContent.set(content);
        this.patch(content, source.entry.connectionId);
        const originals =
          source.entry.listingPhotosEdited && source.entry.externalId
            ? await this.originals.read(
                { workspaceId, connectionId: source.entry.connectionId },
                source.entry.externalId,
              )
            : null;
        if (!this.current(generation, context)) return;
        this.setListingSourcePhotos(originals ?? this.entryPhotos(source.entry));
        this.dirty.set(true);
        this.loading.set(false);
        return;
      } else if (id) {
        const draft = await this.api.load(workspaceId, id);
        if (!this.current(generation, context)) return;
        const images = await this.imageApi.previews(draft);
        if (!this.current(generation, context)) return;
        this.draft.set(draft);
        this.favoriteDiscountOverride.set(draft.favoriteDiscountPercent);
        this.referenceContent.set(draft.content);
        this.patch(draft.content, draft.connectionId);
        this.images.set(images);
        this.photoSize.set(draft.photoOptions?.resize ?? null);
        this.photoFilter.set(draft.photoOptions?.filter ?? 'none');
        this.photoBorder.set(draft.photoOptions?.border ?? 'none');
        this.photoAdjustments.set(
          draft.photoOptions?.adjustments ?? emptyVintedListingPhotoAdjustment(),
        );
        this.perPhotoAdjustments.set(draft.photoOptions?.photoAdjustments ?? {});
        this.photoBackgroundCalm.set(draft.photoOptions?.backgroundCalm ?? {});
        this.photoBackgroundReplacements.set(draft.photoOptions?.backgroundReplacements ?? {});
        if (plan) {
          this.plannedRelistingBaseline.set({
            draft: this.plannedRelistingDraftState(),
            timing: this.plannedRelistingTimingState(),
          });
        }
      } else {
        const requestedId = this.route.snapshot.queryParamMap?.get('connectionId');
        const requestedWorkspace = this.route.snapshot.queryParamMap?.get('workspaceId');
        const requestedAccount =
          requestedId && requestedWorkspace === workspaceId
            ? this.store
                .connections()
                .find(
                  (account) =>
                    account.connectionId === requestedId && account.workspaceId === workspaceId,
                )
            : null;
        this.form.controls.connectionId.setValue(
          requestedId
            ? (requestedAccount?.connectionId ?? null)
            : (this.store.selectedConnection()?.connectionId ?? null),
          { emitEvent: false },
        );
        if (requestedId && !requestedAccount)
          this.error.set(
            'Das ausgewählte Vinted-Konto ist nicht mehr verfügbar. Wähle ein Konto für diesen Arbeitsbereich.',
          );
        const staged = this.mediaLibrary.consumeStagedForNewListing();
        if (staged.length) {
          const downloaded: File[] = [];
          for (const asset of staged.slice(0, 20)) {
            try {
              downloaded.push(await this.mediaLibrary.downloadAsFile(asset));
            } catch {
              // Fehlende Einzelbilder überspringen, restliche übernehmen.
            }
            if (!this.current(generation, context)) return;
          }
          if (downloaded.length) {
            this.addMediaLibraryPhotos({ files: downloaded, includesAi: false });
          }
        }
      }
    } catch (error) {
      if (this.current(generation, context))
        this.loadError.set(
          error instanceof Error ? error.message : 'Der Entwurf konnte nicht geladen werden.',
        );
    }
    if (!this.current(generation, context)) return;
    this.loading.set(false);
    await this.reloadCategories();
  }
  private entryPhotos(entry: MarketplaceEntry, providerUrls?: readonly string[]) {
    const urls =
      providerUrls ??
      (entry.imageUrls?.length ? entry.imageUrls : entry.imageUrl ? [entry.imageUrl] : []);
    return urls.map((previewUrl, index) => ({ previewUrl, fileName: `photo-${index + 1}.jpg` }));
  }

  private setListingSourcePhotos(
    photos: readonly Pick<ListingImageDraft, 'previewUrl' | 'fileName'>[],
  ): void {
    this.images.set(
      photos.map(({ previewUrl, fileName }) => ({
        key: crypto.randomUUID(),
        storagePath: null,
        file: null,
        fileName,
        previewUrl,
      })),
    );
  }

  private async loadTemplateSource(
    entry: MarketplaceEntry,
    description: string | null,
    generation: number,
    context: string,
  ): Promise<void> {
    if (!entry.externalId) return;
    const revision = this.changed();
    this.preparingTemplatePhotos.set(true);
    try {
      const source = await this.originals.readSource(
        { workspaceId: entry.workspaceId, connectionId: entry.connectionId },
        entry.externalId,
      );
      if (!this.current(generation, context)) return;
      if (!source) {
        const photos = this.entryPhotos(entry, entry.providerImageUrls);
        if (!photos.length && entry.listingPhotosEdited)
          throw new Error('Die Vorlage enthält keine Fotos. Du kannst Fotos hinzufügen.');
        this.setListingSourcePhotos(photos);
        this.changed.update((value) => value + 1);
        return;
      }
      if (!entry.listingContent && this.changed() === revision) {
        const content = {
          ...vintedListingSourceContent({ ...entry, listingContent: source.content }, description),
          aiPhoto: false,
        };
        this.referenceContent.set(content);
        this.patch(content, this.form.controls.connectionId.value);
      }
      const photos = await this.imageApi.previews(source);
      if (!this.current(generation, context)) return;
      this.setListingSourcePhotos(photos);
      this.changed.update((value) => value + 1);
    } catch (error) {
      if (this.current(generation, context))
        this.toast.error(
          error instanceof Error
            ? error.message
            : 'Die Originalfotos konnten nicht geladen werden.',
        );
    } finally {
      if (this.current(generation, context)) this.preparingTemplatePhotos.set(false);
    }
  }

  async reloadCategories(): Promise<void> {
    if (!this.canSelectBrand() || this.relisting()) return;
    const connectionId = this.form.controls.connectionId.value;
    const scope = this.categoryAccount();
    this.requestedCategoryAccount = scope;
    this.categoryConnectionId = connectionId;
    const version = ++this.categoryLoadVersion;
    const generation = this.generation,
      context = this.loadedContext;
    const isCurrent = () =>
      version === this.categoryLoadVersion &&
      this.current(generation, context) &&
      this.form.controls.connectionId.value === connectionId &&
      this.categoryAccount() === scope;
    this.categoryLoading.set(true);
    this.categoryError.set(null);
    this.publicationCategoryIds.set(new Set());
    this.loadedCategoryAccount.set(scope);
    try {
      if (!connectionId) return;
      const snapshot = await this.liveCategoryApi.readPublicationSnapshot(connectionId);
      if (isCurrent()) {
        this.categories.set(snapshot.categories);
        this.publicationCategoryIds.set(snapshot.publishableCategoryIds);
      }
    } catch {
      if (isCurrent())
        this.categoryError.set(
          'Der Vinted-Katalog konnte nicht geladen werden. Deine Eingaben bleiben erhalten.',
        );
    } finally {
      if (isCurrent()) this.categoryLoading.set(false);
    }
  }
  readonly photoOptions = computed<VintedListingPhotoOptions>(() => {
    const globalAdj = this.photoAdjustments();
    const currentImages = this.images();
    const calmMap = this.photoBackgroundCalm();
    const replacements = this.photoBackgroundReplacements();
    const perPhoto = Object.fromEntries(
      currentImages.flatMap((image) => {
        const adj = this.perPhotoAdjustments()[image.key];
        return adj && !isNeutralVintedListingPhotoAdjustment(adj) ? [[image.key, adj]] : [];
      }),
    );
    const backgroundCalm = Object.fromEntries(
      currentImages.flatMap((image) => {
        const calm = calmMap[image.key];
        return calm && calm.strength > 0 ? [[image.key, calm]] : [];
      }),
    );
    const backgroundReplacements = Object.fromEntries(
      currentImages.flatMap((image) => {
        const replacement = replacements[image.key];
        return replacement ? [[image.key, replacement]] : [];
      }),
    );
    return {
      resize: this.photoSize(),
      ...(this.photoFilter() !== 'none' ? { filter: this.photoFilter() } : {}),
      ...(this.photoBorder() !== 'none' ? { border: this.photoBorder() } : {}),
      crops: Object.fromEntries(
        currentImages.flatMap((image) => (image.crop ? [[image.key, image.crop]] : [])),
      ),
      ...(!isNeutralVintedListingPhotoAdjustment(globalAdj) ? { adjustments: globalAdj } : {}),
      ...(Object.keys(perPhoto).length ? { photoAdjustments: perPhoto } : {}),
      ...(Object.keys(backgroundCalm).length ? { backgroundCalm } : {}),
      ...(Object.keys(backgroundReplacements).length ? { backgroundReplacements } : {}),
    };
  });
  private async persist(generation: number, change: number): Promise<void> {
    const context = this.loadedContext;
    const workspaceId = this.workspaceId()!;
    try {
      if (this.form.invalid)
        throw new Error('Eine Eingabe ist zu lang. Kürze sie vor dem Speichern.');
      const content = this.contentSnapshot();
      const connectionId = this.form.controls.connectionId.value;
      const favoriteDiscountPercent = this.favoriteDiscountForSave();
      const selection = [...this.images()];
      let draft = this.draft();
      draft = draft
        ? await this.api.save(draft, content, connectionId, favoriteDiscountPercent)
        : this.activeSource()?.mode === 'relist' || this.replacesOriginal()
          ? await this.api.createRelisting(
              workspaceId,
              content,
              connectionId!,
              this.requestId,
              (this.activeSource()?.entry ?? this.templateEntry())!.externalId!,
              favoriteDiscountPercent,
            )
          : await this.api.create(
              workspaceId,
              content,
              connectionId,
              this.requestId,
              undefined,
              favoriteDiscountPercent,
            );
      if (!this.current(generation, context)) return;
      this.draft.set(draft);
      // Wiederholte Neuanlage liefert den bereits vorhandenen Stand; neue Eingaben benötigen eine neue Revision.
      if (
        !same(draft.content, content) ||
        draft.connectionId !== connectionId ||
        (favoriteDiscountPercent !== undefined &&
          draft.favoriteDiscountPercent !== favoriteDiscountPercent)
      ) {
        draft = await this.api.save(draft, content, connectionId, favoriteDiscountPercent);
        if (!this.current(generation, context)) return;
        this.draft.set(draft);
      }
      const ids: string[] = [];
      const crops: Record<string, NonNullable<ListingImageDraft['crop']>> = {};
      const photoAdjustments: Record<string, VintedListingPhotoAdjustment> = {};
      const backgroundCalm: Record<string, VintedListingPhotoBackgroundCalm> = {};
      const backgroundReplacements: Record<string, string> = {};
      let replaceIds = draft.images
        // Beibehaltene Bilder bleiben für ihre eigene Ersetzung reserviert.
        .filter((stored) => !selection.some((image) => image.key === stored.id))
        .map((image) => image.id);
      for (const [index, image] of selection.entries()) {
        let id = image.key;
        const stored = draft.images.find((entry) => entry.id === image.key);
        const renamed = stored && !image.file && stored.fileName !== image.fileName;
        let originalFile = image.originalFile ?? (image.crop ? null : image.file);
        if (!originalFile && !stored && this.templateEntry()) {
          this.progress.set(`Foto ${index + 1} von ${selection.length} wird geladen …`);
          originalFile = await this.readTemplatePhoto(image);
          if (!this.current(generation, context)) return;
        }
        if (originalFile || renamed) {
          this.progress.set(`Foto ${index + 1} von ${selection.length} wird hochgeladen …`);
          const oldIds = new Set(draft.images.map((entry) => entry.id));
          const replaceId = stored?.id ?? replaceIds[0];
          const file =
            originalFile ?? (await this.imageApi.renamedFile(draft, image.key, image.fileName));
          if (!this.current(generation, context)) return;
          draft = await this.imageApi.upload(draft, file, replaceId);
          if (!this.current(generation, context)) return;
          replaceIds = replaceIds.filter((id) => id !== replaceId);
          const added = draft.images.find((entry) => !oldIds.has(entry.id));
          if (!added)
            throw new Error(
              'Das hochgeladene Foto konnte nicht zugeordnet werden. Lade den Entwurf erneut.',
            );
          id = added.id;
          this.draft.set(draft);
          this.images.update((images) =>
            images.map((entry) =>
              entry.key === image.key && entry.file === image.file
                ? {
                    ...entry,
                    key: added.id,
                    file: null,
                    originalFile: null,
                    storagePath: added.storagePath,
                  }
                : entry,
            ),
          );
        }
        if (image.crop) crops[id] = image.crop;
        const perAdj = this.perPhotoAdjustments()[image.key];
        if (perAdj && !isNeutralVintedListingPhotoAdjustment(perAdj)) {
          photoAdjustments[id] = perAdj;
        }
        const perCalm = this.photoBackgroundCalm()[image.key];
        if (perCalm && perCalm.strength > 0) {
          backgroundCalm[id] = perCalm;
          if (id !== image.key) {
            this.photoBackgroundCalm.update((map) => {
              const copy = { ...map };
              delete copy[image.key];
              copy[id] = perCalm;
              return copy;
            });
          }
        }
        const replacement = this.photoBackgroundReplacements()[image.key];
        if (replacement) {
          backgroundReplacements[id] = replacement;
          if (id !== image.key) {
            this.clearBackgroundReplacement(image.key);
            this.photoBackgroundReplacements.update((map) => ({ ...map, [id]: replacement }));
          }
        }
        ids.push(id);
      }
      if (
        !same(
          draft.images.map((image) => image.id),
          ids,
        )
      ) {
        draft = await this.imageApi.setOrder(draft, ids);
        if (!this.current(generation, context)) return;
        this.draft.set(draft);
      }
      const globalAdj = this.photoAdjustments();
      const options: VintedListingPhotoOptions = {
        resize: this.photoSize(),
        ...(this.photoFilter() !== 'none' ? { filter: this.photoFilter() } : {}),
        ...(this.photoBorder() !== 'none' ? { border: this.photoBorder() } : {}),
        crops,
        ...(!isNeutralVintedListingPhotoAdjustment(globalAdj) ? { adjustments: globalAdj } : {}),
        ...(Object.keys(photoAdjustments).length ? { photoAdjustments } : {}),
        ...(Object.keys(backgroundCalm).length ? { backgroundCalm } : {}),
        ...(Object.keys(backgroundReplacements).length ? { backgroundReplacements } : {}),
      };
      if (!same(options, draft.photoOptions ?? emptyVintedListingPhotoOptions())) {
        draft = await this.imageApi.savePhotoOptions(draft, options);
        if (!this.current(generation, context)) return;
        this.draft.set(draft);
      }
      this.referenceContent.set(content);
      this.categoryOrigin = null;
      if (change === this.changed()) {
        this.extraValues.set(null);
        this.favoriteDiscountOverride.set(draft.favoriteDiscountPercent);
      }
      this.dirty.set(change !== this.changed());
    } catch (error) {
      if (!this.current(generation, context)) return;
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Der Entwurf konnte nicht gespeichert werden. Deine Eingaben bleiben erhalten.',
      );
      if (error instanceof VintedListingStorageError && error.code === 'conflict')
        this.conflict.set(true);
    }
  }
  private favoriteDiscountForSave(): number | null | undefined {
    return this.hasInvalidFavoriteDiscount()
      ? this.draft()?.favoriteDiscountPercent
      : this.favoriteDiscountOverride();
  }
  private async loadCurrentCatalog(scope: string): Promise<boolean> {
    await this.categoryFields.load(this.selectedAccount()?.connectionId, this.currentCategoryId());
    if (this.destroyRef.destroyed || scope !== this.catalogScope()) return false;
    this.loadedCatalogScope.set(scope);
    this.syncCategoryControls();
    return true;
  }
  /** Übernimmt nach einem Kategoriewechsel den bereinigten Stand in die Formularfelder. */
  private syncCategoryControls(): void {
    const categoryId = this.currentCategoryId();
    if (
      categoryId === null ||
      !this.categoryOrigin ||
      this.categoryOrigin.categoryId === categoryId
    )
      return;
    const resolved = this.contentSnapshot(true, categoryId);
    this.categoryOrigin = resolved;
    this.selectedFields.set(null);
    this.extraValues.set({ categoryId, values: resolved.attributes });
    if (!resolved.brandLabel) {
      this.selectedBrand.set(null);
      this.lastConfirmedBrand.set(null);
    } else if (validVintedListingBrand(resolved)) {
      this.lastConfirmedBrand.set({ brandId: resolved.brandId, brandLabel: resolved.brandLabel });
    }
    this.form.patchValue(
      {
        ...(this.brandEdited ? {} : { brand: resolved.brandLabel }),
        size: resolved.sizeLabel,
        condition: resolved.conditionLabel,
        colors: resolved.colorLabels.join(', '),
        materials: resolved.materialLabels.join(', '),
      },
      { emitEvent: false },
    );
  }
  private contentSnapshot(
    allowIncompletePrice = false,
    categoryId = this.currentCategoryId(),
    attributesOnly = false,
  ): VintedListingContent {
    const values = this.form.getRawValue();
    let priceCents: number | null;
    try {
      priceCents = parseVintedListingPrice(values.price);
    } catch (error) {
      if (!allowIncompletePrice) throw error;
      priceCents = null;
    }
    const previous = this.categoryOrigin ?? this.referenceContent();
    const categorySame = categoryId === previous.categoryId;
    const selectedBrand = this.selectedBrand();
    const colorLabels = labels(values.colors),
      materialLabels = labels(values.materials);
    const content = parseVintedListingContent({
      ...previous,
      aiPhoto: values.aiPhoto,
      title: attributesOnly ? '' : values.title,
      description: attributesOnly ? '' : values.description,
      priceCents,
      categoryId,
      categoryLabel:
        this.categories().find((category) => category.id === categoryId)?.path ??
        (categorySame ? previous.categoryLabel : ''),
      brandLabel: values.brand,
      brandId:
        selectedBrand && selectedBrand.brandLabel === values.brand
          ? selectedBrand.brandId
          : values.brand === previous.brandLabel && !this.brandEdited
            ? previous.brandId
            : null,
      sizeLabel: values.size,
      sizeId: values.size === previous.sizeLabel ? previous.sizeId : null,
      conditionLabel: values.condition,
      conditionId: values.condition === previous.conditionLabel ? previous.conditionId : null,
      colorLabels,
      colorIds: same(colorLabels, previous.colorLabels) ? previous.colorIds : [],
      materialLabels,
      materialIds: same(materialLabels, previous.materialLabels) ? previous.materialIds : [],
      packageSizeId: previous.packageSizeId,
      attributes: withVintedListingExtraValues(
        previous.attributes,
        this.extraValues()?.categoryId === categoryId ? (this.extraValues()?.values ?? {}) : {},
      ),
    });
    const fields = this.selectedFields();
    const catalog = this.categoryFields.fields(this.selectedAccount()?.connectionId, categoryId);
    const categoryChange =
      !categorySame && previous.categoryId !== null
        ? {
            sourceLabel: previous.categoryLabel,
            sourceSizeGroupId: previous.attributes['flipbaseListingForm']
              ? null
              : (this.categoryFields
                  .fields(this.selectedAccount()?.connectionId, previous.categoryId)
                  ?.fields.find((field) => field.field === 'size')
                  ?.choices.find(
                    (choice) =>
                      choice.id === previous.sizeId && choice.label === previous.sizeLabel,
                  )?.sizeGroupId ?? null),
            extras: this.categoryFields.extraFields(categoryId),
          }
        : undefined;
    const inherited = prepareFlipbaseVintedListingContent(content, catalog, categoryChange);
    if (fields?.categoryId !== categoryId || !fields) return inherited;
    // Eine ausdrückliche Auswahl gehört bereits zur Zielkategorie. Frühere lokale IDs
    // nur für die tatsächlich bearbeiteten Felder erneut über die Bezeichnungen auflösen.
    let selected = applyVintedListingFieldSelection(inherited, fields);
    if (fields.localIds && catalog) {
      selected = {
        ...selected,
        ...(fields.fields.includes('size') ? { sizeId: null } : {}),
        ...(fields.fields.includes('condition') ? { conditionId: null } : {}),
        ...(fields.fields.includes('color') ? { colorIds: [] } : {}),
        ...(fields.fields.includes('material') ? { materialIds: [] } : {}),
      };
    }
    const result = prepareFlipbaseVintedListingContent(selected, catalog);
    // Eine ausdrücklich geleerte Paketgröße bleibt bis zur nächsten Auswahl offen.
    return fields.fields.includes('package') && fields.values.packageSizeId === null
      ? { ...result, packageSizeId: null }
      : result;
  }
  /** Ohne sichtbar markiertes Feld erscheint die Meldung oben, sonst wirkt der Knopf wirkungslos. */
  private focusFirstIssue(hiddenIssue: string | null = null): void {
    setTimeout(() => {
      const issue = this.host?.nativeElement.querySelector<HTMLElement>(
        '[aria-invalid="true"]:not(:disabled), [data-listing-issue] input:not([hidden]):not([type="hidden"]):not(:disabled), [data-listing-issue] button:not(:disabled)',
      );
      if (issue) issue.focus();
      else if (hiddenIssue && !this.error()) this.error.set(hiddenIssue);
    });
  }
  private patch(content: VintedListingContent, connectionId: string | null): void {
    this.previousCategoryId = content.categoryId;
    this.categoryOrigin = null;
    this.extraValues.set(null);
    this.brandEdited = false;
    this.selectedBrand.set(null);
    this.lastConfirmedBrand.set(
      validVintedListingBrand(content)
        ? { brandId: content.brandId, brandLabel: content.brandLabel }
        : null,
    );
    this.selectedFields.set(null);
    this.form.reset(
      {
        aiPhoto: content.aiPhoto ?? false,
        title: content.title,
        description: content.description,
        price:
          content.priceCents === null
            ? ''
            : (content.priceCents / 100).toFixed(2).replace('.', ','),
        categoryId: content.categoryId === null ? null : String(content.categoryId),
        brand: content.brandLabel,
        size: content.sizeLabel,
        condition: content.conditionLabel,
        colors: content.colorLabels.join(', '),
        materials: content.materialLabels.join(', '),
        connectionId,
      },
      { emitEvent: false },
    );
    this.changed.update((value) => value + 1);
  }
  private rememberBackgroundReplacementPreview(id: string, blob: Blob): void {
    if (this.backgroundReplacementUrls()[id]) return;
    const url = URL.createObjectURL(blob);
    this.photoUrls.add(url);
    this.backgroundReplacementUrls.update((current) => ({ ...current, [id]: url }));
  }
  private currentCategoryId(): number | null {
    const value = this.form.controls.categoryId.value;
    return value === null ? null : Number(value);
  }
}
