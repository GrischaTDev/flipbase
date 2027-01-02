import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  type OnInit,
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
import { SegmentedChoiceComponent } from '../../../../../../shared/components/segmented-choice/segmented-choice.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import {
  noRelistBackgroundPattern,
  relistBackgroundPatterns,
  relistBackgroundStyles,
  type RelistBackgroundPhoto,
  type RelistBackgroundReplacement,
  type RelistBackgroundStyle,
  type RelistBackgroundTemplateSettings,
} from '../../models/relist-photo-background-style';
import { MissingPhotoBackgroundError } from '../../services/vinted-ai-photo-request';
import { VintedPhotoBackgroundEditService } from '../../services/vinted-photo-background-edit.service';
import type { VintedStudioResult } from '../../services/vinted-photo-studio-archive';
import type { VintedPhotoLightboxItem } from '../vinted-photo-studio/vinted-photo-studio-lightbox.component';
import {
  VintedPhotoResultTilesComponent,
  type VintedPhotoResultTile,
} from '../vinted-photo-studio/vinted-photo-result-tiles.component';
import {
  RelistPhotoBackgroundSeries,
  type RelistBackgroundPreview,
} from './relist-photo-background-series';
import { VintedBackgroundTemplatesComponent } from './vinted-background-templates.component';

type BackgroundScope = 'single' | 'selection' | 'all';
type BackgroundSelection = RelistBackgroundStyle | 'title';
type BackgroundViewState = 'configure' | 'processing' | 'review' | 'skipped';

const titleStyle = { value: 'title' as const, label: 'Vom Titelbild', description: '' };

// Auch die Prüfung einer ausgewählten Nahaufnahme zählt als Foto.
const automaticBackgroundCreditsPerPhoto = 20;

export interface RelistBackgroundSource {
  readonly source: Blob;
  readonly workspaceId: string;
  readonly seriesPhotos: readonly RelistBackgroundPhoto[];
  readonly loadTitleReplacement?: () => Promise<Blob>;
}

