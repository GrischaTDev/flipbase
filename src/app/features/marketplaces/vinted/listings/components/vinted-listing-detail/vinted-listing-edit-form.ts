import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { computed, inject, signal, type Signal, type WritableSignal } from '@angular/core';
import { FormBuilder, Validators } from '@angular/forms';
import type { SelectOption } from '../../../../../../shared/components/custom-select/custom-select.component';
import { VintedListingBrandProtection } from '../../services/vinted-listing-brand-protection';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import {
  validVintedListingBrand,
  type VintedListingBrandSelection,
} from '../../models/vinted-listing-brand-selection';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import {
  transferVintedListingChoices,
  transferVintedListingExtraValues,
} from '../../models/vinted-listing-category-change';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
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
import {
  vintedListingExtraFieldErrors,
  withVintedListingExtraValues,
} from '../../models/vinted-listing-catalog-fields';

export class VintedListingEditForm {
  private readonly builder = inject(FormBuilder);
  private readonly categoryApi = inject(VintedListingCategoryService);
  readonly categoryFields = inject(VintedCategoryFieldStore);
  readonly colorSwatches = this.categoryFields.colorSwatches;
  readonly categoryLoading = signal(false);
  readonly categoryEdit = signal<VintedListingEditSnapshot | null>(null);
  readonly editingSnapshot = computed(() => this.categoryEdit() ?? this.current());
  private readonly sellingCategories = new Map<
    number,
    { id: number; title: string; path: string }
  >();
  readonly categorySource = computed(() => {
    const connectionId = this.listing.connectionId();
    this.sellingCategories.clear();
    const source = this.categoryApi.source(connectionId, (category) => {
      if (this.listing.connectionId() === connectionId)
        this.sellingCategories.set(category.id, category);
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
  readonly formChanges = toSignal(this.form.valueChanges);
  /** Gespeicherte Angaben und lokale Auswahlwerte der laufenden Bearbeitung. */
  readonly current = signal<VintedListingEditSnapshot | null>(null);
  initialFields: ReturnType<typeof this.form.getRawValue> | null = null;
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
  readonly brandScope = computed(() =>
    JSON.stringify([this.listing.connectionId(), this.listing.entryId()]),
  );
  /** Ob die Kategorie bei Vinted eine Marke hat; Bücher oder Videospiele haben keine. */
  readonly brandAvailable = computed(
    () => this.editingSnapshot()?.schema.fields.some((field) => field.field === 'brand') ?? true,
  );
  /** Zusatzfelder der Kategorie aus dem Vinted-Katalog, etwa Rocklänge oder Maße. */
  readonly extraFields = computed(() =>
    this.categoryFields.extraFields(this.editingSnapshot()?.content.categoryId),
  );
  readonly extraValues = signal<{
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
    if (!this.listing.editing()) return errors;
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
      if (this.protectedBrand() && this.savedBrand()?.brandId !== this.retainedBrandId())
        errors['brand'] =
          'Vinted lässt diese Marke hier nicht zu. Wähle eine andere passende Marke oder stelle den Artikel neu ein.';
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
    if (!this.listing.editing() || this.listing.busy() || !categoryId) return;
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
  private readonly protection = inject(VintedListingBrandProtection);
  readonly retainedBrandId = computed(() =>
    this.categoryChanged() ? null : (this.current()?.content.brandId ?? null),
  );
  readonly checkingBrand = computed(() => {
    const id = this.savedBrand()?.brandId;
    return !!id && id !== this.retainedBrandId() && this.protection.loadingId() === id;
  });
  readonly protectedBrand = computed(() =>
    this.protection.protectedBrand(this.savedBrand()?.brandId),
  );

  readonly brandPending = computed(() => this.pendingBrandText() !== null);
  readonly packageChoice = computed(
    () => this.choiceFields().find((choice) => choice.field === 'package') ?? null,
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

  options(field: VintedListingEditField): SelectOption[] {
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

  private async changeCategory(id: string | null): Promise<void> {
    if (!this.listing.editing() || this.listing.busy()) return;
    const current = this.current();
    if (!current) return;
    const original = id === String(current.content.categoryId);
    const currentRequest = this.listing.currentRequest();
    const request = ++this.categoryRequest;
    this.listing.error.set(null);
    if (!id) {
      this.categoryLoading.set(false);
      return;
    }
    const stillSelected = () =>
      currentRequest() &&
      this.categoryRequest === request &&
      this.form.controls.categoryId.value === id;
    this.categoryLoading.set(true);
    try {
      const target = original ? current : await this.readCategoryForEdit(Number(id), current);
      if (stillSelected()) this.applyCategory(target, original);
    } catch (error) {
      if (stillSelected())
        this.listing.error.set(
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
    const schema = await this.categoryApi.read(this.listing.connectionId(), id, {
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
    if (!this.listing.editing()) return;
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
    if (!this.listing.editing() || this.listing.busy()) return;
    if (
      selection.brandId !== this.retainedBrandId() &&
      this.protection.protectedBrand(selection.brandId)
    )
      return;
    if (
      this.editingSnapshot()
        ?.schema.fields.find((field) => field.field === 'brand')
        ?.choices.some((choice) => choice.id === selection.brandId && choice.disabled)
    )
      return;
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

  constructor(
    private readonly listing: {
      connectionId: Signal<string>;
      entryId: Signal<string>;
      editing: Signal<boolean>;
      busy: Signal<boolean>;
      error: WritableSignal<string | null>;
      currentRequest: () => () => boolean;
    },
  ) {
    this.form.controls.categoryId.valueChanges.pipe(takeUntilDestroyed()).subscribe((id) => {
      void this.changeCategory(id);
    });
  }

  startEdit(entry: MarketplaceEntry, description: string | null): void {
    const current = storedVintedListingEdit(
      entry,
      description ?? null,
      this.categoryFields.fields(this.listing.connectionId(), entry.listingContent?.categoryId),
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
    const selection = current ? vintedListingEditSelection(current) : null;
    this.form.reset(
      {
        // Dieselbe Grundlage wie der Vergleich beim Speichern; sonst gilt ein unveränderter Text als
        // geändert und eine abweichende Quelle (Kontoabgleich statt Inhalt) meldet einen Konflikt.
        title: current?.content.title ?? entry.title,
        description:
          current?.content.description ?? description ?? entry.listingContent?.description ?? '',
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
  }
}
