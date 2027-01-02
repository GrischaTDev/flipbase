import { CdkDrag, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { BreakpointObserver } from '@angular/cdk/layout';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { isVintedTryonFileName } from '../../models/vinted-photo-tryon';

export interface VintedPhotoMove {
  readonly photoKey: string;
  readonly offset: number;
}

@Component({
  selector: 'app-vinted-photo-order',
  imports: [CdkDrag, CdkDropList, CdkScrollable, CustomCheckboxComponent],
  templateUrl: './vinted-photo-order.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoOrderComponent {
  readonly photos = input.required<readonly ListingImageDraft[]>();
  readonly selectedIndex = input.required<number>();
  readonly previewOverrides = input<Readonly<Record<string, string>>>({});
  readonly locked = input(false);
  readonly canReorder = input(true);
  /** Für die KI-Bearbeitung angehakte Fotos; `null`, solange nicht ausgewählt wird. */
  readonly selection = input<ReadonlySet<string> | null>(null);
  readonly selectionPurpose = input('den Hintergrund');
  readonly photoToggled = output<string>();
  readonly selected = output<number>();
  readonly moved = output<VintedPhotoMove>();

  protected readonly vertical = signal(false);
  protected readonly dragDelay = { mouse: 0, touch: 180 };
  protected readonly announcement = signal('');
  protected readonly isTryon = isVintedTryonFileName;
  private readonly injector = inject(Injector);

  constructor() {
    const destroyRef = inject(DestroyRef);
    inject(BreakpointObserver)
      .observe('(min-width: 56rem)')
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(({ matches }) => this.vertical.set(matches));
  }

  protected drop(event: CdkDragDrop<readonly ListingImageDraft[]>): void {
    if (event.isPointerOverContainer && event.previousContainer === event.container) {
      this.move(event.previousIndex, event.currentIndex);
    }
  }

  private move(from: number, to: number): void {
    const photo = this.photos()[from];
    if (this.locked() || !this.canReorder() || from === to || !photo || !this.photos()[to]) return;
    this.moved.emit({ photoKey: photo.key, offset: to - from });
    this.announcement.set(`Foto ${from + 1} auf Position ${to + 1} verschoben.`);
  }

  protected moveWithKey(event: KeyboardEvent, from: number): void {
    const earlier = this.vertical() ? 'ArrowUp' : 'ArrowLeft';
    const later = this.vertical() ? 'ArrowDown' : 'ArrowRight';
    if (!this.canReorder() || !event.shiftKey || (event.key !== earlier && event.key !== later))
      return;
    event.preventDefault();
    const button = event.currentTarget as HTMLButtonElement;
    this.move(from, from + (event.key === earlier ? -1 : 1));
    afterNextRender(() => button.focus(), { injector: this.injector });
  }
}
