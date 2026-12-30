import { describe, expect, it } from 'vitest';
import { listingCurrentContentFixture } from '../../../../../../../services/marketplace-worker/test/fixtures/vinted-listing-current-content';
import { parseVintedListingCategoryFields } from '../../../../../../../services/marketplace-worker/src/vinted-listing-contracts';
import { createMarketplaceFixtures } from '../../../shared/testing/marketplace-fixtures';
import { parseMarketplacePage } from '../../../shared/models/marketplace-response';
import { storedVintedListingEdit } from './vinted-stored-listing-edit';
import { vintedListingEditSelection, withVintedListingBrand } from './vinted-listing-edit-form';
import type { VintedListingCategoryFields } from './vinted-listing-category-fields';
import {
  applyStoredVintedListingEdit,
  resolveVintedListingEditIntent,
} from '../../../../../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';

function fixture() {
  const current = listingCurrentContentFixture();
  const account = createMarketplaceFixtures().connections[0];
  const entry = parseMarketplacePage(
    {
      items: [
        {
          ...account,
          id: 'a',
          title: current.content.title,
          text: current.content.description,
          price: 20.5,
          listingContent: current.content,
          imageUrls: ['https://originals.example.test/a', 'https://originals.example.test/b'],
        },
      ],
      total: 1,
      nextCursor: null,
    },
    account,
  ).items[0];
  const stored = storedVintedListingEdit(
    { ...entry, listingContent: current.content },
    current.content.description,
  );
  if (!stored) throw new Error('Expected stored content');
  const selection = vintedListingEditSelection(stored);
  const fields = {
    ...selection,
    color: 'Blau · Gelb',
    material: 'Acryl',
    title: current.content.title,
    description: current.content.description,
    price: '20,50',
  };
  return { current, entry, stored, fields };
}

