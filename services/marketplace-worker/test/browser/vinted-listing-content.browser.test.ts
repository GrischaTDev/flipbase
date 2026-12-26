import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import { readVintedListingCurrentContent } from '../../src/vinted-browser-listing-content.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';

/** Ausschließlich synthetische Anbieterantworten, einschließlich aller Fotoabrufe. */
async function fixture(
  page: Page,
  options: {
    accessory?: boolean;
    /** Menü der Zielgruppe mit widersprüchlichem Eintrag oder ohne markierte Auswahl. */
    accessoryMenu?: 'unreadable' | 'unmarked';
    accessoryLabel?: string;
    accessoryDepartmentIds?: readonly number[];
    foreign?: boolean;
    unknown?: boolean;
    changed?: boolean;
    unsafePhoto?: boolean;
    /** Antwort von Vinteds Inserat-Schnittstelle: anderes Inserat oder nicht lesbar. */
    item?: 'other' | 'unavailable';
    /** Die Marke steht nicht in der Vorschlagsliste und erscheint erst nach der Suche. */
    brandSearch?: boolean;
    missingAiPhoto?: boolean;
    missingBump?: boolean;
    unknownCheckbox?: boolean;
    measurements?: boolean;
    mainWithoutId?: boolean;
    invalidMaterialChoice?: boolean;
    hiddenCondition?: boolean;
    categoryTestId?: boolean;
    categoryControl?: 'empty' | 'long' | 'duplicate' | 'non-input';
  } = {},
) {
  let writes = 0;
  await page.route('**/*', (route) => {
    if (route.request().method() !== 'GET') writes++;
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v2/users/current')
      return route.fulfill({
        json: { user: { id: options.foreign ? '456' : '123', login: 'fixture' } },
      });
    // Wie bei Vinted: Die Bearbeitungsmaske erhält das Inserat mit seiner Kategorie hierüber.
    if (url.pathname.startsWith('/api/v2/item_upload/items/'))
      return options.item === 'unavailable'
        ? route.fulfill({ status: 404, json: { code: 104 } })
        : route.fulfill({
            json: {
              item: {
                id: options.item === 'other' ? 11111 : Number(url.pathname.split('/').at(-1)),
                catalog_id: 2738,
                brand_id: 254956,
                brand_dto: { id: 254956, title: 'Jako' },
                title: 'Nicht verwendeter Titel',
                item_attributes: options.accessoryDepartmentIds
                  ? [{ code: 'accessory_department', ids: options.accessoryDepartmentIds }]
                  : [],
              },
              code: 0,
            },
          });
    if (url.hostname.endsWith('.vinted.net') || url.pathname === '/unsafe.png')
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAADklEQVQIW2NkgAJGGAMAAC0AA7HLAIQAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<main${options.mainWithoutId ? '' : ' id="content"'}>
      <input name="photos" type="file" accept="image/jpeg,image/png"><input name="title" value="Meine Schuhe"><textarea name="description">Sehr gut erhalten.</textarea><input name="price" value="20,50 €">
      ${options.missingAiPhoto ? '' : '<input id="ai_photo" type="checkbox" checked>'}${options.missingBump ? '' : '<input id="bump" type="checkbox">'}${options.unknownCheckbox ? '<input id="boost" type="checkbox">' : ''}
      ${options.categoryControl === 'non-input' ? '<span id="category">Fußballschuhe</span>' : `<input id="category" readonly value="${options.categoryControl === 'empty' ? '' : options.categoryControl === 'long' ? 'x'.repeat(201) : 'Fußballschuhe'}">`}${options.categoryControl === 'duplicate' ? '<input id="category" readonly value="Fußballschuhe">' : ''}<input id="brand" readonly value="Jako"><input id="size" readonly value="38"><input id="condition" readonly value="Sehr gut"${options.hiddenCondition ? ' hidden' : ''}><input id="color" readonly value="Blau, Gelb"><input id="material" readonly value="Acryl">
      ${options.measurements ? '<input id="measurement_width" value="46"><input name="measurement_length" type="number" value="65">' : ''}
      ${options.unknown ? '<input name="warranty_code" id="warranty_code" value="Unbekanntes Merkmal">' : ''}
      <div id="category-options" hidden><div role="radio" id="catalog-suggestion-2738" aria-checked="false"><span class="web_ui__Cell__title">Fußballschuhe</span><span>Kinder > Jungs > Schuhe > Sportschuhe</span></div><div role="button" id="catalog-1904">Damen</div><div role="button" id="catalog-1193">Kinder</div></div>
      <div id="brand-options" hidden><input id="brand-search-input" data-testid="brand-search--input">${options.brandSearch ? '' : '<div role="radio" id="suggested-brand-254956" aria-checked="true"><span class="web_ui__Cell__title">Jako</span></div><div role="radio" id="brand-254956" aria-checked="true"><span class="web_ui__Cell__title">Jako</span></div>'}<div role="radio" id="brand-1" aria-checked="false" aria-disabled="true">Gesperrte Marke</div></div>
      <div id="size-options" hidden><div role="checkbox" data-testid="size-group-31-grid-option-607" aria-checked="true">38</div></div>
      <div id="condition-options" hidden><div role="radio" id="condition-2" aria-checked="true">Sehr gut</div></div>
      <div id="color-options" hidden><div role="checkbox" id="color-1" aria-checked="true">Blau</div><div role="checkbox" id="color-2" aria-checked="true">Gelb</div></div>
      <div id="material-options" hidden><div role="checkbox" id="material-suggestion-298" aria-checked="false">Wildleder</div><div role="checkbox" id="material-149"${options.invalidMaterialChoice ? '' : ' aria-checked="true"'}>Acryl</div><div role="checkbox" id="material-298" aria-checked="false">Wildleder</div></div>
      <span id="package-label">Mittel</span><label><input type="radio" id="package_type_selector_2" aria-labelledby="package-label" checked></label>
      <div data-testid="media-upload-grid"><div data-testid="image-wrapper-0"><img src="${options.unsafePhoto ? 'https://www.vinted.de/unsafe.png' : 'https://images1.vinted.net/tc/fixtureA/f800/1788288106.webp'}"></div><div data-testid="image-wrapper-1"><img src="https://images2.vinted.net/t/fixtureB/800x600/1788288107.webp"></div></div>
      <button id="save">Speichern</button>
      </main><script>
      const names=['category','brand','size','condition','color','material'];
      if (${!!options.accessory}) {
        document.querySelector('main').insertAdjacentHTML('beforeend', '<input id="accessory_department" name="accessory_department" readonly value="${options.accessoryLabel ?? 'Herren'}" data-testid="category-accessory_department-single-list-input"><div id="accessory_department-options" hidden><div role="radio" id="accessory_department-575" aria-checked="${!options.accessoryMenu}"><div class="web_ui__Cell__title">Herren</div></div>${options.accessoryMenu === 'unreadable' ? '<div role="radio" id="accessory_department-575" aria-checked="true">Vorgeschlagen: Herren</div>' : ''}<div role="radio" id="accessory_department-576" aria-checked="false">Damen</div></div>');
        names.push('accessory_department');
      }
      ${options.categoryTestId ? 'document.querySelector("#category").setAttribute("data-testid", "catalog-select-dropdown-input");' : ''}
      const hide=()=>names.forEach(name=>document.querySelector('#'+name+'-options').hidden=true);
      names.forEach(name=>document.querySelector('#'+name).onclick=()=>{hide();document.querySelector('#'+name+'-options').hidden=false;${options.changed ? "if(name==='material')document.querySelector('[name=price]').value='21,00 €';" : ''}});
      document.onkeydown=event=>{if(event.key==='Escape')hide();};
      document.querySelector('#brand-search-input').oninput=event=>{if(event.target.value==='Jako'&&!document.querySelector('#brand-254956'))document.querySelector('#brand-options').insertAdjacentHTML('beforeend','<div role="radio" id="brand-254956" aria-checked="true"><span class="web_ui__Cell__title">Jako</span></div>');};
      document.querySelector('#save').onclick=()=>fetch('/fixture/save',{method:'POST'});
      </script>`,
    });
  });
  return () => writes;
}

test('reads the complete selected content and ordered photos from an own fresh tab without saving', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage(),
      writes = await fixture(page);
    const result = await readVintedListingCurrentContent(page, '123', '98765', () =>
      Promise.resolve(),
    );
    assert.equal(page.isClosed(), true);
    assert.equal(result.externalId, '98765');
    assert.equal(result.externalAccountId, '123');
    assert.deepEqual(result.content, {
      title: 'Meine Schuhe',
      description: 'Sehr gut erhalten.',
      priceCents: 2050,
      currency: 'EUR',
      categoryId: 2738,
      categoryLabel: 'Fußballschuhe',
      brandId: 254956,
      brandLabel: 'Jako',
      sizeId: 607,
      sizeLabel: '38',
      conditionId: 2,
      conditionLabel: 'Sehr gut',
      colorIds: [1, 2],
      colorLabels: ['Blau', 'Gelb'],
      materialIds: [149],
      materialLabels: ['Acryl'],
      packageSizeId: 2,
      attributes: {},
    });
    assert.equal(result.aiPhoto, true);
    assert.equal(result.bump, false);
    assert.equal(result.photoUrls.length, 2);
    assert.equal(
      result.schema.fields
        .find((field) => field.field === 'brand')
        ?.choices.find((choice) => choice.id === 1)?.disabled,
      true,
    );
    assert.equal(writes(), 0);
  } finally {
    await browser.close();
  }
});
test('reads existing listings whose category input also carries the dropdown test id', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page, { categoryTestId: true });
    const result = await readVintedListingCurrentContent(page, '123', '98765', () =>
      Promise.resolve(),
    );
    assert.equal(result.content.categoryId, 2738);
    assert.equal(result.content.categoryLabel, 'Fußballschuhe');
    assert.equal(result.content.brandId, 254956);
    assert.equal(result.photoUrls.length, 2);
    assert.equal(page.isClosed(), true);
    assert.equal(writes(), 0);
  } finally {
    await browser.close();
  }
});

test('reads existing listings in the current main region without optional AI or push controls and still blocks unknown checkboxes', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page, {
      missingAiPhoto: true,
      missingBump: true,
      mainWithoutId: true,
      measurements: true,
    });
    const result = await readVintedListingCurrentContent(page, '123', '98765', () =>
      Promise.resolve(),
    );
    assert.equal(result.aiPhoto, false);
    assert.equal(result.schema.aiPhoto, null);
    assert.equal(result.bump, false);
    assert.equal(result.schema.bump, null);
    assert.equal(result.content.title, 'Meine Schuhe');
    assert.equal(result.content.attributes['text_shoulder_width'], '46');
    assert.equal(result.content.attributes['text_height'], '65');
    assert.equal(result.content.priceCents, 2050);
    assert.equal(result.photoUrls.length, 2);
    assert.equal(page.isClosed(), true);
    assert.equal(writes(), 0);

    const incomplete = await browser.newPage();
    const otherWrites = await fixture(incomplete, {
      missingAiPhoto: true,
      missingBump: true,
      unknownCheckbox: true,
    });
    await assert.rejects(
      readVintedListingCurrentContent(incomplete, '123', '98765', () => Promise.resolve()),
      (error) => error instanceof VintedListingReadError && error.step === 'values',
    );
    assert.equal(incomplete.isClosed(), true);
    assert.equal(otherWrites(), 0);
  } finally {
    await browser.close();
  }
});

test('keeps unknown fields visible and rejects foreign accounts, changed content and unsafe photo sources', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page, { unknown: true });
    const result = await readVintedListingCurrentContent(page, '123', '98765', () =>
      Promise.resolve(),
    );
    assert.deepEqual(result.schema.unknownFields, ['warranty_code']);
    assert.equal(writes(), 0);
    for (const [options, step] of [
      [{ foreign: true }, 'identity'],
      [{ changed: true }, 'changed'],
      [{ unsafePhoto: true }, 'photos'],
    ] as const) {
      const other = await browser.newPage(),
        count = await fixture(other, options);
      // Der Abbruch nennt nur den festen Schritt, keine Seiteninhalte.
      await assert.rejects(
        readVintedListingCurrentContent(other, '123', '98765', () => Promise.resolve()),
        (error) => error instanceof VintedListingReadError && error.step === step,
      );
      assert.equal(other.isClosed(), true);
      assert.equal(count(), 0);
    }
  } finally {
    await browser.close();
  }
});
test('preserves existing user pages and closes its own page after revocation', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    await fixture(page);
    await page.goto('https://www.vinted.de/items/98765/edit');
    await assert.rejects(
      readVintedListingCurrentContent(page, '123', '98765', () => Promise.resolve()),
    );
    assert.equal(page.isClosed(), false);
    assert.equal(await page.locator('input[name=title]').inputValue(), 'Meine Schuhe');
    const own = await browser.newPage();
    await fixture(own);
    let checks = 0;
    await assert.rejects(
      readVintedListingCurrentContent(own, '123', '98765', async () => {
        if (++checks > 5) throw new Error('revoked');
      }),
      (error) => error instanceof VintedListingReadError && error.step === 'authorize',
    );
    assert.equal(own.isClosed(), true);
  } finally {
    await browser.close();
  }
});

test('takes the category from the listing itself and fails at the category step without it', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const item of ['other', 'unavailable'] as const) {
      const page = await browser.newPage();
      await fixture(page, { item });
      await assert.rejects(
        readVintedListingCurrentContent(page, '123', '98765', async () => undefined),
        (error) => error instanceof VintedListingReadError && error.step === 'category',
        item,
      );
    }
  } finally {
    await browser.close();
  }
});

test('keeps typed choice failures and the current field while reading complete content', async () => {
  const browser = await firefox.launch();
  try {
    for (const [options, step] of [
      [{ invalidMaterialChoice: true }, 'material_parse'],
      [{ hiddenCondition: true }, 'condition'],
    ] as const) {
      const page = await browser.newPage();
      const writes = await fixture(page, options);
      await assert.rejects(
        readVintedListingCurrentContent(page, '123', '98765', async () => undefined),
        (error) => error instanceof VintedListingReadError && error.step === step,
      );
      assert.equal(page.isClosed(), true);
      assert.equal(writes(), 0);
    }
  } finally {
    await browser.close();
  }
});

test('an authorization failure takes priority over a typed listing field error', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page);
    let checks = 0;
    await assert.rejects(
      readVintedListingCurrentContent(page, '123', '98765', async () => {
        if (++checks > 5) throw new VintedListingReadError('material_parse');
      }),
      (error) => error instanceof VintedListingReadError && error.step === 'authorize',
    );
    assert.ok(checks > 5);
    assert.equal(page.isClosed(), true);
    assert.equal(writes(), 0);
  } finally {
    await browser.close();
  }
});

test('rejects empty, excessive, duplicate and non-input category controls before reading choices', async () => {
  const browser = await firefox.launch();
  try {
    for (const categoryControl of ['empty', 'long', 'duplicate', 'non-input'] as const) {
      const page = await browser.newPage();
      const writes = await fixture(page, { categoryControl });
      await assert.rejects(
        readVintedListingCurrentContent(page, '123', '98765', async () => undefined),
        (error) => error instanceof VintedListingReadError && error.step === 'category',
        categoryControl,
      );
      assert.equal(page.isClosed(), true);
      assert.equal(writes(), 0);
    }
  } finally {
    await browser.close();
  }
});

test('finds the brand of the listing through the search when the suggestions do not show it', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const writes = await fixture(page, { brandSearch: true });
    const result = await readVintedListingCurrentContent(
      page,
      '123',
      '98765',
      async () => undefined,
    );
    assert.equal(result.content.brandId, 254956);
    assert.equal(result.content.brandLabel, 'Jako');
    // Der Materialvorschlag über der Liste zählt nicht als zweite Auswahl.
    assert.deepEqual(result.content.materialIds, [149]);
    assert.equal(writes(), 0);
  } finally {
    await browser.close();
  }
});

test('retains the selected native accessory department when reading relisting source content', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    const writes = await fixture(page, { accessory: true, categoryTestId: true });
    const result = await readVintedListingCurrentContent(
      page,
      '123',
      '98765',
      async () => undefined,
    );
    assert.deepEqual(result.content.attributes, {
      accessory_department: '575',
      accessory_department_label: 'Herren',
    });
    assert.equal(result.schema.unknownFields.length, 0);
    assert.equal(writes(), 0);
  } finally {
    await browser.close();
  }
});

test('reads the department of a saved scarf even when its menu is unreadable or unmarked', async () => {
  const browser = await firefox.launch();
  try {
    for (const accessoryMenu of ['unreadable', 'unmarked'] as const) {
      const page = await browser.newPage();
      const writes = await fixture(page, {
        accessory: true,
        accessoryMenu,
        accessoryDepartmentIds: [575],
      });
      const result = await readVintedListingCurrentContent(
        page,
        '123',
        '98765',
        async () => undefined,
      );
      assert.deepEqual(
        result.content.attributes,
        { accessory_department: '575', accessory_department_label: 'Herren' },
        accessoryMenu,
      );
      const department = result.schema.fields.find(
        (field) => field.field === 'accessory_department',
      );
      // Nur ein lesbares Menü liefert die vollständige Auswahl der Kategorie.
      assert.equal(department?.choices.length, accessoryMenu === 'unreadable' ? 1 : 2);
      assert.equal(writes(), 0);
    }
  } finally {
    await browser.close();
  }
});

test('never guesses the department without a matching saved item value', async () => {
  const browser = await firefox.launch();
  try {
    for (const [options, step] of [
      [{ accessoryMenu: 'unreadable' }, 'accessory_department_parse'],
      [
        { accessoryMenu: 'unreadable', accessoryDepartmentIds: [575, 576] },
        'accessory_department_parse',
      ],
      [
        { accessoryMenu: 'unmarked', accessoryDepartmentIds: [575], accessoryLabel: 'Damen' },
        'accessory_department',
      ],
    ] as const) {
      const page = await browser.newPage();
      await fixture(page, { accessory: true, ...options });
      await assert.rejects(
        readVintedListingCurrentContent(page, '123', '98765', async () => undefined),
        (error: unknown) => error instanceof VintedListingReadError && error.step === step,
      );
    }
  } finally {
    await browser.close();
  }
});
