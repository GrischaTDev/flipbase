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
import { LucideCheck, LucideSparkles } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import {
  noRelistBackgroundPattern,
  relistBackgroundPatterns,
  relistBackgroundStyles,
  type RelistBackgroundPhoto,
  type RelistBackgroundReplacement,
  type RelistBackgroundStyle,
  type RelistBackgroundTemplateSettings,
} from '../../models/relist-photo-background-style';
import { VintedPhotoBackgroundEditService } from '../../services/vinted-photo-background-edit.service';
import { RelistPhotoBackgroundSeries } from './relist-photo-background-series';
import { VintedBackgroundTemplatesComponent } from './vinted-background-templates.component';

type BackgroundScope = 'single' | 'selection' | 'all';
type BackgroundSelection = RelistBackgroundStyle | 'title';
const titleStyle = { value: 'title' as const, label: 'Vom Titelbild', description: '' };

// Je 25 Credits für die Artikelerkennung und die Hintergrunderstellung.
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
    TextFieldComponent,
    VintedBackgroundTemplatesComponent,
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
  readonly photoKey = input('');
  readonly seriesPhotoKeys = input<readonly string[]>([]);
  readonly excludedPhotoCount = input(0);
  readonly hasTitleReplacement = input(false);
  readonly available = input(false);
  readonly locked = input(false);
  readonly accepting = input(false);
  readonly acceptError = input<string | null>(null);
  readonly savedStatus = input('');
  readonly acceptLabel = input('Hintergrund übernehmen');
  readonly accepted = output<RelistBackgroundReplacement>();
  readonly seriesAccepted = output<readonly RelistBackgroundReplacement[]>();
  readonly previewDiscarded = output<void>();

  private readonly editor = inject(VintedPhotoBackgroundEditService);
  private readonly series = new RelistPhotoBackgroundSeries();
  private readonly prepared = signal<RelistBackgroundSource | null>(null);
  private readonly singleResult = signal<
    (RelistBackgroundReplacement & { description: string }) | null
  >(null);
  private generation: AbortController | null = null;
  private styleChosen = false;

  protected readonly icons = {
    generate: LucideSparkles,
    accept: LucideCheck,
  };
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
  private readonly photoCount = computed(() => this.targetKeys().length);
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
  readonly previewUrl = signal<string | null>(null);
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
  protected readonly readyToAccept = computed(() =>
    this.batchScope()
      ? this.photoCount() > 0 && this.series.results().length === this.photoCount()
      : !!this.selectedResult(),
  );
  protected readonly partialCount = computed(() =>
    this.failures().length && !this.readyToAccept() ? this.seriesReplacements().length : 0,
  );
  private readonly pendingPhotoCount = computed(() => {
    if (!this.batchScope()) return this.photoKey() && !this.selectedResult() ? 1 : 0;
    const completed = this.series.results().length;
    const reusesTitle =
      completed === 0 &&
      (this.style() === 'title'
        ? this.targetKeys()[0] === this.titlePhotoKey()
        : this.reusableTitlePreview(this.targetKeys()[0]));
    return Math.max(0, this.photoCount() - completed - (reusesTitle ? 1 : 0));
  });
  readonly creditEstimate = computed(() => {
    const count = this.pendingPhotoCount();
    return count
      ? `Bis zu ${count * automaticBackgroundCreditsPerPhoto} Credits · ${count} ${count === 1 ? 'Foto' : 'Fotos'}`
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
      const file = this.selectedResult()?.file;
      const url = file ? URL.createObjectURL(file) : null;
      this.previewUrl.set(url);
      if (url) onCleanup(() => URL.revokeObjectURL(url));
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
      const file = await this.editor.generateAutomatically(
        source.workspaceId,
        source.source,
        background,
        controller.signal,
        () => {
          if (!controller.signal.aborted) this.phase.set('generating');
        },
      );
      if (!controller.signal.aborted) {
        this.singleResult.set({ key, source: source.source, file, description: background });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.error.set(
          error instanceof Error ? error.message : 'Der Hintergrund konnte nicht erstellt werden.',
        );
      }
    } finally {
      this.generation = null;
      this.phase.set(null);
    }
  }

  protected accept(): void {
    if (this.busy() || this.locked()) return;
    if (this.batchScope()) {
      const replacements = this.seriesReplacements();
      if (replacements.length) this.seriesAccepted.emit(replacements);
    } else {
      const result = this.selectedResult();
      if (result) this.accepted.emit({ key: result.key, source: result.source, file: result.file });
    }
  }

  protected discard(): void {
    this.clearPreviews();
    this.resetFeedback();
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
  }

  private clearPreviews(): void {
    this.singleResult.set(null);
    this.clearSeries();
  }

  private resetFeedback(): void {
    this.error.set('');
    this.previewDiscarded.emit();
  }
}
