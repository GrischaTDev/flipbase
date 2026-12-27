import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  linkedSignal,
  output,
  untracked,
} from '@angular/core';
import { LucideImage, LucideShirt } from '@lucide/angular';
import type { ImageCrop } from '../../../core/models/image-crop';
import { isImagePreloaded, isImageUnavailable } from '../../../core/utils/preload-image';
import { ImageCropPreviewDirective } from './image-crop-preview.directive';

const placeholderColors = [
  'var(--fb-product-placeholder-ice)',
  'var(--fb-product-placeholder-silver)',
  'var(--fb-product-placeholder-sage)',
  'var(--fb-product-placeholder-blue)',
  'var(--fb-product-placeholder-lilac)',
];

@Component({
  selector: 'app-product-thumbnail',
  imports: [LucideImage, LucideShirt, ImageCropPreviewDirective],
  templateUrl: './product-thumbnail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex shrink-0 align-middle', '[class.w-full]': "size() === 'reference'" },
})
export class ProductThumbnailComponent {
  readonly src = input<string | null>(null);
  readonly crop = input<ImageCrop | null | undefined>(null);
  readonly alt = input('');
  readonly garmentPlaceholder = computed(() =>
    ['sm', 'md', 'listing', 'listing-detail', 'gallery'].includes(this.size()),
  );
  readonly neutralPlaceholder = input(false);
  readonly placeholderColor = computed(() => {
    if (this.neutralPlaceholder() || !this.garmentPlaceholder()) return null;
    const hash = Array.from(this.alt()).reduce(
      (value, char) => (value * 31 + char.charCodeAt(0)) >>> 0,
      0,
    );
    return placeholderColors[hash % placeholderColors.length];
  });
  readonly size = input<
    | 'sm'
    | 'md'
    | 'listing'
    | 'listing-detail'
    | 'avatar'
    | 'profile'
    | 'badge'
    | 'reference'
    | 'gallery'
    | 'viewer'
  >('sm');
  readonly priority = input(false);
  /** Ein bereits geladenes Bild erscheint zusammen mit der Seite statt einen Moment später. */
  protected readonly onDevice = computed(() => {
    const src = this.src();
    return !!src && (src.startsWith('blob:') || isImagePreloaded(src));
  });
  readonly flush = input(false);
  readonly fit = input<'contain' | 'cover' | null>(null);
  readonly cover = computed(() =>
    this.fit()
      ? this.fit() === 'cover'
      : ['listing', 'avatar', 'profile', 'badge'].includes(this.size()),
  );
  readonly imageFailed = output<void>();
  /** Beim Vorbereiten der Seite war das Bild schon nicht ladbar. */
  private readonly unavailable = computed(() => {
    const src = this.src();
    return !!src && isImageUnavailable(src);
  });
  readonly failed = linkedSignal({ source: this.src, computation: () => this.unavailable() });
  readonly imageSource = computed(() => (this.failed() ? null : this.src()?.trim() || null));
  /** Im Detail umschließt der Rahmen das Foto: kein Rand daneben und nichts abgeschnitten. */
  readonly adaptive = computed(() => this.size() === 'listing-detail' && !!this.imageSource());
  /** Ohne Foto braucht die Detailansicht einen festen Platzhalter, sonst fiele der Rahmen zusammen. */
  readonly detailPlaceholder = computed(
    () => this.size() === 'listing-detail' && !this.imageSource(),
  );

  constructor() {
    effect(() => {
      if (this.unavailable()) untracked(() => this.imageFailed.emit());
    });
  }
}
