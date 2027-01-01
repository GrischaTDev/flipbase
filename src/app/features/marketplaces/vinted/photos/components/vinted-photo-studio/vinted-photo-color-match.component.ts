import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import {
  resolveVintedListingPhotoAdjustment,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import {
  adjustmentForColorMatch,
  matchPhotoColors,
  RELIABLE_PHOTO_COLOR_OVERLAP,
} from '../../models/vinted-photo-color-match';
import { VintedPhotoColorSampleService } from '../../services/vinted-photo-color-sample.service';

interface ColorMatchResult {
  readonly key: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
  readonly adjustment: VintedListingPhotoAdjustment;
  readonly reliable: boolean;
  readonly selected: boolean;
}

/** Gleicht Farbton und Helligkeit an ein Referenzfoto an. Gespeichert werden nur Reglerwerte. */
@Component({
  selector: 'app-vinted-photo-color-match',
  imports: [BadgeComponent, ButtonComponent, CustomCheckboxComponent, CustomSelectComponent],
  templateUrl: './vinted-photo-color-match.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoColorMatchComponent {
  readonly images = input.required<readonly ListingImageDraft[]>();
  readonly photoOptions = input.required<VintedListingPhotoOptions>();
  readonly selectedKey = input<string | null>(null);
  readonly readPhoto = input.required<(photo: ListingImageDraft) => Promise<Blob>>();
  readonly disabled = input(false);
  readonly matched = output<Readonly<Record<string, VintedListingPhotoAdjustment>>>();

  private readonly samples = inject(VintedPhotoColorSampleService);
  private generation = 0;

  /** Fertige KI-Hintergründe werden beim Export nicht mehr verändert. */
  private readonly photos = computed(() =>
    this.images().flatMap((image, index) =>
      this.photoOptions().backgroundReplacements?.[image.key]
        ? []
        : [{ image, label: index === 0 ? 'Titelbild' : `Foto ${index + 1}` }],
    ),
  );
  protected readonly available = computed(() => this.photos().length > 1);
  protected readonly referenceOptions = computed(() =>
    this.photos().map(({ image, label }) => ({ value: image.key, label })),
  );
  /** Startet beim geöffneten Foto und bleibt beim Ansehen der übrigen Fotos bestehen. */
  protected readonly referenceKey = linkedSignal<readonly string[], string | null>({
    source: () => this.photos().map(({ image }) => image.key),
    computation: (keys, previous) =>
      [previous?.value, untracked(this.selectedKey)].find((key) => key && keys.includes(key)) ??
      keys[0] ??
      null,
  });
  protected readonly running = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly results = signal<readonly ColorMatchResult[]>([]);
  protected readonly selectedCount = computed(
    () => this.results().filter(({ selected }) => selected).length,
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.generation++);
    // Ein Ergebnis gilt nur für die Fotos und Regler, mit denen es berechnet wurde.
    effect(() => {
      this.images();
      this.photoOptions();
      untracked(() => this.discard());
    });
  }

  protected selectReference(key: string | null): void {
    this.referenceKey.set(key);
    this.discard();
  }

  protected async match(): Promise<void> {
    const photos = this.photos();
    const options = this.photoOptions();
    const read = this.readPhoto();
    const reference = photos.find(({ image }) => image.key === this.referenceKey())?.image;
    if (!reference || this.running() || this.disabled()) return;
    this.discard();
    const generation = this.generation;
    this.running.set(true);
    try {
      const referenceSample = await this.samples.read(
        await read(reference),
        options.crops[reference.key] ?? null,
      );
      const results: ColorMatchResult[] = [];
      for (const { image, label } of photos) {
        if (image === reference) continue;
        const crop = options.crops[image.key] ?? null;
        const sample = await this.samples.read(await read(image), crop);
        if (generation !== this.generation) return;
        const match = matchPhotoColors(referenceSample.colors, sample.colors);
        if (!match) continue;
        const current = resolveVintedListingPhotoAdjustment(options, image.key);
        const adjustment = adjustmentForColorMatch(
          match,
          resolveVintedListingPhotoAdjustment(options, reference.key),
          current,
        );
        const look = { filter: options.filter, border: options.border };
        const reliable = match.overlap >= RELIABLE_PHOTO_COLOR_OVERLAP;
        results.push({
          key: image.key,
          label,
          before: await this.samples.preview(sample, { ...look, adjustments: current }),
          after: await this.samples.preview(sample, { ...look, adjustments: adjustment }),
          adjustment,
          reliable,
          selected: reliable,
        });
      }
      if (generation !== this.generation) return;
      this.results.set(results);
      if (!results.length) this.error.set('Die Farben dieser Fotos lassen sich nicht vergleichen.');
    } catch {
      if (generation === this.generation)
        this.error.set('Die Fotos konnten nicht geladen werden. Versuche es erneut.');
    } finally {
      if (generation === this.generation) this.running.set(false);
    }
  }

  protected toggle(key: string, selected: boolean): void {
    this.results.update((results) =>
      results.map((result) => (result.key === key ? { ...result, selected } : result)),
    );
  }

  protected apply(): void {
    const selected = this.results().filter((result) => result.selected);
    if (!selected.length || this.disabled()) return;
    this.discard();
    this.matched.emit(Object.fromEntries(selected.map(({ key, adjustment }) => [key, adjustment])));
  }

  protected discard(): void {
    this.generation++;
    this.running.set(false);
    this.error.set(null);
    this.results.set([]);
  }
}
