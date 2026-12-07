import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  LucideCheck,
  LucideEraser,
  LucideHand,
  LucidePaintbrush,
  LucideSparkles,
  LucideTrash2,
  LucideZoomIn,
  LucideZoomOut,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import {
  relistBackgroundStyles,
  type RelistBackgroundPhoto,
  type RelistBackgroundReplacement,
  type RelistBackgroundStyle,
} from '../../models/relist-photo-background-style';
import { VintedPhotoBackgroundEditService } from '../../services/vinted-photo-background-edit.service';
import { RelistPhotoBackgroundSeries } from './relist-photo-background-series';

interface MaskPoint {
  x: number;
  y: number;
}
type BrushSize = 'fine' | 'medium' | 'wide';
type BrushMode = 'paint' | 'erase';
type PhotoView = 'mask' | 'original' | 'result';
type GenerationPhase = 'extracting' | 'generating';
type BackgroundSelection = RelistBackgroundStyle | 'title';
const titleStyle = {
  value: 'title' as const,
  label: 'Vom Titelbild',
  description: 'Untergrund, Farbe und Struktur vom Titelbild übernehmen',
};

const MAX_MASK_EDGE = 1600;
const MARK_COLOR = '#fcc601';
const BRUSH_RADIUS: Record<BrushSize, number> = { fine: 0.003, medium: 0.025, wide: 0.06 };
const KEY_DIRECTIONS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

