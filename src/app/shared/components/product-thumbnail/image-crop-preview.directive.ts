import { Directive, ElementRef, effect, inject, input } from '@angular/core';
import type { ImageCrop } from '../../../core/models/image-crop';

/** Der Ausschnitt bezieht sich wie im Marktplatz-Renderer auf das um die Mitte gedrehte Original. */
export function imageCropPreview(
  crop: ImageCrop,
  width: number,
  height: number,
  frameWidth: number,
  frameHeight: number,
  contain: boolean,
) {
  const { x, y, width: w, height: h, rotation } = crop;
  const scale = (contain ? Math.min : Math.max)(
    frameWidth / (width * w),
    frameHeight / (height * h),
  );
  const dx = (0.5 - x - w / 2) * width * scale;
  const dy = (0.5 - y - h / 2) * height * scale;
  const transform = `translate(${dx}px,${dy}px) rotate(${rotation}deg) scale(${(scale * width) / frameWidth},${(scale * height) / frameHeight})`;
  // Der Browser beschneidet vor dem Drehen. Die Ecken daher zurück ins Original umrechnen.
  const cos = Math.round(Math.cos((rotation * Math.PI) / 180));
  const sin = Math.round(Math.sin((rotation * Math.PI) / 180));
  const corners = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ].map(([u, v]) => {
    const a = (u - 0.5) * width;
    const b = (v - 0.5) * height;
    return `${50 + (100 * (a * cos + b * sin)) / width}% ${50 + (100 * (b * cos - a * sin)) / height}%`;
  });
  return { transform, clipPath: `polygon(${corners.join(',')})` };
}

/** Zeigt das gespeicherte Original direkt an. Es gibt keinen zweiten Download oder JPEG-Export. */
@Directive({ selector: 'img[appImageCrop]', host: { '(load)': 'render()' } })
export class ImageCropPreviewDirective {
  readonly appImageCrop = input<ImageCrop | null | undefined>(null);
  readonly containCrop = input(false);
  private readonly image = inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
  constructor() {
    effect((onCleanup) => {
      if (!this.appImageCrop()) return;
      this.render();
      const observer =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.render());
      observer?.observe(this.image);
      onCleanup(() => {
        observer?.disconnect();
        this.image.style.removeProperty('object-fit');
        this.image.style.removeProperty('transform');
        this.image.style.removeProperty('clip-path');
      });
    });
  }
  render(): void {
    const crop = this.appImageCrop();
    const { naturalWidth, naturalHeight, clientWidth, clientHeight, style } = this.image;
    if (!crop || !naturalWidth || !naturalHeight || !clientWidth || !clientHeight) return;
    const { transform, clipPath } = imageCropPreview(
      crop,
      naturalWidth,
      naturalHeight,
      clientWidth,
      clientHeight,
      this.containCrop(),
    );
    style.objectFit = 'fill';
    style.transform = transform;
    style.clipPath = clipPath;
  }
}
