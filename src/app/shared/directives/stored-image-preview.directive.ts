import { DestroyRef, Directive, ElementRef, computed, effect, inject, input } from '@angular/core';
import {
  type StoredImagePreviewSize,
  StoredImagePreviewService,
} from '../../core/services/stored-image-preview.service';

export interface StoredImagePreviewSource {
  readonly bucket: string;
  readonly path: string;
  readonly size: StoredImagePreviewSize;
}

/** Zeigt ein privates Foto verkleinert und lädt es erst kurz bevor es sichtbar wird. */
@Directive({
  selector: 'img[appStoredImagePreview]',
  host: {
    '[attr.src]': 'url()',
    '[class.invisible]': '!url()',
    // Ein bereits geladenes Bild erscheint zusammen mit der Seite statt einen Moment später.
    '[attr.decoding]': "url()?.startsWith('blob:') ? 'sync' : 'async'",
  },
})
export class StoredImagePreviewDirective {
  readonly appStoredImagePreview = input.required<StoredImagePreviewSource>();
  private readonly previews = inject(StoredImagePreviewService);
  protected readonly url = computed(() => {
    const { bucket, path, size } = this.appStoredImagePreview();
    return this.previews.url(bucket, path, size);
  });

  constructor() {
    const image = inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
    let near = typeof IntersectionObserver === 'undefined';
    const request = () => {
      const { bucket, path, size } = this.appStoredImagePreview();
      if (near) this.previews.request(bucket, [path], size);
    };
    effect(request);
    if (near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        near = entries.some((entry) => entry.isIntersecting);
        if (near) request();
      },
      { rootMargin: '400px' },
    );
    observer.observe(image);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }
}
