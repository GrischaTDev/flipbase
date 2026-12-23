import { inject } from '@angular/core';
import { Router } from '@angular/router';
import type { ListingImageDraft } from '../../../../shared/components/listing-image-editor/listing-image-draft';
import {
  emptyVintedListingPhotoOptions,
  isNeutralVintedListingPhotoAdjustment,
  type VintedListingPhotoAdjustment,
  type VintedListingPhotoBackgroundCalm,
  type VintedListingPhotoOptions,
} from '../../models/vinted-listing-photo-options';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
import { VintedListingStorageError } from '../../models/vinted-listing-draft';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import { sameListingValue, type VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import type { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';
import type { VintedListingRelistSchedule } from './vinted-listing-relist-schedule';

export class VintedListingDraftWriter {
  private readonly router = inject(Router);
  private readonly api = inject(VintedListingDraftService);

  constructor(
    private readonly session: VintedListingEditorSession,
    private readonly fields: VintedListingDraftFields,
    private readonly photos: VintedListingDraftPhotos,
    private readonly discount: VintedListingFavoriteDiscount,
    private readonly relist: VintedListingRelistSchedule,
    private readonly closePublication: () => void,
  ) {}

  /** Speichert ausschließlich auf ausdrücklichen Wunsch; die geöffnete Seite bleibt bestehen. */
  async save(): Promise<void> {
    if (
      this.fields.catalogLoading() &&
      !(await this.fields.loadCurrentCatalog(this.fields.catalogScope()!))
    )
      return;
    this.session.saveAttempted.set(true);
    if (this.session.activeSave) return this.session.activeSave;
    if (
      !this.session.context() ||
      this.session.loading() ||
      this.session.loadError() ||
      this.session.conflict() ||
      this.session.preparingTemplatePhotos() ||
      this.session.preparingPhotos() ||
      this.session.imageEditing() ||
      this.discount.hasVisibleInvalidFavoriteDiscount() ||
      !this.session.dirty()
    )
      return;
    const context = this.session.loadedContext;
    const generation = this.session.generation;
    const change = this.session.changed();
    this.session.saving.set(true);
    this.session.error.set(null);
    const task = this.persist(generation, change);
    this.session.activeSave = task;
    await task;
    if (this.session.activeSave === task) this.session.activeSave = null;
    if (!this.session.current(generation, context)) return;
    this.session.saving.set(false);
    this.session.progress.set('');
  }

  /**
   * Legt aus einem bereits veröffentlichten Entwurf einen neuen Entwurf mit den aktuellen Eingaben
   * und Originalfotos an. Der bisherige Entwurf und sein Auftrag bleiben unverändert.
   */
  async copyAsNewDraft(): Promise<void> {
    if (
      this.fields.catalogLoading() &&
      !(await this.fields.loadCurrentCatalog(this.fields.catalogScope()!))
    )
      return;
    const original = this.session.draft();
    if (
      !original ||
      this.session.activeSource() ||
      this.session.activePlannedJob() ||
      this.session.activeSave ||
      this.session.saving() ||
      this.session.preparingPhotos() ||
      this.session.imageEditing() ||
      this.discount.hasVisibleInvalidFavoriteDiscount() ||
      !this.fields.canSelectBrand()
    )
      return;
    const context = this.session.loadedContext;
    const generation = this.session.generation;
    this.session.saving.set(true);
    this.session.error.set(null);
    let copyId: string | null = null;
    const task = (async () => {
      const keys = new Map<string, string>();
      const images: ListingImageDraft[] = [];
      for (const [index, image] of this.photos.images().entries()) {
        this.session.progress.set(
          `Foto ${index + 1} von ${this.photos.images().length} wird kopiert …`,
        );
        // Gespeichert ist immer das unveränderte Original; Zuschnitt bleibt ein Parameter.
        const file =
          image.originalFile ??
          (image.crop ? null : image.file) ??
          (await this.photos.imageApi.renamedFile(original, image.key, image.fileName));
        if (!this.session.current(generation, context)) return;
        const key = crypto.randomUUID();
        keys.set(image.key, key);
        images.push({
          ...image,
          key,
          storagePath: null,
          file: image.file ?? file,
          originalFile: file,
        });
      }
      const remapByPhotoKey = <T>(entries: Readonly<Record<string, T>>): Record<string, T> =>
        Object.fromEntries(
          Object.entries(entries).flatMap(([key, value]) =>
            keys.has(key) ? [[keys.get(key)!, value]] : [],
          ),
        );
      this.photos.perPhotoAdjustments.update(remapByPhotoKey);
      this.photos.photoBackgroundCalm.update(remapByPhotoKey);
      this.photos.photoBackgroundReplacements.update(remapByPhotoKey);
      this.closePublication();
      this.discount.favoriteDiscountOverride.set(this.discount.favoriteDiscountForSave());
      this.session.draft.set(null);
      this.fields.form.controls.aiPhoto.setValue(false, { emitEvent: false });
      this.session.requestId = crypto.randomUUID();
      this.photos.images.set(images);
      this.session.dirty.set(true);
      this.session.changed.update((value) => value + 1);
      await this.persist(generation, this.session.changed());
      const copy = this.session.draft();
      if (
        this.session.current(generation, context) &&
        !this.session.error() &&
        copy &&
        copy.id !== original.id
      )
        copyId = copy.id;
    })().catch((error: unknown) => {
      if (this.session.current(generation, context))
        this.session.error.set(
          error instanceof Error ? error.message : 'Der Entwurf konnte nicht kopiert werden.',
        );
    });
    this.session.activeSave = task;
    await task;
    if (this.session.activeSave === task) this.session.activeSave = null;
    if (!this.session.current(generation, context)) return;
    this.session.saving.set(false);
    this.session.progress.set('');
    if (copyId) await this.router.navigate(['/marketplaces/vinted/listing-drafts', copyId]);
  }

  private async persist(generation: number, change: number): Promise<void> {
    const context = this.session.loadedContext;
    const workspaceId = this.session.workspaceId()!;
    try {
      if (this.fields.form.invalid)
        throw new Error('Eine Eingabe ist zu lang. Kürze sie vor dem Speichern.');
      const content = this.fields.contentSnapshot();
      const connectionId = this.fields.form.controls.connectionId.value;
      const favoriteDiscountPercent = this.discount.favoriteDiscountForSave();
      const selection = [...this.photos.images()];
      let draft = this.session.draft();
      draft = draft
        ? await this.api.save(draft, content, connectionId, favoriteDiscountPercent)
        : this.session.activeSource()?.mode === 'relist' || this.relist.replacesOriginal()
          ? await this.api.createRelisting(
              workspaceId,
              content,
              connectionId!,
              this.session.requestId,
              (this.session.activeSource()?.entry ?? this.session.templateEntry())!.externalId!,
              favoriteDiscountPercent,
            )
          : await this.api.create(
              workspaceId,
              content,
              connectionId,
              this.session.requestId,
              undefined,
              favoriteDiscountPercent,
            );
      if (!this.session.current(generation, context)) return;
      this.session.draft.set(draft);
      // Wiederholte Neuanlage liefert den bereits vorhandenen Stand; neue Eingaben benötigen eine neue Revision.
      if (
        !sameListingValue(draft.content, content) ||
        draft.connectionId !== connectionId ||
        (favoriteDiscountPercent !== undefined &&
          draft.favoriteDiscountPercent !== favoriteDiscountPercent)
      ) {
        draft = await this.api.save(draft, content, connectionId, favoriteDiscountPercent);
        if (!this.session.current(generation, context)) return;
        this.session.draft.set(draft);
      }
      const ids: string[] = [];
      const crops: Record<string, NonNullable<ListingImageDraft['crop']>> = {};
      const photoAdjustments: Record<string, VintedListingPhotoAdjustment> = {};
      const backgroundCalm: Record<string, VintedListingPhotoBackgroundCalm> = {};
      const backgroundReplacements: Record<string, string> = {};
      let replaceIds = draft.images
        // Beibehaltene Bilder bleiben für ihre eigene Ersetzung reserviert.
        .filter((stored) => !selection.some((image) => image.key === stored.id))
        .map((image) => image.id);
      for (const [index, image] of selection.entries()) {
        let id = image.key;
        const stored = draft.images.find((entry) => entry.id === image.key);
        const renamed = stored && (!image.file || image.crop) && stored.fileName !== image.fileName;
        // Der Cropper gibt die gelesene Quelldatei zurück. Bei gespeicherten Bildern bleibt sie unverändert.
        let originalFile =
          stored && image.crop ? null : (image.originalFile ?? (image.crop ? null : image.file));
        if (!originalFile && !stored && this.session.templateEntry()) {
          this.session.progress.set(`Foto ${index + 1} von ${selection.length} wird geladen …`);
          originalFile = await this.photos.readTemplatePhoto(image);
          if (!this.session.current(generation, context)) return;
        }
        if (originalFile || renamed) {
          this.session.progress.set(`Foto ${index + 1} von ${selection.length} wird hochgeladen …`);
          const oldIds = new Set(draft.images.map((entry) => entry.id));
          const replaceId = stored?.id ?? replaceIds[0];
          const file =
            originalFile ??
            (await this.photos.imageApi.renamedFile(draft, image.key, image.fileName));
          if (!this.session.current(generation, context)) return;
          draft = await this.photos.imageApi.upload(draft, file, replaceId);
          if (!this.session.current(generation, context)) return;
          replaceIds = replaceIds.filter((id) => id !== replaceId);
          const added = draft.images.find((entry) => !oldIds.has(entry.id));
          if (!added)
            throw new Error(
              'Das hochgeladene Foto konnte nicht zugeordnet werden. Lade den Entwurf erneut.',
            );
          id = added.id;
          this.session.draft.set(draft);
          this.photos.images.update((images) =>
            images.map((entry) =>
              entry.key === image.key && entry.file === image.file
                ? {
                    ...entry,
                    key: added.id,
                    file: null,
                    originalFile: null,
                    storagePath: added.storagePath,
                    sourceStoragePath: undefined,
                  }
                : entry,
            ),
          );
          this.photos.clearDirectBackgroundOriginal(image.key);
        }
        if (image.crop) crops[id] = image.crop;
        const perAdj = this.photos.perPhotoAdjustments()[image.key];
        if (perAdj && !isNeutralVintedListingPhotoAdjustment(perAdj)) {
          photoAdjustments[id] = perAdj;
        }
        const perCalm = this.photos.photoBackgroundCalm()[image.key];
        if (perCalm && perCalm.strength > 0) {
          backgroundCalm[id] = perCalm;
          if (id !== image.key) {
            this.photos.photoBackgroundCalm.update((map) => {
              const copy = { ...map };
              delete copy[image.key];
              copy[id] = perCalm;
              return copy;
            });
          }
        }
        const replacement = this.photos.photoBackgroundReplacements()[image.key];
        if (replacement) {
          backgroundReplacements[id] = replacement;
          if (id !== image.key) {
            this.photos.clearBackgroundReplacement(image.key);
            this.photos.photoBackgroundReplacements.update((map) => ({
              ...map,
              [id]: replacement,
            }));
          }
        }
        ids.push(id);
      }
      if (
        !sameListingValue(
          draft.images.map((image) => image.id),
          ids,
        )
      ) {
        draft = await this.photos.imageApi.setOrder(draft, ids);
        if (!this.session.current(generation, context)) return;
        this.session.draft.set(draft);
      }
      const globalAdj = this.photos.photoAdjustments();
      const options: VintedListingPhotoOptions = {
        resize: this.photos.photoSize(),
        ...(this.photos.photoFilter() !== 'none' ? { filter: this.photos.photoFilter() } : {}),
        ...(this.photos.photoBorder() !== 'none' ? { border: this.photos.photoBorder() } : {}),
        crops,
        ...(!isNeutralVintedListingPhotoAdjustment(globalAdj) ? { adjustments: globalAdj } : {}),
        ...(Object.keys(photoAdjustments).length ? { photoAdjustments } : {}),
        ...(Object.keys(backgroundCalm).length ? { backgroundCalm } : {}),
        ...(Object.keys(backgroundReplacements).length ? { backgroundReplacements } : {}),
      };
      if (!sameListingValue(options, draft.photoOptions ?? emptyVintedListingPhotoOptions())) {
        draft = await this.photos.imageApi.savePhotoOptions(draft, options);
        if (!this.session.current(generation, context)) return;
        this.session.draft.set(draft);
      }
      this.fields.referenceContent.set(content);
      this.fields.categoryOrigin = null;
      if (change === this.session.changed()) {
        this.fields.extraValues.set(null);
        this.discount.favoriteDiscountOverride.set(draft.favoriteDiscountPercent);
      }
      this.session.dirty.set(change !== this.session.changed());
    } catch (error) {
      if (!this.session.current(generation, context)) return;
      this.session.error.set(
        error instanceof Error
          ? error.message
          : 'Der Entwurf konnte nicht gespeichert werden. Deine Eingaben bleiben erhalten.',
      );
      if (error instanceof VintedListingStorageError && error.code === 'conflict')
        this.session.conflict.set(true);
    }
  }
}
