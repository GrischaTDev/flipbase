import { computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import type { VintedCategory } from '../../../../../../core/models/vinted-category.model';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import type { VintedPublicationCategories } from '../../services/vinted-category-catalog';
import { VintedCategoryFieldStore } from '../../services/vinted-category-field.store';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';
import {
  emptyVintedListingContent,
  missingVintedListingVariables,
  parseVintedListingContent,
  parseVintedListingPrice,
  type VintedListingContent,
} from '../../models/vinted-listing-content';
import { vintedListingCategorySource } from '../../models/vinted-listing-category-source';
import {
  applyVintedListingFieldSelection,
  type VintedListingFieldSelection,
  type VintedListingSelectionField,
} from '../../models/vinted-listing-field-selection';
import {
  validVintedListingBrand,
  type VintedListingBrandSelection,
} from '../../models/vinted-listing-brand-selection';
import { vintedListingAccountIssue } from '../../models/vinted-listing-editor-validation';
import {
  flipbaseVintedListingFields,
  flipbaseVintedStandardFields,
  prepareFlipbaseVintedListingContent,
  resolveScarfCategory,
  recommendedVintedPackageSizeId,
} from '../../models/flipbase-vinted-listing-form';
import { withVintedListingExtraValues } from '../../models/vinted-listing-catalog-fields';
import type { VintedListingEditorSession } from './vinted-listing-editor-session';

const textOptions = { nonNullable: true as const, validators: [Validators.maxLength(20000)] };
const labels = (text: string) =>
  text
    .split(/[,·]/)
    .map((value) => value.trim())
    .filter(Boolean);
export const sameListingValue = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

export class VintedListingDraftFields {
  private readonly store = inject(MarketplaceAccountStore);
  private readonly liveCategoryApi = inject(VintedListingCategoryService);
  private readonly categoryFields = inject(VintedCategoryFieldStore);
  private readonly preparedReads = inject(PreparedReadService);

  constructor(private readonly session: VintedListingEditorSession) {}

  readonly colorSwatches = this.categoryFields.colorSwatches;
  readonly categories = signal<readonly VintedCategory[]>([]);
  readonly publicationCategoryIds = signal<ReadonlySet<number>>(new Set());
  readonly categoryError = signal<string | null>(null);
  readonly categoryLoading = signal(false);
  readonly brandSelectionContext = signal<string | null>(null);
  readonly fieldSelection = signal<{
    readonly scopeKey: string;
    readonly connectionId: string;
    readonly categoryId: number;
    readonly content: VintedListingContent;
  } | null>(null);
  private readonly selectedFields = signal<
    (VintedListingFieldSelection & { localIds: boolean }) | null
  >(null);
  private readonly chosenPackageSizeId = signal<number | null | undefined>(undefined);
  private readonly selectedBrand = signal<
    (VintedListingBrandSelection & { categoryId: number | null }) | null
  >(null);
  private readonly lastConfirmedBrand = signal<VintedListingBrandSelection | null>(null);
  private brandEdited = false;
  readonly referenceContent = signal(emptyVintedListingContent());
  categoryOrigin: VintedListingContent | null = null;
  private previousCategoryId: number | null = null;
  readonly form = new FormGroup({
    aiPhoto: new FormControl(false, { nonNullable: true }),
    title: new FormControl('', textOptions),
    description: new FormControl('', textOptions),
    price: new FormControl('', textOptions),
    categoryId: new FormControl<string | null>(null),
    brand: new FormControl('', textOptions),
    size: new FormControl('', textOptions),
    condition: new FormControl('', textOptions),
    colors: new FormControl('', textOptions),
    materials: new FormControl('', textOptions),
    connectionId: new FormControl<string | null>(null),
  });
  readonly relistAccountOptions = computed(() =>
    this.store
      .connections()
      .filter(
        (account) =>
          account.marketplace === 'vinted' && account.workspaceId === this.session.workspaceId(),
      )
      .map((account) => ({
        value: account.connectionId,
        label: account.displayName,
        badge:
          account.accountBanned && account.status !== 'disconnected'
            ? { text: 'Konto gesperrt', tone: 'critical' as const }
            : undefined,
      })),
  );
  readonly accountOptions = computed(() => {
    // Löschen und neu veröffentlichen geht nur im Konto des bisherigen Inserats.
    const source = this.session.relistingListing() ? this.session.sourceListing() : null;
    if (source)
      return this.relistAccountOptions().filter((option) => option.value === source.connectionId);
    return [{ value: null, label: 'Noch kein Konto auswählen' }, ...this.relistAccountOptions()];
  });
  /** Bei nur einem hinterlegten Konto steht das Ziel fest, sonst wählt der Nutzer es selbst. */
  readonly onlyAccount = computed(() => {
    const accounts = this.store
      .connections()
      .filter((account) => account.workspaceId === this.session.workspaceId());
    return accounts.length === 1 ? accounts[0] : null;
  });
  readonly accountChoiceVisible = computed(
    () =>
      !this.onlyAccount() ||
      this.selectedAccount()?.connectionId !== this.onlyAccount()?.connectionId ||
      (this.session.publicationAttempted() && !!this.accountIssue()),
  );
  readonly selectedAccount = computed(() => {
    this.session.changed();
    return this.store
      .connections()
      .find((account) => account.connectionId === this.form.controls.connectionId.value);
  });
  readonly catalogScope = computed(() => {
    this.session.changed();
    const categoryId = this.currentCategoryId();
    const account = this.selectedAccount();
    return categoryId
      ? JSON.stringify([
          this.session.context(),
          account?.connectionId ?? null,
          account?.externalAccountId ?? null,
          categoryId,
        ])
      : null;
  });
  private readonly loadedCatalogScope = signal<string | null>(null);
  readonly catalogLoading = computed(
    () => !!this.catalogScope() && this.loadedCatalogScope() !== this.catalogScope(),
  );
  readonly categoryAccount = computed(() => {
    const account = this.selectedAccount();
    return account
      ? JSON.stringify([
          account.connectionId,
          account.externalAccountId,
          account.status,
          account.executionMode,
        ])
      : null;
  });
  readonly loadedCategoryAccount = signal<string | null>(null);
  readonly accountIssue = computed(() =>
    vintedListingAccountIssue(this.selectedAccount(), this.session.workspaceId()),
  );
  readonly categorySource = computed(() =>
    vintedListingCategorySource(
      this.categories(),
      this.categoryAccount() === this.loadedCategoryAccount()
        ? this.publicationCategoryIds()
        : new Set(),
    ),
  );
  readonly priceError = computed(() => {
    this.session.changed();
    try {
      const price = parseVintedListingPrice(this.form.controls.price.value);
      return price === null
        ? 'Ergänze bitte: Verkaufspreis.'
        : price <= 0
          ? 'Der Verkaufspreis muss größer als 0 € sein.'
          : null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Ungültiger Verkaufspreis.';
    }
  });
  readonly content = computed(() => {
    this.session.changed();
    try {
      return this.contentSnapshot(true);
    } catch {
      return this.referenceContent();
    }
  });
  readonly contentError = computed(() => {
    this.session.changed();
    try {
      this.contentSnapshot();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Eine Artikelangabe ist ungültig.';
    }
  });
  readonly missingVariables = computed(() => missingVintedListingVariables(this.content()));
  readonly canSelectBrand = computed(
    () =>
      this.store.canManage() &&
      !this.session.loading() &&
      !!this.session.context() &&
      this.session.context() === this.session.loadedContext &&
      !this.session.loadError() &&
      !this.session.saving() &&
      !this.session.imageEditing() &&
      !this.session.preparingPhotos() &&
      !this.session.preparingSource() &&
      !this.session.conflict(),
  );
  readonly brandScope = computed(() => this.session.context() ?? 'unavailable');
  readonly fieldSelectionScope = computed(() => {
    this.session.changed();
    const connectionId = this.form.controls.connectionId.value;
    const account = this.store.connections().find((value) => value.connectionId === connectionId);
    return JSON.stringify([
      this.session.context(),
      connectionId,
      account?.externalAccountId,
      account?.workspaceId,
      account?.status,
      account?.executionMode,
      this.currentCategoryId(),
    ]);
  });
  readonly categorySchema = computed(() => {
    const content = this.content();
    if (this.session.context() !== this.session.loadedContext) return null;
    return content.categoryId === null
      ? null
      : flipbaseVintedListingFields(
          content.categoryId,
          content.categoryLabel,
          content,
          this.categoryFields.fields(this.selectedAccount()?.connectionId, content.categoryId),
        );
  });
  /** Standardfelder bereits vor einer Kategoriewahl; mit Kategorie gilt das volle Kategorieschema. */
  readonly displayFieldSchema = computed(() => {
    if (this.session.context() !== this.session.loadedContext) return null;
    return this.categorySchema() ?? flipbaseVintedStandardFields(this.content());
  });
  /** Immer sichtbare Auswahl für die Inline-Felder im Editor (auch vor einer Kategoriewahl). */
  readonly inlineFieldSelection = computed(() => {
    const selection = this.fieldSelection();
    if (selection) return selection;
    if (!this.canSelectBrand() || this.session.editingRelistPlan()) return null;
    return {
      scopeKey: this.fieldSelectionScope(),
      connectionId: this.form.controls.connectionId.value ?? '',
      categoryId: null as number | null,
      content: this.content(),
    };
  });
  /** Zusatzfelder der Kategorie aus dem Vinted-Katalog, etwa Rocklänge oder Maße. */
  readonly extraFields = computed(() => {
    const content = this.content();
    if (this.session.context() !== this.session.loadedContext || content.categoryId === null)
      return [];
    return this.categoryFields.extraFields(content.categoryId);
  });
  /** Ob die Kategorie bei Vinted eine Marke hat; Bücher oder Videospiele haben keine. */
  readonly brandAvailable = computed(
    () => this.categorySchema()?.fields.some((field) => field.field === 'brand') ?? true,
  );
  readonly savedBrand = computed<VintedListingBrandSelection | null>(() => {
    const { brandId, brandLabel } = this.content();
    if (validVintedListingBrand({ brandId, brandLabel })) return { brandId, brandLabel };
    return this.brandAvailable() ? this.lastConfirmedBrand() : null;
  });
  readonly extraValues = signal<{
    readonly categoryId: number;
    readonly values: Readonly<Record<string, string>>;
  } | null>(null);

  changeExtras(values: Readonly<Record<string, string>>): void {
    const categoryId = this.currentCategoryId();
    if (categoryId === null) return;
    this.extraValues.set({ categoryId, values });
    this.markChanged();
  }

  readonly canSelectFields = computed(() => {
    this.session.changed();
    return this.canSelectBrand() && this.currentCategoryId() !== null;
  });
  readonly packageLabel = computed(() => {
    const content = this.content();
    if (content.packageSizeId === null) return 'Noch nicht festgelegt';
    const selection = this.selectedFields();
    if (
      selection?.categoryId === content.categoryId &&
      selection.fields.includes('package') &&
      selection.values.packageSizeId === content.packageSizeId
    )
      return selection.packageLabel;
    // Aus dem Katalog vorbelegt, etwa mit Vinteds Vorschlag für die Kategorie.
    const label = this.categorySchema()
      ?.fields.find((field) => field.field === 'package')
      ?.choices.find((choice) => choice.id === content.packageSizeId)?.label;
    if (!label) return 'Bereits festgelegt';
    const recommended = recommendedVintedPackageSizeId(
      content.categoryId,
      this.categoryFields.fields(this.selectedAccount()?.connectionId, content.categoryId),
    );
    return recommended === content.packageSizeId ? `${label} (empfohlen)` : label;
  });

  openBrandSelection(): void {
    if (this.canSelectBrand()) this.brandSelectionContext.set(this.session.context());
  }

  openFieldSelection(): void {
    if (!this.canSelectFields()) return;
    this.fieldSelection.set({
      scopeKey: this.fieldSelectionScope(),
      connectionId: this.form.controls.connectionId.value ?? '',
      categoryId: this.currentCategoryId()!,
      content: this.content(),
    });
  }

  closeFieldSelection(): void {
    this.fieldSelection.set(null);
  }

  textLimitHelp(field: 'title' | 'description'): string {
    this.session.changed();
    const schema = this.categorySchema();
    const maximum = field === 'title' ? schema?.titleMaxLength : schema?.descriptionMaxLength;
    const length = this.form.controls[field].value.length;
    return maximum == null ? `${length} Zeichen` : `${length} von ${maximum} Zeichen.`;
  }

  selectFields(selection: VintedListingFieldSelection, keepOpen = false): void {
    const opened = this.fieldSelection() ?? this.inlineFieldSelection();
    if (!opened || opened.scopeKey !== this.fieldSelectionScope()) return;
    if (selection.categoryId === 0) {
      if (!this.canSelectBrand() || this.currentCategoryId() !== null) return;
      if (selection.fields.includes('condition'))
        this.form.controls.condition.setValue(selection.values.conditionLabel, {
          emitEvent: false,
        });
      if (selection.fields.includes('color'))
        this.form.controls.colors.setValue(selection.values.colorLabels.join(', '), {
          emitEvent: false,
        });
      if (selection.fields.includes('package'))
        this.chosenPackageSizeId.set(selection.values.packageSizeId);
      this.markChanged();
      return;
    }
    if (!this.canSelectFields()) return;
    try {
      const content = applyVintedListingFieldSelection(this.content(), selection);
      if (selection.fields.includes('size'))
        this.form.controls.size.setValue(content.sizeLabel, { emitEvent: false });
      if (selection.fields.includes('condition'))
        this.form.controls.condition.setValue(content.conditionLabel, { emitEvent: false });
      if (selection.fields.includes('color'))
        this.form.controls.colors.setValue(content.colorLabels.join(', '), { emitEvent: false });
      if (selection.fields.includes('material'))
        this.form.controls.materials.setValue(content.materialLabels.join(', '), {
          emitEvent: false,
        });
      if (selection.fields.includes('package')) this.chosenPackageSizeId.set(content.packageSizeId);
      const previous = this.selectedFields();
      const mergedFields: readonly VintedListingSelectionField[] = [
        ...new Set([
          ...(previous?.categoryId === selection.categoryId ? previous.fields : []),
          ...selection.fields,
        ]),
      ];
      const has = (field: VintedListingSelectionField) => mergedFields.includes(field);
      this.selectedFields.set({
        categoryId: selection.categoryId,
        localIds: !this.categoryFields.fields(
          this.selectedAccount()?.connectionId,
          selection.categoryId,
        ),
        fields: mergedFields,
        values: {
          attributes: has('accessory_department')
            ? Object.fromEntries(
                Object.entries(content.attributes).filter(
                  ([key]) => key === 'accessory_department' || key === 'accessory_department_label',
                ),
              )
            : {},
          sizeId: has('size') ? content.sizeId : null,
          sizeLabel: has('size') ? content.sizeLabel : '',
          conditionId: has('condition') ? content.conditionId : null,
          conditionLabel: has('condition') ? content.conditionLabel : '',
          colorIds: has('color') ? content.colorIds : [],
          colorLabels: has('color') ? content.colorLabels : [],
          materialIds: has('material') ? content.materialIds : [],
          materialLabels: has('material') ? content.materialLabels : [],
          packageSizeId: has('package') ? content.packageSizeId : null,
        },
        packageLabel: selection.fields.includes('package')
          ? selection.packageLabel
          : (previous?.packageLabel ?? ''),
      });
      this.markChanged();
      if (!keepOpen) this.closeFieldSelection();
    } catch (error) {
      this.session.error.set(
        error instanceof Error ? error.message : 'Die Auswahl konnte nicht übernommen werden.',
      );
    }
  }

  /** Zielgruppe bei Accessoires, die Vinted dort zusätzlich zur Kategorie verlangt. */
  selectDepartment(department: { readonly id: number; readonly label: string }): void {
    const categoryId = this.currentCategoryId();
    if (
      categoryId === null ||
      this.content().attributes['accessory_department'] ||
      !this.categorySchema()
        ?.fields.find((field) => field.field === 'accessory_department')
        ?.choices.some((choice) => choice.id === department.id && !choice.disabled)
    )
      return;
    this.openFieldSelection();
    this.selectFields({
      categoryId,
      fields: ['accessory_department'],
      values: {
        attributes: {
          accessory_department: String(department.id),
          accessory_department_label: department.label,
        },
        sizeId: null,
        sizeLabel: '',
        conditionId: null,
        conditionLabel: '',
        colorIds: [],
        colorLabels: [],
        materialIds: [],
        materialLabels: [],
        packageSizeId: null,
      },
      packageLabel: '',
    });
  }

  closeBrandSelection(): void {
    this.brandSelectionContext.set(null);
  }

  selectBrand(selection: VintedListingBrandSelection): void {
    if (
      !this.canSelectBrand() ||
      !this.brandSelectionContext() ||
      this.brandSelectionContext() !== this.session.context() ||
      !validVintedListingBrand(selection)
    )
      return;
    this.form.controls.brand.setValue(selection.brandLabel, { emitEvent: false });
    this.selectedBrand.set({ ...selection, categoryId: this.currentCategoryId() });
    this.lastConfirmedBrand.set({ brandId: selection.brandId, brandLabel: selection.brandLabel });
    this.brandEdited = false;
    this.markChanged();
    this.closeBrandSelection();
  }

  selectInlineBrand(selection: VintedListingBrandSelection): void {
    this.openBrandSelection();
    this.selectBrand(selection);
  }

  editBrand(label: string): void {
    this.brandEdited = true;
    this.selectedBrand.set(null);
    if (!label) this.lastConfirmedBrand.set(null);
    this.form.controls.brand.setValue(label);
  }

  applyTemplate(templateContent: VintedListingContent): void {
    const content = { ...templateContent, aiPhoto: this.form.controls.aiPhoto.value };
    this.referenceContent.set(content);
    this.patch(content, this.form.controls.connectionId.value);
    this.markChanged();
  }

  private categoryConnectionId: string | null = null;
  private requestedCategoryAccount: string | null = null;
  private categoryLoadVersion = 0;

  markChanged(): void {
    if (!this.session.loading() && !this.session.loadError()) {
      const selection = this.selectedBrand();
      if (selection && selection.brandLabel !== this.form.controls.brand.value)
        this.selectedBrand.set(null);
      const fields = this.selectedFields();
      if (fields) {
        if (fields.categoryId !== this.currentCategoryId()) this.selectedFields.set(null);
        else
          this.selectedFields.set({
            ...fields,
            fields: fields.fields.filter((field) => {
              switch (field) {
                case 'accessory_department':
                  return true;
                case 'size':
                  return fields.values.sizeLabel === this.form.controls.size.value;
                case 'condition':
                  return fields.values.conditionLabel === this.form.controls.condition.value;
                case 'color':
                  return sameListingValue(
                    fields.values.colorLabels,
                    labels(this.form.controls.colors.value),
                  );
                case 'material':
                  return sameListingValue(
                    fields.values.materialLabels,
                    labels(this.form.controls.materials.value),
                  );
                case 'package':
                  return true;
              }
            }),
          });
      }
      this.session.changed.update((value) => value + 1);
      this.session.dirty.set(true);
    }
    if (
      !this.session.editingRelistPlan() &&
      this.form.controls.connectionId.value !== this.categoryConnectionId
    )
      void this.reloadCategories();
  }

  async reloadCategories(): Promise<void> {
    if (!this.canSelectBrand() || this.session.editingRelistPlan()) return;
    const connectionId = this.form.controls.connectionId.value;
    const scope = this.categoryAccount();
    this.requestedCategoryAccount = scope;
    this.categoryConnectionId = connectionId;
    const version = ++this.categoryLoadVersion;
    const generation = this.session.generation,
      context = this.session.loadedContext;
    const isCurrent = () =>
      version === this.categoryLoadVersion &&
      this.session.current(generation, context) &&
      this.form.controls.connectionId.value === connectionId &&
      this.categoryAccount() === scope;
    this.categoryLoading.set(true);
    this.categoryError.set(null);
    this.publicationCategoryIds.set(new Set());
    this.loadedCategoryAccount.set(scope);
    try {
      const key = vintedPreparedReadKeys.publicationCategories();
      const snapshot =
        this.preparedReads.take<VintedPublicationCategories>(key)?.value ??
        (await this.preparedReads.read(key, () =>
          this.liveCategoryApi.readPublicationSnapshot(connectionId),
        ));
      if (isCurrent()) {
        this.categories.set(snapshot.categories);
        this.publicationCategoryIds.set(snapshot.publishableCategoryIds);
        const previous = this.referenceContent();
        const resolved = resolveScarfCategory(previous, snapshot.categories);
        if (
          resolved !== previous &&
          this.currentCategoryId() === previous.categoryId &&
          snapshot.publishableCategoryIds.has(5555)
        ) {
          this.referenceContent.set(resolved);
          this.previousCategoryId = resolved.categoryId;
          this.form.controls.categoryId.setValue(String(resolved.categoryId));
        }
      }
    } catch {
      if (isCurrent())
        this.categoryError.set(
          'Der Vinted-Katalog konnte nicht geladen werden. Deine Eingaben bleiben erhalten.',
        );
    } finally {
      if (isCurrent()) this.categoryLoading.set(false);
    }
  }

  async loadCurrentCatalog(scope: string): Promise<boolean> {
    const connectionId = this.selectedAccount()?.connectionId;
    const categoryId = this.currentCategoryId();
    const loading = this.categoryFields.load(connectionId, categoryId);
    if (!this.categoryFields.fields(connectionId, categoryId)) await loading;
    if (this.session.destroyRef.destroyed || scope !== this.catalogScope()) return false;
    this.loadedCatalogScope.set(scope);
    this.syncCategoryControls();
    return true;
  }

  /** Übernimmt nach einem Kategoriewechsel den bereinigten Stand in die Formularfelder. */
  private syncCategoryControls(): void {
    const categoryId = this.currentCategoryId();
    if (
      categoryId === null ||
      !this.categoryOrigin ||
      this.categoryOrigin.categoryId === categoryId
    )
      return;
    const resolved = this.contentSnapshot(true, categoryId);
    this.categoryOrigin = resolved;
    this.selectedFields.set(null);
    this.chosenPackageSizeId.set(undefined);
    this.extraValues.set({ categoryId, values: resolved.attributes });
    if (!resolved.brandLabel) {
      this.selectedBrand.set(null);
      this.lastConfirmedBrand.set(null);
    } else if (validVintedListingBrand(resolved)) {
      this.lastConfirmedBrand.set({ brandId: resolved.brandId, brandLabel: resolved.brandLabel });
    }
    this.form.patchValue(
      {
        ...(this.brandEdited ? {} : { brand: resolved.brandLabel }),
        size: resolved.sizeLabel,
        condition: resolved.conditionLabel,
        colors: resolved.colorLabels.join(', '),
        materials: resolved.materialLabels.join(', '),
      },
      { emitEvent: false },
    );
  }

  contentSnapshot(
    allowIncompletePrice = false,
    categoryId = this.currentCategoryId(),
    attributesOnly = false,
  ): VintedListingContent {
    const values = this.form.getRawValue();
    let priceCents: number | null;
    try {
      priceCents = parseVintedListingPrice(values.price);
    } catch (error) {
      if (!allowIncompletePrice) throw error;
      priceCents = null;
    }
    const previous = this.categoryOrigin ?? this.referenceContent();
    const categorySame = categoryId === previous.categoryId;
    const selectedBrand = this.selectedBrand();
    const colorLabels = labels(values.colors),
      materialLabels = labels(values.materials);
    const content = parseVintedListingContent({
      ...previous,
      aiPhoto: values.aiPhoto,
      title: attributesOnly ? '' : values.title,
      description: attributesOnly ? '' : values.description,
      priceCents,
      categoryId,
      categoryLabel:
        this.categories().find((category) => category.id === categoryId)?.path ??
        (categorySame ? previous.categoryLabel : ''),
      brandLabel: values.brand,
      brandId:
        selectedBrand && selectedBrand.brandLabel === values.brand
          ? selectedBrand.brandId
          : values.brand === previous.brandLabel && !this.brandEdited
            ? previous.brandId
            : null,
      sizeLabel: values.size,
      sizeId: values.size === previous.sizeLabel ? previous.sizeId : null,
      conditionLabel: values.condition,
      conditionId: values.condition === previous.conditionLabel ? previous.conditionId : null,
      colorLabels,
      colorIds: sameListingValue(colorLabels, previous.colorLabels) ? previous.colorIds : [],
      materialLabels,
      materialIds: sameListingValue(materialLabels, previous.materialLabels)
        ? previous.materialIds
        : [],
      packageSizeId:
        this.chosenPackageSizeId() !== undefined
          ? this.chosenPackageSizeId()!
          : previous.packageSizeId,
      attributes: withVintedListingExtraValues(
        previous.attributes,
        this.extraValues()?.categoryId === categoryId ? (this.extraValues()?.values ?? {}) : {},
      ),
    });
    const fields = this.selectedFields();
    const catalog = this.categoryFields.fields(this.selectedAccount()?.connectionId, categoryId);
    const categoryChange =
      !categorySame && previous.categoryId !== null
        ? {
            sourceLabel: previous.categoryLabel,
            sourceSizeGroupId: previous.attributes['flipbaseListingForm']
              ? null
              : (this.categoryFields
                  .fields(this.selectedAccount()?.connectionId, previous.categoryId)
                  ?.fields.find((field) => field.field === 'size')
                  ?.choices.find(
                    (choice) =>
                      choice.id === previous.sizeId && choice.label === previous.sizeLabel,
                  )?.sizeGroupId ?? null),
            extras: this.categoryFields.extraFields(categoryId),
          }
        : undefined;
    const inherited = prepareFlipbaseVintedListingContent(content, catalog, categoryChange);
    if (fields?.categoryId !== categoryId || !fields) return inherited;
    // Eine ausdrückliche Auswahl gehört bereits zur Zielkategorie. Frühere lokale IDs
    // nur für die tatsächlich bearbeiteten Felder erneut über die Bezeichnungen auflösen.
    let selected = applyVintedListingFieldSelection(inherited, fields);
    if (fields.localIds && catalog) {
      selected = {
        ...selected,
        ...(fields.fields.includes('size') ? { sizeId: null } : {}),
        ...(fields.fields.includes('condition') ? { conditionId: null } : {}),
        ...(fields.fields.includes('color') ? { colorIds: [] } : {}),
        ...(fields.fields.includes('material') ? { materialIds: [] } : {}),
      };
    }
    const result = prepareFlipbaseVintedListingContent(selected, catalog);
    // Eine ausdrücklich geleerte Paketgröße bleibt bis zur nächsten Auswahl offen.
    return fields.fields.includes('package') && fields.values.packageSizeId === null
      ? { ...result, packageSizeId: null }
      : result;
  }

  patch(content: VintedListingContent, connectionId: string | null): void {
    this.previousCategoryId = content.categoryId;
    this.categoryOrigin = null;
    this.extraValues.set(null);
    this.brandEdited = false;
    this.selectedBrand.set(null);
    this.lastConfirmedBrand.set(
      validVintedListingBrand(content)
        ? { brandId: content.brandId, brandLabel: content.brandLabel }
        : null,
    );
    this.selectedFields.set(null);
    this.chosenPackageSizeId.set(undefined);
    this.form.reset(
      {
        aiPhoto: content.aiPhoto ?? false,
        title: content.title,
        description: content.description,
        price:
          content.priceCents === null
            ? ''
            : (content.priceCents / 100).toFixed(2).replace('.', ','),
        categoryId: content.categoryId === null ? null : String(content.categoryId),
        brand: content.brandLabel,
        size: content.sizeLabel,
        condition: content.conditionLabel,
        colors: content.colorLabels.join(', '),
        materials: content.materialLabels.join(', '),
        connectionId,
      },
      { emitEvent: false },
    );
    this.session.changed.update((value) => value + 1);
  }

  currentCategoryId(): number | null {
    const value = this.form.controls.categoryId.value;
    return value === null ? null : Number(value);
  }

  watchCatalog(): void {
    effect(() => {
      // Echte Auswahlwerte der gewählten Kategorie aus der Datenbank nachladen.
      const scope = this.catalogScope();
      if (scope) untracked(() => void this.loadCurrentCatalog(scope));
    });
  }

  trackDisabledControls(): void {
    effect(() => {
      const photoDisabled = this.session.saving() || this.session.imageEditing();
      const accountDisabled =
        !!this.session.plannedJob() ||
        this.session.saving() ||
        this.session.imageEditing() ||
        this.session.preparingPhotos();
      untracked(() => {
        const controls = [
          { control: this.form.controls.aiPhoto, disabled: photoDisabled },
          { control: this.form.controls.connectionId, disabled: accountDisabled },
        ];
        for (const { control, disabled } of controls) {
          if (control.disabled === disabled) continue;
          if (disabled) control.disable({ emitEvent: false });
          else control.enable({ emitEvent: false });
        }
      });
    });
  }

  watchCategoryAccount(): void {
    effect(() => {
      const scope = this.categoryAccount();
      if (
        scope !== this.requestedCategoryAccount &&
        !this.session.editingRelistPlan() &&
        this.canSelectBrand()
      )
        untracked(() => void this.reloadCategories());
    });
  }

  watchFieldSelection(): void {
    effect(() => {
      const scope = this.fieldSelectionScope();
      const selection = this.fieldSelection();
      if (selection && selection.scopeKey !== scope) untracked(() => this.closeFieldSelection());
      if (this.canSelectFields() && (!selection || selection.scopeKey !== scope))
        untracked(() => this.openFieldSelection());
    });
    this.form.controls.categoryId.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      const next = this.currentCategoryId();
      if (next === this.previousCategoryId) return;
      if (this.previousCategoryId !== null) {
        const previousLoaded =
          !this.categoryOrigin || this.categoryOrigin.categoryId === this.previousCategoryId;
        if (previousLoaded) {
          this.categoryOrigin = this.contentSnapshot(true, this.previousCategoryId, true);
        }
      }
      this.brandEdited = false;
      this.previousCategoryId = next;
      if (next !== null && !this.catalogScope()) this.syncCategoryControls();
    });
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.markChanged());
  }

  resetForLoad(): void {
    this.categories.set([]);
    this.categoryError.set(null);
    this.categoryLoading.set(false);
    this.referenceContent.set(emptyVintedListingContent());
    this.patch(emptyVintedListingContent(), null);
  }
}
