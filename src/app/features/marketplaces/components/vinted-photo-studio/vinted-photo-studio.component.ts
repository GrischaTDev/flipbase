import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { EntryPageLayoutComponent } from '../../../../shared/components/entry-page-layout/entry-page-layout.component';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import {
  isNeutralVintedListingPhotoOptions,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoBackgroundCalm,
  type VintedListingPhotoBorder,
  type VintedListingPhotoFilter,
  type VintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import type { VintedListingPhotoScope } from '../../services/vinted-listing-photo-source.service';
import type { ForegroundPhotoMask } from '../../services/vinted-photo-background-mask.service';
import { RelistPhotoBackgroundEditorComponent } from '../relist-photo-background-editor/relist-photo-background-editor.component';
import { VintedListingPhotoPreviewComponent } from '../vinted-listing-editor/vinted-listing-photo-preview.component';
import { VintedPhotoOrderComponent, type VintedPhotoMove } from './vinted-photo-order.component';
import { VintedPhotoStudioTryonComponent } from './vinted-photo-studio-tryon.component';

export type VintedPhotoStudioTab = 'background' | 'adjust' | 'tryon';

export interface VintedPhotoAdjustmentSliderSpec {
  readonly key: Exclude<keyof VintedListingPhotoAdjustment, 'flipX'>;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: string;
}

@Component({
  selector: 'app-vinted-photo-studio',
  imports: [
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    EntryPageLayoutComponent,
    NgTemplateOutlet,
    VintedListingPhotoPreviewComponent,
    VintedPhotoOrderComponent,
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
  readonly loadedBackgroundMasks = input<Readonly<Record<string, ForegroundPhotoMask>>>({});
  readonly photoEditTarget = input<'all' | 'current'>('all');
  readonly photoSize = input<number | null>(null);
  readonly photoFilter = input<VintedListingPhotoFilter>('none');
  readonly photoBorder = input<VintedListingPhotoBorder>('none');
  readonly activePhotoAdjustment = input.required<VintedListingPhotoAdjustment>();
  readonly activePhotoBackgroundCalm = input<VintedListingPhotoBackgroundCalm | null>(null);
  readonly activePhotoBackgroundReplacement = input<string | undefined>(undefined);
  readonly hasPhotosWithoutBackgroundReplacement = input(true);
  readonly hasUnmaskedPhotos = input(false);
  readonly canAdjustSelectedPhoto = input(false);
  readonly canAdjustPhotoTarget = input(false);
  readonly canResetPhotoEdits = input(false);
  readonly busy = input(false);
  readonly calmingBackground = input(false);
  readonly backgroundCalmError = input<string | null>(null);
  readonly loadingCropPhoto = input(false);
  readonly cropEditorOpen = input(false);
  readonly cropError = input<string | null>(null);
  readonly previewOverrides = input<Readonly<Record<string, string>>>({});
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
  readonly backgroundCalmRequested = output<boolean>();
  readonly backgroundCalmSliderChange = output<string>();
  readonly backgroundCalmWheel = output<WheelEvent>();
  readonly backgroundCalmSliderReset = output<void>();
  readonly backgroundCalmRemoved = output<void>();
  readonly photoAdded = output<File>();

  protected readonly activeTab = linkedSignal<VintedPhotoStudioTab>(() => {
    const initial = this.initialTab();
    return this.libraryOnly() && initial === 'adjust' ? 'background' : initial;
  });
  protected readonly backgroundEditor = contentChild(RelistPhotoBackgroundEditorComponent);
  private readonly tryonEditor = viewChild(VintedPhotoStudioTryonComponent);
  protected readonly backgroundBusy = computed(() => this.backgroundEditor()?.busy() ?? false);
  protected readonly temporaryPreview = computed(() => {
    if (this.activeTab() === 'background') return this.backgroundEditor()?.previewUrl() ?? null;
    if (this.activeTab() === 'tryon') return this.tryonEditor()?.generatedPreviewUrl() ?? null;
    return null;
  });
  protected readonly workspaceLocked = computed(
    () => this.busy() || this.backgroundBusy() || this.loadingCropPhoto() || this.cropEditorOpen(),
  );
  private readonly allTabs = [
    { value: 'background', label: 'Hintergrund' },
    { value: 'tryon', label: 'Tragebild' },
    { value: 'adjust', label: 'Optik & Zuschnitt' },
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

  protected readonly photoAdjustmentSliders: readonly VintedPhotoAdjustmentSliderSpec[] = [
    { key: 'exposure', label: 'Belichtung', min: -50, max: 50, step: 1, unit: '' },
    { key: 'contrast', label: 'Kontrast', min: -50, max: 50, step: 1, unit: '' },
    { key: 'warmth', label: 'Farbtemperatur', min: -50, max: 50, step: 1, unit: '' },
    { key: 'saturation', label: 'Sättigung', min: -50, max: 50, step: 1, unit: '' },
    { key: 'sharpness', label: 'Schärfe', min: 0, max: 100, step: 1, unit: '' },
    { key: 'denoise', label: 'Rauschminderung', min: 0, max: 100, step: 1, unit: '' },
    { key: 'straighten', label: 'Ausrichtung', min: -15, max: 15, step: 0.5, unit: '°' },
  ];

  protected readonly hasAnyEdits = computed(
    () => !isNeutralVintedListingPhotoOptions(this.photoOptions()),
  );

  protected readonly replacedCount = computed(
    () => Object.keys(this.photoOptions().backgroundReplacements ?? {}).length,
  );

  protected readonly studioSummary = computed(() => {
    if (this.libraryOnly()) return 'Mediathek · Inserat bleibt unverändert';
    const replaced = this.replacedCount();
    if (replaced > 0) {
      return replaced === 1 ? '1 KI-Hintergrund aktiv' : `${replaced} KI-Hintergründe aktiv`;
    }
    return this.hasAnyEdits() ? 'Fotoanpassungen aktiv' : 'Originale unverändert';
  });

  protected selectTab(tab: VintedPhotoStudioTab): void {
    if (!this.workspaceLocked() && this.tabs().some(({ value }) => value === tab))
      this.activeTab.set(tab);
  }

  protected closeStudio(): void {
    if (!this.backgroundBusy()) this.closed.emit();
  }

  protected moveTabFocus(event: KeyboardEvent): void {
    if (this.workspaceLocked()) return;
    const tabs = this.tabs();
    const index = tabs.findIndex(({ value }) => value === this.activeTab());
    const length = tabs.length;
    const directions: Partial<Record<string, number>> = {
      ArrowLeft: (index + length - 1) % length,
      ArrowRight: (index + 1) % length,
      Home: 0,
      End: length - 1,
    };
    const next = directions[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[next]!.value;
    this.selectTab(tab);
    (event.currentTarget as HTMLElement)
      .closest('[role="tablist"]')
      ?.querySelector<HTMLElement>('#vinted-photo-studio-tab-' + tab)
      ?.focus();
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
