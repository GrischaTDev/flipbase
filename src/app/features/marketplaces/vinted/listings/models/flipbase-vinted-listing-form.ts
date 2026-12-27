import type {
  VintedListingCategoryFields,
  VintedListingChoiceSnapshot,
  VintedListingContent,
} from '../../../../../../../supabase/functions/_shared/marketplace-listing-contracts';
import { validVintedListingBrand } from './vinted-listing-brand-selection';
import { catalogSizeForLabel } from '../../../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import {
  categorySizeForLabel,
  transferVintedListingExtraValues,
} from './vinted-listing-category-change';
import type { VintedListingExtraField } from './vinted-listing-catalog-fields';

const marker = 'flipbaseListingForm';
const packages = ['Klein', 'Mittel', 'Groß'];
const colors = [
  'Schwarz',
  'Braun',
  'Grau',
  'Beige',
  'Rosa',
  'Lila',
  'Rot',
  'Gelb',
  'Blau',
  'Grün',
  'Orange',
  'Weiß',
  'Silber',
  'Gold',
  'Mehrfarbig',
  'Khaki',
  'Türkis',
  'Creme',
  'Apricot',
  'Koralle',
  'Bordeaux',
  'Marineblau',
];
const materials = [
  'Baumwolle',
  'Leder',
  'Kunstleder',
  'Wildleder',
  'Polyester',
  'Wolle',
  'Leinen',
  'Denim',
  'Seide',
  'Kunststoff',
  'Metall',
  'Viskose',
  'Nylon',
  'Elasthan',
  'Gummi',
  'Textil',
  'Mesh',
  'Canvas',
  'Kaschmir',
  'Acryl',
  'Polyamid',
  'Synthetik',
];
const conditions = ['Neu mit Etikett', 'Neu ohne Etikett', 'Sehr gut', 'Gut', 'Zufriedenstellend'];
type RealField = 'accessory_department' | 'size' | 'condition' | 'color' | 'material' | 'package';
const range = (start: number, end: number, step = 1) =>
  Array.from({ length: Math.round((end - start) / step) + 1 }, (_, index) =>
    String(start + index * step).replace('.', ','),
  );

/** Standard-Pflichtfelder, die bereits vor einer Kategoriewahl im Editor sichtbar bleiben. */
export function flipbaseVintedStandardFields(
  content?: Partial<Pick<VintedListingContent, 'conditionLabel' | 'colorLabels'>>,
): VintedListingCategoryFields {
  const buildField = (
    name: 'condition' | 'color' | 'package',
    known: readonly string[],
    extras: readonly string[] = [],
    required = false,
  ): VintedListingChoiceSnapshot => ({
    field: name,
    sizeGroupId: null,
    ...(required ? { required: true } : {}),
    choices: [...known, ...extras.filter((label) => label.trim() && !known.includes(label))].map(
      (label, index) => ({
        id: index + 1,
        label,
        selected: false,
        disabled: false,
        sizeGroupId: null,
      }),
    ),
  });
  return {
    categoryId: 0,
    fields: [
      buildField('condition', conditions, content?.conditionLabel ? [content.conditionLabel] : []),
      buildField('color', colors, content?.colorLabels ?? [], true),
      buildField('package', packages),
    ],
    unknownFields: [],
    acceptedPhotoMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    titleMaxLength: 100,
    descriptionMaxLength: 2000,
    aiPhoto: false,
    bump: false,
  };
}

