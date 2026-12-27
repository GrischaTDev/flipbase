import { Directive, ElementRef, computed, effect, inject, input, signal } from '@angular/core';
import type { ImageCrop } from '../../../core/models/image-crop';
import { croppedImage, loadCroppedImage } from '../../../core/utils/cropped-image-cache';

/** Nur für ältere Ausschnitte und ungespeicherte Eingaben. Das Original bleibt außerhalb der Ansicht. */
@Directive({
  selector: 'img[appImageCrop]',
  host: {
    '[attr.src]': 'appImageCrop() ? preview() : appImageSrc()',
    '[style.visibility]': 'appImageCrop() && !preview() ? "hidden" : null',
  },
})
export class ImageCropPreviewDirective {
  readonly appImageSrc = input.required<string>();
  readonly appImageCrop = input<ImageCrop | null | undefined>(null);
  private readonly image = inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
  /** Ein neu geladener Eintrag mit gleichen Werten ist derselbe Ausschnitt. */
  private readonly target = computed(
    () => {
      const crop = this.appImageCrop();
      return crop ? { source: this.appImageSrc(), crop } : null;
    },
    { equal: (left, right) => JSON.stringify(left) === JSON.stringify(right) },
  );
  private readonly rendered = signal<{ readonly target: object; readonly url: string } | null>(
    null,
  );
  protected readonly preview = computed(() => {
    const target = this.target();
    if (!target) return null;
    const rendered = this.rendered();
    return rendered?.target === target ? rendered.url : croppedImage(target.source, target.crop);
  });

  constructor() {
    effect((onCleanup) => {
      const target = this.target();
      if (!target || croppedImage(target.source, target.crop)) return;
      let active = true;
      const load = () =>
        void loadCroppedImage(target.source, target.crop).then((url) => {
          if (!active) return;
          if (url) this.rendered.set({ target, url });
          else this.image.dispatchEvent(new Event('error'));
        });
      const observer =
        this.image.loading === 'lazy' && typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver(
              (entries) => {
                if (!active || !entries.some((entry) => entry.isIntersecting)) return;
                observer?.disconnect();
                load();
              },
              { rootMargin: '400px' },
            )
          : null;
      if (observer) observer.observe(this.image);
      else load();
      onCleanup(() => {
        active = false;
        observer?.disconnect();
      });
    });
  }
}
