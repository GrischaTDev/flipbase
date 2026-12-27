import { describe, expect, it } from 'vitest';
import catalog from '../../../../../../../services/marketplace-worker/test/fixtures/vinted-catalog-attributes.json';
import { listingCurrentContentFixture } from '../../../../../../../services/marketplace-worker/test/fixtures/vinted-listing-current-content';
import { emptyVintedListingContent } from './vinted-listing-content';
import {
  vintedListingCatalogCategoryFields,
  vintedListingCatalogExtraFields,
  vintedListingExtraFieldErrors,
  withVintedListingExtraValues,
  type VintedListingCatalogRows,
} from './vinted-listing-catalog-fields';
import {
  parseVintedListingCategoryFields,
  validateVintedListingSubmission,
} from './vinted-listing-category-fields';
import {
  transferVintedListingChoices,
  transferVintedListingExtraValues,
} from './vinted-listing-category-change';
import { parseVintedListingChoices } from '../../../../../../../services/marketplace-worker/src/vinted-listing-contracts';
import { resolveFlipbaseVintedListingContent } from '../../../../../../../services/marketplace-worker/src/vinted-listing-form-mapping';
import {
  flipbaseVintedListingFields,
  prepareFlipbaseVintedListingContent,
  recommendedVintedPackageSizeId,
} from './flipbase-vinted-listing-form';
import { storedVintedListingEdit } from './vinted-stored-listing-edit';
import { vintedListingEditSelection, withVintedListingBrand } from './vinted-listing-edit-form';

interface CatalogFixture {
  categories: Record<
    string,
    {
      path: string;
      fields: {
        code: string;
        sizeGroupIds?: number[];
        options?: string | { id: number; title: string }[];
      }[];
    }
  >;
  sizeGroups: Record<string, { title: string; options: { id: number; title: string }[] }>;
  options: Record<string, { id: number; title: string }[]>;
}
const fixture = catalog as unknown as CatalogFixture;

/** Zeilen, wie sie die Katalogtabellen für eine gemessene Kategorie liefern. */
function rows(categoryId: number): VintedListingCatalogRows {
  const category = fixture.categories[String(categoryId)]!;
  const groups = category.fields.find((field) => field.code === 'size')?.sizeGroupIds ?? [];
  return {
    fields: category.fields.map((field, position) => ({
      field_code: field.code,
      position,
      option_ids: null,
    })),
    sizeGroups: groups.map((id, position) => ({ size_group_id: id, position })),
    sizes: groups.flatMap((group) =>
      fixture.sizeGroups[String(group)]!.options.map((size, position) => ({
        id: size.id,
        size_group_id: group,
        title: size.title,
        position,
      })),
    ),
    options: [
      ...fixture.options['condition']!.map((option, position) => ({
        field_code: 'condition',
        ...option,
        position,
      })),
      ...fixture.options['material']!.map((option, position) => ({
        field_code: 'material',
        ...option,
        position,
      })),
      ...(fixture.options['colors'] as { id: number; title: string }[]).map(
        ({ id, title }, position) => ({ field_code: 'color', id, title, position }),
      ),
    ],
  };
}