/** Eigene Auswahlkennungen; sie sind ausdrücklich keine Vinted-Kennungen. */
export function flipbaseVintedListingFields(
  categoryId: number,
  categoryPath: string,
  brand?: Pick<VintedListingContent, 'brandId' | 'brandLabel'> &
    Partial<
      Pick<VintedListingContent, 'attributes' | 'sizeLabel' | 'colorLabels' | 'materialLabels'>
    >,
  stored?: VintedListingCategoryFields | null,
): VintedListingCategoryFields {
  // Bei Vinted gelesene Auswahlwerte dieser Kategorie haben Vorrang vor den eigenen Listen.
  const real = stored?.categoryId === categoryId ? stored : null;
  const realField = (name: RealField): VintedListingChoiceSnapshot | null => {
    const found = real?.fields.find((entry) => entry.field === name);
    return found
      ? { ...found, choices: found.choices.map((choice) => ({ ...choice, selected: false })) }
      : null;
  };
  // Ein unbestätigter Markenname bleibt im Entwurf, darf aber keine ungültige Auswahl erzeugen.
  const selectedBrand = brand && validVintedListingBrand(brand) ? brand : null;
  const path = categoryPath.toLocaleLowerCase('de');
  const children = /kinder|baby|mädchen|jungen/.test(path);
  const shoes =
    !/handschuhe/.test(path) && /schuhe|sneaker|stiefel|sandalen|pantoffeln|pumps/.test(path);
  // Vinted nennt oft nur das letzte Kategorieglied, zum Beispiel „Skinny Jeans“.
  const jeans = /jeans/.test(path);
  const clothing =
    jeans ||
    /kleidung|jacken|hosen|kleider|röcke|shirts|pullover|blusen|hemden|mäntel|unterwäsche|bademode|anzüge|overalls|kostüme/.test(
      path,
    );
  const sizes = shoes
    ? range(children ? 16 : 32, children ? 40 : 50, 0.5)
    : /mützen|hüte|kappen/.test(path)
      ? ['Einheitsgröße', ...range(children ? 35 : 50, 66)]
      : /handschuhe/.test(path)
        ? ['XS', 'S', 'M', 'L', 'XL', ...range(4, 12, 0.5)]
        : /gürtel/.test(path)
          ? ['XS', 'S', 'M', 'L', 'XL', ...range(50, 150, 5)]
          : /\bbhs?\b|büstenhalter/.test(path)
            ? range(60, 120, 5).flatMap((band) =>
                ['AA', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'].map(
                  (cup) => band + cup,
                ),
              )
            : children && clothing
              ? [
                  ...range(44, 176, 6),
                  ...range(50, 170, 12).map((size) => `${size}/${Number(size) + 6}`),
                ]
              : clothing
                ? [
                    'XXXS',
                    'XXS',
                    'XS',
                    'S',
                    'M',
                    'L',
                    'XL',
                    'XXL',
                    'XXXL',
                    '4XL',
                    '5XL',
                    '6XL',
                    ...range(30, 70, 2),
                    // Bundweiten wie „W32“ führt Vinted bei Jeans als eigene Größen.
                    ...(jeans ? range(23, 48).map((width) => `W${width}`) : []),
                  ]
                : [];
  // Einzelne ältere Entwürfe enthalten nur den Blattnamen.
  if (!sizes.length && /bomber|jacke|hose|kleid|shirt|pullover/.test(path))
    sizes.push('XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL');
  // Gespeicherte Angaben echter Inserate (z. B. „W32“) sind nicht vollständig in den eigenen
  // Listen enthalten. Sie bleiben gültig; Vinted ordnet sie erst beim Veröffentlichen zu.
  const kept: Partial<Record<VintedListingChoiceSnapshot['field'], readonly string[]>> = {
    // Kombinierte Angaben wie „M / L“ bleiben offen, statt eine von beiden Größen zu raten.
    size:
      brand?.sizeLabel?.trim() && !brand.sizeLabel.includes('/') ? [brand.sizeLabel.trim()] : [],
    color: brand?.colorLabels ?? [],
    material: brand?.materialLabels ?? [],
  };
  const field = (
    name: VintedListingChoiceSnapshot['field'],
    known: readonly string[],
  ): VintedListingChoiceSnapshot => ({
    field: name,
    sizeGroupId: name === 'size' ? 1 : null,
    choices: [
      ...known,
      ...(kept[name] ?? []).filter((label) => label.trim() && !known.includes(label)),
    ].map((label, index) => ({
      id: index + 1,
      label,
      selected: false,
      disabled: false,
      sizeGroupId: name === 'size' ? 1 : null,
    })),
  });
  return {
    categoryId,
    fields: [
      ...(!real && (/modeaccessoires/.test(path) || brand?.attributes?.['accessory_department'])
        ? [
            {
              field: 'accessory_department' as const,
              sizeGroupId: null,
              choices: [
                { id: 576, label: 'Damen' },
                { id: 575, label: 'Herren' },
                { id: 573, label: 'Mädchen' },
                { id: 572, label: 'Jungs' },
              ].map((choice) => ({
                ...choice,
                selected: String(choice.id) === brand?.attributes?.['accessory_department'],
                disabled: false,
                sizeGroupId: null,
              })),
            },
          ]
        : []),
      // Mit echten Werten fehlen Felder, die Vinted für diese Kategorie nicht anbietet.
      ...(real
        ? [
            realField('accessory_department'),
            realField('size'),
            realField('condition'),
            realField('color'),
            realField('material'),
          ].filter((entry) => entry !== null)
        : [
            ...(sizes.length ? [field('size', sizes)] : []),
            field('condition', [
              'Neu mit Etikett',
              'Neu ohne Etikett',
              'Sehr gut',
              'Gut',
              'Zufriedenstellend',
            ]),
            field('color', colors),
            field('material', materials),
          ]),
      // Vinteds Paketgrößen der Kategorie, bei schweren Artikeln etwa 5, 10 und 20 kg.
      realField('package') ?? field('package', packages),
      // Kategorien ohne Marke bei Vinted (z. B. Bücher, Videospiele) bieten auch hier keine an.
      ...(real && !real.fields.some((entry) => entry.field === 'brand')
        ? []
        : [
            {
              field: 'brand' as const,
              sizeGroupId: null,
              choices: [
                {
                  id: selectedBrand?.brandId ?? null,
                  label: selectedBrand?.brandLabel ?? 'Keine Marke',
                  selected: false,
                  disabled: false,
                  sizeGroupId: null,
                },
              ],
            },
          ]),
    ],
    unknownFields: real?.unknownFields ?? [],
    acceptedPhotoMimeTypes: real?.acceptedPhotoMimeTypes ?? [
      'image/jpeg',
      'image/png',
      'image/webp',
    ],
    titleMaxLength: real ? real.titleMaxLength : 100,
    descriptionMaxLength: real ? real.descriptionMaxLength : 2000,
    aiPhoto: false,
    bump: false,
  };
}

