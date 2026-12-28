import type {
  VintedListingChoiceField,
  VintedListingContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedListingItem } from './vinted-browser-listing-item.ts';

/** Merkmale mit fester Auswahlliste, die eine Bearbeitung ändern kann. */
export const editableVintedChoiceFields = [
  'brand',
  'size',
  'condition',
  'package',
  'color',
  'material',
  'accessory_department',
] as const;

/** Gewünschte Auswahl je Merkmal; ein nie gewähltes Merkmal bleibt leer statt „Keine Marke“. */
export function wantedVintedChoiceIds(
  content: VintedListingContent,
  field: VintedListingChoiceField,
): readonly (number | null)[] {
  switch (field) {
    case 'accessory_department':
      return content.attributes['accessory_department']
        ? [Number(content.attributes['accessory_department'])]
        : [];
    case 'brand':
      return content.brandId === null && !content.brandLabel ? [] : [content.brandId];
    case 'size':
      return content.sizeId === null ? [] : [content.sizeId];
    case 'condition':
      return content.conditionId === null ? [] : [content.conditionId];
    case 'package':
      return content.packageSizeId === null ? [] : [content.packageSizeId];
    case 'color':
      return content.colorIds;
    case 'material':
      return content.materialIds;
    default:
      throw new Error('Dieses Merkmal lässt sich im Vinted-Inserat nicht ändern.');
  }
}

export function sameVintedChoice(
  left: VintedListingContent,
  right: VintedListingContent,
  field: VintedListingChoiceField,
): boolean {
  const leftIds = wantedVintedChoiceIds(left, field);
  const rightIds = wantedVintedChoiceIds(right, field);
  return leftIds.length === rightIds.length && leftIds.every((id) => rightIds.includes(id));
}

/** Vergleicht nur, was Vinted speichert; die Reihenfolge von Farben und Materialien ist unerheblich. */
export function sameVintedListingContent(
  left: VintedListingContent,
  right: VintedListingContent,
): boolean {
  return (
    left.title === right.title &&
    left.description === right.description &&
    left.priceCents === right.priceCents &&
    left.categoryId === right.categoryId &&
    editableVintedChoiceFields.every((field) => sameVintedChoice(left, right, field))
  );
}

/** Der gespeicherte Stand in der Form des Ausgangsstands; verglichen werden Texte und Kennungen. */
export function vintedListingContentFromItem(
  item: VintedListingItem,
  base: VintedListingContent,
): VintedListingContent {
  return {
    ...base,
    title: item.title,
    description: item.description,
    priceCents: item.priceCents,
    categoryId: item.categoryId,
    brandId: item.brandId,
    // Die Abfrage nennt die Marke nur als Kennung; eine frei eingetragene bleibt die des Ausgangsstands.
    brandLabel: item.brandId === null && base.brandId !== null ? '' : base.brandLabel,
    sizeId: item.sizeId,
    attributes: {
      ...Object.fromEntries(
        Object.entries(base.attributes).filter(
          ([key]) => !['accessory_department', 'accessory_department_label'].includes(key),
        ),
      ),
      ...(item.accessoryDepartmentId === null
        ? {}
        : { accessory_department: String(item.accessoryDepartmentId) }),
    },
    conditionId: item.conditionId,
    colorIds: [...item.colorIds],
    materialIds: [...item.materialIds],
    packageSizeId: item.packageSizeId,
  };
}
