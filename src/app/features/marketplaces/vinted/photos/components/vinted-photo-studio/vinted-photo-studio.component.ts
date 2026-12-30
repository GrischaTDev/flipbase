import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  effect,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideCrop, LucideFlipHorizontal2, LucideRotateCw } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { MobileSaveBarComponent } from '../../../../../../shared/components/mobile-save-bar/mobile-save-bar.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../../../shared/components/entry-page-layout/entry-page-layout.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { SegmentedTabsComponent } from '../../../../../../shared/components/segmented-tabs/segmented-tabs.component';
import {
  isNeutralVintedListingPhotoOptions,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoBorder,
  type VintedListingPhotoFilter,
  type VintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import type { VintedListingPhotoScope } from '../../services/vinted-listing-photo-source.service';
import { RelistPhotoBackgroundEditorComponent } from '../relist-photo-background-editor/relist-photo-background-editor.component';
import {
  VintedListingPhotoPreviewComponent,
  type VintedListingPhotoPreviewFullscreenRequest,
} from '../../../listings/components/vinted-listing-editor/vinted-listing-photo-preview.component';
import { VintedPhotoOrderComponent, type VintedPhotoMove } from './vinted-photo-order.component';
import {
  VintedPhotoStudioLightboxComponent,
  type VintedPhotoLightboxInitialMode,
  type VintedPhotoLightboxItem,
} from './vinted-photo-studio-lightbox.component';
import { VintedPhotoStudioTryonComponent } from './vinted-photo-studio-tryon.component';

type StudioLightboxState =
  | {
      readonly source: 'background-tiles';
      readonly key: string;
      readonly initialMode: VintedPhotoLightboxInitialMode;
    }
  | {
      readonly source: 'tryon';
      readonly key: string;
      readonly initialMode: VintedPhotoLightboxInitialMode;
    }
  | {
      readonly source: 'preview';
      readonly item: VintedPhotoLightboxItem;
      readonly initialMode: VintedPhotoLightboxInitialMode;
    };

export type VintedPhotoStudioTab = 'background' | 'adjust' | 'tryon';

export interface VintedPhotoAdjustmentSliderSpec {
  readonly key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: string;
  readonly bipolar: boolean;
}

@Component({
  selector: 'app-vinted-photo-studio',
  imports: [
    SegmentedTabsComponent,
    ButtonComponent,
    MobileSaveBarComponent,
    CardComponent,
    CustomSelectComponent,
    EntryPageLayoutComponent,
    NgTemplateOutlet,
    VintedListingPhotoPreviewComponent,
    VintedPhotoOrderComponent,
    VintedPhotoStudioLightboxComponent,
    VintedPhotoStudioTryonComponent,
  ],
  templateUrl: './vinted-photo-studio.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoStudioComponent {
  readonly images = input.required<readonly ListingImageDraft[]>();
  readonly listingTitle = input('');
  readonly selectedPhoto = input<ListingImageDraft | null>(null);
  readonly selectedPhotoIndex = input(0);
  readonly photoScope = input<VintedListingPhotoScope | null>(null);
  readonly readOriginalPhoto = input<(photo: ListingImageDraft) => Promise<Blob>>();
  readonly workspaceId = input<string | null>(null);
  readonly photoOptions = input.required<VintedListingPhotoOptions>();
  readonly photoEditTarget = input<'all' | 'current'>('all');
  readonly photoSize = input<number | null>(null);
  readonly photoFilter = input<VintedListingPhotoFilter>('none');
  readonly photoBorder = input<VintedListingPhotoBorder>('none');
  readonly activePhotoAdjustment = input.required<VintedListingPhotoAdjustment>();
  readonly activePhotoBackgroundReplacement = input<string | undefined>(undefined);
  readonly replacedCount = input<number | null>(null);
  readonly hasPhotosWithoutBackgroundReplacement = input(true);
  readonly canAdjustSelectedPhoto = input(false);
  readonly canAdjustPhotoTarget = input(false);
  readonly canResetPhotoEdits = input(false);
  readonly busy = input(false);
  readonly loadingCropPhoto = input(false);
  readonly cropEditorOpen = input(false);
  readonly cropError = input<string | null>(null);
  readonly previewOverrides = input<Readonly<Record<string, string>>>({});
  readonly mediaFolderId = input<string | null>(null);
  readonly libraryOnly = input(false);
  readonly initialTab = input<VintedPhotoStudioTab>('background');

  readonly closed = output<void>();
  readonly photoSelected = output<number>();
  readonly photoMoved = output<VintedPhotoMove>();
  readonly editTargetChange = output<'all' | 'current'>();
  readonly resetEdits = output<void>();
  readonly photoSizeChange = output<number | string | null>();
  readonly photoFilterChange = output<VintedListingPhotoFilter>();
  readonly photoBorderChange = output<VintedListingPhotoBorder>();
  readonly sliderChange = output<{
    key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>;
    value: string;
  }>();
  readonly sliderWheel = output<{
    key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>;
    event: WheelEvent;
  }>();
  readonly sliderReset = output<Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>>();
  readonly rotate90 = output<void>();
  readonly flipX = output<void>();
  readonly cropRequested = output<void>();
  readonly backgroundReplacementRemoved = output<void>();
  readonly photoAdded = output<File>();

  protected readonly icons = {
    rotate: LucideRotateCw,
    flip: LucideFlipHorizontal2,
    crop: LucideCrop,
  };

  protected readonly activeTab = linkedSignal<VintedPhotoStudioTab>(() => {
    const initial = this.initialTab();
    return this.libraryOnly() && initial === 'adjust' ? 'background' : initial;
  });
  protected readonly backgroundEditor = contentChild(RelistPhotoBackgroundEditorComponent);
  private readonly tryonEditor = viewChild(VintedPhotoStudioTryonComponent);
  protected readonly lightboxState = signal<StudioLightboxState | null>(null);
  protected readonly lightboxItems = computed<readonly VintedPhotoLightboxItem[]>(() => {
    const state = this.lightboxState();
    if (!state) return [];
    if (state.source === 'background-tiles') {
      return this.backgroundEditor()?.doneLightboxItems() ?? [];
    }
    if (state.source === 'tryon') {
      const item = this.tryonEditor()?.lightboxItem();
      return item ? [item] : [];
    }
    return [state.item];
  });
  protected readonly lightboxActiveKey = computed(() => {
    const state = this.lightboxState();
    if (!state) return '';
    return state.source === 'preview' ? state.item.key : state.key;
  });
  protected readonly lightboxInitialMode = computed<VintedPhotoLightboxInitialMode>(
    () => this.lightboxState()?.initialMode ?? 'compare',
  );
  protected readonly backgroundBusy = computed(() => this.backgroundEditor()?.busy() ?? false);
  protected readonly tryonBusy = computed(() => this.tryonEditor()?.generating() ?? false);
  protected readonly temporaryPreview = computed(() => {
    if (this.activeTab() === 'background') return this.backgroundEditor()?.previewUrl() ?? null;
    if (this.activeTab() === 'tryon') return this.tryonEditor()?.generatedPreviewUrl() ?? null;
    return null;
  });
  protected readonly workspaceLocked = computed(
    () =>
      this.busy() ||
      this.backgroundBusy() ||
      this.tryonBusy() ||
      this.loadingCropPhoto() ||
      this.cropEditorOpen(),
  );
  private readonly allTabs = [
    { value: 'background', label: 'KI-Hintergrund' },
    { value: 'tryon', label: 'KI-Tragebild' },
    { value: 'adjust', label: 'Optik' },
  ] as const;

  protected readonly tabs = computed(() =>
    this.libraryOnly() ? this.allTabs.filter((tab) => tab.value !== 'adjust') : this.allTabs,
  );

  protected readonly photoSizeOptions = [
    { value: 'none' as const, label: 'Keine Änderung' },
    { value: 1200, label: '1200 Pixel' },
    { value: 1600, label: '1600 Pixel' },
    { value: 2400, label: '2400 Pixel' },
  ];

  protected readonly photoFilterOptions = [
    { value: 'none' as const, label: 'Keine Änderung' },
    { value: 'natural' as const, label: 'Natürlich' },
    { value: 'lighter' as const, label: 'Heller' },
    { value: 'darker' as const, label: 'Dunkler' },
    { value: 'contrast' as const, label: 'Kontrast' },
    { value: 'soft' as const, label: 'Weicher' },
  ];

  protected readonly photoBorderOptions = [
    { value: 'none' as const, label: 'Kein Rahmen' },
    { value: 'small' as const, label: 'Klein' },
    { value: 'medium' as const, label: 'Mittel' },
    { value: 'large' as const, label: 'Groß' },
  ];

  protected readonly lightColorSliders: readonly VintedPhotoAdjustmentSliderSpec[] = [
    { key: 'exposure', label: 'Belichtung', min: -50, max: 50, step: 1, unit: '', bipolar: true },
    { key: 'contrast', label: 'Kontrast', min: -50, max: 50, step: 1, unit: '', bipolar: true },
    { key: 'warmth', label: 'Farbtemperatur', min: -50, max: 50, step: 1, unit: '', bipolar: true },
    { key: 'saturation', label: 'Sättigung', min: -50, max: 50, step: 1, unit: '', bipolar: true },
  ];

  protected readonly detailSliders: readonly VintedPhotoAdjustmentSliderSpec[] = [
    { key: 'sharpness', label: 'Schärfe', min: 0, max: 100, step: 1, unit: '', bipolar: false },
    {
      key: 'denoise',
      label: 'Rauschminderung',
      min: 0,
      max: 100,
      step: 1,
      unit: '',
      bipolar: false,
    },
    {
      key: 'straighten',
      label: 'Ausrichtung',
      min: -15,
      max: 15,
      step: 0.5,
      unit: '°',
      bipolar: true,
    },
  ];

  protected readonly hasAnyEdits = computed(
    () => !isNeutralVintedListingPhotoOptions(this.photoOptions()),
  );

  protected readonly effectiveReplacedCount = computed(
    () =>
      this.replacedCount() ?? Object.keys(this.photoOptions().backgroundReplacements ?? {}).length,
  );

  protected readonly studioSummary = computed(() => {
    if (this.libraryOnly()) return 'Mediathek · Inserat bleibt unverändert';
    const replaced = this.effectiveReplacedCount();
    if (replaced > 0) {
      return replaced === 1 ? '1 KI-Hintergrund aktiv' : `${replaced} KI-Hintergründe aktiv`;
    }
    return this.hasAnyEdits() ? 'Fotoanpassungen aktiv' : 'Originale unverändert';
  });

  constructor() {
    effect((onCleanup) => {
      const editor = this.backgroundEditor();
      if (!editor) return;
      const subscription = editor.tileLightboxRequested.subscribe((key) =>
        this.lightboxState.set({
          source: 'background-tiles',
          key,
          initialMode: 'compare',
        }),
      );
      onCleanup(() => subscription.unsubscribe());
    });
  }

  protected openPreviewLightbox(request: VintedListingPhotoPreviewFullscreenRequest): void {
    const backgroundItems =
      this.activeTab() === 'background' ? (this.backgroundEditor()?.doneLightboxItems() ?? []) : [];
    if (
      request.viewMode !== 'original' &&
      backgroundItems.some((item) => item.key === request.photo.key)
    ) {
      this.lightboxState.set({
        source: 'background-tiles',
        key: request.photo.key,
        initialMode: 'compare',
      });
      return;
    }

    const tryonItem = this.activeTab() === 'tryon' ? this.tryonEditor()?.lightboxItem() : null;
    if (request.viewMode !== 'original' && tryonItem) {
      this.lightboxState.set({
        source: 'tryon',
        key: tryonItem.key,
        initialMode: 'compare',
      });
      return;
    }

    const index = this.selectedPhotoIndex();
    const label = index === 0 ? 'Titelbild' : `Foto ${index + 1}`;
    this.lightboxState.set({
      source: 'preview',
      item: {
        key: request.photo.key,
        label,
        imageUrl: request.previewUrl,
        originalUrl: request.hasModification ? request.originalUrl : null,
        afterLabel: 'Nachher',
        beforeLabel: 'Original',
      },
      initialMode: request.viewMode === 'original' ? 'original' : 'compare',
    });
  }

  protected openTryonLightbox(): void {
    const item = this.tryonEditor()?.lightboxItem();
    if (!item) return;
    this.lightboxState.set({
      source: 'tryon',
      key: item.key,
      initialMode: 'compare',
    });
  }

  protected onLightboxKeyChange(key: string): void {
    const state = this.lightboxState();
    if (!state || state.source !== 'background-tiles') return;
    this.lightboxState.set({ ...state, key });
    if (!this.workspaceLocked()) {
      const target = this.lightboxItems().find((item) => item.key === key);
      if (target?.photoIndex !== undefined && target.photoIndex >= 0) {
        this.photoSelected.emit(target.photoIndex);
      }
    }
  }

  protected closeLightbox(): void {
    this.lightboxState.set(null);
  }

  protected selectTab(tab: string): void {
    const match = this.tabs().find(({ value }) => value === tab);
    if (!this.workspaceLocked() && match) this.activeTab.set(match.value);
  }

  protected closeStudio(): void {
    if (!this.backgroundBusy() && !this.tryonBusy()) this.closed.emit();
  }

  protected formatSliderValue(
    key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>,
    unit: string,
  ): string {
    const value = this.activePhotoAdjustment()[key];
    const prefix = value > 0 && key !== 'sharpness' && key !== 'denoise' ? '+' : '';
    return `${prefix}${value}${unit}`;
  }
}