describe('Lokaler Vinted-Katalog in den Inseratmasken', () => {
  it.each([true, false, null])(
    'wertet die Farbpflicht der gewählten Kategorie aus (%s)',
    (required) => {
      const data = rows(5555);
      const schema = vintedListingCatalogCategoryFields(5555, {
        ...data,
        fields: data.fields.map((field) =>
          field.field_code === 'color' ? { ...field, required } : field,
        ),
      })!;
      const editor = flipbaseVintedListingFields(5555, 'Tücher & Schals', undefined, schema);
      const issues = validateVintedListingSubmission(
        { ...emptyVintedListingContent(), categoryId: 5555 },
        [],
        editor,
      );
      expect(issues.filter((issue) => issue.field === 'color')).toEqual(
        required ? [{ field: 'color', code: 'missing' }] : [],
      );
    },
  );
  const categories = Object.entries(fixture.categories).map(([id, category]) => {
    const categoryId = Number(id);
    const data = rows(categoryId);
    const schema = vintedListingCatalogCategoryFields(categoryId, {
      ...data,
      fields: [
        ...data.fields,
        { field_code: 'package', position: data.fields.length, option_ids: [1, 2, 3] },
      ],
      options: [
        ...data.options,
        ...fixture.options['packageSizes'].map((option, position) => ({
          ...option,
          field_code: 'package',
          position,
        })),
        ...category.fields.flatMap((field) =>
          Array.isArray(field.options)
            ? field.options.map((option, position) => ({
                ...option,
                field_code: field.code,
                position,
              }))
            : [],
        ),
      ],
    })!;
    return {
      schema,
      photoUrls: [],
      content: { ...emptyVintedListingContent(), categoryId, categoryLabel: category.path },
    };
  });
  it.each(categories)('prüft alle Zielkategorien für $content.categoryLabel', (listing) => {
    const brand = { brandId: 53, brandLabel: 'Nike' };
    const sizes = listing.schema.fields.find((group) => group.field === 'size')?.choices ?? [];
    const size = sizes.find((choice) => ['38', 'EU 38', 'L'].includes(choice.label)) ?? sizes[0];
    const source = withVintedListingBrand(
      {
        ...listing,
        content: {
          ...listing.content,
          ...brand,
          sizeId: size?.id ?? null,
          sizeLabel: size?.label ?? '',
          colorIds: [3, 26],
          colorLabels: ['Grau', 'Hellblau'],
          materialIds: [149],
          materialLabels: ['Acryl'],
          conditionId: 2,
          conditionLabel: 'Sehr gut',
          packageSizeId: 2,
        },
      },
      brand,
    );
    const current = {
      brand: '53',
      size: size ? String(size.id) : '',
      condition: '2',
      color: 'Grau · Hellblau',
      material: 'Acryl',
      package: '2',
      accessory_department: '',
    };
    for (const target of categories.filter((other) => other !== listing)) {
      const { fields } = transferVintedListingChoices(
        source,
        target,
        current,
        new Map([['53', 'Nike']]),
        listing.schema.categoryId,
      );
      expect(fields, target.content.categoryLabel).toMatchObject({
        brand: '53',
        condition: '2',
        color: 'Grau · Hellblau',
        material: 'Acryl',
        package: '2',
        accessory_department: '',
      });
      const offered = target.schema.fields.find((group) => group.field === 'size')?.choices ?? [];
      if (!offered.length || !size) expect(fields.size).toBe('');
      else if (offered.some((choice) => choice.id === size.id))
        expect(fields.size).toBe(String(size.id));
      else if (fields.size)
        expect(offered.some((choice) => String(choice.id) === fields.size)).toBe(true);
    }
  });
  it('zeigt bei Damenjeans alle sechs Größengruppen und doppelte Bezeichnungen nur einmal', () => {
    const fields = vintedListingCatalogCategoryFields(1845, rows(1845))!;
    const size = fields.fields.find((field) => field.field === 'size')!;
    expect(new Set(size.choices.map((choice) => choice.sizeGroupId))).toEqual(
      new Set([80, 82, 81, 83, 84, 85]),
    );
    expect(size.choices.filter((choice) => choice.label === 'Sonstige')).toHaveLength(1);
    expect(size.choices.find((choice) => choice.label === 'EU 38')?.id).toBe(1944);
    expect(
      fields.fields.find((field) => field.field === 'condition')?.choices.map((c) => c.label),
    ).toContain('Neu, mit Etikett');
  });

  it('bietet Herrenjeans die Größen Männer und die Bundweiten mit Vinteds Bezeichnung', () => {
    const size = vintedListingCatalogCategoryFields(1819, rows(1819))!.fields.find(
      (field) => field.field === 'size',
    )!;
    expect(size.choices.find((choice) => choice.id === 1640)).toMatchObject({
      label: 'W32 | DE 48',
      sizeGroupId: 77,
    });
    expect(size.choices.find((choice) => choice.label === 'M')?.sizeGroupId).toBe(14);
  });

  it('lässt bei Schals die Größe weg und liefert nichts für ungelesene Kategorien', () => {
    const fields = vintedListingCatalogCategoryFields(5555, rows(5555))!;
    expect(fields.fields.some((field) => field.field === 'size')).toBe(false);
    expect(
      vintedListingCatalogCategoryFields(1, { fields: [], sizeGroups: [], sizes: [], options: [] }),
    ).toBeNull();
  });

  it('nimmt mehrere Größengruppen an und prüft die Feldgruppe gegen die gelieferten', () => {
    const fields = vintedListingCatalogCategoryFields(1819, rows(1819))!;
    expect(parseVintedListingCategoryFields(fields, 1819)).toEqual(fields);
    const size = fields.fields.find((field) => field.field === 'size')!;
    expect(() =>
      parseVintedListingCategoryFields(
        { ...fields, fields: [{ ...size, sizeGroupId: 999 }] },
        1819,
      ),
    ).toThrow();
    expect(
      parseVintedListingChoices('size', [
        { id: 'size-group-14-grid-option-208', label: 'M', selected: false, disabled: false },
      ]).sizeGroupId,
    ).toBe(14);
    // Herrenjeans zeigen im Formular zwei Gruppen zugleich (gemessen am 06.11.2026).
    expect(
      parseVintedListingChoices('size', [
        { id: 'size-group-14-grid-option-208', label: 'M', selected: false, disabled: false },
        {
          id: 'size-group-77-grid-option-1640',
          label: 'W32 | DE 48',
          selected: false,
          disabled: false,
        },
      ]).choices.map((choice) => choice.sizeGroupId),
    ).toEqual([14, 77]);
  });

  it('wählt bei Vinted gelesene Inserate über ihre Kennungen vor, nicht über Bezeichnungen', () => {
    const real = vintedListingCatalogCategoryFields(1819, rows(1819))!;
    const content = {
      ...emptyVintedListingContent(),
      title: 'Levi’s 501',
      description: 'Gut erhalten.',
      priceCents: 2500,
      categoryId: 1819,
      categoryLabel: 'Gerade geschnittene Jeans',
      brandLabel: 'Levi’s',
      sizeId: 1640,
      sizeLabel: 'W32',
      conditionId: 6,
      conditionLabel: 'Neu mit Etikett',
      colorIds: [9],
      colorLabels: ['Blau'],
      materialIds: [303],
      materialLabels: ['Denim'],
    };
    const prepared = prepareFlipbaseVintedListingContent(content, real);
    expect(prepared).toMatchObject({
      sizeId: 1640,
      sizeLabel: 'W32 | DE 48',
      conditionId: 6,
      conditionLabel: 'Neu, mit Etikett',
      colorIds: [9],
      materialIds: [303],
    });
    const entry = {
      ...listingCurrentContentFixture(),
      id: 'a',
      connectionId: 'account-a',
      title: content.title,
      text: content.description,
      price: 25,
      listingContent: content,
    } as unknown as Parameters<typeof storedVintedListingEdit>[0];
    const stored = storedVintedListingEdit(entry, content.description, real)!;
    const selection = vintedListingEditSelection(stored);
    expect(selection.size).toBe('1640');
    expect(selection.condition).toBe('6');
    expect(stored.schema.fields.find((field) => field.field === 'size')?.choices.length).toBe(
      real.fields.find((field) => field.field === 'size')?.choices.length,
    );
  });

  it('ordnet Entwürfe der eigenen Liste weiter über Bezeichnungen zu', () => {
    const real = vintedListingCatalogCategoryFields(1819, rows(1819))!;
    const draft = {
      ...emptyVintedListingContent(),
      categoryId: 1819,
      categoryLabel: 'Gerade geschnittene Jeans',
      sizeId: 4,
      sizeLabel: 'M',
      conditionId: 3,
      conditionLabel: 'Sehr gut',
      attributes: { flipbaseListingForm: '1' },
    };
    expect(prepareFlipbaseVintedListingContent(draft, real)).toMatchObject({
      sizeId: 208,
      conditionId: 2,
    });
    expect(flipbaseVintedListingFields(1819, 'Jeans', draft, real).fields[0]?.field).toBe('size');
  });

  it('überträgt mit Katalogwerten Vinteds Kennungen direkt, ohne Zuordnung über Bezeichnungen', () => {
    const real = vintedListingCatalogCategoryFields(1819, rows(1819))!;
    const draft = {
      ...emptyVintedListingContent(),
      categoryId: 1819,
      categoryLabel: 'Gerade geschnittene Jeans',
      sizeId: 4,
      sizeLabel: 'M',
      conditionId: 3,
      conditionLabel: 'Sehr gut',
      attributes: { flipbaseListingForm: '1' },
    };
    // Ältere Entwürfe der eigenen Liste werden einmal über den Katalog zugeordnet.
    const prepared = prepareFlipbaseVintedListingContent(draft, real);
    expect(prepared.attributes).toEqual({});
    expect(resolveFlipbaseVintedListingContent(prepared, real)).toBe(prepared);
    // Ohne Katalogwerte bleibt die Zuordnung über Bezeichnungen beim Anbieter.
    expect(prepareFlipbaseVintedListingContent(draft, null).attributes).toEqual({
      flipbaseListingForm: '1',
    });
  });
});

