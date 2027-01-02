import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideDynamicIcon,
  LucideRefreshCw,
  LucideSparkles,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import type { RelistBackgroundReplacement } from '../../models/relist-photo-background-style';
import {
  emptyVintedListingPhotoOptions,
  type VintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import { isVintedTryonFileName } from '../../models/vinted-photo-tryon';
import { VintedListingImageService } from '../../services/vinted-listing-image.service';
import type { VintedStudioResult } from '../../services/vinted-photo-studio-archive';
import {
  StudioLightUnavailableError,
  VintedPhotoStudioLightService,
} from '../../services/vinted-photo-studio-light.service';
import {
  VintedPhotoResultTilesComponent,
  type VintedPhotoResultTile,
} from './vinted-photo-result-tiles.component';
import type { VintedPhotoLightboxItem } from './vinted-photo-studio-lightbox.component';

type LightScope = 'all' | 'selection' | 'single';
interface LightPhoto {
  readonly image: ListingImageDraft;
  readonly label: string;
  readonly index: number;
}
interface LightResult extends RelistBackgroundReplacement {
  /** Ein Ergebnis gilt nur für den Fotostand, aus dem es entstand. */
  readonly image: ListingImageDraft;
  readonly previewUrl: string;
}

const CREDITS_PER_PHOTO = 10;
const NO_REFERENCE = 'none';

/** Belichtet Fotos per KI neu. Der Artikel selbst bleibt dabei Pixel für Pixel das Original. */
@Component({
  selector: 'app-vinted-photo-studio-light',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    LucideDynamicIcon,
    VintedPhotoResultTilesComponent,
  ],
  templateUrl: './vinted-photo-studio-light.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoStudioLightComponent {
  readonly workspaceId = input<string | null>(null);
  /** Die Vorschau fragt die Fotoauswahl schon ab, bevor Angular die Eingaben gesetzt hat. */
  readonly images = input<readonly ListingImageDraft[]>([]);
  readonly selectedPhoto = input<ListingImageDraft | null>(null);
  readonly photoOptions = input<VintedListingPhotoOptions>(emptyVintedListingPhotoOptions());
  /** Aktuelles Foto einschließlich eines noch ungespeicherten KI-Hintergrunds. */
  readonly readPhoto = input.required<(photo: ListingImageDraft) => Promise<Blob>>();
  readonly storeResult = input<(result: VintedStudioResult) => void>();
  readonly locked = input(false);
  readonly accepted = output<readonly RelistBackgroundReplacement[]>();
  readonly photoSelected = output<number>();
  readonly tileLightboxRequested = output<string>();

  private readonly api = inject(VintedPhotoStudioLightService);
  private readonly listingImages = inject(VintedListingImageService);
  private generation: AbortController | null = null;

  protected readonly icons = {
    generate: LucideSparkles,
    accept: LucideCheck,
    refresh: LucideRefreshCw,
    discard: LucideTrash2,
    alert: LucideAlertCircle,
    close: LucideX,
  };
  private readonly photos = computed<readonly LightPhoto[]>(() =>
    this.images().flatMap((image, index) =>
      // Hintergründe aus älteren Entwürfen liegen getrennt vom Foto und bleiben unverändert.
      this.photoOptions().backgroundReplacements?.[image.key]
        ? []
        : [{ image, index, label: index === 0 ? 'Titelbild' : `Foto ${index + 1}` }],
    ),
  );
  private readonly seriesPhotos = computed(() =>
    this.photos().filter(({ image }) => !isVintedTryonFileName(image.fileName)),
  );
  protected readonly hasSeries = computed(() => this.seriesPhotos().length > 1);
  private readonly chosenScope = signal<LightScope>('all');
  protected readonly scope = computed<LightScope>(() =>
    this.hasSeries() ? this.chosenScope() : 'single',
  );
  private readonly selectedKeys = signal<ReadonlySet<string>>(new Set());
  readonly photoSelection = computed(() =>
    this.scope() === 'selection' ? this.selectedKeys() : null,
  );
  protected readonly referenceOptions = computed(() => [
    { value: NO_REFERENCE, label: 'Ohne Referenz' },
    ...this.photos().map(({ image, label }) => ({ value: image.key, label })),
  ]);
  private readonly chosenReference = signal(NO_REFERENCE);
  private readonly reference = computed(() =>
    this.photos().find(({ image }) => image.key === this.chosenReference()),
  );
  protected readonly referenceKey = computed(() => this.reference()?.image.key ?? NO_REFERENCE);
  /** Das Referenzfoto hat bereits das gewünschte Licht. */
  private readonly targets = computed(() => {
    const scope = this.scope();
    const selected = this.selectedPhoto()?.key;
    return (scope === 'single' ? this.photos() : this.seriesPhotos()).filter(
      ({ image }) =>
        image.key !== this.referenceKey() &&
        (scope === 'all' ||
          (scope === 'single' ? image.key === selected : this.selectedKeys().has(image.key))),
    );
  });

  readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly status = signal('');
  /** Fotos des laufenden oder zuletzt beendeten Durchgangs. */
  private readonly run = signal<readonly LightPhoto[]>([]);
  private readonly activeKey = signal<string | null>(null);
  private readonly results = signal<readonly LightResult[]>([]);
  private readonly failures = signal<ReadonlyMap<string, string>>(new Map());
  private readonly excludedKeys = signal<ReadonlySet<string>>(new Set());
  private readonly includedResults = computed(() =>
    this.results().filter(({ key }) => !this.excludedKeys().has(key)),
  );
  /** Fertige Bilder, die noch nicht ins Inserat übernommen sind. */
  readonly openResultCount = computed(() => this.results().length);
  protected readonly includedCount = computed(() => this.includedResults().length);
  protected readonly totalCount = computed(() => this.run().length);
  protected readonly completedCount = computed(() => this.results().length);
  protected readonly failureText = computed(() =>
    this.run()
      .flatMap(({ image, label }) => {
        const reason = this.failures().get(image.key);
        return reason ? [`${label}: ${reason}`] : [];
      })
      .join('\n'),
  );
  protected readonly viewState = computed(() =>
    this.busy()
      ? 'processing'
      : this.results().length || this.failures().size
        ? 'review'
        : 'configure',
  );
  protected readonly progressPercent = computed(() => {
    const finished = this.completedCount() + this.failures().size;
    return Math.min(96, Math.round(((finished + 0.4) / Math.max(1, this.totalCount())) * 100));
  });
  readonly previewUrl = computed(
    () => this.results().find(({ key }) => key === this.selectedPhoto()?.key)?.previewUrl ?? null,
  );
  protected readonly tiles = computed<readonly VintedPhotoResultTile[]>(() =>
    this.run().map(({ image, index, label }) => {
      const result = this.results().find(({ key }) => key === image.key);
      return {
        key: image.key,
        label,
        index,
        originalPreviewUrl: image.previewUrl,
        resultPreviewUrl: result?.previewUrl ?? null,
        status: result
          ? 'done'
          : this.failures().has(image.key)
            ? 'failed'
            : this.activeKey() === image.key
              ? 'processing'
              : 'queued',
        included: !!result && !this.excludedKeys().has(image.key),
        canToggle: !!result && this.results().length > 1,
      };
    }),
  );
  readonly doneLightboxItems = computed<readonly VintedPhotoLightboxItem[]>(() =>
    this.tiles().flatMap(({ key, label, index, originalPreviewUrl, resultPreviewUrl }) =>
      resultPreviewUrl
        ? [
            {
              key,
              label,
              imageUrl: resultPreviewUrl,
              originalUrl: originalPreviewUrl,
              afterLabel: 'Nachher',
              beforeLabel: 'Vorher',
              photoIndex: index,
            },
          ]
        : [],
    ),
  );
  readonly creditEstimate = computed(() => {
    if (this.viewState() !== 'configure') return '';
    const count = this.targets().length;
    return `${count * CREDITS_PER_PHOTO} Credits · ${count} ${count === 1 ? 'Foto' : 'Fotos'}`;
  });
  protected readonly canGenerate = computed(
    () => !!this.workspaceId() && !this.locked() && !this.busy() && this.targets().length > 0,
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.generation?.abort();
      this.releasePreviews(this.results());
    });
    effect(() => {
      const images = this.images();
      untracked(() => {
        const outdated = this.results().filter(({ image }) => !images.includes(image));
        if (outdated.length) this.removeResults(outdated);
      });
    });
  }

  protected selectScope(scope: LightScope): void {
    if (this.busy() || scope === this.scope()) return;
    const key = this.selectedPhoto()?.key;
    if (scope === 'selection' && !this.selectedKeys().size && key)
      this.selectedKeys.set(new Set([key]));
    this.chosenScope.set(scope);
    this.status.set('');
  }

  togglePhoto(key: string): void {
    if (!this.photoSelection() || this.busy() || this.locked()) return;
    const selected = new Set(this.selectedKeys());
    if (!selected.delete(key)) selected.add(key);
    this.selectedKeys.set(selected);
  }

  protected selectReference(key: string | null): void {
    this.chosenReference.set(key ?? NO_REFERENCE);
  }

  protected async generate(onlyKey?: string): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId || this.busy() || this.locked()) return;
    const photos = onlyKey
      ? this.run().filter(({ image }) => image.key === onlyKey)
      : this.targets();
    if (!photos.length) return;
    if (!onlyKey) {
      this.discard();
      this.run.set(photos);
    }
    this.failures.update((failures) => {
      const remaining = new Map(failures);
      for (const { image } of photos) remaining.delete(image.key);
      return remaining;
    });
    const controller = new AbortController();
    const { signal } = controller;
    const runId = crypto.randomUUID();
    const store = this.storeResult();
    this.generation = controller;
    this.busy.set(true);
    this.error.set('');
    this.status.set('');
    try {
      const chosen = this.reference();
      // Ohne eigenes Referenzfoto gibt das erste Ergebnis das Licht für die übrigen Fotos vor.
      let reference = chosen ? await this.readSource(chosen.image) : this.results()[0]?.file;
      for (const { image } of photos) {
        if (signal.aborted) return;
        this.activeKey.set(image.key);
        try {
          const source = await this.readSource(image);
          const file = await this.api.relight(workspaceId, source, signal, { reference, runId });
          store?.({ file, source: 'ai_studio_light', series: this.run().length > 1 });
          reference ??= file;
          const previewUrl = URL.createObjectURL(file);
          this.results.update((results) => [
            ...results,
            { key: image.key, source, file, image, previewUrl },
          ]);
        } catch (error) {
          if (signal.aborted) return;
          this.failures.update((failures) =>
            new Map(failures).set(
              image.key,
              error instanceof Error
                ? error.message
                : 'Das Studiolicht konnte nicht erstellt werden.',
            ),
          );
          if (error instanceof StudioLightUnavailableError) break;
        }
      }
    } catch (error) {
      if (!signal.aborted)
        this.error.set(
          error instanceof Error ? error.message : 'Das Referenzfoto konnte nicht geladen werden.',
        );
    } finally {
      if (this.generation === controller) this.generation = null;
      // Nicht begonnene Fotos nach einem Abbruch gehören nicht zum Ergebnis.
      this.run.update((run) =>
        run.filter(
          ({ image }) =>
            this.failures().has(image.key) || this.results().some(({ key }) => key === image.key),
        ),
      );
      this.activeKey.set(null);
      this.busy.set(false);
    }
  }

  protected abortGeneration(): void {
    this.generation?.abort();
  }

  protected toggleIncluded(key: string): void {
    const excluded = new Set(this.excludedKeys());
    if (!excluded.delete(key)) excluded.add(key);
    this.excludedKeys.set(excluded);
  }

  protected inspect(tile: VintedPhotoResultTile): void {
    this.photoSelected.emit(tile.index);
    this.tileLightboxRequested.emit(tile.key);
  }

  protected accept(): void {
    const results = this.includedResults();
    if (!results.length || this.busy() || this.locked()) return;
    this.discard();
    this.accepted.emit(results.map(({ key, source, file }) => ({ key, source, file })));
    this.status.set(
      results.length === 1
        ? 'Studiolicht übernommen.'
        : `Studiolicht für ${results.length} Fotos übernommen.`,
    );
  }

  protected discard(): void {
    this.removeResults(this.results());
    this.failures.set(new Map());
    this.excludedKeys.set(new Set());
    this.run.set([]);
    this.error.set('');
    this.status.set('');
  }

  /** Ein noch ungespeicherter Zuschnitt wird mitbelichtet und ist danach Teil des Fotos. */
  private async readSource(image: ListingImageDraft): Promise<Blob> {
    const workspaceId = this.workspaceId();
    const options = this.photoOptions();
    const crop = options.crops[image.key];
    const photo = await this.readPhoto()(image);
    if (!crop || !workspaceId) return photo;
    return this.listingImages.renderDraftCrop(
      photo instanceof File ? photo : new File([photo], image.fileName, { type: photo.type }),
      crop,
      workspaceId,
      options.backgroundCalm?.[image.key],
    );
  }

  private removeResults(removed: readonly LightResult[]): void {
    if (!removed.length) return;
    this.releasePreviews(removed);
    this.results.update((results) => results.filter((result) => !removed.includes(result)));
    this.run.update((run) =>
      run.filter(({ image }) => !removed.some(({ key }) => key === image.key)),
    );
  }

  private releasePreviews(results: readonly LightResult[]): void {
    for (const { previewUrl } of results) URL.revokeObjectURL(previewUrl);
  }
}
