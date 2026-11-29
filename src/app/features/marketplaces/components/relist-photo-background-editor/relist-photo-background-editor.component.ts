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
  viewChild,
} from '@angular/core';
import {
  LucideCheck,
  LucideEraser,
  LucideHand,
  LucidePaintbrush,
  LucideScanLine,
  LucideSparkles,
  LucideTrash2,
  LucideZoomIn,
  LucideZoomOut,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import type { VintedListingPhotoScope } from '../../services/vinted-listing-photo-source.service';
import { VintedPhotoBackgroundEditService } from '../../services/vinted-photo-background-edit.service';
import { VintedPhotoBackgroundMaskService } from '../../services/vinted-photo-background-mask.service';

interface MaskPoint {
  x: number;
  y: number;
}
type BrushSize = 'fine' | 'medium' | 'wide';
type BrushMode = 'paint' | 'erase';
type PhotoView = 'mask' | 'original' | 'result';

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
    ModalShellComponent,
    NgTemplateOutlet,
    TextFieldComponent,
  ],
  templateUrl: './relist-photo-background-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RelistPhotoBackgroundEditorComponent {
  readonly source = input.required<Blob>();
  readonly photo = input.required<ListingImageDraft>();
  readonly photoLabel = input.required<string>();
  readonly workspaceId = input.required<string>();
  readonly photoScope = input<VintedListingPhotoScope | null>(null);
  readonly accepting = input(false);
  readonly acceptError = input<string | null>(null);
  readonly accepted = output<Blob>();
  readonly dismissed = output<void>();

  protected readonly icons = {
    generated: LucideSparkles,
    accepted: LucideCheck,
    detect: LucideScanLine,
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
  protected readonly background = signal(
    'Schlichter, matter Untergrund passend zum vorhandenen Licht',
  );
  protected readonly originalUrl = signal('');
  protected readonly result = signal<{ file: Blob; url: string } | null>(null);
  protected readonly view = signal<PhotoView>('mask');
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
  protected readonly detecting = signal(false);
  protected readonly generating = signal(false);
  protected readonly error = signal('');
  protected readonly marked = signal(false);
  protected readonly unmarked = signal(true);
  protected readonly busy = computed(
    () => this.detecting() || this.generating() || this.accepting(),
  );
  protected readonly canGenerate = computed(
    () => this.sourceReady() && this.marked() && this.unmarked() && !!this.background().trim(),
  );
  protected readonly primaryLabel = computed(() => (this.result() ? 'Übernehmen' : 'Erstellen'));
  protected readonly status = computed(() => {
    if (this.accepting()) return 'Bild wird übernommen …';
    if (this.generating()) return 'Hintergrund wird erstellt …';
    if (this.detecting()) return 'Artikel wird erkannt …';
    if (this.result()) return 'Vorschau erstellt';
    return '';
  });

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('maskCanvas');
  private readonly viewport = viewChild.required<ElementRef<HTMLDivElement>>('imageViewport');
  private readonly maskService = inject(VintedPhotoBackgroundMaskService);
  private readonly editor = inject(VintedPhotoBackgroundEditService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private drawPointer: { id: number; last: MaskPoint } | null = null;
  private panPointer: { id: number; last: MaskPoint } | null = null;
  private generation: AbortController | null = null;

  constructor() {
    effect((onCleanup) => {
      const url = URL.createObjectURL(this.source());
      this.originalUrl.set(url);
      onCleanup(() => URL.revokeObjectURL(url));
    });
    this.destroyRef.onDestroy(() => {
      this.generation?.abort();
      const result = this.result();
      if (result) URL.revokeObjectURL(result.url);
    });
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

  protected async detectForeground(): Promise<void> {
    if (!this.sourceReady() || this.busy() || this.marked()) return;
    this.detecting.set(true);
    this.error.set('');
    try {
      const { mask } = await this.maskService.createMask(
        this.workspaceId(),
        this.photo(),
        this.photoScope(),
        this.source(),
      );
      if (this.destroyRef.destroyed) return;
      const maskBytes = Uint8Array.from(atob(mask.base64), (character) => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([maskBytes], { type: mask.mimeType }));
      try {
        if (this.destroyRef.destroyed) return;
        const ratio = this.photoRatio();
        if (
          Math.abs(bitmap.width - bitmap.height * ratio) > 1 &&
          Math.abs(bitmap.height - bitmap.width / ratio) > 1
        )
          throw new Error('Das Format der Bildmarkierung passt nicht zum Originalfoto.');
        const canvas = this.canvas().nativeElement;
        const context = this.maskContext();
        if (!context) throw new Error('Die Bildmarkierung konnte nicht geöffnet werden.');
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        normalizeForegroundMask(image.data);
        context.putImageData(image, 0, 0);
        this.updateCoverage();
        if (!this.canUseMask()) {
          this.clearMask();
          throw new Error('Der Artikel konnte nicht eindeutig erkannt werden.');
        }
        this.view.set('mask');
      } finally {
        bitmap.close();
      }
    } catch {
      if (!this.destroyRef.destroyed) {
        this.error.set(
          'Artikel konnte nicht automatisch markiert werden. Markiere ihn mit dem Pinsel.',
        );
      }
    } finally {
      if (!this.destroyRef.destroyed) this.detecting.set(false);
    }
  }

  protected updateBackground(value: string): void {
    this.background.set(value);
    this.discardResult();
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
    this.discardResult();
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

  protected async generate(): Promise<void> {
    if (!this.canGenerate() || this.busy() || this.drawPointer || this.result()) return;
    const controller = new AbortController();
    this.generation = controller;
    this.generating.set(true);
    this.error.set('');
    try {
      const file = await this.editor.generate(
        this.workspaceId(),
        this.source(),
        this.canvas().nativeElement,
        this.background().trim(),
        controller.signal,
      );
      if (!controller.signal.aborted) {
        this.result.set({ file, url: URL.createObjectURL(file) });
        this.view.set('result');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.error.set(
          error instanceof Error ? error.message : 'Der Hintergrund konnte nicht erstellt werden.',
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        this.generation = null;
        this.generating.set(false);
      }
    }
  }

  protected accept(): void {
    const result = this.result();
    if (result && !this.accepting()) this.accepted.emit(result.file);
  }

  protected close(): void {
    if (this.accepting()) return;
    this.generation?.abort();
    this.dismissed.emit();
  }

  private discardResult(): void {
    const result = this.result();
    if (!result) return;
    URL.revokeObjectURL(result.url);
    this.result.set(null);
    this.view.set('mask');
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
    this.discardResult();
    this.error.set('');
  }

  private maskContext(): CanvasRenderingContext2D | null {
    return this.canvas().nativeElement.getContext('2d', { willReadFrequently: true });
  }

  private canUseMask(): boolean {
    return this.marked() && this.unmarked();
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

/** Je nach Anbieter liegt die Vordergrundmaske im Alphakanal oder als Graustufenbild vor. */
function normalizeForegroundMask(pixels: Uint8ClampedArray): void {
  let minimum = 255;
  let maximum = 0;
  for (let offset = 3; offset < pixels.length; offset += 4) {
    minimum = Math.min(minimum, pixels[offset]);
    maximum = Math.max(maximum, pixels[offset]);
  }
  const useAlpha = minimum < 250 && maximum > 5;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const luminance = (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3;
    pixels[offset + 3] = useAlpha ? pixels[offset + 3] : luminance;
    pixels[offset] = 252;
    pixels[offset + 1] = 198;
    pixels[offset + 2] = 1;
  }
}