describe('Stored Vinted listing editing', () => {
  it('führt eine gespeicherte Bearbeitung nach JSON-Rundreise gegen den frischen Stand zusammen', () => {
    const { current, stored, fields } = fixture();
    const intent = {
      base: stored,
      fields: { ...fields, title: 'Neuer Titel' },
      initialFields: fields,
      categoryEdit: null,
      extras: null,
      photos: null,
    };
    const live = {
      ...current,
      content: { ...current.content, description: 'Später bei Vinted geändert', priceCents: 3200 },
    };
    const result = resolveVintedListingEditIntent(structuredClone(intent), live);
    expect(result.base).toBe(live.content);
    expect(result.content).toMatchObject({
      title: 'Neuer Titel',
      description: 'Später bei Vinted geändert',
      priceCents: 3200,
    });
    expect(() =>
      resolveVintedListingEditIntent(intent, {
        ...live,
        content: { ...live.content, title: 'Fremde Änderung' },
      }),
    ).toThrow('inzwischen');
  });
  it('prefills stored selections and keeps the saved photo order', () => {
    const { stored } = fixture();
    expect(stored.content.sizeLabel).toBe('38');
    expect(
      stored.schema.fields
        .find((field) => field.field === 'size')
        ?.choices.filter((choice) => choice.selected)
        .map((choice) => choice.label),
    ).toEqual(['38']);
    expect(stored.photoUrls).toEqual([
      'https://originals.example.test/a',
      'https://originals.example.test/b',
    ]);
  });
  it('keeps a legacy size when the category has no size field and produces a valid save schema', () => {
    const { current, entry } = fixture();
    const content = { ...current.content, sizeId: null, sizeLabel: 'M / 38 / 10' };
    const stored = storedVintedListingEdit({ ...entry, listingContent: content }, null, {
      ...current.schema,
      fields: current.schema.fields.filter(({ field }) => field !== 'size'),
    })!;
    const schema = parseVintedListingCategoryFields(stored.schema, content.categoryId);
    expect(schema.fields.find(({ field }) => field === 'size')?.choices).toEqual([
      expect.objectContaining({ selected: true, label: content.sizeLabel }),
    ]);
  });
  it('erhält bei teilweise geänderten Katalogkennungen jede gespeicherte Farbe und jedes Material', () => {
    const { current, entry } = fixture();
    const content = {
      ...current.content,
      colorIds: [1, 999],
      colorLabels: ['Blau (alt)', 'Gelb'],
      materialIds: [149, 998],
      materialLabels: ['Acryl', 'Seide (alt)'],
    };
    const stored = storedVintedListingEdit(
      { ...entry, listingContent: content },
      null,
      current.schema,
    )!;
    const selected = (field: 'color' | 'material') =>
      stored.schema.fields
        .find((group) => group.field === field)
        ?.choices.filter((choice) => choice.selected)
        .map((choice) => choice.label);
    expect(selected('color')).toEqual(['Blau', 'Gelb']);
    expect(selected('material')).toEqual(['Acryl', 'Seide (alt)']);
  });

  it('unterscheidet eine unbekannte Marke von ausdrücklich gewählter „Keine Marke“', () => {
    const { current, entry } = fixture();
    for (const [label, expected] of [
      ['', ''],
      ['Keine Marke', 'none'],
    ]) {
      const saved = storedVintedListingEdit(
        { ...entry, listingContent: { ...current.content, brandId: null, brandLabel: label } },
        null,
      )!;
      expect(vintedListingEditSelection(saved).brand).toBe(expected);
    }
  });
  it('maps local choices to real Vinted identifiers only when saving', () => {
    const { current, stored, fields } = fixture();
    const content = applyStoredVintedListingEdit(stored, current, {
      ...fields,
      title: 'Neu',
      color: 'Blau · Rot',
    });
    expect(content).toMatchObject({
      title: 'Neu',
      colorIds: [1, 3],
      colorLabels: ['Blau', 'Rot'],
      sizeId: 607,
    });
  });
  it('preserves provider changes to untouched fields', () => {
    const { current, stored, fields } = fixture();
    const content = applyStoredVintedListingEdit(
      stored,
      {
        ...current,
        content: {
          ...current.content,
          description: 'Zwischenzeitlich aktualisiert',
          priceCents: 3000,
        },
      },
      { ...fields, title: 'Neu' },
    );
    expect(content).toMatchObject({
      title: 'Neu',
      description: 'Zwischenzeitlich aktualisiert',
      priceCents: 3000,
    });
  });
  it('rejects a concurrent change to an edited field', () => {
    const { current, stored, fields } = fixture();
    expect(() =>
      applyStoredVintedListingEdit(
        stored,
        { ...current, content: { ...current.content, title: 'Bei Vinted geändert' } },
        { ...fields, title: 'Neu' },
      ),
    ).toThrow('inzwischen');
  });
  it('rejects an unavailable selection instead of clearing it', () => {
    const { current, stored, fields } = fixture();
    expect(() =>
      applyStoredVintedListingEdit(stored, current, { ...fields, color: 'Khaki' }),
    ).toThrow();
  });
  it('maps a local size to a combined provider label and rejects ambiguous matches', () => {
    const { current, stored, fields } = fixture();
    const size = stored.schema.fields
      .find((field) => field.field === 'size')
      ?.choices.find((choice) => choice.label === '39');
    if (!size) throw new Error('Expected local size');
    const fresh = {
      ...current,
      schema: {
        ...current.schema,
        fields: current.schema.fields.map((field) =>
          field.field === 'size'
            ? {
                ...field,
                choices: [
                  ...field.choices,
                  { id: 999, label: '39 / 6', selected: false, disabled: false, sizeGroupId: 31 },
                ],
              }
            : field,
        ),
      },
    };
    expect(
      applyStoredVintedListingEdit(stored, fresh, { ...fields, size: String(size.id) }),
    ).toMatchObject({ sizeId: 999, sizeLabel: '39 / 6' });
    const ambiguous = {
      ...fresh,
      schema: {
        ...fresh.schema,
        fields: fresh.schema.fields.map((field) =>
          field.field === 'size'
            ? {
                ...field,
                choices: [
                  ...field.choices,
                  { id: 1000, label: '39 / 7', selected: false, disabled: false, sizeGroupId: 31 },
                ],
              }
            : field,
        ),
      },
    };
    expect(() =>
      applyStoredVintedListingEdit(stored, ambiguous, { ...fields, size: String(size.id) }),
    ).toThrow();
  });
  it('gibt eine im Formular gesperrte Marke durch die Suche nicht wieder frei', () => {
    const { stored } = fixture();
    const choice = stored.schema.fields.find((field) => field.field === 'brand')!.choices[0];
    const blocked = {
      ...stored,
      schema: {
        ...stored.schema,
        fields: stored.schema.fields.map((field) =>
          field.field === 'brand' ? { ...field, choices: [{ ...choice, disabled: true }] } : field,
        ),
      },
    };
    expect(withVintedListingBrand(blocked, { brandId: choice.id, brandLabel: choice.label })).toBe(
      blocked,
    );
  });
  it('übernimmt eine gesuchte Marke, die Vinted im Formular nicht vorschlägt', () => {
    const { current, stored, fields } = fixture();
    const searched = withVintedListingBrand(stored, { brandId: 4242, brandLabel: 'Levi’s' });
    expect(
      searched.schema.fields
        .find((field) => field.field === 'brand')
        ?.choices.map((choice) => choice.label),
    ).toContain('Levi’s');
    const content = applyStoredVintedListingEdit(searched, current, { ...fields, brand: '4242' });
    expect(content).toMatchObject({ brandId: 4242, brandLabel: 'Levi’s', sizeId: 607 });
  });
  it('lehnt eine Marke ab, die nicht über die Suche gewählt wurde', () => {
    const { current, stored, fields } = fixture();
    expect(() =>
      applyStoredVintedListingEdit(stored, current, { ...fields, brand: '4242' }),
    ).toThrow();
  });
});

