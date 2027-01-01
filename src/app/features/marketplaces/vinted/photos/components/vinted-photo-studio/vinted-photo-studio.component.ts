import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideCrop,
  LucideFlipHorizontal2,
  LucideImage,
  LucideLightbulb,
  LucideRotateCw,
  LucideShirt,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { MobileSaveBarComponent } from '../../../../../../shared/components/mobile-save-bar/mobile-save-bar.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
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
import {
  DETAIL_SLIDERS,
  LIGHT_COLOR_SLIDERS,
  type VintedPhotoSliderKey,
} from '../../models/vinted-photo-adjustment-sliders';
import type { RelistBackgroundReplacement } from '../../models/relist-photo-background-style';
import type { VintedStudioResult } from '../../services/vinted-photo-studio-archive';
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
import { VintedPhotoStudioLightComponent } from './vinted-photo-studio-light.component';
import { VintedPhotoStudioTryonComponent } from './vinted-photo-studio-tryon.component';

type StudioLightboxState =
  | {
      readonly source: 'background-tiles' | 'light-tiles';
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

export type VintedPhotoStudioTab = 'background' | 'tryon' | 'light' | 'adjust';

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
    VintedPhotoStudioLightComponent,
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
  /** Aktuelles Foto einschließlich eines noch ungespeicherten KI-Hintergrunds. */
  readonly readPhoto = input.required<(photo: ListingImageDraft) => Promise<Blob>>();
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
  /** Sichert jedes fertige KI-Bild, noch bevor es übernommen oder verworfen wird. */
  readonly storeResult = input<(result: VintedStudioResult) => void>();
  /** Bei veröffentlichten Inseraten liegen Zuschnitt und Reihenfolge in der Fotobox. */
  readonly canArrange = input(true);
  readonly initialTab = input<VintedPhotoStudioTab>('background');

  readonly closed = output<void>();
  readonly photoSelected = output<number>();
  readonly photoMoved = output<VintedPhotoMove>();
  readonly editTargetChange = output<'all' | 'current'>();
  readonly resetEdits = output<void>();
  readonly photoSizeChange = output<number | string | null>();
  readonly photoFilterChange = output<VintedListingPhotoFilter>();
  readonly photoBorderChange = output<VintedListingPhotoBorder>();
  readonly sliderChange = output<{ key: VintedPhotoSliderKey; value: string }>();
  readonly sliderWheel = output<{ key: VintedPhotoSliderKey; event: WheelEvent }>();
  readonly sliderReset = output<VintedPhotoSliderKey>();
  readonly rotate90 = output<void>();
  readonly flipX = output<void>();
  readonly cropRequested = output<void>();
  readonly backgroundReplacementRemoved = output<void>();
  readonly lightAccepted = output<readonly RelistBackgroundReplacement[]>();
  readonly photoAdded = output<File>();

  private readonly confirm = inject(ConfirmDialogService);

  protected readonly icons = {
    rotate: LucideRotateCw,
    flip: LucideFlipHorizontal2,
    crop: LucideCrop,
  };

  protected readonly activeTab = linkedSignal<VintedPhotoStudioTab>(() => this.initialTab());
  /** Einmal geöffnete Bereiche bleiben bestehen, damit ein Wechsel kein Ergebnis verwirft. */
  protected readonly openedTabs = linkedSignal<VintedPhotoStudioTab, ReadonlySet<string>>({
    source: this.activeTab,
    computation: (tab, previous) => new Set([...(previous?.value ?? []), tab]),
  });
  protected readonly backgroundEditor = contentChild(RelistPhotoBackgroundEditorComponent);
  private readonly tryonEditor = viewChild(VintedPhotoStudioTryonComponent);
  private readonly lightEditor = viewChild(VintedPhotoStudioLightComponent);
  /** Bereich mit Fotoauswahl, der gerade offen ist. */
  protected readonly seriesEditor = computed(() => {
    if (this.activeTab() === 'background') return this.backgroundEditor();
    return this.activeTab() === 'light' ? this.lightEditor() : undefined;
  });
  protected readonly lightboxState = signal<StudioLightboxState | null>(null);
  protected readonly lightboxItems = computed<readonly VintedPhotoLightboxItem[]>(() => {
    const state = this.lightboxState();
    if (!state) return [];
    if (state.source === 'background-tiles') {
      return this.backgroundEditor()?.doneLightboxItems() ?? [];
    }
    if (state.source === 'light-tiles') {
      return this.lightEditor()?.doneLightboxItems() ?? [];
    }
    if (state.source === 'tryon') {
      const item = this.tryonEditor()?.lightboxItem();
      return item ? [item] : [];
    }
    return state.source === 'preview' ? [state.item] : [];
  });
  protected readonly lightboxActiveKey = computed(() => {
    const state = this.lightboxState();
    if (!state) return '';
    return state.source === 'preview' ? state.item.key : state.key;
  });
  protected readonly lightboxInitialMode = computed<VintedPhotoLightboxInitialMode>(
    () => this.lightboxState()?.initialMode ?? 'compare',
  );
  protected readonly generating = computed(
    () =>
      !!this.backgroundEditor()?.busy() ||
      !!this.tryonEditor()?.generating() ||
      !!this.lightEditor()?.busy(),
  );
  protected readonly temporaryPreview = computed(() => {
    const editor = this.seriesEditor();
    if (editor) return editor.previewUrl();
    if (this.activeTab() === 'tryon') return this.tryonEditor()?.generatedPreviewUrl() ?? null;
    return null;
  });
  protected readonly workspaceLocked = computed(
    () => this.busy() || this.generating() || this.loadingCropPhoto() || this.cropEditorOpen(),
  );
  protected readonly tabs = [
    { value: 'background', label: 'KI-Hintergrund', icon: LucideImage },
    { value: 'tryon', label: 'KI-Tragebild', icon: LucideShirt },
    { value: 'light', label: 'KI-Studiolicht', icon: LucideLightbulb },
    { value: 'adjust', label: 'Optik', icon: LucideSlidersHorizontal },
  ] as const;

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

  protected readonly sliderGroups = [
    { title: 'Licht & Farbe', sliders: LIGHT_COLOR_SLIDERS },
    { title: 'Details & Ausrichtung', sliders: DETAIL_SLIDERS },
  ];

  protected readonly hasAnyEdits = computed(
    () => !isNeutralVintedListingPhotoOptions(this.photoOptions()),
  );

  protected readonly effectiveReplacedCount = computed(
    () =>
      this.replacedCount() ?? Object.keys(this.photoOptions().backgroundReplacements ?? {}).length,
  );

  protected readonly studioSummary = computed(() => {
    const replaced = this.effectiveReplacedCount();
    if (replaced > 0) {
      return replaced === 1 ? '1 KI-Bild aktiv' : `${replaced} KI-Bilder aktiv`;
    }
    return this.hasAnyEdits() ? 'Fotoanpassungen aktiv' : 'Originale unverändert';
  });

  constructor() {
    effect((onCleanup) => {
      const editor = this.backgroundEditor();
      if (!editor) return;
      const subscription = editor.tileLightboxRequested.subscribe((key) =>
        this.openTileLightbox(key),
      );
      onCleanup(() => subscription.unsubscribe());
    });
  }

  protected openPreviewLightbox(request: VintedListingPhotoPreviewFullscreenRequest): void {
    const resultItems = this.seriesEditor()?.doneLightboxItems() ?? [];
    if (
      request.viewMode !== 'original' &&
      resultItems.some((item) => item.key === request.photo.key)
    ) {
      this.openTileLightbox(request.photo.key);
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

  protected openTileLightbox(key: string): void {
    this.lightboxState.set({
      source: this.activeTab() === 'light' ? 'light-tiles' : 'background-tiles',
      key,
      initialMode: 'compare',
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
    if (!state || state.source === 'tryon' || state.source === 'preview') return;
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
    const match = this.tabs.find(({ value }) => value === tab);
    if (!this.workspaceLocked() && match) this.activeTab.set(match.value);
  }

  /** Bezahlte Ergebnisse gehen beim Verlassen nicht unbemerkt am Inserat vorbei. */
  protected async closeStudio(): Promise<void> {
    if (this.generating()) return;
    const open = [
      { tab: 'background' as const, count: this.backgroundEditor()?.openResultCount() ?? 0 },
      { tab: 'tryon' as const, count: this.tryonEditor()?.generatedPreviewUrl() ? 1 : 0 },
      { tab: 'light' as const, count: this.lightEditor()?.openResultCount() ?? 0 },
    ].filter(({ count }) => count > 0);
    const count = open.reduce((sum, entry) => sum + entry.count, 0);
    if (count) {
      const leave = await this.confirm.ask({
        title: count === 1 ? 'KI-Bild nicht übernommen' : 'KI-Bilder nicht übernommen',
        text:
          count === 1
            ? 'Ein fertiges KI-Bild ist noch nicht im Inserat. Ohne Übernahme findest du es nur in deiner Mediathek.'
            : `${count} fertige KI-Bilder sind noch nicht im Inserat. Ohne Übernahme findest du sie nur in deiner Mediathek.`,
        confirmLabel: 'Ohne Übernahme verlassen',
        cancelLabel: 'Ergebnis ansehen',
        keepEditingPrimary: true,
      });
      if (!leave) {
        if (!open.some(({ tab }) => tab === this.activeTab())) this.selectTab(open[0]!.tab);
        return;
      }
    }
    this.closed.emit();
  }

  protected sliderValue(key: VintedPhotoSliderKey): number {
    return this.activePhotoAdjustment()[key] ?? 0;
  }

  protected formatSliderValue(key: VintedPhotoSliderKey, unit: string): string {
    const value = this.sliderValue(key);
    const prefix = value > 0 && key !== 'sharpness' && key !== 'denoise' ? '+' : '';
    return `${prefix}${value}${unit}`;
  }
}
