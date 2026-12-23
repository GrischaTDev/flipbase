import { Directive, ElementRef, effect, inject, input, signal } from '@angular/core';
import type { ImageCrop } from '../../../core/models/image-crop';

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
  protected readonly preview = signal<string | null>(null);
  private readonly image = inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
  constructor() {
    effect((onCleanup) => {
      const crop = this.appImageCrop();
      if (!crop) return;
      const src = this.appImageSrc();
      const source = new Image();
      source.crossOrigin = 'anonymous';
      let active = true;
      let url: string | undefined;
      const fail = () => {
        if (active) this.image.dispatchEvent(new Event('error'));
      };
      source.onerror = fail;
      source.onload = () => {
        if (!active) return;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) return fail();
        drawCropPreview(context, source, crop);
        canvas.toBlob(
          (blob) => {
            if (!active) return;
            if (!blob) return fail();
            url = URL.createObjectURL(blob);
            this.preview.set(url);
          },
          'image/jpeg',
          0.95,
        );
      };
      const observer =
        this.image.loading === 'lazy' && typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver(
              (entries) => {
                if (!active || !entries.some((entry) => entry.isIntersecting)) return;
                observer?.disconnect();
                source.src = src;
              },
              { rootMargin: '400px' },
            )
          : null;
      if (observer) observer.observe(this.image);
      else source.src = src;
      onCleanup(() => {
        active = false;
        observer?.disconnect();
        if (url) URL.revokeObjectURL(url);
        this.preview.set(null);
      });
    });
  }
}

export function drawCropPreview(
  context: CanvasRenderingContext2D,
  source: HTMLImageElement,
  crop: ImageCrop,
): void {
  const { naturalWidth: width, naturalHeight: height } = source;
  const w = width * crop.width;
  const h = height * crop.height;
  const scale = Math.min(1, 1200 / Math.max(w, h));
  const canvas = context.canvas;
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / w, canvas.height / h);
  context.translate((0.5 - crop.x) * width, (0.5 - crop.y) * height);
  context.rotate((crop.rotation * Math.PI) / 180);
  context.drawImage(source, -width / 2, -height / 2);
}
