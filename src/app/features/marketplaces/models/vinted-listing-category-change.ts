import { catalogSizeForLabel } from '../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import type { VintedListingExtraField } from './vinted-listing-catalog-fields';
import {
  vintedListingEditOptions,
  withVintedListingBrand,
  type VintedListingEditField,
  type VintedListingEditOption,
  type VintedListingEditSnapshot,
} from './vinted-listing-edit-form';

type ChoiceValues = Record<VintedListingEditField, string>;

/** Überträgt die aktuelle Formularauswahl. Eigene Ersatzkennungen älterer Angaben gelten nur in der Ausgangskategorie. */
export function transferVintedListingChoices(
  source: VintedListingEditSnapshot,
  target: VintedListingEditSnapshot,
  values: ChoiceValues,
  confirmedBrands: ReadonlyMap<string, string>,
  originalCategoryId: number,
) {
  const sourceOption = (field: VintedListingEditField) =>
    vintedListingEditOptions(source.schema, field).find((option) => option.value === values[field]);
  const brand = sourceOption('brand');
  const brands = target.schema.fields.find((group) => group.field === 'brand');
  if (
    brands &&
    brand &&
    confirmedBrands.get(brand.value) === brand.label &&
    !brands.choices.some(
      (choice) => choice.id === (brand.value === 'none' ? null : Number(brand.value)),
    )
  ) {
    target = withVintedListingBrand(target, {
      brandId: brand.value === 'none' ? null : Number(brand.value),
      brandLabel: brand.label,
    });
  }
  const selectable = {
    ...target.schema,
    fields: target.schema.fields.map((group) => ({
      ...group,
      choices: group.choices.filter((choice) => !choice.disabled),
    })),
  };
  const available = (field: VintedListingEditField) => vintedListingEditOptions(selectable, field);
  // Das ursprüngliche Formular kann lokale Ersatzkennungen enthalten. In diesem Fall
  // verbindet nur die gespeicherte Anbieterkennung eine alte mit einer umbenannten Auswahl.
  const providerValue = (
    snapshot: VintedListingEditSnapshot,
    field: VintedListingEditField,
    choice: VintedListingEditOption,
  ): string | undefined => {
    if (snapshot.schema.categoryId !== originalCategoryId) return choice.value;
    if (field === 'package') return choice.value;
    if (field === 'brand')
      return confirmedBrands.get(choice.value) === choice.label ? choice.value : undefined;
    const saved = snapshot.content;
    if (saved.attributes['flipbaseListingForm']) return undefined;
    if (field === 'accessory_department')
      return saved.attributes['accessory_department_label'] === choice.label
        ? saved.attributes['accessory_department']
        : undefined;
    if (field === 'color' || field === 'material') {
      const labels = field === 'color' ? saved.colorLabels : saved.materialLabels;
      const ids = field === 'color' ? saved.colorIds : saved.materialIds;
      const index = labels.indexOf(choice.label);
      return index >= 0 && ids.length === labels.length ? String(ids[index]) : undefined;
    }
    const [label, id] =
      field === 'size'
        ? [saved.sizeLabel, saved.sizeId]
        : [saved.conditionLabel, saved.conditionId];
    return label === choice.label && id !== null ? String(id) : undefined;
  };
  const match = (
    field: VintedListingEditField,
    old: VintedListingEditOption,
    choices: readonly VintedListingEditOption[],
  ) => {
    const id = providerValue(source, field, old);
    if (id !== undefined) {
      const byId = choices.find((choice) => providerValue(target, field, choice) === id);
      if (byId) return byId;
    }
    const exact = choices.filter((choice) => choice.label === old.label);
    return (
      exact.find((choice) => choice.value === old.value) ??
      (exact.length === 1 ? exact[0] : undefined)
    );
  };
  const single = (field: 'accessory_department' | 'brand' | 'size' | 'condition' | 'package') => {
    const old = sourceOption(field);
    if (!old) return '';
    if (field === 'brand' && old.value === 'none' && !confirmedBrands.has('none')) return '';
    const choices = available(field);
    const found = match(field, old, choices);
    if (found) return found.value;
    if (field === 'size') {
      const id = catalogSizeForLabel(
        choices.map((choice) => ({ id: Number(choice.value), label: choice.label })),
        old.label,
      );
      if (id !== null) return String(id);
      const combined = choices.filter((choice) =>
        choice.label.split('/').some((part) => part.trim() === old.label),
      );
      if (combined.length === 1) return combined[0]!.value;
    }
    return '';
  };
  const multiple = (field: 'color' | 'material') => {
    const choices = available(field);
    const offered = vintedListingEditOptions(source.schema, field);
    const labels = values[field].split(' · ').flatMap((label) => {
      const old = offered.find((choice) => choice.label === label);
      const found = old && match(field, old, choices);
      return found && choices.filter((choice) => choice.label === found.label).length === 1
        ? [found.label]
        : [];
    });
    return [...new Set(labels)].join(' · ');
  };
  return {
    snapshot: target,
    fields: {
      brand: single('brand'),
      size: single('size'),
      condition: single('condition'),
      package: single('package'),
      accessory_department: single('accessory_department'),
      color: multiple('color'),
      material: multiple('material'),
    },
  };
}

/** Zusatzfelder sind über ihren Feldschlüssel und bei Auswahlfeldern über die erlaubten Kennungen gebunden. */
export function transferVintedListingExtraValues(
  attributes: Readonly<Record<string, string>>,
  fields: readonly VintedListingExtraField[],
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const value = attributes[field.key];
    if (!value) continue;
    if (field.kind === 'text') values[field.key] = value;
    else {
      const ids = value
        .split(',')
        .filter((id) => field.options.some((option) => String(option.id) === id))
        .slice(0, field.limit);
      if (ids.length) values[field.key] = ids.join(',');
    }
  }
  return values;
}
