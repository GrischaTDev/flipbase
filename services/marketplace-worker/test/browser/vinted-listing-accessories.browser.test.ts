import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright';
import { createVintedListingFormFixture } from '../fixtures/vinted-listing-form.ts';
import { listingClaimFixture } from '../fixtures/marketplace-listing-claim.ts';
import { prepareVintedListingFields } from '../../src/vinted-browser-listing-fields.ts';
import { resolveVintedScarfCategory } from '../../src/vinted-browser-listing-category.ts';
import { submitVintedListing } from '../../src/vinted-browser-listing-submit.ts';
import { VintedListingReadError } from '../../src/vinted-listing-read-error.ts';
import {
  validateVintedListingSubmission,
  vintedListingFormMatches,
  vintedListingFormMismatch,
} from '../../src/vinted-listing-contracts.ts';

async function accessoryForm(page: Page) {
  const fixture = await createVintedListingFormFixture(page);
  await page.evaluate(() => {
    const form = document.querySelector('#content');
    if (!form) throw new Error('Missing fixture form');
    document.querySelector('#size')?.remove();
    const category = document.querySelector('#catalog-1223');
    if (!category) throw new Error('Missing fixture category');
    category.id = 'catalog-search-5555-result';
    category.innerHTML = '<div class="web_ui__Cell__title">Tücher &amp; Schals</div>';
    document
      .querySelector('#category-options')
      ?.insertAdjacentHTML(
        'afterbegin',
        '<input id="catalog-search-input" placeholder="Finde eine Kategorie">',
      );
    document.querySelector('#catalog-search-input')?.addEventListener('input', () => {
      const leaves = document.querySelector<HTMLElement>('#category-leaves');
      if (leaves) leaves.hidden = false;
    });
    form.insertAdjacentHTML(
      'beforeend',
      `<input readonly id="accessory_department" name="accessory_department" data-testid="category-accessory_department-single-list-input">
      <div id="accessory-options" hidden>${[
        [576, 'Damen'],
        [575, 'Herren'],
        [573, 'Mädchen'],
        [572, 'Jungs'],
      ]
        .map(
          ([id, label]) =>
            `<div role="radio" id="accessory_department-${id}" aria-checked="false"><div class="web_ui__Cell__title">${label}</div></div>`,
        )
        .join('')}</div>`,
    );
    const input = document.querySelector<HTMLInputElement>('#accessory_department');
    const popup = document.querySelector<HTMLElement>('#accessory-options');
    if (!input || !popup) throw new Error('Missing accessory field');
    input.onclick = () => {
      popup.hidden = false;
    };
    popup.querySelectorAll<HTMLElement>('[role=radio]').forEach((choice) => {
      choice.onclick = () => {
        popup
          .querySelectorAll('[role=radio]')
          .forEach((other) => other.setAttribute('aria-checked', String(other === choice)));
        input.value = choice.textContent ?? '';
        popup.hidden = true;
      };
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') popup.hidden = true;
    });
  });
  return fixture;
}

const content = {
  ...listingClaimFixture.snapshot.content,
  categoryId: 5555,
  categoryLabel: 'Tücher & Schals',
  sizeId: null,
  sizeLabel: '',
  brandId: null,
  brandLabel: 'Keine Marke',
  conditionId: 2,
  conditionLabel: 'Sehr gut',
  colorIds: [3],
  colorLabels: ['Grau'],
  materialIds: [149],
  materialLabels: ['Acryl'],
  packageSizeId: 2,
  attributes: { accessory_department: '575', accessory_department_label: 'Herren' },
};

