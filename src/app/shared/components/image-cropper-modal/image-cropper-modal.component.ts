import type { ImageCrop } from '../../../core/models/image-crop';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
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
  ImageCropperComponent,
  ImageCroppedEvent,
  LoadedImage,
  type CropperPosition,
  type Dimensions,
} from 'ngx-image-cropper';
import imageCompression from 'browser-image-compression';
import { ButtonComponent } from '../button/button.component';
import { ModalShellComponent } from '../modal-shell/modal-shell.component';
import { IMAGE_FILE_ACCEPT, imageFileError } from './image-file';
import { CropperFrameAccessibilityDirective } from './cropper-frame-accessibility.directive';

export interface CroppedImageResult {
  crop?: ImageCrop;
  sourceFile?: File | null;
  sourceUrl?: string;
  file: File;
  dataUrl: string;
  blob: Blob;
  originalSize: number;
  compressedSize: number;
}

const REMOTE_HTTP_URL = /^https?:\/\//i;
const CROPPER_IMAGE_MIME =
  /^image\/(png|jpg|jpeg|heic|bmp|gif|tiff|svg|webp|x-icon|vnd\.microsoft\.icon|avif)$/i;
const MAX_REMOTE_IMAGE_BYTES = 50 * 1024 * 1024;
const REMOTE_IMAGE_TIMEOUT_MS = 30_000;

