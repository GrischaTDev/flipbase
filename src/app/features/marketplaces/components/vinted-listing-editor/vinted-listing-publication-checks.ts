import { ElementRef, computed, inject, signal } from '@angular/core';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import type { VintedListingContent } from '../../models/vinted-listing-content';
import {
  validateVintedListingEditor,
  VINTED_PUBLICATION_PHOTO_SIZE_ERROR,
  vintedListingPhotoExceedsLimit,
} from '../../models/vinted-listing-editor-validation';
import { evaluateVintedListingHealth } from '../../models/vinted-listing-health';
import { vintedListingExtraFieldErrors } from '../../models/vinted-listing-catalog-fields';
import type { VintedListingPublicationCorrection } from '../vinted-listing-publication-preview/vinted-listing-publication-preview.component';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';
import { sameListingValue, type VintedListingDraftFields } from './vinted-listing-draft-fields';
import type { VintedListingDraftPhotos } from './vinted-listing-draft-photos';
import type { VintedListingPhotoStudio } from './vinted-listing-photo-studio';
import type { VintedListingFavoriteDiscount } from './vinted-listing-favorite-discount';
import type { VintedListingRelistSchedule } from './vinted-listing-relist-schedule';

export class VintedListingPublicationChecks {
  private readonly store = inject(MarketplaceAccountStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });

  constructor(
    private readonly session: VintedListingEditorSession,
    private readonly fields: VintedListingDraftFields,
    private readonly photos: VintedListingDraftPhotos,
    private readonly studio: VintedListingPhotoStudio,
    private readonly discount: VintedListingFavoriteDiscount,
    private readonly relist: VintedListingRelistSchedule,
    private readonly publicationOpen: () => boolean,
  ) {}

  readonly publicationCorrections = signal<{
    fields: readonly VintedListingPublicationCorrection[];
    content: VintedListingContent;
    connectionId: string | undefined;
  } | null>(null);
  readonly status = computed(() =>
    this.session.copyingSale() && this.session.preparingSource()
      ? 'Verkaufsartikel wird übernommen …'
      : this.session.saving()
        ? this.session.progress() || 'Entwurf wird gespeichert …'
        : this.session.conflict()
          ? 'Versionskonflikt'
          : this.hasUnsavedChanges()
            ? 'Änderungen noch nicht gespeichert'
            : this.session.draft()
              ? 'Entwurf gespeichert'
              : 'Noch kein Entwurf angelegt',
  );
  readonly hasUnsavedChanges = computed(() =>
    this.session.activePlannedJob()
      ? this.relist.hasPlannedRelistingChanges()
      : this.session.dirty(),
  );
  readonly canSave = computed(
    () =>
      this.store.canManage() &&
      !this.session.loading() &&
      !this.fields.catalogLoading() &&
      !this.session.loadError() &&
      !this.session.saving() &&
      !this.session.imageEditing() &&
      !this.session.preparingPhotos() &&
      !this.session.preparingSource() &&
      !this.session.preparingTemplatePhotos() &&
      !this.session.conflict() &&
      !this.discount.hasVisibleInvalidFavoriteDiscount() &&
      this.session.dirty(),
  );
  readonly oversizedPhotoKeys = computed<ReadonlySet<string>>(() => {
    const stored = this.session.draft()?.images ?? [];
    return new Set(
      this.photos.images().flatMap((image) => {
        const size =
          (this.photos.preparedCrop(image) ?? image.originalFile ?? image.file)?.size ??
          stored.find((entry) => entry.id === image.key)?.byteSize ??
          image.originalByteSize;
        return vintedListingPhotoExceedsLimit(size) ? [image.key] : [];
      }),
    );
  });
  readonly photoSizeError = computed(() =>
    this.oversizedPhotoKeys().size ? VINTED_PUBLICATION_PHOTO_SIZE_ERROR : null,
  );
  readonly fieldErrors = computed(() => {
    const stored = this.session.draft()?.images ?? [];
    const images = this.photos.images();
    const photos = images.flatMap((image) => {
      const saved = stored.find((entry) => entry.id === image.key);
      const file = this.photos.preparedCrop(image) ?? image.originalFile ?? image.file;
      // Bei Vorlagen und Relists werden die Quelldateien erst beim Speichern gelesen.
      if (!file && !saved && image.previewUrl && this.photos.photoScope()) return [];
      return [
        {
          mimeType: file?.type ?? saved?.mimeType ?? '',
          byteSize: file?.size ?? saved?.byteSize ?? 0,
        },
      ];
    });
    const errors = {
      ...validateVintedListingEditor(
        this.fields.content(),
        photos,
        this.fields.categorySchema(),
        images.length - photos.length,
      ),
      ...vintedListingExtraFieldErrors(this.fields.extraFields(), this.fields.content().attributes),
    };
    const sizeError = this.photoSizeError();
    if (sizeError) errors['photos'] = sizeError;
    const categoryId = this.fields.currentCategoryId();
    if (this.session.relisting() || categoryId === null) return errors;
    const category = this.fields.categories().find((value) => value.id === categoryId);
    if (
      this.fields.categoryLoading() ||
      this.fields.categoryAccount() !== this.fields.loadedCategoryAccount()
    )
      return { ...errors, category: 'Die Kategorien werden geladen. Warte bitte kurz.' };
    if (category && this.fields.categories().some((value) => value.parentId === categoryId))
      return {
        ...errors,
        category: `Wähle unter „${category.title}“ eine passende Unterkategorie aus.`,
      };
    if (!category || !this.fields.publicationCategoryIds().has(categoryId))
      return {
        ...errors,
        category:
          this.fields.categoryError() ??
          'Diese Kategorie ist im Vinted-Katalog nicht mehr verfügbar. Wähle eine andere Kategorie.',
      };
    return errors;
  });
  readonly listingHealth = computed(() =>
    evaluateVintedListingHealth({
      content: this.fields.content(),
      photoCount: this.photos.images().length,
      fieldErrors: this.fieldErrors(),
      accountIssue: this.fields.accountIssue(),
      schema: this.fields.categorySchema(),
      brandAvailable: this.fields.brandAvailable(),
      relisting: this.session.relisting(),
    }),
  );
  readonly additionalFieldErrors = computed(() =>
    Object.entries(this.visibleFieldErrors())
      .filter(
        ([field]) =>
          ![
            'title',
            'description',
            'price',
            'category',
            'photos',
            'brand',
            'accessory_department',
            'size',
            'condition',
            'color',
            'material',
            'package',
            ...this.fields.extraFields().map((extra) => extra.key),
          ].includes(field),
      )
      .map(([, message]) => message),
  );
  readonly activePublicationCorrections = computed(() => {
    const corrections = this.publicationCorrections();
    const content = this.fields.content();
    if (!corrections || this.fields.selectedAccount()?.connectionId !== corrections.connectionId)
      return [];
    return corrections.fields.filter(({ field }) => {
      switch (field) {
        case 'category':
          return content.categoryId === corrections.content.categoryId;
        case 'brand':
          return (
            content.brandId === corrections.content.brandId &&
            content.brandLabel === corrections.content.brandLabel
          );
        case 'size':
          return content.sizeId === corrections.content.sizeId;
        case 'condition':
          return content.conditionId === corrections.content.conditionId;
        case 'package':
          return content.packageSizeId === corrections.content.packageSizeId;
        case 'accessory_department':
          return (
            content.attributes['accessory_department'] ===
            corrections.content.attributes['accessory_department']
          );
        default:
          return sameListingValue(content, corrections.content);
      }
    });
  });
  readonly visibleFieldErrors = computed<Readonly<Record<string, string>>>(() => ({
    ...(this.session.publicationAttempted() ? this.fieldErrors() : {}),
    ...Object.fromEntries(
      this.activePublicationCorrections().flatMap(({ field, message }) =>
        field ? [[field, message]] : [],
      ),
    ),
    ...(this.photoSizeError() ? { photos: this.photoSizeError()! } : {}),
  }));
  readonly publicationHint = computed(
    () =>
      this.fields.accountIssue() ??
      (this.fields.currentCategoryId() === null
        ? 'Wähle eine Kategorie, um die passenden Artikelangaben auszufüllen.'
        : this.fields.categorySchema() === null
          ? 'Ergänze die Artikelangaben. Server- und Kontofreigabe werden vor der Veröffentlichung geprüft.'
          : 'Ergänze die markierten Angaben. Server- und Kontofreigabe werden beim Veröffentlichen geprüft.'),
  );
  readonly canPreparePublication = computed(() => {
    const draft = this.session.draft();
    const account = this.store
      .connections()
      .find((value) => value.connectionId === draft?.connectionId);
    return (
      this.fields.canSelectFields() &&
      this.fields.accountIssue() === null &&
      Object.keys(this.fieldErrors()).length === 0 &&
      !this.session.dirty() &&
      !!draft &&
      draft.workspaceId === this.session.workspaceId() &&
      draft.connectionId === this.fields.form.controls.connectionId.value &&
      account?.marketplace === 'vinted'
    );
  });
  readonly canStartPublication = computed(
    () =>
      this.fields.canSelectBrand() &&
      !this.photoSizeError() &&
      !this.fields.selectedAccount()?.accountBanned &&
      !this.fields.categoryLoading() &&
      !this.fields.catalogLoading() &&
      !this.session.preparingTemplatePhotos() &&
      !this.publicationOpen() &&
      !this.studio.backgroundEditor() &&
      !this.studio.loadingBackgroundPhoto() &&
      (!this.session.activePlannedJob() || this.relist.hasPlannedRelistingChanges()) &&
      !this.discount.hasVisibleInvalidFavoriteDiscount(),
  );
  readonly publicationScope = computed(() =>
    JSON.stringify([
      this.fields.fieldSelectionScope(),
      this.session.draft()?.id,
      this.session.draft()?.revision,
      this.session.changed(),
    ]),
  );

  /** Ohne sichtbar markiertes Feld erscheint die Meldung oben, sonst wirkt der Knopf wirkungslos. */
  focusFirstIssue(hiddenIssue: string | null = null): void {
    setTimeout(() => {
      const issue = this.host?.nativeElement.querySelector<HTMLElement>(
        '[aria-invalid="true"]:not(:disabled), [data-listing-issue] input:not([hidden]):not([type="hidden"]):not(:disabled), [data-listing-issue] button:not(:disabled)',
      );
      if (issue) issue.focus();
      else if (hiddenIssue && !this.session.error()) this.session.error.set(hiddenIssue);
    });
  }
}