test('veröffentlicht den gespeicherten Schal in der passenden kontospezifischen Kategorie und liest ihn zurück', async () => {
  const browser = await chromium.launch();
  try {
    for (const [department, departmentId, scarfId] of [
      ['Damen', '576', '89'],
      ['Herren', '575', '87'],
    ] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const fixture = await createVintedListingFormFixture(
        { route: context.route.bind(context), goto: page.goto.bind(page) },
        { scarfCategories: 'split', modernControls: true, publishing: true },
      );
      await page.goto('about:blank');
      const draft = {
        ...content,
        title: 'Schal',
        materialIds: [999],
        attributes: { accessory_department: departmentId, accessory_department_label: department },
      };
      const original = structuredClone(draft);
      const result = await submitVintedListing(
        page,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, content: draft },
        fixture.authorize,
        fixture.authorize,
        async (id) => ({
          id,
          fileName: 'jacke.jpg',
          mimeType: 'image/jpeg',
          bytes: new Uint8Array(123),
        }),
        [5496],
        { saveTimeoutMs: 2000 },
      );
      assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
      assert.equal(fixture.uploads(), 1);
      assert.equal(fixture.saves(), 1);
      const saved = await context.newPage();
      await saved.goto('https://www.vinted.de/items/456/edit');
      assert.equal(
        await saved.locator('#category-options [aria-checked=true]').getAttribute('id'),
        'catalog-' + scarfId,
      );
      assert.equal(
        await saved.locator('#material-options [aria-checked=true]').getAttribute('id'),
        'material-149',
      );
      assert.deepEqual(draft, original);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test('publishes a legacy scarf when a department menu option cannot be read after the third upload', async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const fixture = await createVintedListingFormFixture(
      { route: context.route.bind(context), goto: page.goto.bind(page) },
      { scarfCategories: 'shared', modernControls: true, publishing: true },
    );
    await page.addInitScript(() => {
      if (location.pathname !== '/items/new') return;
      document.addEventListener('DOMContentLoaded', () => {
        let uploads = 0;
        const otherDepartment = document.querySelector('#accessory_department-575');
        document.querySelector('input[name="photos"]')?.addEventListener('change', () => {
          if (++uploads === 3) otherDepartment?.removeAttribute('aria-checked');
        });
        document
          .querySelector('[data-testid="upload-form-save-button"]')
          ?.addEventListener(
            'click',
            () => otherDepartment?.setAttribute('aria-checked', 'false'),
            { capture: true },
          );
      });
    });
    await page.goto('about:blank');
    const draft = {
      ...content,
      title: 'Schal',
      categoryId: 89,
      categoryLabel: 'Damen > Accessoires > Tücher & Schals',
      attributes: {},
    };
    const original = structuredClone(draft);
    const first = listingClaimFixture.snapshot.images[0]!;
    const images = [0, 1, 2].map((index) => ({
      ...first,
      id: String(BigInt(first.id) + BigInt(index)),
      storagePath: first.storagePath.replace(
        /[^/]+$/,
        '20000000-0000-4000-8000-' + String(index + 10).padStart(12, '0') + '.jpg',
      ),
    }));
    const result = await submitVintedListing(
      page,
      '123',
      'publish',
      { ...listingClaimFixture.snapshot, content: draft, images },
      fixture.authorize,
      fixture.authorize,
      async (id) => ({
        id,
        fileName: 'jacke.jpg',
        mimeType: 'image/jpeg',
        bytes: new Uint8Array(123),
      }),
      [1904, 1187],
      { saveTimeoutMs: 2000 },
    );
    assert.equal(result.outcome, 'confirmed', JSON.stringify(result));
    const saved = await context.newPage();
    await saved.goto('https://www.vinted.de/items/456/edit');
    assert.equal(await saved.locator('input[name="category"]').inputValue(), '5555');
    assert.equal(await saved.locator('input[name="accessory_department"]').inputValue(), '576');
    assert.deepEqual(draft, original);

    const newListing = await context.newPage();
    await newListing.goto('https://www.vinted.de/items/new');
    await assert.rejects(
      resolveVintedScarfCategory(
        newListing,
        { ...draft, attributes: { accessory_department: '575' } },
        [1904, 1187],
        fixture.authorize,
      ),
      /Kategorie/,
    );
    assert.equal(fixture.uploads(), 3);
    assert.equal(fixture.saves(), 1);

    await newListing.addInitScript(() => {
      if (location.pathname !== '/items/new') return;
      document.addEventListener('DOMContentLoaded', () => {
        document.querySelector('input[name="photos"]')?.addEventListener('change', () => {
          const button = document.querySelector(
            '[data-testid="category-accessory_department-single-list-input"]',
          );
          if (button) button.textContent = 'Herren';
        });
      });
    });
    await newListing.goto('about:blank');
    await assert.rejects(
      submitVintedListing(
        newListing,
        '123',
        'publish',
        { ...listingClaimFixture.snapshot, content: draft },
        fixture.authorize,
        fixture.authorize,
        async (id) => ({
          id,
          fileName: 'jacke.jpg',
          mimeType: 'image/jpeg',
          bytes: new Uint8Array(123),
        }),
        [1904, 1187],
      ),
      (error: unknown) =>
        error instanceof VintedListingReadError && error.step === 'accessory_department',
    );
    assert.equal(fixture.uploads(), 4);
    assert.equal(fixture.saves(), 1);
  } finally {
    await browser.close();
  }
});

test('erhält den gemeinsamen Schalpfad und lehnt im getrennten Baum unklare Zielgruppen vor dem Upload ab', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const fixture = await createVintedListingFormFixture(page, { scarfCategories: 'split' });
    await page.locator('#category-options').evaluate((menu) => {
      menu.insertAdjacentHTML(
        'afterbegin',
        '<button id="catalog-5496" data-parent="root">Modeaccessoires</button><div role="radio" id="catalog-5555" data-parent="catalog-5496" hidden>Tücher &amp; Schals</div>',
      );
      menu.querySelector('button')?.addEventListener('click', () => {
        menu
          .querySelectorAll<HTMLElement>('[data-parent]')
          .forEach((node) => (node.hidden = node.dataset.parent !== 'catalog-5496'));
      });
    });
    const categoryPath = [5496];
    assert.deepEqual(
      await resolveVintedScarfCategory(page, content, categoryPath, fixture.authorize),
      { content, categoryPath },
    );
    await page.locator('#catalog-5555').evaluate((element) => {
      element.id = 'catalog-999';
      element.textContent = 'Gürtel';
    });
    const mapped = await resolveVintedScarfCategory(page, content, categoryPath, fixture.authorize);
    assert.deepEqual(mapped.categoryPath, [5, 82]);
    assert.equal(mapped.content.categoryId, 87);
    await page.locator('#catalog-5496').evaluate((element) => element.remove());
    for (const attributes of [
      {},
      { accessory_department: '576', accessory_department_label: 'Herren' },
      { accessory_department: '573', accessory_department_label: 'Mädchen' },
    ] as Readonly<Record<string, string>>[]) {
      await assert.rejects(
        resolveVintedScarfCategory(
          page,
          { ...content, attributes },
          categoryPath,
          fixture.authorize,
        ),
        /Kategorie/,
      );
    }
    assert.equal(fixture.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('prepares a selling-only scarf category with its original department without upload or publication', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const fixture = await accessoryForm(page);
    const schema = await prepareVintedListingFields(
      page,
      '123',
      content,
      listingClaimFixture.snapshot.images,
      [],
      fixture.authorize,
    );
    assert.deepEqual(
      validateVintedListingSubmission(content, listingClaimFixture.snapshot.images, schema),
      [],
    );
    assert.equal(
      schema.fields
        .find((field) => field.field === 'accessory_department')
        ?.choices.find((choice) => choice.selected)?.id,
      575,
    );
    assert.equal(await page.locator('#category').inputValue(), 'Tücher & Schals');
    const savedSchema = { ...schema, aiPhoto: false, bump: false };
    const values = {
      title: content.title,
      description: content.description,
      price: String(Number(content.priceCents) / 100),
      ai_photo: false,
      bump: false,
    };
    assert.equal(
      vintedListingFormMatches(
        content,
        listingClaimFixture.snapshot.images,
        savedSchema,
        values,
        false,
      ),
      true,
    );
    assert.equal(
      vintedListingFormMatches(
        content,
        listingClaimFixture.snapshot.images,
        {
          ...savedSchema,
          fields: savedSchema.fields.map((field) =>
            field.field === 'accessory_department'
              ? {
                  ...field,
                  choices: field.choices.map((choice) => ({
                    ...choice,
                    selected: choice.id === 576,
                  })),
                }
              : field,
          ),
        },
        values,
        false,
      ),
      false,
    );
    assert.equal(fixture.writes(), 0);
  } finally {
    await browser.close();
  }
});

test('prüft die Farbpflicht im sichtbaren Schalformular vor dem Upload', async () => {
  const browser = await chromium.launch();
  try {
    for (const required of [false, true]) {
      const page = await browser.newPage();
      const fixture = await accessoryForm(page);
      if (required)
        await page.locator('#color').evaluate((node) => node.setAttribute('aria-required', 'true'));
      const draft = { ...content, colorIds: [], colorLabels: [] };
      const prepare = prepareVintedListingFields(
        page,
        '123',
        draft,
        listingClaimFixture.snapshot.images,
        [],
        fixture.authorize,
      );
      if (required)
        await assert.rejects(
          prepare,
          (error: unknown) =>
            error instanceof VintedListingReadError && error.step === 'required_color',
        );
      else {
        const schema = await prepare;
        const values = {
          title: draft.title,
          description: draft.description,
          price: String(Number(draft.priceCents) / 100),
          ai_photo: false,
          bump: false,
        };
        const actual = { ...schema, aiPhoto: false, bump: false };
        assert.equal(
          vintedListingFormMismatch(
            draft,
            listingClaimFixture.snapshot.images,
            actual,
            values,
            false,
          ),
          null,
        );
        assert.equal(
          vintedListingFormMismatch(
            content,
            listingClaimFixture.snapshot.images,
            actual,
            values,
            false,
          ),
          'color',
        );
        assert.equal(
          vintedListingFormMismatch(
            draft,
            listingClaimFixture.snapshot.images,
            actual,
            { ...values, title: 'Anderer Titel' },
            false,
          ),
          'title',
        );
      }
      assert.equal(fixture.writes(), 0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('rejects missing or conflicting department values before upload or publication', async () => {
  const browser = await chromium.launch();
  try {
    for (const attributes of [
      {},
      { accessory_department: '575', accessory_department_label: 'Damen' },
    ] as Readonly<Record<string, string>>[]) {
      const page = await browser.newPage();
      const fixture = await accessoryForm(page);
      await assert.rejects(
        prepareVintedListingFields(
          page,
          '123',
          { ...content, attributes },
          listingClaimFixture.snapshot.images,
          [],
          fixture.authorize,
        ),
      );
      assert.equal(fixture.writes(), 0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('rejects a category search result with the same label but another identifier', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const fixture = await accessoryForm(page);
    await page.locator('#catalog-search-5555-result').evaluate((element) => {
      element.id = 'catalog-search-5556-result';
    });
    await assert.rejects(
      prepareVintedListingFields(
        page,
        '123',
        content,
        listingClaimFixture.snapshot.images,
        [],
        fixture.authorize,
      ),
    );
    assert.equal(fixture.writes(), 0);
  } finally {
    await browser.close();
  }
});
