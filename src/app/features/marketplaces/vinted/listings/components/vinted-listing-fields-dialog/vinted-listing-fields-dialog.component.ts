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
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AttributePickerComponent } from '../../../../../../shared/components/attribute-picker/attribute-picker.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NoticeBannerComponent } from '../../../../../../shared/components/notice-banner/notice-banner.component';
import {
  parseVintedListingCategoryFields,
  type VintedListingCategoryFields,
  type VintedListingChoice,
} from '../../models/vinted-listing-category-fields';
import type { VintedListingContent } from '../../models/vinted-listing-content';
import {
  buildVintedListingFieldSelection,
  type VintedListingFieldSelection,
} from '../../models/vinted-listing-field-selection';
import { VintedListingCategoryService } from '../../services/vinted-listing-category.service';

type SingleField = 'accessory_department' | 'size' | 'condition' | 'package';
type MultipleField = 'color' | 'material';
const singles = [
  { name: 'accessory_department', control: 'accessoryDepartmentId', label: 'Zielgruppe' },
  { name: 'size', control: 'sizeId', label: 'Größe' },
  { name: 'condition', control: 'conditionId', label: 'Zustand' },
  { name: 'package', control: 'packageSizeId', label: 'Paketgröße' },
] as const;
const multiples = [
  { name: 'color', label: 'Farben', maximum: 2 },
  { name: 'material', label: 'Materialien', maximum: 3 },
] as const;

