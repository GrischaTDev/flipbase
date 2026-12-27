import { catalogSizeForLabel } from '../../../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import type { VintedListingExtraField } from './vinted-listing-catalog-fields';
import {
  vintedListingEditOptions,
  withVintedListingBrand,
  type VintedListingEditField,
  type VintedListingEditOption,
  type VintedListingEditSnapshot,
} from './vinted-listing-edit-form';

type ChoiceValues = Record<VintedListingEditField, string>;

/** Reine Zahlen sind je nach Kategorie z. B. Schuhgröße, Konfektionsgröße oder Halsweite. */
export function categorySizeForLabel(
  choices: readonly { id: number | null; label: string; sizeGroupId?: number | null }[],
  label: string,
  sourceCategoryLabel: string,
  targetCategoryLabel: string,
  sourceSizeGroupId?: number | null,
): number | null {
  const parts = (text: string) =>
    text
      .split('/')
      .map((part) =>
        part
          .trim()
          .normalize('NFC')
          .toLocaleLowerCase('de')
          .replace(/^eu\s*/, '')
          .replace('.', ','),
      )
      .filter(Boolean);
  const sourceParts = parts(label);
  if (!sourceParts.length) return null;
  const isShoe = (path: string) =>
    !/handschuh/i.test(path) && /schuh|sneaker|stiefel|sandale|pantoffel|pumps/i.test(path);
  const sameShoeUnit = isShoe(sourceCategoryLabel) && isShoe(targetCategoryLabel);
  const offered = choices.filter((choice) => {
    if (sameShoeUnit || (sourceSizeGroupId != null && choice.sizeGroupId === sourceSizeGroupId))
      return true;
    const shared = parts(choice.label).filter((part) => sourceParts.includes(part));
    return shared.some((part) => !/^\d+(?:[,-]\d+)?$/.test(part));
  });
  const id = catalogSizeForLabel(offered, label);
  if (id !== null) return id;
  const combined = offered.filter((choice) => parts(choice.label).includes(parts(label).join('/')));
  return combined.length === 1 ? combined[0]!.id : null;
}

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
      choices: group.choices.filter(
        (choice) =>
          !choice.disabled || (target.schema.categoryId === originalCategoryId && choice.selected),
      ),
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
    if (field === 'size' && source.schema.categoryId !== target.schema.categoryId) {
      const verified = providerValue(source, field, old);
      const same =
        verified && choices.find((choice) => providerValue(target, field, choice) === verified);
      if (same) return same.value;
      const sourceSize = source.schema.fields
        .find((group) => group.field === 'size')
        ?.choices.find((choice) => String(choice.id) === old.value);
      const sourceGroup = sourceSize?.sizeGroupId;
      const id = categorySizeForLabel(
        selectable.fields.find((group) => group.field === 'size')?.choices ?? [],
        old.label,
        source.content.categoryLabel,
        target.content.categoryLabel,
        // Die eigene Ersatzliste verwendet für sämtliche Größen die Gruppe 1.
        source.schema.categoryId === originalCategoryId && sourceGroup === 1 ? null : sourceGroup,
      );
      return id !== null ? String(id) : '';
    }
    return match(field, old, choices)?.value ?? '';
  };
  const unavailable: Record<'color' | 'material', string[]> = { color: [], material: [] };
  const multiple = (field: 'color' | 'material') => {
    const choices = available(field);
    const offered = vintedListingEditOptions(source.schema, field);
    const labels = values[field]
      .split(' · ')
      .filter(Boolean)
      .flatMap((label) => {
        const old = offered.find((choice) => choice.label === label);
        const found = old && match(field, old, choices);
        if (found && choices.filter((choice) => choice.label === found.label).length === 1)
          return [found.label];
        unavailable[field].push(label);
        return [];
      });
    return [...new Set(labels)].join(' · ');
  };
  return {
    snapshot: target,
    unavailable,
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
  previous?: {
    values: Readonly<Record<string, string>>;
    sourceFields: readonly VintedListingExtraField[];
    clearedKeys?: ReadonlySet<string>;
  },
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const value = attributes[field.key] ?? '';
    const old = previous?.values[field.key] ?? '';
    const sourceField = previous?.sourceFields.find((entry) => entry.key === field.key);
    const manuallyCleared = previous?.clearedKeys?.has(field.key) ?? false;
    if (field.kind === 'text') {
      const text = value || (!manuallyCleared && (!sourceField || !value) ? old : '');
      if (text) values[field.key] = text;
      continue;
    }
    const allowed = (id: string) => field.options.some((option) => String(option.id) === id);
    const retained = value.split(',').filter(allowed);
    const earlier = old.split(',').filter(allowed);
    const offered =
      sourceField?.kind === 'choice'
        ? earlier
            .filter((id) => sourceField.options.some((option) => String(option.id) === id))
            .slice(0, sourceField.limit)
        : [];
    // Eine im Zwischenformular abgewählte Option bleibt entfernt. Nur dort nicht
    // darstellbare (oder in früheren Zwischenkategorien automatisch entfallene) Optionen
    // ergänzen die aktuelle Auswahl, soweit das Limit reicht.
    const missing = earlier.filter((id) => !offered.includes(id));
    const restored =
      !retained.length && !value && !manuallyCleared
        ? earlier
        : !field.multiple && !retained.length && value
          ? earlier
          : missing;
    const ids = [...new Set([...retained, ...restored])].slice(0, field.limit);
    if (ids.length) values[field.key] = ids.join(',');
  }
  return values;
}
