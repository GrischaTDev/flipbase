import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { LucideImage, LucideSlidersHorizontal, LucideSparkles } from '@lucide/angular';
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
import { VintedListingPhotoPreviewComponent } from '../vinted-listing-editor/vinted-listing-photo-preview.component';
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
    VintedListingPhotoPreviewComponent,
    VintedPhotoStudioTryonComponent,
  ],
  templateUrl: './vinted-photo-studio.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoStudioComponent {
  readonly images = input.required<readonly ListingImageDraft[]>();
  readonly selectedPhoto = input<ListingImageDraft | null>(null);
  readonly selectedPhotoIndex = input(0);
  readonly photoScope = input<VintedListingPhotoScope | null>(null);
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
  readonly loadingBackgroundPhoto = input(false);
  readonly backgroundEditorOpen = input(false);
  readonly backgroundPhotoStatus = input('');
  readonly backgroundPhotoError = input<string | null>(null);
  readonly calmingBackground = input(false);
  readonly backgroundCalmError = input<string | null>(null);
  readonly loadingCropPhoto = input(false);
  readonly initialTab = input<VintedPhotoStudioTab>('background');

  readonly closed = output<void>();
  readonly photoSelected = output<number>();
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
  readonly backgroundEditorRequested = output<void>();
  readonly backgroundReplacementRemoved = output<void>();
  readonly backgroundCalmRequested = output<boolean>();
  readonly backgroundCalmSliderChange = output<string>();
  readonly backgroundCalmWheel = output<WheelEvent>();
  readonly backgroundCalmSliderReset = output<void>();
  readonly backgroundCalmRemoved = output<void>();
  readonly photoAdded = output<File>();

  protected readonly icons = {
    background: LucideSparkles,
    adjust: LucideSlidersHorizontal,
    photo: LucideImage,
  };

  protected readonly activeTab = linkedSignal<VintedPhotoStudioTab>(() => this.initialTab());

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
    const replaced = this.replacedCount();
    if (replaced > 0) {
      return replaced === 1 ? '1 KI-Hintergrund aktiv' : `${replaced} KI-Hintergründe aktiv`;
    }
    return this.hasAnyEdits() ? 'Fotoanpassungen aktiv' : 'Originale unverändert';
  });

  protected selectTab(tab: VintedPhotoStudioTab): void {
    this.activeTab.set(tab);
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