@Component({
  selector: 'app-vinted-listing-fields-dialog',
  templateUrl: './vinted-listing-fields-dialog.component.html',
  imports: [
    ReactiveFormsModule,
    NgTemplateOutlet,
    AttributePickerComponent,
    ButtonComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    ModalShellComponent,
    NoticeBannerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingFieldsDialogComponent {
  readonly inline = input(false);
  readonly section = input<'all' | 'details' | 'shipping'>('all');
  readonly fieldSchema = input<VintedListingCategoryFields | null>(null);
  readonly colorSwatches = input<Readonly<Record<string, string>>>({});
  readonly fieldErrors = input<Readonly<Record<string, string>>>({});
  readonly scopeKey = input.required<string>();
  readonly connectionId = input.required<string>();
  readonly categoryId = input<number | null>(null);
  readonly content = input.required<VintedListingContent>();
  readonly disabled = input(false);
  readonly selected = output<VintedListingFieldSelection>();
  readonly schemaLoaded = output<VintedListingCategoryFields>();
  readonly closed = output<void>();
  readonly schema = signal<VintedListingCategoryFields | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly initialContent = signal<VintedListingContent | null>(null);
  readonly form = new FormGroup({
    accessoryDepartmentId: new FormControl<number | null>(null),
    sizeId: new FormControl<number | null>(null),
    conditionId: new FormControl<number | null>(null),
    packageSizeId: new FormControl<number | null>(null),
  });
  readonly colorIds = signal<readonly number[]>([]);
  readonly materialIds = signal<readonly number[]>([]);
  readonly colorLabels = new FormControl('', { nonNullable: true });
  readonly materialLabels = new FormControl('', { nonNullable: true });
  readonly singleFields = computed(() =>
    singles.filter(
      (field) =>
        (this.section() === 'all' ||
          (this.section() === 'shipping') === (field.name === 'package')) &&
        this.schema()?.fields.some((value) => value.field === field.name),
    ),
  );
  readonly multipleFields = computed(() =>
    multiples
      .filter(
        (field) =>
          this.section() !== 'shipping' &&
          this.schema()?.fields.some((value) => value.field === field.name),
      )
      .map((field) => ({
        ...field,
        required:
          this.schema()?.fields.some(
            (value) => value.field === field.name && value.required === true,
          ) ?? false,
      })),
  );
  readonly canApply = computed(
    () =>
      !!this.schema() &&
      !this.loading() &&
      !this.disabled() &&
      (this.inline() ||
        this.multipleFields().every(
          (field) => !field.required || this.selectedIds(field.name).length > 0,
        )),
  );
  private readonly api = inject(VintedListingCategoryService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly binding = computed(() =>
    JSON.stringify([this.scopeKey(), this.connectionId(), this.categoryId()]),
  );
  private loadedBinding: string | null = null;
  private generation = 0;
  private closing = false;

  constructor() {
    effect(() => {
      const disabled = this.disabled() || this.loading();
      for (const control of [
        ...Object.values(this.form.controls),
        this.colorLabels,
        this.materialLabels,
      ]) {
        if (control.disabled === disabled) continue;
        if (disabled) control.disable({ emitEvent: false });
        else control.enable({ emitEvent: false });
      }
    });
    for (const field of singles)
      this.form.controls[field.control].valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
        if (this.inline()) this.apply(field.name);
      });
    for (const field of ['color', 'material'] as const) {
      const control = field === 'color' ? this.colorLabels : this.materialLabels;
      control.valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
        const chosen = value ? value.split(' · ') : [];
        const ids = chosen.map(
          (label) => this.choices(field).find((choice) => choice.label === label)?.id,
        );
        if (ids.some((id) => id == null)) return;
        (field === 'color' ? this.colorIds : this.materialIds).set(ids as number[]);
        if (this.inline()) this.apply(field);
      });
    }
    effect(() => {
      const content = this.content(),
        schema = this.schema();
      if (this.inline() && schema)
        untracked(() => {
          this.initialContent.set(content);
          this.prefill(schema);
        });
    });
    effect(() => {
      const binding = this.binding();
      const inherited = this.inline() && this.section() === 'shipping';
      untracked(() => {
        if (binding === this.loadedBinding) return;
        this.loadedBinding = binding;
        this.closing = false;
        this.generation++;
        this.loading.set(false);
        this.schema.set(null);
        this.initialContent.set(this.content());
        if (!inherited && !this.fieldSchema()) void this.load();
      });
    });
    effect(() => {
      const inherited = this.inline() && this.section() === 'shipping';
      const schema = this.fieldSchema();
      const categoryId = this.categoryId();
      if (inherited || schema) {
        const matchesCategory =
          schema &&
          (categoryId === null ? schema.categoryId === 0 : schema.categoryId === categoryId);
        this.schema.set(matchesCategory ? schema : null);
        // Eigene Angaben kommen beim Öffnen eines Entwurfs oft erst nach dem Start eines
        // Anbieterabrufs; ein noch laufender Abruf darf die Felder dann nicht weiter sperren.
        if (schema)
          untracked(() => {
            if (!this.loading()) return;
            this.generation++;
            this.loading.set(false);
          });
      }
    });
    this.destroyRef.onDestroy(() => this.generation++);
  }
  async load(): Promise<void> {
    const binding = this.binding();
    if (
      this.closing ||
      this.destroyRef.destroyed ||
      this.disabled() ||
      this.loading() ||
      binding !== this.loadedBinding
    )
      return;
    const generation = ++this.generation;
    const categoryId = this.categoryId();
    if (categoryId === null) return;
    this.schema.set(null);
    this.error.set(null);
    this.loading.set(true);
    try {
      const schema = parseVintedListingCategoryFields(
        await this.api.read(this.connectionId(), categoryId),
        categoryId,
      );
      if (!this.current(generation, binding)) return;
      this.schema.set(schema);
      this.prefill(schema);
      this.schemaLoaded.emit(schema);
    } catch (error) {
      if (this.current(generation, binding))
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Die Vinted-Angaben konnten nicht geladen werden. Versuche es erneut.',
        );
    } finally {
      if (this.current(generation, binding)) this.loading.set(false);
    }
  }
  choices(field: SingleField | MultipleField): readonly VintedListingChoice[] {
    return (
      this.schema()
        ?.fields.find((value) => value.field === field)
        ?.choices.filter((choice) => !choice.disabled) ?? []
    );
  }
  singleOptions(field: SingleField): readonly SelectOption<number | null>[] {
    return [
      { value: null, label: 'Noch nicht festgelegt' },
      ...this.choices(field).map((choice) => ({
        value: choice.id,
        label:
          field === 'package'
            ? choice.label
                .replace(/^Empfohlen\s*/, '')
                .split(/Für Artikel|Infos zu/)[0]
                .trim()
            : choice.label,
      })),
    ];
  }
  labelsFor(field: MultipleField): readonly string[] {
    return this.choices(field).map((choice) => choice.label);
  }
  selectedIds(field: MultipleField): readonly number[] {
    return field === 'color' ? this.colorIds() : this.materialIds();
  }
  toggle(field: MultipleField, id: number | null, checked: boolean): void {
    if (
      !this.canApply() ||
      this.closing ||
      this.loadedBinding !== this.binding() ||
      id === null ||
      !this.choices(field).some((choice) => choice.id === id)
    )
      return;
    const state = field === 'color' ? this.colorIds : this.materialIds;
    const maximum = field === 'color' ? 2 : 3;
    if (checked && !state().includes(id) && state().length >= maximum) {
      this.error.set(`Wähle höchstens ${maximum} ${field === 'color' ? 'Farben' : 'Materialien'}.`);
      return;
    }
    this.error.set(null);
    state.update((values) =>
      checked
        ? values.includes(id)
          ? values
          : [...values, id]
        : values.filter((value) => value !== id),
    );
  }
  previousLabel(field: SingleField | MultipleField): string {
    const content = this.initialContent();
    if (!content) return '';
    switch (field) {
      case 'accessory_department':
        return content.attributes['accessory_department_label'] ?? '';
      case 'size':
        return content.sizeLabel;
      case 'condition':
        return content.conditionLabel;
      case 'color':
        return content.colorLabels.join(', ');
      case 'material':
        return content.materialLabels.join(', ');
      case 'package':
        return content.packageSizeId === null ? '' : 'Bereits festgelegt';
    }
  }
  unavailableLabel(field: SingleField | MultipleField): string {
    const content = this.initialContent();
    if (!content) return '';
    if (field === 'color' || field === 'material') {
      const labels = field === 'color' ? content.colorLabels : content.materialLabels;
      const ids = this.selectedIds(field);
      return labels
        .filter(
          (label) =>
            !this.choices(field).some(
              (choice) => choice.label === label && choice.id !== null && ids.includes(choice.id),
            ),
        )
        .join(', ');
    }
    const control =
      field === 'accessory_department'
        ? 'accessoryDepartmentId'
        : field === 'size'
          ? 'sizeId'
          : field === 'condition'
            ? 'conditionId'
            : 'packageSizeId';
    return this.form.controls[control].value === null ? this.previousLabel(field) : '';
  }
  apply(changedField?: SingleField | MultipleField): void {
    const schema = this.schema();
    if (
      !schema ||
      !this.canApply() ||
      this.closing ||
      this.destroyRef.destroyed ||
      this.binding() !== this.loadedBinding
    )
      return;
    try {
      const selection =
        schema.categoryId === 0
          ? this.buildStandardSelection(schema)
          : buildVintedListingFieldSelection(schema, {
              ...this.form.getRawValue(),
              colorIds: this.colorIds(),
              materialIds: this.materialIds(),
            });
      if (this.inline()) {
        const included = changedField
          ? [changedField]
          : this.section() === 'shipping'
            ? ['package']
            : this.section() === 'details'
              ? ['accessory_department', 'size', 'condition', 'color', 'material']
              : selection.fields;
        this.selected.emit({
          ...selection,
          fields: selection.fields.filter((field) => included.includes(field)),
        });
        return;
      }
      this.error.set(null);
      this.selected.emit(selection);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Die Auswahl ist ungültig.');
    }
  }
  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.generation++;
    this.schema.set(null);
    this.loading.set(false);
    this.closed.emit();
  }
  private buildStandardSelection(schema: VintedListingCategoryFields): VintedListingFieldSelection {
    const raw = this.form.getRawValue();
    const condition =
      raw.conditionId === null
        ? null
        : (this.choices('condition').find((choice) => choice.id === raw.conditionId) ?? null);
    const chosenColors = this.colorIds()
      .map((id) => this.choices('color').find((choice) => choice.id === id))
      .filter((choice): choice is VintedListingChoice => !!choice && choice.id !== null);
    const parcel =
      raw.packageSizeId === null
        ? null
        : (this.choices('package').find((choice) => choice.id === raw.packageSizeId) ?? null);
    return {
      categoryId: schema.categoryId,
      fields: ['condition', 'color', 'package'],
      values: {
        attributes: {},
        sizeId: null,
        sizeLabel: '',
        conditionId: condition?.id ?? null,
        conditionLabel: condition?.label ?? '',
        colorIds: chosenColors.map((choice) => choice.id!),
        colorLabels: chosenColors.map((choice) => choice.label),
        materialIds: [],
        materialLabels: [],
        packageSizeId: parcel?.id ?? null,
      },
      packageLabel: parcel?.label ?? '',
    };
  }
  private current(generation: number, binding: string): boolean {
    return (
      !this.closing &&
      !this.destroyRef.destroyed &&
      generation === this.generation &&
      binding === this.binding()
    );
  }
  private prefill(schema: VintedListingCategoryFields): void {
    const content = this.initialContent();
    const choices = (field: SingleField | MultipleField) =>
      schema.fields.find((value) => value.field === field)?.choices ?? [];
    // Namen sind nur eine Eingabehilfe; Kennungen entstehen erst nach ausdrücklicher Übernahme.
    const known = (
      field: SingleField | MultipleField,
      id: number | null,
      label: string,
    ): number | null => {
      const matching = choices(field).filter(
        (choice) => !choice.disabled && choice.label === label,
      );
      if (id !== null && matching.some((choice) => choice.id === id)) return id;
      return matching.length === 1 && (this.fieldSchema() !== null || id === null)
        ? matching[0].id
        : null;
    };
    const many = (
      field: MultipleField,
      ids: readonly number[],
      labels: readonly string[],
      maximum: number,
    ): readonly number[] => {
      const selected = labels
        .map((label, index) => known(field, ids[index] ?? null, label))
        .filter((id): id is number => id !== null);
      return selected.length <= maximum && new Set(selected).size === selected.length
        ? selected
        : [];
    };
    this.form.reset(
      {
        accessoryDepartmentId: content
          ? known(
              'accessory_department',
              Number(content.attributes['accessory_department']) || null,
              content.attributes['accessory_department_label'] ?? '',
            )
          : null,
        sizeId: content ? known('size', content.sizeId, content.sizeLabel) : null,
        conditionId: content
          ? known('condition', content.conditionId, content.conditionLabel)
          : null,
        packageSizeId:
          choices('package').find(
            (choice) => !choice.disabled && choice.id === content?.packageSizeId,
          )?.id ?? null,
      },
      { emitEvent: false },
    );
    this.colorIds.set(content ? many('color', content.colorIds, content.colorLabels, 2) : []);
    this.materialIds.set(
      content ? many('material', content.materialIds, content.materialLabels, 3) : [],
    );
    this.colorLabels.setValue(
      this.choices('color')
        .filter((choice) => this.colorIds().includes(choice.id!))
        .map((choice) => choice.label)
        .join(' · '),
      { emitEvent: false },
    );
    this.materialLabels.setValue(
      this.choices('material')
        .filter((choice) => this.materialIds().includes(choice.id!))
        .map((choice) => choice.label)
        .join(' · '),
      { emitEvent: false },
    );
  }
}