/** Der gemeinsame Schal-Katalog erfordert die bisher im Pfad enthaltene Zielgruppe. */
export function resolveScarfCategory(
  content: VintedListingContent,
  categories: readonly { id: number; path: string }[],
): VintedListingContent {
  const department =
    content.categoryId === 89 ? 'Damen' : content.categoryId === 87 ? 'Herren' : null;
  if (!department || categories.some((category) => category.id === content.categoryId))
    return content;
  const target = categories.find(
    (category) => category.id === 5555 && category.path === 'Modeaccessoires > Tücher & Schals',
  );
  const departmentId = department === 'Damen' ? '576' : '575';
  if (
    !target ||
    !['Tücher & Schals', department + ' > Accessoires > Tücher & Schals'].includes(
      content.categoryLabel,
    ) ||
    (content.attributes['accessory_department'] &&
      content.attributes['accessory_department'] !== departmentId)
  )
    return content;
  return {
    ...content,
    categoryId: target.id,
    categoryLabel: target.path,
    attributes: {
      ...content.attributes,
      accessory_department: departmentId,
      accessory_department_label: department,
    },
  };
}

/**
 * Bereitet Inhalte für Prüfung und Übertragung vor. Mit Katalogwerten der Kategorie entstehen
 * Vinteds Kennungen (ältere Entwürfe der eigenen Liste werden dabei über die Bezeichnung
 * zugeordnet); ohne Katalog eigene Auswahlkennungen mit Merker für die Zuordnung beim Anbieter.
 */