@Component({
  selector: 'app-relist-photo-background-editor',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    LucideDynamicIcon,
    SegmentedChoiceComponent,
    TextFieldComponent,
    VintedBackgroundTemplatesComponent,
    VintedPhotoResultTilesComponent,
  ],
  templateUrl: './relist-photo-background-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class RelistPhotoBackgroundEditorComponent implements OnInit {
  readonly prepare =
    input.required<
      (targetKeys: readonly string[] | null) => Promise<RelistBackgroundSource | null>
    >();
  readonly workspaceId = input<string | null>(null);
  readonly photos = input<readonly ListingImageDraft[]>([]);
  readonly photoKey = input('');
  readonly seriesPhotoKeys = input<readonly string[]>([]);
  readonly excludedPhotoCount = input(0);
  readonly hasTitleReplacement = input(false);
  readonly available = input(false);
  readonly locked = input(false);
  readonly accepting = input(false);
  readonly acceptError = input<string | null>(null);
  readonly savedStatus = input('');
  /** Sichert jedes fertige Bild genau einmal, noch bevor es übernommen oder verworfen wird. */
  readonly storeResult = input<(result: VintedStudioResult) => void>();
  readonly accepted = output<RelistBackgroundReplacement>();
  readonly seriesAccepted = output<readonly RelistBackgroundReplacement[]>();
  readonly previewDiscarded = output<void>();
  readonly photoSelected = output<number>();
  readonly tileLightboxRequested = output<string>();

  private readonly editor = inject(VintedPhotoBackgroundEditService);
  private readonly series = new RelistPhotoBackgroundSeries();
  private readonly prepared = signal<RelistBackgroundSource | null>(null);
  private readonly singleResult = signal<
    (RelistBackgroundPreview & { description: string }) | null
  >(null);
  private readonly excludedResultKeys = signal<ReadonlySet<string>>(new Set());
  private readonly announced = new WeakSet<Blob>();
  private generation: AbortController | null = null;
  private styleChosen = false;

  protected readonly icons = {
    generate: LucideSparkles,
    accept: LucideCheck,
    refresh: LucideRefreshCw,
    discard: LucideTrash2,
    alert: LucideAlertCircle,
    close: LucideX,
  };
  protected readonly processingSteps = ['Erkennen', 'Licht', 'Erstellen'] as const;

  private readonly hasSeriesPhotos = computed(() => this.seriesPhotoKeys().length > 0);
  protected readonly scope = linkedSignal<BackgroundScope>(() =>
    this.hasSeriesPhotos() ? 'all' : 'single',
  );
  private readonly selectedKeys = signal<ReadonlySet<string> | null>(null);
  readonly photoSelection = computed(() =>
    this.scope() === 'selection' ? this.selectedKeys() : null,
  );
  protected readonly batchScope = computed(() => this.scope() !== 'single');
  private readonly targetKeys = computed(
    () => {
      if (!this.batchScope()) return [];
      const eligibleKeys = this.seriesPhotoKeys();
      const selection = this.photoSelection();
      return selection ? eligibleKeys.filter((key) => selection.has(key)) : eligibleKeys;
    },
    { equal: (a, b) => a.length === b.length && a.every((key, index) => key === b[index]) },
  );
  protected readonly photoCount = computed(() => this.targetKeys().length);
  private readonly titlePhotoKey = computed(() => this.seriesPhotoKeys()[0]);
  private readonly hasSeriesTitleReplacement = computed(
    () => this.seriesPhotoKeys().length > 1 && this.hasTitleReplacement(),
  );
  protected readonly style = signal<BackgroundSelection>('natural');
  protected readonly pattern = signal(noRelistBackgroundPattern.value);
  protected readonly description = signal('');
  protected readonly styles = computed(() =>
    this.batchScope() && this.hasTitleReplacement()
      ? [titleStyle, ...relistBackgroundStyles]
      : relistBackgroundStyles,
  );
  protected readonly patterns = computed(() => {
    const style = this.style();
    return style === 'title'
      ? [noRelistBackgroundPattern]
      : [noRelistBackgroundPattern, ...relistBackgroundPatterns[style]];
  });
  private readonly background = computed(() => {
    const style = this.style();
    const preset = this.styles().find((option) => option.value === style);
    const selectedPattern = this.pattern();
    const surface =
      selectedPattern === noRelistBackgroundPattern.value &&
      preset &&
      'unpatternedDescription' in preset
        ? preset.unpatternedDescription
        : preset?.description;
    const pattern = this.patterns().find((option) => option.value === selectedPattern)?.description;
    return [surface, pattern && `Muster auf dem Hintergrund: ${pattern}`, this.description().trim()]
      .filter(Boolean)
      .join('. ');
  });
  protected readonly templateSettings = computed<RelistBackgroundTemplateSettings | null>(() => {
    const style = this.style();
    return style === 'title' || !this.background()
      ? null
      : { style, pattern: this.pattern(), description: this.description() };
  });
  private readonly selectedResult = computed(() => {
    const key = this.photoKey();
    if (this.batchScope()) return this.series.results().find((result) => result.key === key);
    const single = this.singleResult();
    return single?.key === key ? single : undefined;
  });
  protected readonly outputChoices = [
    { value: 'ai', label: 'KI-Ergebnis' },
    { value: 'faithful', label: 'Originalgetreu' },
  ] as const;
  protected readonly outputMode = signal<'ai' | 'faithful'>('ai');
  readonly previewUrl = computed(() => {
    const result = this.selectedResult();
    return result ? (this.resultPreviewUrls()[result.key] ?? null) : null;
  });
  private readonly resultPreviewUrls = signal<Readonly<Record<string, string>>>({});
  protected readonly phase = signal<'loading' | 'extracting' | 'generating' | null>(null);
  readonly busy = computed(() => this.phase() !== null || this.accepting());
  protected readonly error = signal('');
  protected readonly failures = computed(() =>
    this.batchScope() ? [...this.series.failures()].map(([key, value]) => ({ key, ...value })) : [],
  );
  protected readonly displayError = computed(
    () => this.acceptError() || this.error() || (this.batchScope() ? this.series.failure() : ''),
  );
  protected readonly status = computed(() => {
    if (this.accepting()) return 'Hintergrund wird übernommen …';
    if (this.phase() === 'loading') return 'Original wird geladen …';
    if (this.batchScope() && this.busy()) return this.series.progress();
    if (this.phase() === 'extracting') return 'Artikel wird erkannt …';
    if (this.phase() === 'generating') return 'Hintergrund wird erstellt …';
    if (this.savedStatus()) return this.savedStatus();
    if (this.skippedCount())
      return `${this.openResultCount()} erstellt · ${this.skippedCount()} übersprungen`;
    if (this.batchScope() && this.series.results().length) {
      return `${this.series.results().length} von ${this.photoCount()} Hintergründen erstellt`;
    }
    return this.selectedResult() ? 'Hintergrund erstellt' : '';
  });
  private readonly seriesReplacements = computed(() => {
    const results = this.series.results();
    const reusedTitle = this.style() === 'title' ? this.titlePhotoKey() : undefined;
    return results.filter((result) => result.key !== reusedTitle);
  });
  private readonly includedSeriesReplacements = computed(() => {
    const excluded = this.excludedResultKeys();
    return this.seriesReplacements().filter((result) => !excluded.has(result.key));
  });
  protected readonly selectedReplacementCount = computed(() =>
    this.batchScope() ? this.includedSeriesReplacements().length : this.selectedResult() ? 1 : 0,
  );
  /** Fertige Bilder, die noch nicht ins Inserat übernommen sind. */
  readonly openResultCount = computed(() =>
    this.batchScope() ? this.seriesReplacements().length : this.singleResult() ? 1 : 0,
  );
  protected readonly skippedCount = computed(() =>
    this.batchScope()
      ? this.series.skipped().size
      : Number(this.series.skipped().has(this.photoKey())),
  );
  protected readonly readyToAccept = computed(() =>
    this.batchScope()
      ? this.photoCount() > 0 &&
        this.series.results().length + this.skippedCount() === this.photoCount()
      : !!this.selectedResult(),
  );
  protected readonly partialCount = computed(() =>
    this.failures().length && !this.readyToAccept() ? this.seriesReplacements().length : 0,
  );
  protected readonly viewState = computed<BackgroundViewState>(() => {
    if (this.phase() !== null) return 'processing';
    if (
      this.skippedCount() &&
      !this.failures().length &&
      (!this.batchScope() || !this.openResultCount())
    )
      return 'skipped';
    if (
      this.batchScope()
        ? this.series.results().length > 0 || this.failures().length > 0
        : !!this.selectedResult()
    ) {
      return 'review';
    }
    return 'configure';
  });
  protected readonly canApplySingleToSeries = computed(() => {
    if (this.batchScope()) return false;
    const single = this.singleResult();
    return (
      !!single &&
      single.key === this.photoKey() &&
      single.key === this.titlePhotoKey() &&
      this.seriesPhotoKeys().length > 1
    );
  });
  protected readonly stageTiles = computed<readonly VintedPhotoResultTile[]>(() => {
    const previews = this.resultPreviewUrls();
    const photos = this.photos();
    const excluded = this.excludedResultKeys();
    const activeKey = this.series.activeKey();
    const failures = this.series.failures();
    const reusedTitle = this.style() === 'title' ? this.titlePhotoKey() : undefined;

    if (!this.batchScope()) {
      const key = this.photoKey();
      if (!key) return [];
      const photoIndex = photos.findIndex((photo) => photo.key === key);
      const photo = photoIndex >= 0 ? photos[photoIndex] : undefined;
      const done = !!this.selectedResult();
      return [
        {
          key,
          label:
            photoIndex === 0 ? 'Titelbild' : photoIndex > 0 ? `Foto ${photoIndex + 1}` : 'Foto',
          index: photoIndex,
          originalPreviewUrl: photo?.originalPreviewUrl ?? photo?.previewUrl ?? null,
          resultPreviewUrl: previews[key] ?? null,
          status:
            this.phase() !== null
              ? 'processing'
              : this.skippedCount()
                ? 'skipped'
                : done
                  ? 'done'
                  : 'queued',
          included: done,
          canToggle: false,
        },
      ];
    }

    const keys = this.targetKeys();
    const resultsByKey = new Map(this.series.results().map((result) => [result.key, result]));
    const canToggle = this.seriesReplacements().length > 1;
    return keys.map((key) => {
      const photoIndex = photos.findIndex((photo) => photo.key === key);
      const photo = photoIndex >= 0 ? photos[photoIndex] : undefined;
      const seriesPosition = this.seriesPhotoKeys().indexOf(key);
      const label =
        seriesPosition === 0
          ? 'Titelbild'
          : seriesPosition >= 0
            ? `Foto ${seriesPosition + 1}`
            : photoIndex >= 0
              ? `Foto ${photoIndex + 1}`
              : 'Foto';
      const result = resultsByKey.get(key);
      const failure = failures.get(key);
      let status: VintedPhotoResultTile['status'] = 'queued';
      if (result) status = 'done';
      else if (this.series.skipped().has(key)) status = 'skipped';
      else if (failure) status = 'failed';
      else if (this.phase() !== null && activeKey === key) status = 'processing';
      const isReusedTitle = key === reusedTitle;
      return {
        key,
        label,
        index: photoIndex,
        originalPreviewUrl: photo?.originalPreviewUrl ?? photo?.previewUrl ?? null,
        resultPreviewUrl: previews[key] ?? null,
        status,
        included: status === 'done' && !isReusedTitle && !excluded.has(key),
        canToggle: status === 'done' && !isReusedTitle && canToggle,
      };
    });
  });
  readonly doneLightboxItems = computed<readonly VintedPhotoLightboxItem[]>(() =>
    this.stageTiles()
      .filter((tile) => tile.status === 'done' && !!tile.resultPreviewUrl)
      .map((tile) => ({
        key: tile.key,
        label: tile.label,
        imageUrl: tile.resultPreviewUrl!,
        originalUrl: tile.originalPreviewUrl,
        afterLabel: 'Nachher',
        beforeLabel: 'Original',
        photoIndex: tile.index,
      })),
  );
  protected readonly activeStepIndex = computed(() => {
    const step = this.batchScope() ? (this.series.activeStep() ?? this.phase()) : this.phase();
    if (step === 'generating') return 2;
    if (step === 'extracting') return 1;
    return 0;
  });
  protected readonly completedCount = computed(() =>
    this.batchScope() ? this.series.results().length : this.selectedResult() ? 1 : 0,
  );
  protected readonly targetTotalCount = computed(() =>
    this.batchScope() ? this.photoCount() : this.photoKey() ? 1 : 0,
  );
  protected readonly progressPercent = computed(() => {
    const total = Math.max(1, this.targetTotalCount());
    const completed = this.completedCount() + this.skippedCount();
    const stepFraction =
      this.activeStepIndex() === 2 ? 0.72 : this.activeStepIndex() === 1 ? 0.42 : 0.16;
    return Math.min(96, Math.max(10, Math.round(((completed + stepFraction) / total) * 100)));
  });
  protected readonly acceptLabel = computed(() => {
    const count = this.selectedReplacementCount();
    return count > 1 ? `${count} Bilder übernehmen` : 'Hintergrund übernehmen';
  });
  protected readonly selectedStyleLabel = computed(
    () => this.styles().find((option) => option.value === this.style())?.label ?? '',
  );
  private readonly pendingPhotoCount = computed(() => {
    if (!this.batchScope()) return this.photoKey() && !this.selectedResult() ? 1 : 0;
    const completed = this.series.results().length;
    const reusesTitle =
      completed === 0 &&
      (this.style() === 'title'
        ? this.targetKeys()[0] === this.titlePhotoKey()
        : this.reusableTitlePreview(this.targetKeys()[0]));
    return Math.max(0, this.photoCount() - completed - this.skippedCount() - (reusesTitle ? 1 : 0));
  });
  readonly creditEstimate = computed(() => {
    const count = this.pendingPhotoCount();
    return count
      ? `${count * automaticBackgroundCreditsPerPhoto} Credits · ${count} ${count === 1 ? 'Foto' : 'Fotos'}`
      : this.scope() === 'selection' && !this.readyToAccept()
        ? '0 Credits · 0 Fotos'
        : '';
  });
  protected readonly canGenerate = computed(
    () =>
      this.available() &&
      !this.locked() &&
      !this.busy() &&
      !this.readyToAccept() &&
      this.pendingPhotoCount() > 0 &&
      (this.style() === 'title' || !!this.background()),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.generation?.abort());
    effect((onCleanup) => {
      const urls: Record<string, string> = {};
      const items = this.batchScope()
        ? this.series.results()
        : this.selectedResult()
          ? [this.selectedResult()!]
          : [];
      for (const item of items) {
        urls[item.key] = URL.createObjectURL(this.replacement(item).file);
      }
      this.resultPreviewUrls.set(urls);
      onCleanup(() => {
        for (const url of Object.values(urls)) URL.revokeObjectURL(url);
      });
    });
    effect(() => {
      const single = this.singleResult();
      const files = [...(single ? [single] : []), ...this.seriesReplacements()];
      for (const { file } of files) {
        if (this.announced.has(file)) continue;
        this.announced.add(file);
        const series = this.batchScope() && this.photoCount() > 1;
        const store = this.storeResult();
        untracked(() => store?.({ file, source: 'ai_background', series }));
      }
    });
    effect(() => {
      this.targetKeys();
      untracked(() => this.clearSeries());
    });
    effect(() => {
      if (this.style() === 'title' && !this.hasTitleReplacement()) this.selectStyle('natural');
    });
    effect(() => {
      if (this.savedStatus()) this.clearPreviews();
    });
  }

  ngOnInit(): void {
    if (this.hasSeriesTitleReplacement()) this.style.set('title');
  }

  protected selectScope(scope: BackgroundScope): void {
    if (scope === this.scope() || this.busy()) return;
    if (scope === 'selection' && !this.selectedKeys()) {
      const key = this.photoKey();
      this.selectedKeys.set(new Set(this.seriesPhotoKeys().includes(key) ? [key] : []));
    }
    this.scope.set(scope);
    this.clearSeries();
    this.resetFeedback();
    if (
      scope !== 'single' &&
      this.hasSeriesTitleReplacement() &&
      !this.styleChosen &&
      !this.singleResult()
    ) {
      this.style.set('title');
    } else if (scope === 'single' && this.style() === 'title') {
      this.style.set('natural');
    }
  }

  togglePhoto(key: string): void {
    const selection = this.photoSelection();
    if (!selection || this.busy() || this.locked() || !this.seriesPhotoKeys().includes(key)) return;
    const selected = new Set(selection);
    if (!selected.delete(key)) selected.add(key);
    this.selectedKeys.set(selected);
    this.resetFeedback();
  }

  protected selectStyle(value: BackgroundSelection | null): void {
    if (!value || value === this.style()) return;
    this.styleChosen = true;
    this.style.set(value);
    this.pattern.set(noRelistBackgroundPattern.value);
    this.discard();
  }

  protected selectPattern(value: string | null): void {
    if (
      !value ||
      value === this.pattern() ||
      !this.patterns().some((option) => option.value === value)
    )
      return;
    this.styleChosen = true;
    this.pattern.set(value);
    this.discard();
  }

  protected applyTemplate(template: RelistBackgroundTemplateSettings): void {
    this.styleChosen = true;
    if (
      template.style === this.style() &&
      template.pattern === this.pattern() &&
      template.description === this.description()
    )
      return;
    this.style.set(template.style);
    this.pattern.set(template.pattern);
    this.description.set(template.description);
    this.discard();
  }

  protected setDescription(value: string): void {
    if (value === this.description()) return;
    this.styleChosen = true;
    this.description.set(value);
    this.discard();
  }

  protected async generate(onlyKey?: string): Promise<void> {
    if (!this.canGenerate()) return;
    const controller = new AbortController();
    const targetKeys = this.batchScope() ? this.targetKeys() : null;
    const key = this.photoKey();
    const background = this.background();
    this.generation = controller;
    if (!onlyKey) this.excludedResultKeys.set(new Set());
    this.resetFeedback();
    this.phase.set('loading');
    try {
      const source = (targetKeys && this.prepared()) || (await this.prepare()(targetKeys));
      if (!source || controller.signal.aborted) return;
      this.prepared.set(source);
      this.phase.set('extracting');
      if (targetKeys) {
        const titlePreview = this.reusableTitlePreview(source.seriesPhotos[0]?.key);
        if (titlePreview && !this.series.results().length) this.series.setTitle(titlePreview);
        await this.series.generate(
          source.seriesPhotos,
          source.workspaceId,
          background,
          this.editor,
          controller.signal,
          this.style() === 'title' && source.loadTitleReplacement
            ? { key: this.titlePhotoKey(), load: source.loadTitleReplacement }
            : undefined,
          onlyKey,
        );
        return;
      }
      const variants = await this.editor.generateAutomatically(
        source.workspaceId,
        source.source,
        background,
        controller.signal,
        () => {
          if (!controller.signal.aborted) this.phase.set('generating');
        },
      );
      if (!controller.signal.aborted) {
        this.singleResult.set({ key, source: source.source, ...variants, description: background });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof MissingPhotoBackgroundError) {
          this.series.skip(key);
          return;
        }
        this.error.set(
          error instanceof Error ? error.message : 'Der Hintergrund konnte nicht erstellt werden.',
        );
      }
    } finally {
      this.generation = null;
      this.phase.set(null);
    }
  }

  protected abortGeneration(): void {
    this.generation?.abort();
  }

  private replacement({
    key,
    source,
    file,
    faithful,
  }: RelistBackgroundPreview): RelistBackgroundReplacement {
    return { key, source, file: this.outputMode() === 'faithful' && faithful ? faithful : file };
  }

  protected accept(): void {
    if (this.busy() || this.locked()) return;
    if (this.batchScope()) {
      const replacements = this.includedSeriesReplacements();
      if (replacements.length)
        this.seriesAccepted.emit(replacements.map((result) => this.replacement(result)));
    } else {
      const result = this.selectedResult();
      if (result) this.accepted.emit(this.replacement(result));
    }
  }

  protected discard(): void {
    this.clearPreviews();
    this.resetFeedback();
  }

  protected regenerateFromReview(): void {
    this.discard();
  }

  protected applySingleToSeries(): void {
    if (!this.canApplySingleToSeries()) return;
    this.selectScope('all');
  }

  protected toggleResultIncluded(key: string): void {
    const next = new Set(this.excludedResultKeys());
    if (!next.delete(key)) next.add(key);
    this.excludedResultKeys.set(next);
  }

  protected inspectTile(tile: VintedPhotoResultTile): void {
    if (tile.index >= 0) this.photoSelected.emit(tile.index);
    if (tile.status === 'done' && tile.resultPreviewUrl) {
      this.tileLightboxRequested.emit(tile.key);
    }
  }

  protected openTileLightbox(tile: VintedPhotoResultTile): void {
    if (tile.status === 'done' && tile.resultPreviewUrl) {
      this.tileLightboxRequested.emit(tile.key);
    }
  }

  private reusableTitlePreview(titleKey: string | undefined) {
    const preview = this.singleResult();
    return this.style() !== 'title' &&
      preview &&
      preview.key === titleKey &&
      preview.description === this.background()
      ? preview
      : null;
  }

  private clearSeries(): void {
    this.series.clear();
    this.prepared.set(null);
    this.excludedResultKeys.set(new Set());
  }

  private clearPreviews(): void {
    this.outputMode.set('ai');
    this.singleResult.set(null);
    this.clearSeries();
  }

  private resetFeedback(): void {
    this.error.set('');
    this.previewDiscarded.emit();
  }
}
