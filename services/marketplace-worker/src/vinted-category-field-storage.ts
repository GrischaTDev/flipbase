import type { VintedListingCategoryFields } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';

/**
 * Eine einzelne Zielgruppe stammt aus dem gelesenen Inserat statt aus Vinteds Menü. Sie darf die
 * vollständige gespeicherte Auswahl der Kategorie nicht ersetzen.
 */
export function hasCompleteVintedCategoryFields(fields: VintedListingCategoryFields): boolean {
  return !fields.fields.some(
    (field) => field.field === 'accessory_department' && field.choices.length < 2,
  );
}

/**
 * Bereitet die bei Vinted gelesenen Auswahlwerte einer Kategorie zum Speichern vor.
 * Entfernt inseratbezogene Angaben: Auswahlmarkierungen und die Marke des gelesenen Inserats.
 */
export function vintedCategoryFieldsForStorage(
  fields: VintedListingCategoryFields,
): VintedListingCategoryFields {
  return {
    ...fields,
    fields: fields.fields
      .filter((field) => field.field !== 'brand' && field.field !== 'category')
      .map((field) => ({
        ...field,
        choices: field.choices.map((choice) => ({ ...choice, selected: false })),
      })),
  };
}