export function prepareFlipbaseVintedListingContent(
  content: VintedListingContent,
  stored?: VintedListingCategoryFields | null,
  categoryChange?: {
    readonly sourceLabel: string;
    readonly sourceSizeGroupId: number | null;
    readonly extras: readonly VintedListingExtraField[];
  },
): VintedListingContent {
  if (content.categoryId === null) return content;
  const schema = flipbaseVintedListingFields(
    content.categoryId,
    content.categoryLabel,
    categoryChange ? undefined : content,
    stored,
  );
  const choices = (field: string) =>
    schema.fields
      .find((entry) => entry.field === field)
      ?.choices.filter((choice) => !choice.disabled) ?? [];
  // Bei Vinted gelesene Inhalte tragen Vinteds Kennungen; mit echten Katalogwerten zählen sie
  // vor der Bezeichnung. Entwürfe der eigenen Liste sind markiert und tragen eigene Kennungen.
  const catalog = stored?.categoryId === content.categoryId;
  const real = catalog && !content.attributes[marker];
  const known = (field: string, ids: readonly (number | null)[]) => {
    const found = ids.flatMap((value) => choices(field).filter((choice) => choice.id === value));
    return real && ids.length > 0 && found.length === ids.length ? found : null;
  };
  const realSize = known('size', content.sizeId === null ? [] : [content.sizeId])?.[0];
  const realCondition = known(
    'condition',
    content.conditionId === null ? [] : [content.conditionId],
  );
  const multiple = (
    field: 'color' | 'material',
    ids: readonly number[],
    labels: readonly string[],
  ) => {
    const available = choices(field);
    if (!labels.length && real)
      return ids.flatMap((id) => available.filter((choice) => choice.id === id));
    return labels.flatMap((label, index) => {
      const byId =
        real && ids.length === labels.length
          ? available.find((choice) => choice.id === ids[index])
          : undefined;
      const byLabel = available.filter((choice) => choice.label === label);
      const choice = byId ?? (byLabel.length === 1 ? byLabel[0] : null);
      return choice?.id ? [choice] : [];
    });
  };
  const colors = multiple('color', content.colorIds, content.colorLabels);
  const materials = multiple('material', content.materialIds, content.materialLabels);
  const allSizes = choices('size');
  // Zuerst den Vorschlag aus der normalen Liste prüfen. Eine ergänzte Altbezeichnung
  // wie „EU 38.5“ darf den eindeutigen Vorschlag „38,5“ nicht doppeln.
  const normalSizes =
    !catalog && !categoryChange
      ? (flipbaseVintedListingFields(content.categoryId, content.categoryLabel).fields.find(
          (group) => group.field === 'size',
        )?.choices ?? [])
      : allSizes;
  const sizeId = categoryChange
    ? categorySizeForLabel(
        allSizes,
        content.sizeLabel,
        categoryChange.sourceLabel,
        content.categoryLabel,
        categoryChange.sourceSizeGroupId,
      )
    : (catalogSizeForLabel(normalSizes, content.sizeLabel) ??
      catalogSizeForLabel(allSizes, content.sizeLabel));
  const size = realSize ?? allSizes.find((choice) => sizeId !== null && choice.id === sizeId);
  const withoutBrand = catalog && !schema.fields.some((field) => field.field === 'brand');
  const conditionLabel = (label: string) =>
    label.replaceAll(',', '').trim().toLocaleLowerCase('de');
  const matchingConditions = choices('condition').filter(
    (choice) => conditionLabel(choice.label) === conditionLabel(content.conditionLabel),
  );
  const condition =
    realCondition?.[0] ?? (matchingConditions.length === 1 ? matchingConditions[0] : null);
  let attributes = content.attributes;
  if (categoryChange) {
    const department = choices('accessory_department').find(
      (choice) => String(choice.id) === attributes['accessory_department'],
    );
    attributes = {
      ...transferVintedListingExtraValues(attributes, categoryChange.extras),
      ...(department
        ? {
            accessory_department: String(department.id),
            accessory_department_label: department.label,
          }
        : {}),
    };
  }
  return {
    ...content,
    ...(withoutBrand ? { brandId: null, brandLabel: '' } : {}),
    packageSizeId: catalogPackageSizeId(content, stored),
    sizeId: size?.id ?? null,
    sizeLabel: size?.label ?? (categoryChange ? '' : content.sizeLabel),
    conditionId: condition?.id ?? null,
    conditionLabel: condition?.label ?? (categoryChange ? '' : content.conditionLabel),
    colorIds: colors.map((choice) => choice.id!),
    colorLabels:
      categoryChange || !content.colorLabels.length || colors.length === content.colorLabels.length
        ? colors.map((choice) => choice.label)
        : content.colorLabels,
    materialIds: materials.map((choice) => choice.id!),
    materialLabels:
      categoryChange ||
      !content.materialLabels.length ||
      materials.length === content.materialLabels.length
        ? materials.map((choice) => choice.label)
        : content.materialLabels,
    // Mit Katalogwerten tragen alle Auswahlen Vinteds Kennungen; der Worker überträgt sie direkt.
    // Nur ohne Katalog bleibt der Merker, damit Vinted die eigenen Angaben über die Bezeichnung
    // zuordnet. Paketgröße (1–3), Zielgruppe und Marke tragen schon Vinteds Kennungen.
    attributes: catalog
      ? Object.fromEntries(Object.entries(attributes).filter(([key]) => key !== marker))
      : { ...attributes, [marker]: '1' },
  };
}

/**
 * Paketgröße passend zum Katalog: Eine angebotene Größe bleibt, sonst gilt Vinteds Vorschlag für
 * die Kategorie (im Katalog-Schnappschuss als `selected` markiert) oder keine Angabe. So erhält eine
 * schwere Kategorie keine Standardgröße 1–3, die Vinted dort nicht anbietet.
 */
function catalogPackageSizeId(
  content: VintedListingContent,
  stored?: VintedListingCategoryFields | null,
): number | null {
  const parcel =
    stored?.categoryId === content.categoryId
      ? stored.fields.find((field) => field.field === 'package')
      : undefined;
  if (
    !parcel ||
    parcel.choices.some((choice) => !choice.disabled && choice.id === content.packageSizeId)
  )
    return content.packageSizeId;
  return parcel.choices.find((choice) => !choice.disabled && choice.selected)?.id ?? null;
}

/** Vinteds Vorschlag für die Paketgröße einer Kategorie aus dem Katalog, sonst `null`. */
export function recommendedVintedPackageSizeId(
  categoryId: number | null,
  stored?: VintedListingCategoryFields | null,
): number | null {
  if (categoryId === null || stored?.categoryId !== categoryId) return null;
  return (
    stored.fields
      .find((field) => field.field === 'package')
      ?.choices.find((choice) => choice.selected)?.id ?? null
  );
}

/** Nur die interne Formularversion aus der fachlichen Prüfung entfernen. */
export function flipbaseVintedListingReviewContent(
  content: VintedListingContent,
  stored?: VintedListingCategoryFields | null,
): VintedListingContent {
  const local = prepareFlipbaseVintedListingContent(content, stored);
  return {
    ...local,
    attributes: Object.fromEntries(
      Object.entries(local.attributes).filter(([key]) => key !== marker),
    ),
  };
}
