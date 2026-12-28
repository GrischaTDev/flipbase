import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideBookmarkPlus,
  LucideDynamicIcon,
  LucideMaximize2,
  LucidePlus,
  LucideRefreshCw,
  LucideSparkles,
  LucideTrash2,
  LucideUpload,
  LucideX,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import type { ListingImageDraft } from '../../../../../../shared/components/listing-image-editor/listing-image-draft';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import {
  TRYON_FRAMING_OPTIONS,
  TRYON_GARMENT_SLOT_OPTIONS,
  TRYON_SETTING_OPTIONS,
  TRYON_STYLE_OPTIONS,
  tryonGarmentSlotLabel,
  type VintedPhotoTryonTemplate,
  type VintedTryonFraming,
  type VintedTryonGarmentSlot,
  type VintedTryonSetting,
  type VintedTryonStyle,
} from '../../models/vinted-photo-tryon';
import {
  VintedListingPhotoSourceService,
  type VintedListingPhotoScope,
} from '../../services/vinted-listing-photo-source.service';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { VintedPhotoTryonService } from '../../services/vinted-photo-tryon.service';
import type { VintedPhotoLightboxItem } from './vinted-photo-studio-lightbox.component';

type TryonViewState = 'configure' | 'processing' | 'review';

@Component({
  selector: 'app-vinted-photo-studio-tryon',
  imports: [ButtonComponent, CustomSelectComponent, LucideDynamicIcon, TextFieldComponent],
  templateUrl: './vinted-photo-studio-tryon.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0 space-y-4' },
})
export class VintedPhotoStudioTryonComponent {
  readonly workspaceId = input<string | null>(null);
  readonly mediaFolderId = input<string | null>(null);
  readonly selectedPhoto = input<ListingImageDraft | null>(null);
  readonly selectedPhotoIndex = input(0);
  readonly photoCount = input(0);
  readonly photoScope = input<VintedListingPhotoScope | null>(null);
  readonly readOriginalPhoto = input<(photo: ListingImageDraft) => Promise<Blob>>();
  readonly busy = input(false);
  readonly libraryOnly = input(false);
  readonly photoAdded = output<File>();
  readonly lightboxRequested = output<void>();