describe('Zusatzfelder einer Vinted-Kategorie', () => {
  const skirtRows: VintedListingCatalogRows = {
    fields: [
      {
        field_code: 'skirt_length',
        position: 0,
        option_ids: [392, 649],
        title: 'Rocklänge',
        required: true,
        selection_type: 'single',
        selection_limit: 1,
      },
      { field_code: 'brand', position: 1, option_ids: null },
      { field_code: 'measurements', position: 2, option_ids: null },
      {
        field_code: 'computer_operating_system',
        position: 3,
        option_ids: null,
        title: 'Betriebssystem (empfohlen)',
        required: false,
        selection_type: 'single',
        selection_limit: 1,
      },
      { field_code: 'condition', position: 4, option_ids: [2] },
    ],
    sizeGroups: [],
    sizes: [],
    options: [
      { field_code: 'skirt_length', id: 649, title: 'Knielänge', position: 1 },
      { field_code: 'skirt_length', id: 392, title: 'Mini', position: 0 },
      { field_code: 'skirt_length', id: 391, title: 'Midi', position: 2 },
      { field_code: 'computer_operating_system', id: 7, title: 'Windows', position: 0 },
      { field_code: 'condition', id: 2, title: 'Sehr gut', position: 0 },
    ],
  };

  it('bietet Auswahl- und freie Zusatzfelder mit Vinteds Titel und Pflichtangabe an', () => {
    expect(vintedListingCatalogExtraFields(skirtRows)).toEqual([
      {
        kind: 'choice',
        key: 'skirt_length',
        label: 'Rocklänge',
        required: true,
        multiple: false,
        limit: 1,
        options: [
          { id: 392, label: 'Mini' },
          { id: 649, label: 'Knielänge' },
        ],
      },
      { kind: 'text', key: 'text_shoulder_width', label: 'Schulterweite', unit: 'cm' },
      { kind: 'text', key: 'text_height', label: 'Länge', unit: 'cm' },
      {
        kind: 'choice',
        key: 'computer_operating_system',
        label: 'Betriebssystem (empfohlen)',
        required: false,
        multiple: false,
        limit: 1,
        options: [{ id: 7, label: 'Windows' }],
      },
    ]);
  });

  it('meldet nur fehlende Pflichtfelder und übernimmt oder entfernt Angaben', () => {
    const bookFields = vintedListingCatalogExtraFields({
      ...skirtRows,
      fields: [{ field_code: 'isbn', position: 0, option_ids: null, required: true }],
    });
    expect(vintedListingExtraFieldErrors(bookFields, { text_isbn: ' ' })).toEqual({
      text_isbn: 'Ergänze bitte: ISBN.',
    });
    expect(
      vintedListingExtraFieldErrors(bookFields, { text_isbn: '1'.repeat(201) })['text_isbn'],
    ).toContain('200 Zeichen');
    const extras = vintedListingCatalogExtraFields(skirtRows);
    expect(vintedListingExtraFieldErrors(extras, {})).toEqual({
      skirt_length: 'Ergänze bitte: Rocklänge.',
    });
    expect(transferVintedListingExtraValues({ skirt_length: '999,649,392' }, extras)).toEqual({
      skirt_length: '649',
    });
    expect(vintedListingExtraFieldErrors(extras, { skirt_length: '392' })).toEqual({});
    expect(
      vintedListingExtraFieldErrors(extras, { skirt_length: '999' })['skirt_length'],
    ).toContain('nicht mehr verfügbar');
    expect(
      vintedListingExtraFieldErrors(extras, { skirt_length: '392,649' })['skirt_length'],
    ).toContain('höchstens 1');
    const missingOptions = vintedListingCatalogExtraFields({ ...skirtRows, options: [] });
    expect(vintedListingExtraFieldErrors(missingOptions, {})['skirt_length']).toContain(
      'keine Auswahlwerte',
    );
    expect(
      withVintedListingExtraValues(
        { skirt_length: '649', text_height: '60', accessory_department: '576' },
        { skirt_length: '392', text_height: '' },
      ),
    ).toEqual({ skirt_length: '392', accessory_department: '576' });
  });

  it('bietet die Marke nur an, wenn die Kategorie bei Vinted eine hat', () => {
    const book: VintedListingCatalogRows = {
      fields: [
        { field_code: 'isbn', position: 0, option_ids: null },
        { field_code: 'condition', position: 1, option_ids: [2] },
      ],
      sizeGroups: [],
      sizes: [],
      options: [{ field_code: 'condition', id: 2, title: 'Sehr gut', position: 0 }],
    };
    const real = vintedListingCatalogCategoryFields(2319, book)!;
    const fields = flipbaseVintedListingFields(2319, 'Belletristik', undefined, real);
    expect(fields.fields.some((field) => field.field === 'brand')).toBe(false);
    expect(vintedListingCatalogExtraFields(book)).toEqual([
      { kind: 'text', key: 'text_isbn', label: 'ISBN', unit: '' },
    ]);
    const prepared = prepareFlipbaseVintedListingContent(
      {
        ...emptyVintedListingContent(),
        categoryId: 2319,
        categoryLabel: 'Belletristik',
        brandLabel: 'Keine Marke',
        conditionId: 2,
        conditionLabel: 'Sehr gut',
      },
      real,
    );
    expect(prepared).toMatchObject({ brandId: null, brandLabel: '', conditionId: 2 });
    const withBrand = vintedListingCatalogCategoryFields(5523, skirtRows)!;
    expect(
      flipbaseVintedListingFields(5523, 'Röcke', undefined, withBrand).fields.some(
        (field) => field.field === 'brand',
      ),
    ).toBe(true);
  });
});