@Component({
  selector: 'app-image-cropper-modal',
  imports: [
    ImageCropperComponent,
    ButtonComponent,
    ModalShellComponent,
    NgTemplateOutlet,
    CropperFrameAccessibilityDirective,
  ],
  templateUrl: './image-cropper-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageCropperModalComponent {
  readonly initialImageFile = input<File | null>(null);
  readonly initialCrop = input<ImageCrop | null | undefined>(null);
  readonly position = signal<CropperPosition | undefined>(undefined);
  private activeFrame?: CropperPosition;
  private readonly originalCrop = signal<ImageCrop | null>(null);
  readonly transform = computed(() => ({ rotate: this.originalCrop()?.rotation ?? 0 }));
  readonly initialImageDataUrl = input<string | null>(null);
  readonly initialImageUrl = input<string | null>(null);
  readonly title = input('Bild zuschneiden');
  readonly presentation = input<'modal' | 'inline'>('modal');
  // Einkauf und Inventar behalten ihren bisherigen quadratischen Zuschnitt.
  readonly maintainAspectRatio = input(true);
  readonly aspectRatio = input(1);
  readonly imageReady = output<CroppedImageResult>();
  readonly closed = output<void>();

  readonly accept = IMAGE_FILE_ACCEPT;
  readonly imageFile = signal<File | null>(null);
  readonly imageBase64 = signal<string | null>(null);
  readonly imageUrl = signal<string | null>(null);
  readonly isLoadingSource = signal(false);
  private readonly loadedUrlFile = signal<File | null>(null);
  private readonly loadedUrlObjectUrl = signal<string | null>(null);
  readonly cropperFile = computed(() => this.imageFile() ?? this.loadedUrlFile());
  readonly cropperUrl = computed(() => {
    if (this.imageFile() || this.imageBase64() || this.loadedUrlFile()) return null;
    const loadedObjectUrl = this.loadedUrlObjectUrl();
    if (loadedObjectUrl) return loadedObjectUrl;
    const url = this.imageUrl();
    return url && !REMOTE_HTTP_URL.test(url) ? url : null;
  });
  private readonly sourceSize = signal<{ width: number; height: number } | null>(null);
  private readonly crop = signal<ImageCrop | null>(null);
  readonly croppedBlob = signal<Blob | null>(null);
  readonly isProcessing = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly sourceVersion = signal(0);
  private readonly destroyRef = inject(DestroyRef);
  private readonly inlineHeading = viewChild<ElementRef<HTMLElement>>('inlineHeading');
  private readonly loadedObjectUrls = new Set<string>();
  private sourceAbortController: AbortController | null = null;
  private sourceTimeout: ReturnType<typeof setTimeout> | null = null;
  private cancelled = false;

  constructor() {
    afterNextRender(() => this.inlineHeading()?.nativeElement.focus());
    // Signal-Eingänge sind erst nach dem Konstruktor gebunden.
    effect(() => {
      const file = this.initialImageFile();
      const dataUrl = this.initialImageDataUrl();
      const url = this.initialImageUrl();
      const crop = this.initialCrop();
      untracked(() => this.setSource(file, dataUrl, url, crop));
    });
    this.destroyRef.onDestroy(() => {
      this.cancelled = true;
      this.abortSourceLoad();
      this.releaseLoadedImages();
    });
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file && !this.isProcessing()) this.setSource(file);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const file = event.dataTransfer?.files[0];
    if (file && !this.isProcessing()) this.setSource(file);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
  }

  restoreCrop({ width, height }: Dimensions): void {
    const crop = this.originalCrop();
    if (!crop || this.position()) return;
    const frame = {
      x1: crop.x * width,
      y1: crop.y * height,
      x2: (crop.x + crop.width) * width,
      y2: (crop.y + crop.height) * height,
    };
    this.position.set(frame);
    this.frameChanged(frame);
  }

  frameChanged(frame: CropperPosition): void {
    this.activeFrame = frame;
    this.croppedBlob.set(null);
  }

  imageCropped(event: ImageCroppedEvent, version = this.sourceVersion()): void {
    // Die Bibliothek erzeugt pro Bewegung eine URL; verwendet wird nur ihr Blob.
    if (event.objectUrl) URL.revokeObjectURL(event.objectUrl);
    if (version !== this.sourceVersion()) return;
    // Der Standardrahmen kann nach dem wiederhergestellten Ausschnitt fertig werden.
    const frame = this.activeFrame;
    if (
      frame &&
      (['x1', 'x2', 'y1', 'y2'] as const).some(
        (key) => frame[key].toFixed(3) !== event.cropperPosition[key].toFixed(3),
      )
    )
      return;
    if (!this.cancelled) {
      this.croppedBlob.set(event.blob ?? null);
      const size = this.sourceSize();
      if (size) {
        const crop = {
          x: event.imagePosition.x1 / size.width,
          y: event.imagePosition.y1 / size.height,
          width: (event.imagePosition.x2 - event.imagePosition.x1) / size.width,
          height: (event.imagePosition.y2 - event.imagePosition.y1) / size.height,
          rotation: this.originalCrop()?.rotation ?? 0,
        };
        // Die Bibliothek rundet die Bildkoordinaten auf Pixel. Diese Rundung ist keine neue Bearbeitung.
        const original = this.originalCrop();
        this.crop.set(
          original &&
            Math.abs(original.x - crop.x) * size.width < 1 &&
            Math.abs(original.y - crop.y) * size.height < 1 &&
            Math.abs(original.width - crop.width) * size.width < 1 &&
            Math.abs(original.height - crop.height) * size.height < 1
            ? original
            : crop,
        );
      }
    }
  }

  imageLoaded(image: LoadedImage): void {
    this.sourceSize.set(image.transformed.size);
    for (const url of [image.original.objectUrl, image.transformed.objectUrl]) {
      if (url?.startsWith('blob:')) this.loadedObjectUrls.add(url);
    }
    if (this.cancelled) this.releaseLoadedImages();
  }

  loadImageFailed(): void {
    this.croppedBlob.set(null);
    this.errorMessage.set(
      'Das Bild konnte nicht geladen werden. Bitte wähle eine andere Bilddatei.',
    );
  }

  close(): void {
    this.cancelled = true;
    this.abortSourceLoad();
    this.closed.emit();
  }

  async applyCropAndCompress(): Promise<void> {
    const blob = this.croppedBlob();
    if (!blob || this.isProcessing() || this.cancelled) return;
    const crop = this.crop() ?? undefined;
    const version = this.sourceVersion();
    this.isProcessing.set(true);
    this.errorMessage.set(null);
    try {
      const name = this.imageFile()?.name.replace(/\.[^/.]+$/, '.jpg') ?? 'produktbild.jpg';
      const cropped = new File([blob], name, { type: 'image/jpeg' });
      const compressed = await imageCompression(cropped, {
        maxSizeMB: 0.35,
        maxWidthOrHeight: 1200,
        useWebWorker: true,
        fileType: 'image/jpeg',
        initialQuality: 0.88,
      });
      const dataUrl = await imageCompression.getDataUrlFromFile(compressed);
      if (this.cancelled || this.destroyRef.destroyed || version !== this.sourceVersion()) return;
      const file = new File([compressed], name, { type: 'image/jpeg' });
      this.imageReady.emit({
        file,
        crop,
        sourceFile: this.imageFile(),
        sourceUrl: this.imageUrl() ?? this.imageBase64() ?? undefined,
        dataUrl,
        blob: file,
        originalSize: this.imageFile()?.size ?? this.loadedUrlFile()?.size ?? blob.size,
        compressedSize: file.size,
      });
      this.close();
    } catch {
      if (!this.cancelled) {
        this.errorMessage.set(
          'Das Bild konnte nicht verarbeitet werden. Bitte versuche es erneut.',
        );
      }
    } finally {
      this.isProcessing.set(false);
    }
  }

  private setSource(
    file: File | null,
    dataUrl: string | null = null,
    url: string | null = null,
    crop: ImageCrop | null = null,
  ): void {
    this.abortSourceLoad();
    this.releaseLoadedImages();
    this.sourceVersion.update((version) => version + 1);
    const version = this.sourceVersion();
    this.crop.set(null);
    this.originalCrop.set(crop);
    this.position.set(undefined);
    this.activeFrame = undefined;
    this.sourceSize.set(null);
    this.croppedBlob.set(null);
    this.loadedUrlFile.set(null);
    this.loadedUrlObjectUrl.set(null);
    this.isLoadingSource.set(false);
    const error = file ? imageFileError(file) : null;
    this.errorMessage.set(error);
    this.imageFile.set(error ? null : file);
    this.imageBase64.set(file ? null : dataUrl);
    const activeUrl = file || dataUrl ? null : url;
    this.imageUrl.set(activeUrl);
    if (activeUrl && REMOTE_HTTP_URL.test(activeUrl)) {
      void this.loadRemoteUrl(activeUrl, version);
    }
  }

  private async loadRemoteUrl(url: string, version: number): Promise<void> {
    const controller = new AbortController();
    this.sourceAbortController = controller;
    this.sourceTimeout = setTimeout(() => controller.abort(), REMOTE_IMAGE_TIMEOUT_MS);
    this.isLoadingSource.set(true);
    try {
      const response = await fetch(url, {
        credentials: 'omit',
        // Bereits über <img> angezeigte Fotos können ohne CORS-Header im HTTP-Cache liegen.
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const blob = await response.blob();
      if (!blob.size || blob.size > MAX_REMOTE_IMAGE_BYTES) throw new Error('Invalid image size');
      if (blob.type && !blob.type.startsWith('image/') && blob.type !== 'application/octet-stream')
        throw new Error('Invalid image type');
      if (this.cancelled || this.destroyRef.destroyed || version !== this.sourceVersion()) return;
      if (CROPPER_IMAGE_MIME.test(blob.type)) {
        this.loadedUrlFile.set(new File([blob], 'bild', { type: blob.type }));
      } else {
        const objectUrl = URL.createObjectURL(blob);
        this.loadedObjectUrls.add(objectUrl);
        this.loadedUrlObjectUrl.set(objectUrl);
      }
      this.isLoadingSource.set(false);
    } catch {
      if (this.cancelled || this.destroyRef.destroyed || version !== this.sourceVersion()) return;
      this.isLoadingSource.set(false);
      this.loadImageFailed();
    } finally {
      if (this.sourceAbortController === controller) {
        this.clearSourceTimeout();
        this.sourceAbortController = null;
      }
    }
  }

  private abortSourceLoad(): void {
    this.clearSourceTimeout();
    if (this.sourceAbortController) {
      this.sourceAbortController.abort();
      this.sourceAbortController = null;
    }
    this.isLoadingSource.set(false);
  }

  private clearSourceTimeout(): void {
    if (this.sourceTimeout !== null) {
      clearTimeout(this.sourceTimeout);
      this.sourceTimeout = null;
    }
  }

  private releaseLoadedImages(): void {
    for (const url of this.loadedObjectUrls) URL.revokeObjectURL(url);
    this.loadedObjectUrls.clear();
  }
}
