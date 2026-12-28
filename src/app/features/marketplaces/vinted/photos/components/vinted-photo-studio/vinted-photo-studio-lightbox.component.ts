import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { LucideChevronLeft, LucideChevronRight, LucideSlidersHorizontal } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';

export type VintedPhotoLightboxInitialMode = 'compare' | 'after' | 'original';

export interface VintedPhotoLightboxItem {
  readonly key: string;
  readonly label: string;
  readonly imageUrl: string;
  readonly originalUrl?: string | null;
  readonly afterLabel?: string;
  readonly beforeLabel?: string;
  readonly photoIndex?: number;
}

@Component({
  selector: 'app-vinted-photo-studio-lightbox',
  imports: [ButtonComponent, ModalShellComponent],
  templateUrl: './vinted-photo-studio-lightbox.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.arrowleft)': 'onKeyNavigate($event, -1)',
    '(document:keydown.arrowright)': 'onKeyNavigate($event, 1)',
  },
})
export class VintedPhotoStudioLightboxComponent {
  readonly items = input.required<readonly VintedPhotoLightboxItem[]>();
  readonly activeKey = input.required<string>();
  readonly initialMode = input<VintedPhotoLightboxInitialMode>('compare');

  readonly activeKeyChange = output<string>();
  readonly closed = output<void>();

  protected readonly icons = {
    compare: LucideSlidersHorizontal,
    previous: LucideChevronLeft,
    next: LucideChevronRight,
  };

  protected readonly mode = linkedSignal<VintedPhotoLightboxInitialMode>(() => this.initialMode());
  protected readonly compareSplit = linkedSignal<number>(() => {
    this.activeKey();
    return 50;
  });
  private compareDragging = false;

  protected readonly activeIndex = computed(() => {
    const list = this.items();
    if (!list.length) return -1;
    const index = list.findIndex((item) => item.key === this.activeKey());
    return index >= 0 ? index : 0;
  });

  protected readonly activeItem = computed<VintedPhotoLightboxItem | null>(() => {
    const index = this.activeIndex();
    return index >= 0 ? (this.items()[index] ?? null) : null;
  });

  protected readonly hasComparison = computed(() => {
    const item = this.activeItem();
    return Boolean(item?.originalUrl && item.originalUrl !== item.imageUrl);
  });

  protected readonly compareActive = computed(
    () => this.hasComparison() && this.mode() === 'compare',
  );

  protected readonly displayedImageUrl = computed(() => {
    const item = this.activeItem();
    if (!item) return '';
    if (this.mode() === 'original' && item.originalUrl) return item.originalUrl;
    return item.imageUrl;
  });

  protected readonly subtitle = computed(() => {
    const total = this.items().length;
    const index = this.activeIndex();
    const parts: string[] = [];
    if (total > 1 && index >= 0) parts.push(`Bild ${index + 1} von ${total}`);
    if (this.compareActive()) parts.push('Ziehe den Regler zum Vergleichen');
    return parts.join(' · ');
  });

  protected toggleCompare(): void {
    if (!this.hasComparison()) return;
    this.mode.set(this.compareActive() ? 'after' : 'compare');
  }

  protected selectOffset(offset: -1 | 1): void {
    const list = this.items();
    if (list.length <= 1) return;
    const current = this.activeIndex();
    const nextIndex = (current + offset + list.length) % list.length;
    const nextItem = list[nextIndex];
    if (nextItem) this.activeKeyChange.emit(nextItem.key);
  }

  protected onKeyNavigate(event: Event, offset: -1 | 1): void {
    if (this.items().length <= 1) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.tagName === 'SELECT'
    ) {
      return;
    }
    event.preventDefault();
    this.selectOffset(offset);
  }

  protected onCompareSlider(raw: string): void {
    const value = Number(raw);
    if (Number.isFinite(value)) {
      this.compareSplit.set(Math.min(100, Math.max(0, Math.round(value))));
    }
  }

  protected onComparePointerDown(event: PointerEvent): void {
    const surface = event.currentTarget as HTMLElement | null;
    if (!surface) return;
    this.compareDragging = true;
    surface.setPointerCapture?.(event.pointerId);
    this.updateCompareFromPointer(surface, event.clientX);
  }

  protected onComparePointerMove(event: PointerEvent): void {
    if (!this.compareDragging) return;
    const surface = event.currentTarget as HTMLElement | null;
    if (surface) this.updateCompareFromPointer(surface, event.clientX);
  }

  protected onComparePointerUp(): void {
    this.compareDragging = false;
  }

  protected onCompareSliderWheel(event: WheelEvent): void {
    const rawDelta = event.deltaY !== 0 ? event.deltaY : event.shiftKey ? event.deltaX : 0;
    if (rawDelta === 0) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 2;
    const direction = rawDelta < 0 ? 1 : -1;
    this.compareSplit.update((current) => Math.min(100, Math.max(0, current + direction * step)));
  }

  private updateCompareFromPointer(surface: HTMLElement, clientX: number): void {
    const rect = surface.getBoundingClientRect();
    if (!rect.width) return;
    const percent = Math.round(((clientX - rect.left) / rect.width) * 100);
    this.compareSplit.set(Math.min(100, Math.max(0, percent)));
  }
}
