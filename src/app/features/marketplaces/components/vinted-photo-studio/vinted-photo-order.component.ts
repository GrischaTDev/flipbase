import { CdkDrag, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { LucideArrowLeft, LucideArrowRight } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import { isVintedTryonFileName } from '../../models/vinted-photo-tryon';

export interface VintedPhotoMove {
  readonly photoKey: string;
  readonly offset: number;
}

@Component({
  selector: 'app-vinted-photo-order',
  imports: [ButtonComponent, CdkDrag, CdkDropList, CdkScrollable],
  templateUrl: './vinted-photo-order.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoOrderComponent {
  readonly photos = input.required<readonly ListingImageDraft[]>();
  readonly selectedIndex = input.required<number>();
  readonly previewOverrides = input<Readonly<Record<string, string>>>({});
  readonly locked = input(false);
  readonly selected = output<number>();
  readonly moved = output<VintedPhotoMove>();

  protected readonly earlierIcon = LucideArrowLeft;
  protected readonly laterIcon = LucideArrowRight;
  protected readonly dragDelay = { mouse: 0, touch: 180 };
  protected readonly announcement = signal('');
  protected readonly isTryon = isVintedTryonFileName;

  protected drop(event: CdkDragDrop<readonly ListingImageDraft[]>): void {
    if (event.isPointerOverContainer && event.previousContainer === event.container) {
      this.move(event.previousIndex, event.currentIndex);
    }
  }

  protected move(from: number, to: number): void {
    const photo = this.photos()[from];
    if (this.locked() || from === to || !photo || !this.photos()[to]) return;
    this.moved.emit({ photoKey: photo.key, offset: to - from });
    this.announcement.set(`Foto ${from + 1} auf Position ${to + 1} verschoben.`);
  }

  protected moveWithKey(event: KeyboardEvent, from: number): void {
    if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    this.move(from, from + (event.key === 'ArrowLeft' ? -1 : 1));
  }
}