describe('Paketgrößen aus dem Vinted-Katalog', () => {
  const packageRows = (
    ids: readonly number[],
    recommended: number | null,
  ): VintedListingCatalogRows => ({
    fields: [
      { field_code: 'condition', position: 0, option_ids: [2] },
      { field_code: 'package', position: 1, option_ids: ids, recommended_option_id: recommended },
    ],
    sizeGroups: [],
    sizes: [],
    options: [
      { field_code: 'condition', id: 2, title: 'Sehr gut', position: 0 },
      ...[
        [1, 'Klein'],
        [2, 'Mittel'],
        [3, 'Groß'],
        [8, '5 kg'],
        [9, '10 kg'],
        [10, '20 kg'],
      ].map(([id, title], position) => ({
        field_code: 'package',
        id: id as number,
        title: title as string,
        position,
      })),
    ],
  });
  const draft = (categoryId: number, packageSizeId: number | null) => ({
    ...emptyVintedListingContent(),
    categoryId,
    categoryLabel: 'Stühle',
    conditionId: 2,
    conditionLabel: 'Sehr gut',
    packageSizeId,
  });

  it('bietet die Paketgrößen der Kategorie an, bei schweren Artikeln 5, 10 und 20 kg', () => {
    const real = vintedListingCatalogCategoryFields(1193, packageRows([8, 9, 10], 8))!;
    const parcel = flipbaseVintedListingFields(1193, 'Stühle', undefined, real).fields.find(
      (field) => field.field === 'package',
    )!;
    expect(parcel.choices.map((choice) => [choice.id, choice.label, choice.selected])).toEqual([
      [8, '5 kg', false],
      [9, '10 kg', false],
      [10, '20 kg', false],
    ]);
    expect(recommendedVintedPackageSizeId(1193, real)).toBe(8);
    expect(vintedListingCatalogExtraFields(packageRows([8, 9, 10], 8))).toEqual([]);
  });

  it('belegt Vinteds Vorschlag vor und ersetzt nicht angebotene Größen', () => {
    const heavy = vintedListingCatalogCategoryFields(1193, packageRows([8, 9, 10], 8))!;
    expect(prepareFlipbaseVintedListingContent(draft(1193, null), heavy).packageSizeId).toBe(8);
    // Eine Standardgröße gibt es bei schweren Kategorien nicht.
    expect(prepareFlipbaseVintedListingContent(draft(1193, 2), heavy).packageSizeId).toBe(8);
    // Eine angebotene Wahl bleibt erhalten.
    expect(prepareFlipbaseVintedListingContent(draft(1193, 10), heavy).packageSizeId).toBe(10);
    // Ohne Vorschlag bleibt eine ungültige Größe offen statt geraten.
    const none = vintedListingCatalogCategoryFields(5523, packageRows([1, 2, 3], null))!;
    expect(recommendedVintedPackageSizeId(5523, none)).toBeNull();
    expect(prepareFlipbaseVintedListingContent(draft(5523, 9), none).packageSizeId).toBeNull();
    expect(prepareFlipbaseVintedListingContent(draft(5523, 2), none).packageSizeId).toBe(2);
    // Ohne Katalog bleibt die bisherige Auswahl 1–3 unverändert.
    expect(prepareFlipbaseVintedListingContent(draft(5523, 2), null).packageSizeId).toBe(2);
  });
});
