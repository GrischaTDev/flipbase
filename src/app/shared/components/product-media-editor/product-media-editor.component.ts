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
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { ProductImageDraft } from '../../../core/models/product-media.models';
import { ImageCropPreviewDirective } from '../product-thumbnail/image-crop-preview.directive';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDragPlaceholder,
  CdkDragPreview,
  CdkDropList,
} from '@angular/cdk/drag-drop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideCrop,
  LucideDynamicIcon,
  LucideGrip,
  LucidePlus,
  LucideTrash2,
} from '@lucide/angular';
import { ButtonComponent } from '../button/button.component';
import { CustomSelectComponent, SelectOption } from '../custom-select/custom-select.component';
import { ModalShellComponent } from '../modal-shell/modal-shell.component';
import { TextFieldComponent } from '../text-field/text-field.component';
import {
  CroppedImageResult,
  ImageCropperModalComponent,
} from '../image-cropper-modal/image-cropper-modal.component';
import { IMAGE_FILE_ACCEPT, imageFileError } from '../image-cropper-modal/image-file';

@Component({
  selector: 'app-product-media-editor',
  imports: [
    ImageCropPreviewDirective,
    ButtonComponent,
    CustomSelectComponent,
    CdkDrag,
    CdkDragPlaceholder,
    CdkDragPreview,
    CdkDropList,
    LucideDynamicIcon,
    ModalShellComponent,
    TextFieldComponent,
    ReactiveFormsModule,
    ImageCropperModalComponent,
  ],
  templateUrl: './product-media-editor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductMediaEditorComponent {
  readonly addIcon = LucidePlus;
  readonly dragIcon = LucideGrip;
  readonly cropIcon = LucideCrop;
  readonly deleteIcon = LucideTrash2;
  readonly dragStartDelay = { touch: 200, mouse: 0 } as const;
  readonly images = input<readonly ProductImageDraft[]>([]);
  readonly invalidImageKeys = input<ReadonlySet<string>>(new Set());
  readonly disabled = input(false);
  /** `false`: Es lassen sich keine neuen Bilder auswählen oder ablegen. */
  readonly canAdd = input(true);
  /** `false`: Das Zuschneiden entfällt, etwa bei Bildern, die ein Marktplatz verwaltet. */
  readonly canCrop = input(true);
  readonly preserveOriginal = input(false);
  /** `false`: Bilddetails-Dialog entfällt; Zuschneiden, Löschen und Verschieben erfolgen direkt am Bild. */
  readonly canOpenDetails = input(true);
  /** `false`: Bildname und Alternativtext entfallen; Position und Löschen bleiben. */
  readonly canDescribe = input(true);
  readonly canEditAltText = input(true);
  /** Unter dieser Anzahl lässt sich kein Bild mehr entfernen. */
  readonly minimumImages = input(0);
  readonly maximumImages = input<number | null>(null);
  readonly validateFile = input<(file: File) => string | null>(imageFileError);
  readonly prepareFile = input<((file: File) => Promise<File>) | null>(null);
  readonly preparingChange = output<boolean>();
  readonly fileHelpText = input('JPG, PNG, WebP, GIF oder AVIF · höchstens 50 MB pro Bild');
  readonly acceptedFormats = input(IMAGE_FILE_ACCEPT);
  readonly cropAspectRatio = input(1);
  readonly cropTitle = input('Bild quadratisch zuschneiden');
  readonly readCropFile = input<((image: ProductImageDraft) => Promise<File>) | null>(null);
  readonly editingChange = output<boolean>();
  readonly canRemove = computed(() => this.drafts().length > this.minimumImages());
  readonly imagesChange = output<readonly ProductImageDraft[]>();
  readonly imageFailed = output<ProductImageDraft>();
  readonly drafts = linkedSignal(() => this.images());
  readonly errors = signal<readonly string[]>([]);
  private readonly previewErrors = signal<ReadonlyMap<string, string>>(new Map());
  /** Vorschaufehler gelten nur, solange das betroffene Bild noch in der Galerie liegt. */
  readonly shownErrors = computed(() => {
    const keys = new Set(this.drafts().map((image) => image.key));
    const outdated = new Set(
      [...this.previewErrors()].filter(([key]) => !keys.has(key)).map(([, message]) => message),
    );
    return this.errors().filter((message) => !outdated.has(message));
  });
  readonly announcement = signal('');
  readonly dragActive = signal(false);
  readonly cropKey = signal<string | null>(null);
  readonly cropFile = signal<File | null>(null);
  private readonly readingCropFile = signal(false);
  private cropRequest = 0;
  readonly detailsKey = signal<string | null>(null);
  readonly detailsImage = computed(
    () => this.drafts().find((image) => image.key === this.detailsKey()) ?? null,
  );
  readonly positionOptions = computed<readonly SelectOption<number>[]>(() =>
    this.drafts().map((_, index) => ({
      value: index + 1,
      label: index === 0 ? '1 · Hauptbild' : String(index + 1),
    })),
  );
  readonly detailsForm = new FormGroup({
    fileName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(255)],
    }),
    altText: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(500)] }),
    position: new FormControl(1, { nonNullable: true }),
  });
  readonly cropImage = computed(
    () => this.drafts().find((image) => image.key === this.cropKey()) ?? null,
  );
  readonly accept = IMAGE_FILE_ACCEPT;
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly readers = new Set<FileReader>();
  private readonly originalUrls = new Set<string>();
  private dragDepth = 0;

  constructor() {
    effect(() =>
      this.editingChange.emit(
        this.detailsKey() !== null || this.cropKey() !== null || this.readingCropFile(),
      ),
    );
    effect(() => {
      if (this.disabled() || !this.canOpenDetails()) {
        this.detailsKey.set(null);
      }
      if (this.disabled()) {
        this.closeCrop();
        this.cropRequest++;
        this.readingCropFile.set(false);
        this.dragDepth = 0;
        this.dragActive.set(false);
      }
    });
    this.destroyRef.onDestroy(() => {
      for (const reader of this.readers) reader.abort();
      this.readers.clear();
      this.originalUrls.forEach((url) => URL.revokeObjectURL(url));
    });
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    void this.addFiles(files);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragDepth = 0;
    this.dragActive.set(false);
    void this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  onDragEnter(event: DragEvent): void {
    if (this.disabled() || !this.canAdd() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dragDepth++;
    this.dragActive.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (this.disabled() || !this.canAdd() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    this.dragActive.set(true);
  }

  onDragLeave(): void {
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) this.dragActive.set(false);
  }

  async addFiles(files: readonly File[]): Promise<void> {
    if (this.disabled() || !this.canAdd() || files.length === 0) return;
    const rejected: string[] = [];
    const additions: ProductImageDraft[] = [];
    const prepare = this.prepareFile();
    if (prepare) this.preparingChange.emit(true);
    try {
      for (const input of files) {
        const maximum = this.maximumImages();
        const error =
          maximum !== null && this.drafts().length + additions.length >= maximum
            ? `Du kannst höchstens ${maximum} Bilder auswählen.`
            : this.validateFile()(input);
        if (error) {
          rejected.push(input.name + ': ' + error);
          continue;
        }
        let file = input;
        if (prepare) {
          // Nacheinander verarbeiten, damit immer nur ein Kamerafoto dekodiert wird.
          try {
            file = await prepare(input);
          } catch {
            if (this.destroyRef.destroyed) return;
            rejected.push(input.name + ': Das Bild konnte nicht vorbereitet werden.');
            continue;
          }
          if (this.destroyRef.destroyed) return;
        }
        additions.push({ key: crypto.randomUUID(), media: null, file, previewUrl: '' });
      }
      this.errors.set(rejected);
      if (!additions.length) return;
      // Dateien sofort melden: Speichern/Verlassen sieht den Entwurf auch vor der Vorschau.
      this.change([...this.drafts(), ...additions]);
      this.announcement.set(
        additions.length + (additions.length === 1 ? ' Bild hinzugefügt.' : ' Bilder hinzugefügt.'),
      );
      for (const image of additions) this.readPreview(image);
    } finally {
      if (prepare && !this.destroyRef.destroyed) this.preparingChange.emit(false);
    }
  }

  move(key: string, direction: -1 | 1): void {
    if (this.disabled()) return;
    const images = [...this.drafts()];
    const index = images.findIndex((image) => image.key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= images.length) return;
    [images[index], images[target]] = [images[target], images[index]];
    this.change(images);
    this.announcement.set(
      'Bild auf Position ' +
        (target + 1) +
        ' verschoben.' +
        (target === 0 ? ' Es ist jetzt das Hauptbild.' : ''),
    );
  }

  setPrimary(key: string): void {
    if (this.disabled()) return;
    const image = this.drafts().find((entry) => entry.key === key);
    if (!image) return;
    this.change([image, ...this.drafts().filter((entry) => entry.key !== key)]);
    this.announcement.set('Hauptbild geändert.');
  }

  onReordered(event: CdkDragDrop<unknown>): void {
    if (this.disabled() || event.previousIndex === event.currentIndex) return;
    this.moveTo(event.previousIndex, event.currentIndex);
  }

  openDetails(key: string): void {
    if (this.disabled() || !this.canOpenDetails()) return;
    const index = this.drafts().findIndex((image) => image.key === key);
    if (index < 0) return;
    const image = this.drafts()[index];
    this.detailsForm.setValue({
      fileName: this.imageName(image, index),
      altText: image.altText ?? image.media?.alt_text ?? '',
      position: index + 1,
    });
    this.detailsKey.set(key);
  }

  saveDetails(): void {
    if (this.disabled() || this.detailsForm.invalid) {
      this.detailsForm.markAllAsTouched();
      return;
    }
    const key = this.detailsKey();
    if (!key) return;
    const { fileName, altText, position } = this.detailsForm.getRawValue();
    if (!fileName.trim()) {
      this.detailsForm.controls.fileName.setErrors({ required: true });
      return;
    }
    const images = this.drafts().map((image) =>
      image.key === key && this.canDescribe()
        ? { ...image, fileName: fileName.trim(), altText: altText.trim() }
        : image,
    );
    const index = images.findIndex((image) => image.key === key);
    const target = Math.min(Math.max(Number(position) - 1, 0), images.length - 1);
    const [image] = images.splice(index, 1);
    images.splice(target, 0, image);
    this.change(images);
    this.detailsKey.set(null);
    this.announcement.set(
      (this.canDescribe() ? 'Bildangaben gespeichert. ' : '') +
        `Bild auf Position ${target + 1}.` +
        (target === 0 ? ' Es ist jetzt das Hauptbild.' : ''),
    );
  }

  removeFromDetails(): void {
    const key = this.detailsKey();
    if (!key) return;
    this.detailsKey.set(null);
    this.remove(key);
  }

  cropFromDetails(): void {
    const key = this.detailsKey();
    if (!key) return;
    this.detailsKey.set(null);
    void this.startCrop(key);
  }

  remove(key: string, event?: MouseEvent): void {
    if (this.disabled() || !this.canRemove()) return;
    const removedIndex = this.drafts().findIndex((image) => image.key === key);
    if (removedIndex < 0) return;
    const button = event?.target instanceof Element ? event.target.closest('button') : null;
    const row = button?.closest('li');
    const nextRow = row?.nextElementSibling ?? row?.previousElementSibling;
    const host = row?.closest('app-product-media-editor') ?? this.hostElement.nativeElement;
    const remaining = this.drafts().filter((image) => image.key !== key);
    const focusTarget = remaining.length
      ? nextRow?.querySelector<HTMLButtonElement>('button')
      : null;
    this.change(remaining);
    if (this.cropKey() === key) this.closeCrop();
    this.announcement.set('Bild entfernt.');
    afterNextRender(
      () =>
        (focusTarget?.isConnected
          ? focusTarget
          : (host.querySelectorAll<HTMLButtonElement>('ol li[cdkdrag] button')[
              Math.min(removedIndex, remaining.length - 1)
            ] ??
            host.querySelector<HTMLButtonElement>(
              '[data-add-media] button, button[data-add-media]',
            ))
        )?.focus(),
      { injector: this.injector },
    );
  }

  async startCrop(key: string): Promise<void> {
    const image = this.drafts().find((item) => item.key === key);
    if (!image || this.disabled() || !this.canCrop() || this.readingCropFile()) return;
    this.cropFile.set(null);
    const read = this.readCropFile();
    const original = image.originalPreviewUrl ? image.originalFile : image.file;
    if (!read || original) {
      this.cropKey.set(key);
      return;
    }
    const request = ++this.cropRequest;
    const current = () =>
      request === this.cropRequest &&
      !this.destroyRef.destroyed &&
      !this.disabled() &&
      this.drafts().some((item) => item.key === key && item.previewUrl === image.previewUrl);
    this.readingCropFile.set(true);
    this.announcement.set('Originalfoto wird geladen …');
    try {
      const file = await read(image);
      if (current()) {
        this.cropFile.set(file);
        this.cropKey.set(key);
        this.announcement.set('');
      }
    } catch (error) {
      if (current()) {
        this.errors.set([
          error instanceof Error ? error.message : 'Das Originalfoto konnte nicht geladen werden.',
        ]);
        this.announcement.set('');
      }
    } finally {
      if (request === this.cropRequest && !this.destroyRef.destroyed)
        this.readingCropFile.set(false);
    }
  }

  closeCrop(): void {
    this.cropKey.set(null);
    this.cropFile.set(null);
  }

  applyCrop(result: CroppedImageResult): void {
    const key = this.cropKey();
    if (this.disabled() || !key) return;
    if (this.preserveOriginal() && !result.crop) {
      this.errors.set([
        'Der Bildausschnitt konnte nicht übernommen werden. Öffne das Original erneut.',
      ]);
      return;
    }
    this.change(
      this.drafts().map((image) => {
        if (image.key !== key) return image;
        const prior = image.originalPreviewUrl ? (image.originalFile ?? null) : image.file;
        const originalFile = result.sourceFile === undefined ? prior : result.sourceFile;
        let originalPreviewUrl = result.sourceUrl ?? image.originalPreviewUrl ?? image.previewUrl;
        if (this.preserveOriginal() && originalFile && originalFile !== prior) {
          originalPreviewUrl = URL.createObjectURL(originalFile);
          this.originalUrls.add(originalPreviewUrl);
        }
        return {
          ...image,
          media: null,
          file: result.file,
          previewUrl: result.dataUrl,
          ...(image.previewCrop ? { previewCrop: null } : {}),
          ...(this.preserveOriginal()
            ? { originalFile, originalPreviewUrl, crop: result.crop }
            : {}),
        };
      }),
    );
    this.closeCrop();
    this.announcement.set(
      'Bildausschnitt übernommen. Änderungen werden mit dem Artikel gespeichert.',
    );
  }

  previewFailed(key: string): void {
    const image = this.drafts().find((entry) => entry.key === key);
    if (image) {
      const message =
        (image.file?.name ?? image.media?.file_name ?? 'Bild') +
        ': Die Vorschau konnte nicht geladen werden.';
      this.errors.update((errors) => (errors.includes(message) ? errors : [...errors, message]));
      this.previewErrors.update((failed) => new Map(failed).set(key, message));
      this.imageFailed.emit(image);
    }
  }

  imageName(image: ProductImageDraft, index: number): string {
    return image.fileName ?? image.media?.file_name ?? image.file?.name ?? 'Bild ' + (index + 1);
  }

  private moveTo(index: number, target: number): void {
    const images = [...this.drafts()];
    if (index < 0 || target < 0 || target >= images.length) return;
    const [image] = images.splice(index, 1);
    images.splice(target, 0, image);
    this.change(images);
    this.announcement.set(
      `Bild auf Position ${target + 1} verschoben.${target === 0 ? ' Es ist jetzt das Hauptbild.' : ''}`,
    );
  }

  private change(images: readonly ProductImageDraft[]): void {
    this.drafts.set(images);
    this.imagesChange.emit(images);
  }

  private readPreview(image: ProductImageDraft): void {
    if (!image.file) return;
    const reader = new FileReader();
    this.readers.add(reader);
    reader.onload = () => {
      this.readers.delete(reader);
      if (this.destroyRef.destroyed || typeof reader.result !== 'string') return;
      const previewUrl = reader.result;
      // Ein verspäteter Reader darf Entfernen, Zuschnitt oder einen bestätigten Upload nicht überschreiben.
      const current = this.drafts().find((entry) => entry.key === image.key);
      if (current?.file !== image.file) return;
      this.change(
        this.drafts().map((entry) => (entry.key === image.key ? { ...entry, previewUrl } : entry)),
      );
    };
    reader.onerror = () => {
      this.readers.delete(reader);
      if (!this.destroyRef.destroyed) this.previewFailed(image.key);
    };
    reader.onabort = () => this.readers.delete(reader);
    // Data-URLs bleiben bei einem Ansichtswechsel im Elternentwurf gültig; keine langlebigen Blob-URLs.
    reader.readAsDataURL(image.file);
  }
}