describe('Kombinierte Größen älterer Inserate', () => {
  // Wie bei einer Silver-Jeans am 08.11.2026: gespeichert nur „M / 38 / 10“ ohne Kennung,
  // das Vinted-Formular zeigt die Größe als „M“ einer Größengruppe.
  const choice = (id: number, label: string, selected: boolean) => ({
    id,
    label,
    selected,
    disabled: false,
    sizeGroupId: 4,
  });
  function combined() {
    const live = listingCurrentContentFixture();
    const account = createMarketplaceFixtures().connections[0];
    const sizes = [choice(207, 'M', false), choice(208, 'L', false), choice(1640, 'M', false)];
    const catalog = {
      ...live.schema,
      fields: [
        { field: 'size' as const, sizeGroupId: 4, choices: sizes },
        ...live.schema.fields.filter((field) => field.field !== 'size'),
      ],
    };
    const savedContent = { ...live.content, sizeId: null, sizeLabel: '' };
    const entry = parseMarketplacePage(
      {
        items: [
          {
            ...account,
            id: 'a',
            title: live.content.title,
            text: live.content.description,
            size: 'M / 38 / 10',
            price: 20.5,
            listingContent: savedContent,
          },
        ],
        total: 1,
        nextCursor: null,
      },
      account,
    ).items[0];
    const stored = storedVintedListingEdit(
      // Ungekürzte alte Angabe, wie sie im gespeicherten Inhalt stehen kann.
      { ...entry, size: 'M / 38 / 10' },
      live.content.description,
      catalog,
    )!;
    const fresh = {
      ...live,
      content: { ...live.content, sizeId: 207, sizeLabel: 'M' },
      schema: {
        ...live.schema,
        fields: live.schema.fields.map((field) =>
          field.field === 'size'
            ? { ...field, choices: sizes.map((size) => ({ ...size, selected: size.id === 207 })) }
            : field,
        ),
      },
    };
    const selection = vintedListingEditSelection(stored);
    const fields = {
      ...selection,
      color: 'Blau · Gelb',
      material: 'Acryl',
      title: live.content.title,
      description: live.content.description,
      price: '20,50',
    };
    return { stored, fresh, fields };
  }

  it('meldet keinen Konflikt, wenn Vinted dieselbe Größe ohne Zusatzangaben führt', () => {
    const { stored, fresh, fields } = combined();
    expect(vintedListingEditSelection(stored).size).not.toBe('207');
    expect(applyStoredVintedListingEdit(stored, fresh, { ...fields, size: '207' })).toMatchObject({
      sizeId: 207,
      sizeLabel: 'M',
    });
    expect(applyStoredVintedListingEdit(stored, fresh, { ...fields, size: '208' })).toMatchObject({
      sizeId: 208,
      sizeLabel: 'L',
    });
  });

  it('erkennt weiterhin eine echte Größenänderung bei Vinted', () => {
    const { stored, fresh, fields } = combined();
    const changed = {
      ...fresh,
      schema: {
        ...fresh.schema,
        fields: fresh.schema.fields.map((field) =>
          field.field === 'size'
            ? {
                ...field,
                choices: field.choices.map((size) => ({ ...size, selected: size.id === 208 })),
              }
            : field,
        ),
      },
    };
    expect(() => applyStoredVintedListingEdit(stored, changed, { ...fields, size: '207' })).toThrow(
      'inzwischen bei Vinted geändert',
    );
  });
});

