import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CategoryPickerComponent } from '../../../../shared/components/category-picker/category-picker.component';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { VintedListingBrandDialogComponent } from '../vinted-listing-brand-dialog/vinted-listing-brand-dialog.component';
import {
  validVintedListingBrand,
  type VintedListingBrandSelection,
} from '../../models/vinted-listing-brand-selection';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import { evaluateVintedListingHealth } from '../../models/vinted-listing-health';
import type { ListingAiInput, ListingAiPatch } from '../../services/vinted-listing-ai.service';
import { VintedListingAiComponent } from '../vinted-listing-ai/vinted-listing-ai.component';
import { VintedListingHealthCardComponent } from '../vinted-listing-health-card/vinted-listing-health-card.component';
import { VintedPhotoStudioLauncherComponent } from '../vinted-photo-studio/vinted-photo-studio-launcher.component';
import { VintedExistingListingPhotoStudioComponent } from '../vinted-photo-studio/vinted-existing-listing-photo-studio.component';
import {
  transferVintedListingChoices,
  transferVintedListingExtraValues,
} from '../../models/vinted-listing-category-change';
import { CurrencyPipe } from '@angular/common';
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
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { VintedListingOperationStore } from '../../services/vinted-listing-operation.store';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { AttributePickerComponent } from '../../../../shared/components/attribute-picker/attribute-picker.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { EntryPageLayoutComponent } from '../../../../shared/components/entry-page-layout/entry-page-layout.component';
import type { ProductImageDraft } from '../../../../core/models/product-media.models';
import { ProductMediaEditorComponent } from '../../../../shared/components/product-media-editor/product-media-editor.component';
import { TwoColumnLayoutComponent } from '../../../../shared/components/two-column-layout/two-column-layout.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { ProductGalleryComponent } from '../../../../shared/components/product-gallery/product-gallery.component';
import { VintedListingAgeComponent } from '../vinted-listing-age/vinted-listing-age.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import type { MarketplaceEntry } from '../../models/marketplace-read.models';
import type { VintedListingDescription } from '../../models/vinted-listing-description';
import {
  vintedListingEditOptions,
  vintedListingBrandValue,
  vintedListingEditSelection,
  withVintedListingBrand,
  vintedListingPriceCents,
  vintedListingPriceText,
  type VintedListingEditField,
  type VintedListingEditSnapshot,
} from '../../models/vinted-listing-edit-form';
import { storedVintedListingEdit } from '../../models/vinted-stored-listing-edit';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedListingPhotoSourceService } from '../../services/vinted-listing-photo-source.service';
import type { ImageCrop } from '../../../../core/models/image-crop';
import { VintedAccountViewService } from '../../services/vinted-account-view.service';
import { VintedListingMetricsComponent } from '../vinted-listings/vinted-listing-metrics.component';
import { createVintedListingMetricDisplay } from '../vinted-listings/vinted-listing-metric-display';
import { vintedPublicationBadge } from '../../models/vinted-publication-state';
import {
  validateFavoriteOffer,
  type ListingFavoriteDiscount,
} from '../../models/vinted-favorite-messages';
import { VintedFavoriteMessageApiService } from '../../services/vinted-favorite-message-api.service';
import { VintedFavoriteDiscountFieldComponent } from '../vinted-favorite-discount-field/vinted-favorite-discount-field.component';