  private readonly tryonApi = inject(VintedPhotoTryonService);
  private readonly photoSources = inject(VintedListingPhotoSourceService);
  private readonly mediaLibrary = inject(VintedMediaLibraryService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly icons = {
    generate: LucideSparkles,
    add: LucidePlus,
    saveTemplate: LucideBookmarkPlus,
    upload: LucideUpload,
    delete: LucideTrash2,
    refresh: LucideRefreshCw,
    close: LucideX,
    expand: LucideMaximize2,
  };
  protected readonly processingSteps = [
    'Artikel analysieren',
    'Passform & Faltenwurf',
    'Szene belichten',
  ] as const;

  protected readonly garmentSlotOptions = TRYON_GARMENT_SLOT_OPTIONS;
  protected readonly framingOptions = TRYON_FRAMING_OPTIONS;
  protected readonly styleOptions = TRYON_STYLE_OPTIONS;
  protected readonly settingOptions = TRYON_SETTING_OPTIONS;
  protected readonly slotLabel = tryonGarmentSlotLabel;

  protected readonly mode = signal<'options' | 'template'>('options');
  protected readonly garmentSlot = signal<VintedTryonGarmentSlot>('scarf');
  protected readonly framing = signal<VintedTryonFraming>('upper_body');
  protected readonly style = signal<VintedTryonStyle>('headless');
  protected readonly setting = signal<VintedTryonSetting>('daylight_studio');
  protected readonly customPrompt = signal('');

  protected readonly templates = signal<readonly VintedPhotoTryonTemplate[]>([]);
  protected readonly loadingTemplates = signal(false);
  protected readonly selectedTemplateId = signal<string | null>(null);
  protected readonly templatesError = signal<string | null>(null);

  protected readonly uploadingTemplate = signal(false);
  protected readonly uploadName = signal('');
  protected readonly uploadSlot = signal<VintedTryonGarmentSlot>('scarf');
  protected readonly uploadOpen = signal(false);

  readonly generating = signal(false);
  protected readonly processingStep = signal(0);
  protected readonly generateError = signal<string | null>(null);
  protected readonly statusMessage = signal('');
  protected readonly generatedBlob = signal<Blob | null>(null);
  readonly generatedPreviewUrl = signal<string | null>(null);
  readonly lightboxItem = computed<VintedPhotoLightboxItem | null>(() => {
    const imageUrl = this.generatedPreviewUrl();
    if (!imageUrl) return null;
    const photo = this.selectedPhoto();
    return {
      key: 'tryon-result',
      label: 'KI-Tragebild',
      imageUrl,
      originalUrl: photo?.originalPreviewUrl ?? photo?.previewUrl ?? null,
      afterLabel: 'KI-Tragebild',
      beforeLabel: 'Original',
    };
  });

  protected readonly savingResultTemplate = signal(false);
  protected readonly savingResult = signal(false);
  protected readonly resultSaved = signal(false);
  protected readonly saveResultOpen = signal(false);
  protected readonly saveResultName = signal('');

  protected readonly viewState = computed<TryonViewState>(() => {
    if (this.generating()) return 'processing';
    if (this.generatedPreviewUrl()) return 'review';
    return 'configure';
  });

  protected readonly progressPercent = computed(() => [28, 62, 88][this.processingStep()] ?? 28);

  protected readonly selectedTemplate = computed(() => {
    const id = this.selectedTemplateId();
    return this.templates().find((item) => item.id === id) ?? null;
  });

  protected readonly canAddPhoto = computed(() => this.photoCount() < 20);

  protected readonly canGenerate = computed(() => {
    if (
      this.busy() ||
      this.generating() ||
      this.savingResult() ||
      !this.workspaceId() ||
      !this.selectedPhoto()
    ) {
      return false;
    }
    return this.mode() === 'template' ? !!this.selectedTemplate() : true;
  });

  private loadedWorkspaceId: string | null = null;
  private generationRunId = 0;
  private stepTimers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.generationRunId++;
      this.clearStepTimers();
      this.revokeGeneratedPreview();
    });
    effect(() => {
      const workspaceId = this.workspaceId();
      if (!workspaceId || workspaceId === this.loadedWorkspaceId) return;
      this.loadedWorkspaceId = workspaceId;
      untracked(() => void this.loadTemplates(workspaceId));
    });
  }

  protected async loadTemplates(workspaceId: string): Promise<void> {
    this.loadingTemplates.set(true);
    this.templatesError.set(null);
    try {
      const list = await this.tryonApi.listTemplates(workspaceId);
      if (this.workspaceId() !== workspaceId) return;
      this.templates.set(list);
      if (list.length && !list.some((item) => item.id === this.selectedTemplateId())) {
        this.selectedTemplateId.set(list[0]!.id);
      }
    } catch (error) {
      if (this.workspaceId() === workspaceId) {
        this.templatesError.set(
          error instanceof Error
            ? error.message
            : 'Die Tragebild-Vorlagen konnten nicht geladen werden.',
        );
      }
    } finally {
      if (this.workspaceId() === workspaceId) this.loadingTemplates.set(false);
    }
  }

  protected selectTemplate(template: VintedPhotoTryonTemplate): void {
    this.selectedTemplateId.set(template.id);
    this.garmentSlot.set(template.garmentSlot);
    this.framing.set(template.framing);
    this.style.set(template.style);
    this.setting.set(template.setting);
    this.generateError.set(null);
  }

  protected async onTemplateFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (input) input.value = '';
    const workspaceId = this.workspaceId();
    if (!file || !workspaceId || this.uploadingTemplate()) return;

    const name = this.uploadName().trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 80);
    this.uploadingTemplate.set(true);
    this.templatesError.set(null);
    this.statusMessage.set('');
    try {
      const saved = await this.tryonApi.saveTemplate(workspaceId, file, {
        name: name || 'Eigene Tragebild-Vorlage',
        garmentSlot: this.uploadSlot(),
        framing: this.framing(),
        style: this.style(),
        setting: this.setting(),
      });
      this.templates.update((list) => [saved, ...list]);
      this.selectedTemplateId.set(saved.id);
      this.uploadName.set('');
      this.uploadOpen.set(false);
      this.mode.set('template');
      this.statusMessage.set(`Vorlage „${saved.name}“ gespeichert.`);
    } catch (error) {
      this.templatesError.set(
        error instanceof Error ? error.message : 'Die Vorlage konnte nicht gespeichert werden.',
      );
    } finally {
      this.uploadingTemplate.set(false);
    }
  }

  protected async deleteTemplate(template: VintedPhotoTryonTemplate): Promise<void> {
    this.templatesError.set(null);
    try {
      await this.tryonApi.deleteTemplate(template);
      this.templates.update((list) => list.filter((item) => item.id !== template.id));
      if (this.selectedTemplateId() === template.id) {
        this.selectedTemplateId.set(this.templates()[0]?.id ?? null);
      }
      this.statusMessage.set(`Vorlage „${template.name}“ entfernt.`);
    } catch (error) {
      this.templatesError.set(
        error instanceof Error ? error.message : 'Die Vorlage konnte nicht gelöscht werden.',
      );
    }
  }

  protected async generate(): Promise<void> {
    const workspaceId = this.workspaceId();
    const photo = this.selectedPhoto();
    if (!workspaceId || !photo || !this.canGenerate()) return;
    const template = this.mode() === 'template' ? this.selectedTemplate() : null;
    const runId = ++this.generationRunId;

    this.generating.set(true);
    this.processingStep.set(0);
    this.generateError.set(null);
    this.statusMessage.set('KI-Tragebild wird erstellt …');
    this.scheduleProcessingSteps(runId);
    try {
      const readOriginal = this.readOriginalPhoto();
      const productBlob = await (readOriginal
        ? readOriginal(photo)
        : this.photoSources.read(
            photo.originalFile ??
              (photo.crop ? null : photo.file) ??
              photo.originalPreviewUrl ??
              photo.previewUrl,
            this.photoScope(),
          ));
      if (runId !== this.generationRunId) return;
      const templateBlob = template
        ? await this.tryonApi.downloadTemplate(template.storagePath)
        : null;
      if (runId !== this.generationRunId) return;
      const result = await this.tryonApi.generateTryon({
        workspaceId,
        productBlob,
        templateBlob,
        garmentSlot: template?.garmentSlot ?? this.garmentSlot(),
        framing: template?.framing ?? this.framing(),
        style: template?.style ?? this.style(),
        setting: template?.setting ?? this.setting(),
        customPrompt: this.customPrompt(),
      });
      if (!this.libraryOnly()) {
        const folderId = this.mediaFolderId();
        void this.mediaLibrary.saveBestEffort(workspaceId, result, {
          source: 'ai_tryon',
          label: template ? `KI-Tragebild · ${template.name}` : 'KI-Tragebild',
          ...(folderId ? { folderId } : {}),
        });
      }
      if (this.destroyRef.destroyed || runId !== this.generationRunId) return;
      this.setGeneratedResult(result);
      this.statusMessage.set(
        this.libraryOnly()
          ? 'KI-Tragebild erstellt.'
          : 'KI-Tragebild erstellt. Prüfe die Vorschau vor der Übernahme.',
      );
    } catch (error) {
      if (runId !== this.generationRunId) return;
      this.generateError.set(
        error instanceof Error
          ? error.message
          : 'Das KI-Tragebild konnte gerade nicht erstellt werden.',
      );
      this.statusMessage.set('');
    } finally {
      if (runId === this.generationRunId) {
        this.clearStepTimers();
        this.generating.set(false);
      }
    }
  }

  protected cancelGeneration(): void {
    this.generationRunId++;
    this.clearStepTimers();
    this.generating.set(false);
    this.statusMessage.set('Erstellung abgebrochen.');
  }

  protected regenerate(): void {
    this.discardGeneratedResult();
  }

  protected acceptGeneratedPhoto(): void {
    const blob = this.generatedBlob();
    if (!blob || !this.canAddPhoto() || this.libraryOnly()) return;
    const file = new File([blob], `tragebild-${Date.now()}.png`, {
      type: blob.type || 'image/png',
    });
    this.photoAdded.emit(file);
    this.statusMessage.set('Tragebild als zusätzliches Artikelfoto übernommen.');
    this.discardGeneratedResult();
  }

  protected async saveGeneratedInLibrary(): Promise<void> {
    const blob = this.generatedBlob();
    const workspaceId = this.workspaceId();
    if (!this.libraryOnly() || !workspaceId || !blob || this.savingResult() || this.resultSaved())
      return;
    this.savingResult.set(true);
    this.generateError.set(null);
    try {
      const folderId = this.mediaFolderId();
      await this.mediaLibrary.save(workspaceId, blob, {
        source: 'ai_tryon',
        label: 'KI-Tragebild',
        ...(folderId ? { folderId } : {}),
      });
      if (!this.destroyRef.destroyed && this.generatedBlob() === blob) {
        this.resultSaved.set(true);
        this.statusMessage.set('Bild in der Mediathek gespeichert.');
      }
    } catch (error) {
      if (!this.destroyRef.destroyed && this.generatedBlob() === blob)
        this.generateError.set(
          error instanceof Error ? error.message : 'Das Bild konnte nicht gespeichert werden.',
        );
    } finally {
      if (!this.destroyRef.destroyed) this.savingResult.set(false);
    }
  }

  protected async saveGeneratedAsTemplate(): Promise<void> {
    const workspaceId = this.workspaceId();
    const blob = this.generatedBlob();
    const name = this.saveResultName().trim();
    if (!workspaceId || !blob || !name || this.savingResultTemplate()) return;

    this.savingResultTemplate.set(true);
    this.templatesError.set(null);
    try {
      const saved = await this.tryonApi.saveTemplate(workspaceId, blob, {
        name,
        garmentSlot: this.garmentSlot(),
        framing: this.framing(),
        style: this.style(),
        setting: this.setting(),
        notes: this.customPrompt(),
      });
      this.templates.update((list) => [saved, ...list]);
      this.selectedTemplateId.set(saved.id);
      this.saveResultName.set('');
      this.saveResultOpen.set(false);
      this.statusMessage.set(`Als Vorlage „${saved.name}“ gespeichert.`);
    } catch (error) {
      this.templatesError.set(
        error instanceof Error ? error.message : 'Die Vorlage konnte nicht gespeichert werden.',
      );
    } finally {
      this.savingResultTemplate.set(false);
    }
  }

  protected discardGeneratedResult(): void {
    this.revokeGeneratedPreview();
    this.generatedBlob.set(null);
    this.resultSaved.set(false);
    this.saveResultOpen.set(false);
    this.saveResultName.set('');
  }

  private scheduleProcessingSteps(runId: number): void {
    this.clearStepTimers();
    this.stepTimers.push(
      setTimeout(() => {
        if (runId === this.generationRunId && this.generating()) this.processingStep.set(1);
      }, 1200),
      setTimeout(() => {
        if (runId === this.generationRunId && this.generating()) this.processingStep.set(2);
      }, 3200),
    );
  }

  private clearStepTimers(): void {
    for (const timer of this.stepTimers) clearTimeout(timer);
    this.stepTimers = [];
  }

  private setGeneratedResult(blob: Blob): void {
    this.revokeGeneratedPreview();
    this.generatedBlob.set(blob);
    this.resultSaved.set(false);
    this.generatedPreviewUrl.set(URL.createObjectURL(blob));
  }

  private revokeGeneratedPreview(): void {
    const url = this.generatedPreviewUrl();
    if (url) URL.revokeObjectURL(url);
    this.generatedPreviewUrl.set(null);
  }
}