@Component({
  selector: 'app-relist-photo-background-editor',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    LoadingIndicatorComponent,
    ModalShellComponent,
    NgTemplateOutlet,
    TextFieldComponent,
  ],
  templateUrl: './relist-photo-background-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RelistPhotoBackgroundEditorComponent {
  readonly source = input.required<Blob>();
  readonly photoLabel = input.required<string>();
  readonly photoKey = input('');
  readonly seriesPhotos = input<readonly RelistBackgroundPhoto[]>([]);
  readonly loadTitleReplacement = input<(() => Promise<Blob>) | undefined>();
  readonly workspaceId = input.required<string>();
  readonly accepting = input(false);
  readonly acceptError = input<string | null>(null);
  readonly accepted = output<Blob>();
  readonly seriesAccepted = output<readonly RelistBackgroundReplacement[]>();
  readonly previewDiscarded = output<void>();
  readonly dismissed = output<void>();

  protected readonly icons = {
    generated: LucideSparkles,
    accepted: LucideCheck,
    pan: LucideHand,
    paint: LucidePaintbrush,
    erase: LucideEraser,
    clear: LucideTrash2,
    zoomIn: LucideZoomIn,
    zoomOut: LucideZoomOut,
  };
  protected readonly sizes = [
    { value: 'fine' as const, label: 'Fein' },
    { value: 'medium' as const, label: 'Mittel' },
    { value: 'wide' as const, label: 'Breit' },
  ];
  protected readonly styles = computed(() =>
    this.allPhotos() && this.loadTitleReplacement()
      ? [titleStyle, ...relistBackgroundStyles]
      : relistBackgroundStyles,
  );
  private readonly singleStyle = signal<RelistBackgroundStyle>('natural');
  private readonly useSavedTitle = signal(false);
  private seriesOpened = false;
  private styleChosen = false;
  protected readonly style = computed<BackgroundSelection>(() =>
    this.allPhotos() && this.useSavedTitle() ? 'title' : this.singleStyle(),
  );
  private readonly customDescription = signal('');
  protected readonly background = computed(
    () =>
      this.styles().find((style) => style.value === this.style())?.description ||
      this.customDescription(),
  );
  protected readonly allPhotos = signal(false);
  protected readonly series = new RelistPhotoBackgroundSeries();
  protected readonly seriesOptions = computed(() => {
    const completed = new Set(this.series.results().map((result) => result.key));
    return this.seriesPhotos()
      .filter((photo) => completed.has(photo.key))
      .map((photo) => ({ value: photo.key, label: photo.label }));
  });
  protected readonly displayedLabel = computed(
    () =>
      (this.allPhotos() &&
        this.seriesOptions().find((photo) => photo.value === this.series.selectedKey())?.label) ||
      this.photoLabel(),
  );
  private readonly displayedSource = computed(
    () => (this.allPhotos() && this.series.selected()?.source) || this.source(),
  );
  protected readonly originalUrl = signal('');
  private readonly singleResult = signal<Blob | null>(null);
  protected readonly result = computed(() =>
    this.allPhotos() ? this.series.selected()?.file : this.singleResult(),
  );
  protected readonly resultUrl = signal('');
  protected readonly view = signal<PhotoView>('original');
  protected readonly brushMode = signal<BrushMode>('paint');
  protected readonly brushSize = signal<BrushSize>('medium');
  protected readonly cursor = signal({ x: 0.5, y: 0.5 });
  protected readonly pointerGuide = signal(false);
  protected readonly zoomed = signal(false);
  protected readonly panning = signal(false);
  protected readonly photoWidth = signal(1);
  protected readonly photoRatio = signal(1);
  private readonly maskSize = signal({ width: 1, height: 1 });
  private readonly brushRadius = computed(() => {
    const { width, height } = this.maskSize();
    return Math.max(1, BRUSH_RADIUS[this.brushSize()] * Math.min(width, height));
  });
  protected readonly brushDiameter = computed(() => {
    const diameter = 200 * this.brushRadius();
    const { width, height } = this.maskSize();
    return {
      width: diameter / width,
      height: diameter / height,
    };
  });
  protected readonly sourceReady = signal(false);
  private readonly generationPhase = signal<GenerationPhase | null>(null);
  protected readonly generating = computed(() => this.generationPhase() !== null);
  protected readonly error = signal('');
  protected readonly marked = signal(false);
  protected readonly unmarked = signal(true);
  protected readonly busy = computed(() => this.generating() || this.accepting());
  protected readonly canGenerate = computed(
    () =>
      (this.allPhotos() || (this.sourceReady() && this.unmarked())) && !!this.background().trim(),
  );
  protected readonly readyToAccept = computed(() =>
    this.allPhotos()
      ? this.seriesPhotos().length > 0 &&
        this.series.results().length === this.seriesPhotos().length
      : !!this.singleResult(),
  );
  private readonly seriesReplacements = computed(() => {
    const results = new Map(this.series.results().map((photo) => [photo.key, photo]));
    const photos = this.useSavedTitle() ? this.seriesPhotos().slice(1) : this.seriesPhotos();
    return photos.flatMap(({ key }) => results.get(key) ?? []);
  });
  protected readonly partialAcceptLabel = computed(() => {
    if (!this.allPhotos() || !this.series.failure()) return '';
    const count = this.seriesReplacements().length;
    if (count === 1) return '1 fertiges Foto übernehmen';
    return count ? `${count} fertige Fotos übernehmen` : '';
  });
  protected readonly primaryLabel = computed(() => {
    if (this.readyToAccept()) return 'Übernehmen';
    if (this.allPhotos() && this.series.failure()) return 'Wiederholen';
    return 'Erstellen';
  });
  protected readonly displayError = computed(
    () =>
      this.acceptError() ||
      this.error() ||
      (this.allPhotos() && !this.accepting() && this.series.failure()) ||
      '',
  );
  protected readonly status = computed(() => {
    if (this.allPhotos()) {
      if (this.accepting()) return 'Fotos werden übernommen …';
      if (this.generating()) return this.series.progress();
      const count = this.series.results().length;
      return count ? `${count} von ${this.seriesPhotos().length} Vorschauen erstellt` : '';
    }
    if (this.accepting()) return 'Bild wird übernommen …';
    if (this.generationPhase() === 'extracting') return 'Artikel wird erkannt …';
    if (this.generating()) return 'Hintergrund wird erstellt …';
    if (this.result()) return 'Vorschau erstellt';
    return '';
  });

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('maskCanvas');
  private readonly viewport = viewChild.required<ElementRef<HTMLDivElement>>('imageViewport');
  private readonly editor = inject(VintedPhotoBackgroundEditService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private drawPointer: { id: number; last: MaskPoint } | null = null;
  private panPointer: { id: number; last: MaskPoint } | null = null;
  private generation: AbortController | null = null;

  constructor() {
    effect(() => {
      this.source();
      this.seriesPhotos();
      untracked(() => {
        this.stopGeneration();
        this.removeResult();
        this.view.set('original');
        this.allPhotos.set(false);
        this.seriesOpened = false;
        this.styleChosen = false;
        this.singleStyle.set('natural');
        this.customDescription.set('');
        this.useSavedTitle.set(false);
        this.error.set('');
      });
    });
    effect((onCleanup) => {
      const url = URL.createObjectURL(this.displayedSource());
      untracked(() => {
        this.sourceReady.set(false);
        this.marked.set(false);
        this.unmarked.set(true);
        this.zoomed.set(false);
        this.panning.set(false);
      });
      this.originalUrl.set(url);
      onCleanup(() => URL.revokeObjectURL(url));
    });
    effect((onCleanup) => {
      const file = this.result();
      const url = file ? URL.createObjectURL(file) : '';
      this.resultUrl.set(url);
      onCleanup(() => {
        if (url) URL.revokeObjectURL(url);
      });
    });
    this.destroyRef.onDestroy(() => this.generation?.abort());
  }

  protected loadOriginal(event: Event): void {
    const image = event.currentTarget as HTMLImageElement;
    const scale = Math.min(1, MAX_MASK_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = this.canvas().nativeElement;
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    this.maskSize.set({ width: canvas.width, height: canvas.height });
    this.photoWidth.set(image.naturalWidth);
    this.photoRatio.set(image.naturalWidth / image.naturalHeight);
    this.sourceReady.set(true);
  }

  protected imageFailed(): void {
    this.sourceReady.set(false);
    this.error.set('Das Originalfoto konnte nicht geöffnet werden.');
  }

  protected updateBackground(value: string): void {
    if (this.background() === value) return;
    this.styleChosen = true;
    this.customDescription.set(value);
    this.useSavedTitle.set(false);
    this.singleStyle.set('custom');
    this.discardResult();
  }

  protected selectStyle(value: BackgroundSelection | null): void {
    if (!value) return;
    this.styleChosen = true;
    if (this.style() === value) return;
    this.useSavedTitle.set(value === 'title');
    if (value !== 'title') this.singleStyle.set(value);
    this.discardResult();
  }

  protected selectScope(all: boolean): void {
    if (this.busy() || this.allPhotos() === all) return;
    if (all) {
      const title = this.seriesPhotos()[0];
      const file = this.singleResult();
      if (title?.key === this.photoKey() && file && this.series.results()[0]?.file !== file) {
        this.useSavedTitle.set(false);
        this.series.clear();
        this.series.setTitle({ key: title.key, source: this.source(), file });
      } else if (!this.seriesOpened && !this.styleChosen) {
        this.useSavedTitle.set(!!this.loadTitleReplacement());
      }
      this.seriesOpened = true;
    }
    this.allPhotos.set(all);
    this.view.set(this.result() ? 'result' : 'original');
    this.error.set('');
    this.previewDiscarded.emit();
  }

  protected selectSeriesPhoto(key: string | null): void {
    if (!key) return;
    this.series.selectedKey.set(key);
    this.view.set('result');
    this.error.set('');
  }

  protected selectBrush(mode: BrushMode): void {
    this.brushMode.set(mode);
    this.panning.set(false);
    this.view.set('mask');
  }

  protected toggleZoom(): void {
    this.zoomed.update((zoomed) => !zoomed);
    this.panning.set(false);
    this.pointerGuide.set(false);
    if (!this.zoomed()) return;
    afterNextRender(
      () => {
        const viewport = this.viewport().nativeElement;
        viewport.scrollTo(
          (viewport.scrollWidth - viewport.clientWidth) / 2,
          (viewport.scrollHeight - viewport.clientHeight) / 2,
        );
      },
      { injector: this.injector },
    );
  }

  protected togglePan(): void {
    this.panning.update((panning) => !panning);
    this.pointerGuide.set(false);
  }

  protected startPan(event: PointerEvent): void {
    if (!this.panning() || event.pointerType === 'touch' || event.button !== 0) return;
    this.viewport().nativeElement.setPointerCapture(event.pointerId);
    this.panPointer = { id: event.pointerId, last: { x: event.clientX, y: event.clientY } };
  }

  protected movePan(event: PointerEvent): void {
    const pointer = this.panPointer;
    if (!this.panning() || pointer?.id !== event.pointerId) return;
    this.viewport().nativeElement.scrollBy(
      pointer.last.x - event.clientX,
      pointer.last.y - event.clientY,
    );
    pointer.last = { x: event.clientX, y: event.clientY };
  }

  protected endPan(event: PointerEvent): void {
    if (this.panPointer?.id === event.pointerId) this.panPointer = null;
  }

  protected clearMask(): void {
    const { width, height } = this.canvas().nativeElement;
    this.maskContext()?.clearRect(0, 0, width, height);
    this.marked.set(false);
    this.unmarked.set(true);
    this.removeResult();
    this.view.set('mask');
    this.error.set('');
  }

  protected startStroke(event: PointerEvent): void {
    if (
      this.busy() ||
      !this.sourceReady() ||
      this.panning() ||
      this.drawPointer ||
      event.button !== 0
    )
      return;
    const canvas = this.canvas().nativeElement;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    const point = this.pointerPosition(event);
    this.drawPointer = { id: event.pointerId, last: point };
    this.paint(point, point);
  }

  protected moveStroke(event: PointerEvent): void {
    const pointer = this.drawPointer;
    if (this.panning() || (pointer && pointer.id !== event.pointerId)) return;
    const point = this.pointerPosition(event);
    if (event.pointerType !== 'touch') {
      this.cursor.set(point);
      this.pointerGuide.set(true);
    }
    if (!pointer) return;
    this.paint(pointer.last, point);
    pointer.last = point;
  }

  protected endStroke(event: PointerEvent): void {
    if (this.drawPointer?.id !== event.pointerId) return;
    this.drawPointer = null;
    this.updateCoverage();
  }

  protected onMaskKey(event: KeyboardEvent): void {
    if (this.busy() || !this.sourceReady() || this.panning() || this.drawPointer) return;
    const point = this.cursor();
    const direction = KEY_DIRECTIONS[event.key];
    if (direction) {
      event.preventDefault();
      const { width, height } = this.brushDiameter();
      const next = {
        x: Math.min(1, Math.max(0, point.x + (direction[0] * width) / 200)),
        y: Math.min(1, Math.max(0, point.y + (direction[1] * height) / 200)),
      };
      this.cursor.set(next);
      this.revealCursor(next);
      if (event.shiftKey) {
        this.paint(point, next);
        this.updateCoverage();
      }
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      this.paint(point, point);
      this.updateCoverage();
    }
  }

  protected async generate(onlyKey?: string): Promise<void> {
    if (!this.canGenerate() || this.busy() || this.drawPointer || this.readyToAccept()) return;
    const controller = new AbortController();
    const manual = !this.allPhotos() && this.marked();
    const workspaceId = this.workspaceId();
    const source = this.source();
    const background = this.background().trim();
    this.generation = controller;
    this.generationPhase.set(manual ? 'generating' : 'extracting');
    this.error.set('');
    if (this.acceptError()) this.previewDiscarded.emit();
    try {
      if (this.allPhotos()) {
        if (!this.series.selected()) this.view.set('result');
        await this.series.generate(
          this.seriesPhotos(),
          workspaceId,
          background,
          this.editor,
          controller.signal,
          this.useSavedTitle() ? this.loadTitleReplacement() : undefined,
          onlyKey,
        );
        return;
      }
      const file = manual
        ? await this.editor.generate(
            workspaceId,
            source,
            this.canvas().nativeElement,
            background,
            controller.signal,
          )
        : await this.editor.generateAutomatically(
            workspaceId,
            source,
            background,
            controller.signal,
            () => {
              if (!controller.signal.aborted) this.generationPhase.set('generating');
            },
          );
      if (!controller.signal.aborted) {
        this.singleResult.set(file);
        this.view.set('result');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.error.set(
          error instanceof Error ? error.message : 'Der Hintergrund konnte nicht erstellt werden.',
        );
      }
    } finally {
      if (this.generation === controller) {
        this.generation = null;
        this.generationPhase.set(null);
      }
    }
  }

  protected accept(): void {
    if (!this.readyToAccept() || this.busy()) return;
    if (this.allPhotos()) {
      this.seriesAccepted.emit(this.seriesReplacements());
    } else {
      const file = this.singleResult();
      if (file) this.accepted.emit(file);
    }
  }

  protected acceptFinishedPhotos(): void {
    if (this.partialAcceptLabel() && !this.busy())
      this.seriesAccepted.emit(this.seriesReplacements());
  }

  protected close(): void {
    if (this.accepting()) return;
    this.stopGeneration();
    this.dismissed.emit();
  }

  protected discardResult(): void {
    if (this.removeResult())
      this.view.set(!this.allPhotos() && this.marked() ? 'mask' : 'original');
    this.error.set('');
  }

  private removeResult(): boolean {
    const hasPreview = !!this.singleResult() || !!this.series.results().length;
    this.series.clear();
    this.singleResult.set(null);
    if (!hasPreview) return false;
    this.previewDiscarded.emit();
    return true;
  }

  private stopGeneration(): void {
    this.generation?.abort();
    this.generation = null;
    this.generationPhase.set(null);
  }

  private pointerPosition(event: PointerEvent): MaskPoint {
    const { left, top, width, height } = this.canvas().nativeElement.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - left) / width)),
      y: Math.min(1, Math.max(0, (event.clientY - top) / height)),
    };
  }

  private revealCursor(point: MaskPoint): void {
    if (!this.zoomed()) return;
    const viewport = this.viewport().nativeElement;
    const bounds = viewport.getBoundingClientRect();
    const frame = this.canvas().nativeElement.getBoundingClientRect();
    const margin = 12;
    const x = frame.left + point.x * frame.width;
    const y = frame.top + point.y * frame.height;
    viewport.scrollBy(
      x - Math.max(bounds.left + margin, Math.min(x, bounds.right - margin)),
      y - Math.max(bounds.top + margin, Math.min(y, bounds.bottom - margin)),
    );
  }

  private paint(from: MaskPoint, to: MaskPoint): void {
    const context = this.maskContext();
    if (!context) return;
    const { width, height } = context.canvas;
    const radius = this.brushRadius();
    context.globalCompositeOperation =
      this.brushMode() === 'erase' ? 'destination-out' : 'source-over';
    context.fillStyle = MARK_COLOR;
    context.strokeStyle = MARK_COLOR;
    context.lineCap = 'round';
    context.lineWidth = radius * 2;
    context.beginPath();
    if (from.x === to.x && from.y === to.y) {
      context.arc(to.x * width, to.y * height, radius, 0, Math.PI * 2);
      context.fill();
    } else {
      context.moveTo(from.x * width, from.y * height);
      context.lineTo(to.x * width, to.y * height);
      context.stroke();
    }
    context.globalCompositeOperation = 'source-over';
    this.removeResult();
    this.error.set('');
  }

  private maskContext(): CanvasRenderingContext2D | null {
    return this.canvas().nativeElement.getContext('2d', { willReadFrequently: true });
  }

  private updateCoverage(): void {
    const context = this.maskContext();
    if (!context) return;
    const data = context.getImageData(0, 0, context.canvas.width, context.canvas.height).data;
    let marked = false;
    let unmarked = false;
    for (let offset = 3; offset < data.length && !(marked && unmarked); offset += 4) {
      const alpha = data[offset];
      marked ||= alpha >= 250;
      unmarked ||= alpha <= 5;
    }
    this.marked.set(marked);
    this.unmarked.set(unmarked);
    if (marked && !unmarked) this.error.set('Lass den Bereich für den neuen Hintergrund frei.');
  }
}