import { VintedListingExtraFieldsComponent } from '../vinted-listing-extra-fields/vinted-listing-extra-fields.component';
import {
  vintedListingExtraFieldErrors,
  withVintedListingExtraValues,
} from '../../models/vinted-listing-catalog-fields';
@Component({
  selector: 'app-vinted-listing-detail',
  imports: [
    CurrencyPipe,
    CategoryPickerComponent,
    ReactiveFormsModule,
    ButtonComponent,
    BadgeComponent,
    AttributePickerComponent,
    CardComponent,
    CustomSelectComponent,
    EntryPageLayoutComponent,
    ProductMediaEditorComponent,
    TwoColumnLayoutComponent,
    NoticeBannerComponent,
    ProductGalleryComponent,
    VintedListingAgeComponent,
    TextFieldComponent,
    VintedListingMetricsComponent,
    VintedListingBrandDialogComponent,
    VintedListingExtraFieldsComponent,
    VintedFavoriteDiscountFieldComponent,
    VintedListingAiComponent,
    VintedListingHealthCardComponent,
    VintedPhotoStudioLauncherComponent,
    VintedExistingListingPhotoStudioComponent,
  ],
  providers: [VintedListingCategoryService],
  templateUrl: './vinted-listing-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedListingDetailComponent {
  readonly publicationBadge = vintedPublicationBadge;
  readonly store = inject(MarketplaceAccountStore);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  private readonly router = inject(Router);
  private readonly operations = inject(VintedListingOperationStore);
  private readonly destroy = inject(DestroyRef);
  private readonly builder = inject(FormBuilder);
  private readonly toast = inject(ToastService);
  private readonly categoryApi = inject(VintedListingCategoryService);
  private readonly categoryFields = inject(VintedCategoryFieldStore);
  protected readonly colorSwatches = this.categoryFields.colorSwatches;
  private readonly favoriteMessages = inject(VintedFavoriteMessageApiService);
  private readonly workspace = inject(WorkspaceService);
  private readonly photoSource = inject(VintedListingPhotoSourceService);
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id ?? null);
  readonly categoryLoading = signal(false);
  private readonly categoryEdit = signal<VintedListingEditSnapshot | null>(null);
  readonly editingSnapshot = computed(() => this.categoryEdit() ?? this.current());
  private readonly sellingCategories = new Map<
    number,
    { id: number; title: string; path: string }
  >();
  readonly categorySource = computed(() => {
    const connectionId = this.connectionId();
    this.sellingCategories.clear();
    const source = this.categoryApi.source(connectionId, (category) => {
      if (this.connectionId() === connectionId) this.sellingCategories.set(category.id, category);
    });
    return {
      ...source,
      getById: async (id: string) => {
        const content = this.editingSnapshot()?.content;
        // Den bereits gespeicherten Kategorienamen sofort anzeigen; der Verkaufsbaum
        // wird erst für eine ausdrücklich geöffnete Suche benötigt.
        if (
          content?.categoryId != null &&
          id === String(content.categoryId) &&
          content.categoryLabel
        ) {
          const parts = content.categoryLabel.split(' > ');
          return {
            id,
            parentId: null,
            name: parts.at(-1)!,
            fullName: content.categoryLabel,
            level: parts.length,
            isLeaf: true,
            isDeprecated: false,
          };
        }
        return source.getById(id);
      },
    };
  });
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly connectionId = computed(() => this.params().get('connectionId') ?? '');
  readonly entryId = computed(() => this.params().get('entryId') ?? '');
  /** Neuer Preis, solange die Preisänderung noch zu Vinted übertragen wird. */
  readonly pendingPrice = computed(() => {
    const entry = this.entry();
    return entry ? this.operations.pendingPrice(entry) : null;
  });
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly accountBanned = computed(() => {
    const connection = this.store.selectedConnection();
    return connection?.accountBanned === true && connection.status !== 'disconnected';
  });
  /** Nur verbundene, nicht gesperrte Cloud-Konten lassen sich hier bearbeiten; sonst bleibt die Leseansicht. */
  private readonly canEditHere = computed(() => {
    const connection = this.store.selectedConnection();
    return (
      connection?.status === 'connected' &&
      !connection.accountBanned &&
      connection.executionMode !== 'local'
    );
  });
  /** Nach Abbrechen oder Speichern wird die Seite verlassen; die Maske öffnet nicht erneut. */
  private readonly editDismissed = signal(false);
  readonly leaving = this.editDismissed.asReadonly();
  /** Ein Inserat öffnet direkt die Bearbeiten-Maske; eine eigene Detailansicht gibt es nicht mehr. */
  private readonly editRequested = computed(
    () => !this.editDismissed() && (this.queryParams().get('edit') === '1' || this.canEditHere()),
  );
  /** Bis die Maske offen ist, keine Leseansicht zeigen. */
  readonly openingEdit = computed(
    () => this.editRequested() && (this.loading() || this.entry() !== null),
  );
  /** Entwürfe kehren zu den Entwürfen zurück, alle anderen Inserate zum Kleiderschrank. */
  readonly returnLink = computed(() =>
    this.entry()?.publicationState === 'draft'
      ? '/marketplaces/vinted/listing-drafts'
      : '/marketplaces/vinted/listings',
  );
  private preparingEditVersion: number | null = null;
  private readonly loadedEntry = signal<MarketplaceEntry | null>(null);
  private readonly loadedSelection = signal(-1);
  readonly entry = computed(() => {
    const entry = this.loadedEntry();
    return this.store.canManage() &&
      this.store.selectedConnection()?.connectionId === this.connectionId() &&
      this.loadedSelection() === this.store.selectionVersion() &&
      entry?.id === this.entryId()
      ? entry
      : null;
  });
  /** In der Bearbeitung geänderte Fotoreihenfolge; `null`, solange nichts geändert wurde. */
  private readonly arrangedPhotos = signal<readonly string[] | null>(null);
  readonly photos = computed(() => {
    const entry = this.entry();
    // Änderungen verwenden die gespeicherten Anbieteradressen, nicht private Originaladressen.
    const current = this.editing() ? this.current() : null;
    if (current) return this.arrangedPhotos() ?? current.photoUrls;
    return entry?.imageUrls?.length ? entry.imageUrls : entry?.imageUrl ? [entry.imageUrl] : [];
  });
  /** Die gespeicherte Fotoreihenfolge wird beim Speichern vom Anbieter erneut geprüft. */
  readonly canArrangePhotos = computed(
    () => this.editing() && this.current() !== null && !this.busy(),
  );
  /** Zugeschnittene Fotos je Vinted-Adresse; bei Vinted ersetzt beim Speichern eine Kopie das Foto. */
  private readonly croppedPhotos = signal<Readonly<Record<string, ProductImageDraft>>>({});
  /** Vorhandene Fotos für den gemeinsamen Bildeditor; der Schlüssel ist die Vinted-Adresse. */
  readonly photoDrafts = computed<readonly ProductImageDraft[]>(() =>
    this.photos().map((url, index) => {
      const cropped = this.editing() ? this.croppedPhotos()[url] : undefined;
      if (cropped) return { ...cropped, fileName: 'Foto ' + (index + 1) };
      const entry = this.entry();
      const originalIndex = entry?.providerImageUrls?.indexOf(url) ?? -1;
      return {
        key: url,
        media: null,
        file: null,
        fileName: 'Foto ' + (index + 1),
        previewUrl: originalIndex < 0 ? url : (entry?.imageUrls?.[originalIndex] ?? url),
      };
    }),
  );
  /**
   * Zugeschnitten wird die bei Vinted gespeicherte Fassung, denn nur auf sie passt der Ausschnitt
   * beim Ersetzen. Das Original in Flipbase bleibt unverändert.
   */
  readonly readPhotoForCrop = async (image: ProductImageDraft): Promise<File> => {
    const workspaceId = this.workspaceId();
    if (!workspaceId)
      throw new Error('Das Foto kann diesem Arbeitsbereich nicht zugeordnet werden.');
    const blob = await this.photoSource.read(image.key, {
      workspaceId,
      connectionId: this.connectionId(),
      entryId: this.entryId(),
    });
    const extension =
      blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], 'vinted-foto.' + extension, { type: blob.type });
  };
  readonly selectedPhoto = signal<string | null>(null);
  readonly description = signal<VintedListingDescription | null>(null);
  readonly loading = signal(true);
  readonly editing = signal(false);
  readonly busy = signal(false);
  readonly photoStudioOpen = signal(false);
  readonly photoStudioScope = computed(
    () => {
      const workspaceId = this.workspaceId();
      const entry = this.entry();
      return workspaceId && entry?.workspaceId === workspaceId
        ? { workspaceId, connectionId: entry.connectionId, entryId: entry.id }
        : null;
    },
    {
      equal: (a, b) =>
        a?.workspaceId === b?.workspaceId &&
        a?.connectionId === b?.connectionId &&
        a?.entryId === b?.entryId,
    },
  );

  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly favoriteDiscount = signal<ListingFavoriteDiscount | null>(null);
  readonly favoriteDiscountPercent = signal<number | null>(null);
  private readonly favoriteDiscountLoading = signal(false);
  readonly favoriteDiscountError = signal<string | null>(null);
  private readonly favoriteDiscountChanged = computed(() => {
    const discount = this.favoriteDiscount();
    return !!discount?.enabled && this.favoriteDiscountPercent() !== discount.discountPercent;
  });
  readonly metricDisplay = createVintedListingMetricDisplay(this.store, () =>
    this.entry() ? [this.entry()!] : [],
  );
  readonly form = this.builder.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(120)]],
    description: ['', [Validators.maxLength(2000)]],
    price: ['', [Validators.required, Validators.pattern(/^\s*\d{1,6}(?:[,.]\d{1,2})?\s*$/)]],
    categoryId: [''],
    accessory_department: [''],
    brand: [''],
    size: [''],
    condition: [''],
    package: [''],
    // Mehrfachauswahl als Bezeichnungen, getrennt wie in der gemeinsamen Auswahlbox.
    color: [''],
    material: [''],
  });
  private readonly formChanges = toSignal(this.form.valueChanges);
  private readonly listingToolContent = computed(() => {
    this.formChanges();
    const values = this.form.getRawValue();
    const stored = this.editingSnapshot()?.content ?? this.entry()?.listingContent;
    const label = (field: VintedListingEditField, value: string) =>
      value ? (this.options(field).find((option) => option.value === value)?.label ?? '') : '';
    const multiple = (value: string) => value.split(' · ').filter(Boolean);
    return {
      ...emptyVintedListingContent(),
      ...stored,
      title: values.title,
      description: values.description,
      priceCents: vintedListingPriceCents(values.price),
      categoryId: Number(values.categoryId) || null,
      brandId: Number(values.brand) || null,
      brandLabel: this.editingSnapshot()
        ? this.brandLabel()
        : stored?.brandLabel || this.entry()?.brand || '',
      sizeId: Number(values.size) || null,
      sizeLabel: this.editingSnapshot()
        ? label('size', values.size)
        : stored?.sizeLabel || this.entry()?.size || '',
      conditionId: Number(values.condition) || null,
      conditionLabel: this.editingSnapshot()
        ? label('condition', values.condition)
        : stored?.conditionLabel || '',
      packageSizeId: Number(values.package) || null,
      colorIds: [],
      colorLabels: multiple(values.color),
      materialIds: [],
      materialLabels: multiple(values.material),
    };
  });
  readonly listingAiScope = computed(() => {
    const { title, description } = this.listingToolContent();
    return JSON.stringify([this.photoStudioScope(), this.loadedSelection(), title, description]);
  });
  readonly listingAiInput = computed<ListingAiInput | null>(() => {
    const scope = this.photoStudioScope();
    if (!scope || !this.editing()) return null;
    const content = this.listingToolContent();
    return {
      workspaceId: scope.workspaceId,
      mode: content.title.trim() && content.description.trim() ? 'optimize' : 'complete',
      textOnly: true,
      content,
      photos: [],
      photoScope: null,
      categories: [],
      connectionId: scope.connectionId,
    };
  });
  readonly listingHealth = computed(() =>
    evaluateVintedListingHealth({
      content: this.listingToolContent(),
      photoCount: this.photos().length,
      fieldErrors: this.fieldErrors(),
      accountIssue: null,
      schema: this.editingSnapshot()?.schema ?? null,
      brandAvailable: this.brandAvailable(),
      relisting: !this.editingSnapshot(),
    }),
  );

  applyListingAi({ title, description }: ListingAiPatch): void {
    if (!this.listingAiInput() || this.busy()) return;
    if (title) {
      this.form.controls.title.markAsDirty();
      this.form.controls.title.setValue(title);
    }
    if (description) {
      this.form.controls.description.markAsDirty();
      this.form.controls.description.setValue(description);
    }
  }

  focusListingCheckField(field: string): void {
    const target = Array.from(
      this.host?.nativeElement.querySelectorAll<HTMLElement>('[data-listing-check-field]') ?? [],
    ).find((element) => element.dataset['listingCheckField'] === field);
    const control = target?.querySelector<HTMLElement>(
      'button:not(:disabled), input:not([hidden]):not([type="hidden"]):not(:disabled), textarea:not(:disabled)',
    );
    control?.focus();
  }

  openPhotoStudio(): void {
    if (this.editing() && this.photoStudioScope() && this.photos().length && !this.busy())
      this.photoStudioOpen.set(true);
  }

  closePhotoStudio(): void {
    this.photoStudioOpen.set(false);
    afterNextRender(
      () =>
        this.host?.nativeElement
          .querySelector<HTMLElement>('[data-photo-studio-opener] button')
          ?.focus(),
      { injector: this.injector },
    );
  }

  readonly favoriteDiscountPriceCents = computed(() => {
    if (!this.editing()) return null;
    this.formChanges();
    return vintedListingPriceCents(this.form.controls.price.value);
  });
  /** Gespeicherte Angaben und lokale Auswahlwerte der laufenden Bearbeitung. */
  readonly current = signal<VintedListingEditSnapshot | null>(null);
  private initialFields: ReturnType<typeof this.form.getRawValue> | null = null;
  private readonly categoryDrafts = new Map<
    number,
    {
      snapshot: VintedListingEditSnapshot;
      fields: Record<VintedListingEditField, string>;
      extras: Readonly<Record<string, string>>;
      pendingBrandText: string | null;
    }
  >();
  private categoryRequest = 0;
  private readonly confirmedBrands = new Map<string, string>();
  private readonly manuallyClearedFields = new Set<VintedListingEditField>();
  private readonly manuallyClearedExtras = new Set<string>();
  readonly categoryChanged = computed(() => this.categoryEdit() !== null);
  readonly categoryFieldsUnavailable = computed(() => {
    this.formChanges();
    return (
      this.categoryLoading() ||
      this.form.controls.categoryId.value !==
        String(this.editingSnapshot()?.content.categoryId ?? '')
    );
  });
  readonly choiceFields = computed(() =>
    (
      [
        ['accessory_department', 'Zielgruppe'],
        ['brand', 'Marke'],
        ['size', 'Größe'],
        ['condition', 'Zustand'],
        ['package', 'Paketgröße'],
      ] as const
    ).flatMap(([field, label]) => {
      const options = this.options(field);
      const present = this.categoryEdit()?.schema.fields.some((group) => group.field === field);
      return options.length || present ? [{ field, label, options }] : [];
    }),
  );
  /** Merkmale des Artikels; die Paketgröße steht bei Preis und Versand. */
  readonly articleChoiceFields = computed(() =>
    this.choiceFields().filter((choice) => choice.field !== 'package' && choice.field !== 'brand'),
  );
  /** Die Marke wird gesucht; Vinteds Formular kennt nur die bisherige und vorgeschlagene Marken. */
  readonly brandScope = computed(() => JSON.stringify([this.connectionId(), this.entryId()]));
  /** Ob die Kategorie bei Vinted eine Marke hat; Bücher oder Videospiele haben keine. */
  readonly brandAvailable = computed(
    () => this.editingSnapshot()?.schema.fields.some((field) => field.field === 'brand') ?? true,
  );
  /** Zusatzfelder der Kategorie aus dem Vinted-Katalog, etwa Rocklänge oder Maße. */
  readonly extraFields = computed(() =>
    this.categoryFields.extraFields(this.editingSnapshot()?.content.categoryId),
  );
  private readonly extraValues = signal<{
    readonly categoryId: number;
    readonly values: Readonly<Record<string, string>>;
  } | null>(null);
  /** Zusatzangaben des Inserats mit den Änderungen dieser Bearbeitung. */
  readonly extraAttributes = computed(() => {
    const snapshot = this.editingSnapshot();
    const changed = this.extraValues();
    return withVintedListingExtraValues(
      snapshot?.content.attributes ?? {},
      changed && changed.categoryId === snapshot?.content.categoryId ? changed.values : {},
    );
  });
  readonly extraErrors = computed(() =>
    vintedListingExtraFieldErrors(this.extraFields(), this.extraAttributes()),
  );
  readonly titleLimit = computed(() =>
    Math.min(120, this.editingSnapshot()?.schema.titleMaxLength ?? 120),
  );
  readonly descriptionLimit = computed(() =>
    Math.min(2000, this.editingSnapshot()?.schema.descriptionMaxLength ?? 2000),
  );
  readonly fieldErrors = computed(() => {
    this.formChanges();
    const errors: Record<string, string> = {};
    if (!this.editing()) return errors;
    const values = this.form.getRawValue();
    if (!values.title.trim()) errors['title'] = 'Gib einen Titel ein.';
    else if (values.title.length > this.titleLimit())
      errors['title'] = `Kürze den Titel auf höchstens ${this.titleLimit()} Zeichen.`;
    if (!values.description.trim() && this.current())
      errors['description'] = 'Gib eine Beschreibung ein.';
    else if (values.description.length > this.descriptionLimit())
      errors['description'] =
        `Kürze die Beschreibung auf höchstens ${this.descriptionLimit()} Zeichen.`;
    if (vintedListingPriceCents(values.price) === null)
      errors['price'] = 'Gib einen gültigen Verkaufspreis ein.';
    if (this.current() && !values.categoryId) errors['category'] = 'Wähle eine Kategorie.';
    else {
      for (const { field, label } of this.choiceFields())
        if (!values[field] && (this.categoryChanged() || Boolean(this.initialFields?.[field])))
          errors[field] = 'Bitte ergänze das Feld „' + label + '“.';
      if (this.categoryChanged()) {
        const missing = (['condition', 'package'] as const).filter(
          (field) => !this.choiceFields().some((choice) => choice.field === field),
        );
        if (missing.length)
          errors['category'] =
            'Für diese Kategorie fehlt die Auswahl für ' +
            missing
              .map((field) => (field === 'condition' ? 'Zustand' : 'Paketgröße'))
              .join(' und ') +
            '.';
      }
    }
    return errors;
  });
  changeExtras(values: Readonly<Record<string, string>>): void {
    const categoryId = this.editingSnapshot()?.content.categoryId;
    if (!this.editing() || this.busy() || !categoryId) return;
    const before = this.extraAttributes();
    for (const field of this.extraFields()) {
      const next = values[field.key] ?? '';
      if (next) this.manuallyClearedExtras.delete(field.key);
      else if (before[field.key]) this.manuallyClearedExtras.add(field.key);
    }
    this.extraValues.set({ categoryId, values });
  }
  private readonly brandValue = signal('');
  readonly brandLabel = computed(
    () =>
      this.options('brand').find((option) => option.value && option.value === this.brandValue())
        ?.label ?? '',
  );
  readonly savedBrand = computed<VintedListingBrandSelection | null>(() => {
    const value = this.brandValue();
    const label = this.brandLabel();
    return label && this.confirmedBrands.get(value) === label
      ? { brandId: value === 'none' ? null : Number(value), brandLabel: label }
      : null;
  });
  /** Ein getippter Name ohne Treffer aus der Suche ist noch keine Vinted-Marke. */
  readonly pendingBrandText = signal<string | null>(null);
  readonly brandPending = computed(() => this.pendingBrandText() !== null);
  readonly packageChoice = computed(
    () => this.choiceFields().find((choice) => choice.field === 'package') ?? null,
  );
  private readonly hasListingChanges = computed(() => {
    if (!this.editing()) return false;
    this.formChanges();
    const rawFields = this.form.getRawValue();
    const fields = { ...rawFields, price: rawFields.price.trim() };
    const initial = this.initialFields;
    const extraValues = this.extraValues();
    const storedAttributes = this.editingSnapshot()?.content.attributes;
    return (
      this.brandPending() ||
      this.arrangedPhotos() !== null ||
      Object.keys(this.croppedPhotos()).length > 0 ||
      Object.entries(extraValues?.values ?? {}).some(
        ([key, value]) => (storedAttributes?.[key] ?? '') !== value,
      ) ||
      (Object.keys(fields) as (keyof typeof fields)[]).some((key) => {
        if (key === 'color' || key === 'material')
          return (
            fields[key].split(' · ').sort().join(' · ') !==
            initial?.[key].split(' · ').sort().join(' · ')
          );
        if (key === 'price') return fields.price.trim() !== initial?.price.trim();
        return fields[key] !== initial?.[key];
      })
    );
  });
  readonly isDiscountOnlyEdit = computed(
    () => this.favoriteDiscountChanged() && !this.hasListingChanges(),
  );
  readonly canSave = computed(() => {
    this.formChanges();
    if (!this.editing() || !this.entry() || this.busy() || this.photoStudioOpen()) return false;
    const discount = this.favoriteDiscountPercent();
    if (discount !== null && !validateFavoriteOffer({ type: 'percentage', value: discount }))
      return false;
    return (
      this.isDiscountOnlyEdit() ||
      ((this.hasListingChanges() || this.favoriteDiscountChanged()) &&
        !this.form.invalid &&
        Object.keys(this.fieldErrors()).length === 0 &&
        !this.categoryLoading() &&
        !this.brandPending() &&
        Object.keys(this.extraErrors()).length === 0 &&
        this.form.controls.categoryId.value ===
          String(this.editingSnapshot()?.content.categoryId ?? ''))
    );
  });
  readonly editStatus = computed(() =>
    this.categoryLoading()
      ? 'Kategorie wird geladen …'
      : this.busy()
        ? 'Rabatt wird gespeichert …'
        : '',
  );
  readonly multipleFields = computed(() =>
    (
      [
        ['color', 'Farben', 2],
        ['material', 'Material', 3],
      ] as const
    ).flatMap(([field, label, max]) => {
      const options = this.multipleOptions(field).map((option) => option.label);
      return options.length ? [{ field, label, max, options }] : [];
    }),
  );
  private requestVersion = 0;
  private requestKey = '';
  private routeKey = '';
  private selected = false;
  private destroyed = false;

  constructor() {
    this.form.controls.categoryId.valueChanges.pipe(takeUntilDestroyed()).subscribe((id) => {
      void this.changeCategory(id);
    });
    this.destroy.onDestroy(() => {
      this.destroyed = true;
      this.requestVersion++;
    });
    effect(() => {
      const connectionId = this.connectionId();
      const entryId = this.entryId();
      const accounts = this.store.connections();
      const selected = this.store.selectedConnection();
      const selection = this.store.selectionVersion();
      const loading = this.store.loading();
      const routeKey = JSON.stringify([connectionId, entryId]);
      untracked(() => {
        if (this.routeKey !== routeKey) {
          this.routeKey = routeKey;
          this.selected = false;
          this.requestKey = '';
          this.reset();
        }
        if (!accounts.length) return;
        if (!accounts.some((account) => account.connectionId === connectionId)) {
          void this.router.navigate(['/marketplaces/vinted/listings']);
          return;
        }
        if (selected?.connectionId !== connectionId) {
          if (loading) return;
          if (!this.selected)
            void this.store.selectConnection(connectionId, !this.accountView.showAllAccounts());
          else void this.router.navigate(['/marketplaces/vinted/listings']);
          return;
        }
        this.selected = true;
        const key = JSON.stringify([connectionId, entryId, selection]);
        if (key === this.requestKey) return;
        this.requestKey = key;
        this.reset();
        this.loadedSelection.set(selection);
        const version = this.requestVersion;
        const known = this.store.snapshot()?.publications.items.find((item) => item.id === entryId);
        if (known) this.showEntry(known, version);
        else void this.load(version, connectionId, entryId);
      });
    });
    effect(() => {
      // Echte Auswahlwerte der Kategorie früh laden, damit Bearbeiten sofort vollständig öffnet.
      const categoryId = this.entry()?.listingContent?.categoryId;
      const connectionId = this.connectionId();
      untracked(() => void this.categoryFields.load(connectionId, categoryId));
    });
    effect(() => {
      const entry = this.entry();
      if (!this.editRequested() || this.loading() || this.editing() || !entry) return;
      untracked(() => void this.openRequestedEdit(entry));
    });
    effect(() => {
      const snapshot = this.store.snapshot();
      const id = this.entryId();
      const selected = this.loadedSelection();
      const version = this.store.selectionVersion();
      untracked(() => {
        if (!snapshot || snapshot.connectionId !== this.connectionId() || selected !== version)
          return;
        const item = snapshot.publications.items.find((entry) => entry.id === id);
        if (!item || !this.loadedEntry()) return;
        this.loadedEntry.set(item);
        const description = this.store.cachedListingDescription(this.connectionId(), item);
        if (description) this.description.set(description);
      });
    });
  }

  private async openRequestedEdit(entry: MarketplaceEntry): Promise<void> {
    const version = this.requestVersion;
    if (this.preparingEditVersion === version) return;
    this.preparingEditVersion = version;
    await this.categoryFields
      .load(this.connectionId(), entry.listingContent?.categoryId)
      .catch(() => null);
    if (this.preparingEditVersion === version) this.preparingEditVersion = null;
    // Der Kontoabgleich kann das Objekt austauschen, während dasselbe Inserat geöffnet bleibt.
    if (!this.isCurrent(version) || this.entry()?.id !== entry.id || !this.editRequested()) return;
    this.edit();
    if (!this.editing() || this.queryParams().get('edit') !== '1') return;
    // Den alten Listenparameter erst verbrauchen, wenn die Maske geöffnet ist.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { edit: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private reset(): void {
    this.requestVersion++;
    this.editDismissed.set(false);
    this.loadedEntry.set(null);
    this.selectedPhoto.set(null);
    this.description.set(null);
    this.loading.set(true);
    this.editing.set(false);
    this.busy.set(false);
    this.error.set(null);
    this.notice.set(null);
    this.form.reset();
    this.current.set(null);
    this.initialFields = null;
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
  }
  private options(field: VintedListingEditField): SelectOption[] {
    const current = this.editingSnapshot();
    if (!current) return [];
    const options = vintedListingEditOptions(current.schema, field);
    // Ein bei Vinted leeres Merkmal darf leer bleiben; ein gesetztes wird nicht stillschweigend entfernt.
    return !this.categoryChanged() &&
      options.length &&
      !vintedListingEditSelection(current)[field]?.length
      ? [{ value: '', label: 'Nicht angegeben' }, ...options]
      : [...options];
  }
  /** Übernimmt Reihenfolge und Auswahl aus dem Bildeditor; nur bekannte Vinted-Fotos zählen. */
  onPhotoDraftsChanged(drafts: readonly ProductImageDraft[]): void {
    const current = this.current();
    if (!current || !this.canArrangePhotos()) return;
    const next = drafts.map((draft) => draft.key).filter((url) => current.photoUrls.includes(url));
    if (next.length < 1 || new Set(next).size !== next.length) return;
    const unchanged =
      next.length === current.photoUrls.length &&
      next.every((url, index) => url === current.photoUrls[index]);
    this.arrangedPhotos.set(unchanged ? null : next);
    // Entfernte Fotos verlieren ihren Ausschnitt; ein voller Ausschnitt ohne Drehung zählt nicht.
    this.croppedPhotos.set(
      Object.fromEntries(
        drafts
          .filter((draft) => next.includes(draft.key) && isRealCrop(draft.crop))
          .map((draft) => [draft.key, draft]),
      ),
    );
  }
  private multipleOptions(field: 'color' | 'material'): readonly SelectOption[] {
    const current = this.editingSnapshot();
    return current ? vintedListingEditOptions(current.schema, field) : [];
  }
  /** Gewählte Kennungen als Bezeichnungen für die Auswahlbox. */
  private labelsOf(field: 'color' | 'material', values: readonly string[]): string {
    const options = this.multipleOptions(field);
    return values
      .flatMap((value) => options.find((option) => option.value === value)?.label ?? [])
      .join(' · ');
  }
  private isCurrent(version: number): boolean {
    return (
      !this.destroyed &&
      version === this.requestVersion &&
      this.store.canManage() &&
      this.loadedSelection() === this.store.selectionVersion() &&
      this.store.selectedConnection()?.connectionId === this.connectionId()
    );
  }
  private showEntry(entry: MarketplaceEntry | null, version: number): void {
    if (!this.isCurrent(version)) return;
    this.loadedEntry.set(entry);
    this.selectedPhoto.set(entry?.imageUrls?.[0] ?? entry?.imageUrl ?? null);
    this.loading.set(false);
    if (!entry) return;
    const description = this.store.cachedListingDescription(this.connectionId(), entry);
    if (description) this.description.set(description);
  }
  private async load(version: number, connectionId: string, entryId: string): Promise<void> {
    try {
      this.showEntry(await this.store.readPublication(connectionId, entryId), version);
    } catch {
      if (this.isCurrent(version)) this.error.set('Das Inserat konnte nicht geladen werden.');
    } finally {
      if (this.isCurrent(version)) this.loading.set(false);
    }
  }
  cancelEdit(): void {
    if (this.busy()) return;
    // Ohne Detailansicht führt Abbrechen immer zurück in die Liste.
    this.editDismissed.set(true);
    const returnLink = this.returnLink();
    this.requestVersion++;
    this.editing.set(false);
    this.current.set(null);
    this.initialFields = null;
    this.error.set(null);
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
    void this.router.navigate([returnLink]);
  }
  private resetFavoriteDiscount(): void {
    this.favoriteDiscount.set(null);
    this.favoriteDiscountPercent.set(null);
    this.favoriteDiscountLoading.set(false);
    this.favoriteDiscountError.set(null);
  }

  async loadFavoriteDiscount(): Promise<void> {
    const entry = this.entry();
    if (
      !this.editing() ||
      this.favoriteDiscountLoading() ||
      !entry?.externalId ||
      entry.publicationState === 'draft'
    )
      return;
    const version = this.requestVersion;
    const isCurrentEdit = () =>
      this.isCurrent(version) && this.editing() && this.entry()?.id === entry.id;
    this.favoriteDiscountLoading.set(true);
    this.favoriteDiscountError.set(null);
    try {
      const discount = await this.favoriteMessages.readListingDiscount(entry, entry.externalId);
      if (!isCurrentEdit()) return;
      this.favoriteDiscount.set(discount);
      this.favoriteDiscountPercent.set(discount.discountPercent);
    } catch {
      if (isCurrentEdit())
        this.favoriteDiscountError.set('Der Rabatt konnte nicht geladen werden.');
    } finally {
      if (isCurrentEdit()) this.favoriteDiscountLoading.set(false);
    }
  }
  /** Öffnet ausschließlich den gespeicherten Stand; der Anbieter wird erst beim Speichern gelesen. */
  edit(): void {
    const entry = this.entry();
    if (this.busy() || this.editing() || !entry) return;
    this.requestVersion++;
    this.error.set(null);
    this.notice.set(null);
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
    const current = storedVintedListingEdit(
      entry,
      this.description()?.description ?? null,
      this.categoryFields.fields(this.connectionId(), entry.listingContent?.categoryId),
    );
    this.current.set(current);
    this.categoryEdit.set(null);
    this.categoryDrafts.clear();
    this.confirmedBrands.clear();
    this.manuallyClearedFields.clear();
    this.manuallyClearedExtras.clear();
    if (current && validVintedListingBrand(current.content))
      this.confirmedBrands.set(
        vintedListingBrandValue(current.content),
        current.content.brandLabel,
      );
    this.categoryLoading.set(false);
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    const selection = current ? vintedListingEditSelection(current) : null;
    this.form.reset(
      {
        // Dieselbe Grundlage wie der Vergleich beim Speichern; sonst gilt ein unveränderter Text als
        // geändert und eine abweichende Quelle (Kontoabgleich statt Inhalt) meldet einen Konflikt.
        title: current?.content.title ?? entry.title,
        description:
          current?.content.description ??
          this.description()?.description ??
          entry.listingContent?.description ??
          '',
        price:
          current?.content.priceCents !== null && current?.content.priceCents !== undefined
            ? vintedListingPriceText(current.content.priceCents)
            : entry.price === null
              ? ''
              : vintedListingPriceText(Math.round(entry.price * 100)),
        categoryId: String(current?.content.categoryId ?? ''),
        accessory_department: selection?.accessory_department ?? '',
        brand: selection?.brand ?? '',
        size: selection?.size ?? '',
        condition: selection?.condition ?? '',
        package: selection?.package ?? '',
        color: selection ? this.labelsOf('color', selection.color) : '',
        material: selection ? this.labelsOf('material', selection.material) : '',
      },
      { emitEvent: false },
    );
    this.initialFields = this.form.getRawValue();
    this.extraValues.set(null);
    this.brandValue.set(this.form.controls.brand.value);
    this.pendingBrandText.set(null);
    this.editing.set(true);
    void this.loadFavoriteDiscount();
  }
  private async changeCategory(id: string | null): Promise<void> {
    if (!this.editing() || this.busy()) return;
    const current = this.current();
    if (!current) return;
    const original = id === String(current.content.categoryId);
    const version = this.requestVersion;
    const request = ++this.categoryRequest;
    this.error.set(null);
    if (!id) {
      this.categoryLoading.set(false);
      return;
    }
    const stillSelected = () =>
      this.isCurrent(version) &&
      this.categoryRequest === request &&
      this.form.controls.categoryId.value === id;
    this.categoryLoading.set(true);
    try {
      const target = original ? current : await this.readCategoryForEdit(Number(id), current);
      if (stillSelected()) this.applyCategory(target, original);
    } catch (error) {
      if (stillSelected())
        this.error.set(
          error instanceof Error ? error.message : 'Die Kategorie konnte nicht geladen werden.',
        );
    } finally {
      if (stillSelected()) this.categoryLoading.set(false);
    }
  }

  private async readCategoryForEdit(
    id: number,
    current: VintedListingEditSnapshot,
  ): Promise<VintedListingEditSnapshot> {
    const category = this.sellingCategories.get(id);
    if (!category) throw new Error('Suche die gewünschte Kategorie und wähle sie aus.');
    const schema = await this.categoryApi.read(this.connectionId(), id, {
      categoryLabel: category.title,
    });
    return {
      photoUrls: current.photoUrls,
      schema: {
        ...schema,
        // Markierungen aus dem Katalog sind Vorschläge, keine Auswahl dieses Inserats.
        fields: schema.fields.map((group) => ({
          ...group,
          choices: group.choices.map((choice) => ({ ...choice, selected: false })),
        })),
      },
      content: {
        ...emptyVintedListingContent(),
        aiPhoto: current.content.aiPhoto,
        currency: current.content.currency,
        title: current.content.title,
        description: current.content.description,
        priceCents: current.content.priceCents,
        categoryId: id,
        categoryLabel: category.path,
      },
    };
  }

  private applyCategory(target: VintedListingEditSnapshot, original: boolean): void {
    const source = this.editingSnapshot();
    const categoryId = target.schema.categoryId;
    if (!source || source.schema.categoryId === categoryId) return;
    const values = this.form.getRawValue();
    const pendingBrandText = this.pendingBrandText();
    if (pendingBrandText !== null) values.brand = '';
    const attributes = this.extraAttributes();
    this.categoryDrafts.set(source.schema.categoryId, {
      snapshot: source,
      fields: values,
      extras: attributes,
      pendingBrandText,
    });
    const originalCategoryId = this.current()!.schema.categoryId;
    const retained = transferVintedListingChoices(
      source,
      target,
      values,
      this.confirmedBrands,
      originalCategoryId,
    );
    const previous = this.categoryDrafts.get(categoryId);
    // Bei der Rückkehr auch Werte wiederherstellen, die in der Zwischenkategorie wegfielen.
    if (previous) {
      const restored = transferVintedListingChoices(
        previous.snapshot,
        retained.snapshot,
        previous.fields,
        this.confirmedBrands,
        originalCategoryId,
      );
      retained.snapshot = restored.snapshot;
      const inSource = transferVintedListingChoices(
        restored.snapshot,
        source,
        restored.fields,
        this.confirmedBrands,
        originalCategoryId,
      );
      for (const field of Object.keys(retained.fields) as VintedListingEditField[]) {
        if (field === 'color' || field === 'material') {
          retained.fields[field] = [
            ...new Set([
              ...retained.fields[field].split(' · ').filter(Boolean),
              ...inSource.unavailable[field],
            ]),
          ]
            .slice(0, field === 'color' ? 2 : 3)
            .join(' · ');
        } else if (!retained.fields[field] && !this.manuallyClearedFields.has(field)) {
          retained.fields[field] = restored.fields[field];
        }
      }
    }
    const targetExtraFields = this.categoryFields.extraFields(categoryId);
    const extras = transferVintedListingExtraValues(
      attributes,
      targetExtraFields,
      previous && {
        values: previous.extras,
        sourceFields: this.extraFields(),
        clearedKeys: this.manuallyClearedExtras,
      },
    );
    if (original)
      for (const field of targetExtraFields) {
        if (target.content.attributes[field.key] && !extras[field.key]) extras[field.key] = '';
      }
    this.extraValues.set({ categoryId, values: extras });
    const brandText = target.schema.fields.some((group) => group.field === 'brand')
      ? (pendingBrandText ?? (!this.brandAvailable() ? (previous?.pendingBrandText ?? null) : null))
      : null;
    if (brandText !== null) retained.fields.brand = '';
    if (original) this.current.set(retained.snapshot);
    this.categoryEdit.set(original ? null : retained.snapshot);
    this.form.patchValue(retained.fields);
    this.brandValue.set(retained.fields.brand);
    this.pendingBrandText.set(brandText);
  }
  editBrand(label: string): void {
    if (!this.editing()) return;
    const emptyAllowed = !this.categoryChanged() && !this.initialFields?.brand;
    this.pendingBrandText.set(
      label === this.brandLabel() && (label !== '' || emptyAllowed) ? null : label,
    );
    if (!label) {
      if (!emptyAllowed) this.manuallyClearedFields.add('brand');
      this.form.controls.brand.setValue('');
      this.brandValue.set('');
    }
  }
  selectBrand(selection: VintedListingBrandSelection): void {
    if (!this.editing() || this.busy()) return;
    if (!this.categoryChanged())
      this.current.update((snapshot) => snapshot && withVintedListingBrand(snapshot, selection));
    this.categoryEdit.update((snapshot) => snapshot && withVintedListingBrand(snapshot, selection));
    const value = vintedListingBrandValue(selection);
    this.confirmedBrands.set(value, selection.brandLabel);
    this.manuallyClearedFields.delete('brand');
    this.form.controls.brand.setValue(value);
    this.form.controls.brand.markAsDirty();
    this.brandValue.set(value);
    this.pendingBrandText.set(null);
  }
  /** Laufende Speicherung im Hintergrund; die Ansicht ist dann bereits geschlossen. */
  savingTask: Promise<void> | null = null;

  /** Speichert den Rabatt in Flipbase und übergibt Inseratänderungen an die Aktionsübersicht. */
  async save(): Promise<void> {
    const discountOnly = this.isDiscountOnlyEdit();
    if ((this.form.invalid && !discountOnly) || this.busy() || !this.canSave()) {
      this.form.markAllAsTouched();
      return;
    }
    const entry = this.entry();
    if (!entry) return;
    const task = discountOnly ? null : this.saveTask();
    this.error.set(null);
    this.notice.set(null);
    if (task && this.showRunningActionError(entry)) return;
    const discount = this.favoriteDiscount();
    if (discount?.enabled && this.favoriteDiscountChanged() && entry.externalId) {
      const version = this.requestVersion;
      const percent = this.favoriteDiscountPercent();
      this.busy.set(true);
      this.favoriteDiscountError.set(null);
      try {
        await this.favoriteMessages.saveListingDiscount(entry, entry.externalId, percent);
        if (!this.isCurrent(version) || this.entry()?.id !== entry.id) return;
        this.favoriteDiscount.set({ ...discount, discountPercent: percent });
        this.toast.success('Rabatt gespeichert', entry.title);
      } catch {
        if (this.isCurrent(version))
          this.favoriteDiscountError.set('Der Rabatt konnte nicht gespeichert werden.');
        return;
      } finally {
        if (this.isCurrent(version)) this.busy.set(false);
      }
      if (task && this.showRunningActionError(entry)) return;
    }
    const returnLink = this.returnLink();
    this.editDismissed.set(true);
    this.editing.set(false);
    this.current.set(null);
    this.arrangedPhotos.set(null);
    this.croppedPhotos.set({});
    this.photoStudioOpen.set(false);
    this.resetFavoriteDiscount();
    if (task) this.savingTask = this.operations.updateListing(entry, task).catch(() => undefined);
    await this.router.navigate([returnLink]);
  }

  private showRunningActionError(entry: MarketplaceEntry): boolean {
    if (!this.operations.isRunning(entry)) return false;
    this.error.set(
      'Für dieses Inserat läuft bereits eine Aktion. Warte, bis sie abgeschlossen ist.',
    );
    return true;
  }

  /** Hält alle Eingaben fest, damit das Speichern unabhängig von dieser Ansicht weiterläuft. */
  private saveTask(): () => Promise<void> {
    const store = this.store;
    const connectionId = this.connectionId();
    const entryId = this.entryId();
    const current = this.current();
    const rawFields = this.form.getRawValue();
    const fields = { ...rawFields, price: rawFields.price.trim() };
    const initial = this.initialFields;
    const categoryEdit = this.categoryEdit();
    const extras = this.extraValues();
    const arranged = this.arrangedPhotos();
    const desired = arranged ?? current?.photoUrls ?? [];
    const crops = Object.fromEntries(
      Object.entries(this.croppedPhotos()).flatMap(([url, draft]) =>
        desired.includes(url) && draft.crop
          ? [
              [
                url,
                (({ x, y, width, height, rotation }) => ({ x, y, width, height, rotation }))(
                  draft.crop,
                ),
              ],
            ]
          : [],
      ),
    );
    const cropped = Object.keys(crops).length > 0;
    const intent = {
      base: current,
      fields,
      initialFields: initial,
      categoryEdit,
      extras,
      photos:
        (arranged || cropped) && current
          ? { base: current.photoUrls, desired, ...(cropped ? { crops } : {}) }
          : null,
    };
    return () => store.saveListingIntent(connectionId, entryId, intent);
  }
}

/** Ein Ausschnitt, der das Foto tatsächlich verändert. */
function isRealCrop(crop: ImageCrop | null | undefined): crop is ImageCrop {
  return (
    !!crop && (crop.rotation !== 0 || crop.x > 0 || crop.y > 0 || crop.width < 1 || crop.height < 1)
  );
}