describe('Alte kombinierte Größe mit Katalog', () => {
  // Silver-Jeans vom 08.11.2026: gespeichert „M / 38 / 10“ ohne Kennung; der Worker konnte das
  // Größenfeld im Vinted-Formular nicht lesen und lieferte keines.
  const choice = (id: number, label: string, selected = false) => ({
    id,
    label,
    selected,
    disabled: false,
    sizeGroupId: 4,
  });
  function setup() {
    const live = listingCurrentContentFixture();
    const account = createMarketplaceFixtures().connections[0];
    const catalog = {
      ...live.schema,
      fields: [
        {
          field: 'size' as const,
          sizeGroupId: 4,
          choices: [choice(205, 'S'), choice(207, 'M'), choice(208, 'L'), choice(1201, 'EU 38')],
        },
        ...live.schema.fields.filter((field) => field.field !== 'size'),
      ],
    };
    const entry = parseMarketplacePage(
      {
        items: [
          {
            ...account,
            id: 'a',
            title: live.content.title,
            text: live.content.description,
            size: 'M / 38 / 10',
            price: 20.5,
            listingContent: { ...live.content, sizeId: null, sizeLabel: '' },
          },
        ],
        total: 1,
        nextCursor: null,
      },
      account,
    ).items[0];
    const stored = storedVintedListingEdit(entry, live.content.description, catalog)!;
    const withoutSize = {
      ...live,
      content: { ...live.content, sizeId: null, sizeLabel: '' },
      schema: {
        ...live.schema,
        fields: live.schema.fields.filter((field) => field.field !== 'size'),
      },
    };
    const fields = {
      ...vintedListingEditSelection(stored),
      color: 'Blau · Gelb',
      material: 'Acryl',
      title: live.content.title,
      description: live.content.description,
      price: '20,50',
    };
    return { stored, withoutSize, fields };
  }

  it('wählt die enthaltene Buchstabengröße vor und zeigt keine eigene Option', () => {
    const { stored } = setup();
    const size = stored.schema.fields.find((field) => field.field === 'size')!;
    expect(vintedListingEditSelection(stored).size).toBe('207');
    expect(size.choices.map((entry) => entry.label)).toEqual(['S', 'M', 'L', 'EU 38']);
  });

  it('speichert andere Änderungen, obwohl Vinted die Größe nicht lesbar liefert', () => {
    const { stored, withoutSize, fields } = setup();
    expect(
      applyStoredVintedListingEdit(stored, withoutSize, { ...fields, title: 'Neu' }),
    ).toMatchObject({ title: 'Neu', sizeId: null });
  });

  it('meldet eine nicht lesbare Größe statt einer Änderung bei Vinted', () => {
    const { stored, withoutSize, fields } = setup();
    expect(() =>
      applyStoredVintedListingEdit(stored, withoutSize, { ...fields, size: '208' }),
    ).toThrow('Die Größe konnte bei Vinted gerade nicht gelesen werden');
  });
});

describe('Gespeicherte Zusatzangaben beim Auflösen der Bearbeitung', () => {
  it('erhält unveränderte und zwischenzeitlich geänderte Merkmale und prüft Änderungen desselben Felds', () => {
    const { current, stored, fields } = fixture();
    const before = { text_height: '65', text_shoulder_width: '45', skirt_length: '392' };
    const after = { ...before, text_height: '70', text_isbn: '9781234567897' };
    const base = { ...stored, content: { ...stored.content, attributes: before } };
    const live = { ...current, content: { ...current.content, attributes: after } };
    const intent = {
      base,
      fields: { ...fields, price: '21' },
      initialFields: fields,
      photos: null,
      extras: null,
      categoryEdit: null,
    };
    expect(resolveVintedListingEditIntent(intent, live).content.attributes).toEqual(after);
    const edit = (values: Record<string, string>) =>
      resolveVintedListingEditIntent(
        {
          ...intent,
          extras: { categoryId: current.content.categoryId, values },
        },
        live,
      ).content.attributes;
    expect(edit({ text_height: '65', text_shoulder_width: '' })).toEqual({
      text_height: '70',
      skirt_length: '392',
      text_isbn: '9781234567897',
    });
    expect(() => edit({ text_height: '67' })).toThrow('inzwischen');
  });

  it('löst accessory_department im Katalog auch über die gespeicherte ID bei abweichendem Label auf', () => {
    const { entry: baseEntry, current } = fixture();
    const entry = {
      ...baseEntry,
      title: 'Schal',
      listingContent: {
        ...current.content,
        categoryId: 222,
        categoryLabel: 'Modeaccessoires > Schals',
        conditionLabel: 'Sehr gut',
        attributes: { accessory_department: '42', accessory_department_label: 'Jungs' },
      },
    };
    const stored: VintedListingCategoryFields = {
      categoryId: 222,
      fields: [
        {
          field: 'accessory_department',
          sizeGroupId: null,
          choices: [
            { id: 41, label: 'Damen', selected: false, disabled: false, sizeGroupId: null },
            { id: 42, label: 'Jungen', selected: false, disabled: false, sizeGroupId: null },
          ],
        },
      ],
      unknownFields: [],
      acceptedPhotoMimeTypes: ['image/jpeg'],
      titleMaxLength: 100,
      descriptionMaxLength: 2000,
      aiPhoto: false,
      bump: false,
    };
    const snapshot = storedVintedListingEdit(entry, 'Warmer Schal', stored);
    const selected = snapshot?.schema.fields
      .find((field) => field.field === 'accessory_department')
      ?.choices.filter((choice) => choice.selected);
    expect(selected?.map((choice) => choice.id)).toEqual([42]);
  });
});
