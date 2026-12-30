import { closeReservedListingPage } from './browser-step-limit.ts';
import type { Page, Locator } from 'playwright';
import type {
  VintedListingCategoryFields,
  VintedListingContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import {
  VintedInteractionRequiredError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';
import {
  vintedListingFormSelector,
  parseVintedListingCategoryFields,
  parseVintedListingChoices,
  collectVintedListingChoices,
} from './vinted-listing-contracts.ts';
import {
  closeVintedListingChoices,
  readVintedListingCategoryFields,
  readVintedListingChoices,
  openVintedListingChoices,
  openVintedListingChoiceTrigger,
} from './vinted-browser-listing-form.ts';
import {
  vintedListingControlValue,
  vintedListingFormControl,
  waitForVintedListingControlValue,
} from './vinted-listing-form-controls.ts';

function invalid(): Error {
  return new Error('Die Vinted-Kategorie konnte nicht sicher ausgewählt werden.');
}

const sharedScarfCategory = { id: 5555, path: [5496] } as const;
const scarfCategoryLabel = 'Tücher & Schals';
const legacyScarfCategories = [
  { id: 89, path: [1904, 1187], departmentId: '576', department: 'Damen' },
  { id: 87, path: [5, 82], departmentId: '575', department: 'Herren' },
] as const;

/** Im alten Verkaufsbaum ist die Zielgruppe bereits durch die Kategorie eindeutig. */
export function matchesLegacyVintedScarfCategory(
  expected: VintedListingContent,
  categoryId: number,
  departmentId: number | null,
): boolean {
  return (
    expected.categoryId === sharedScarfCategory.id &&
    departmentId === null &&
    legacyScarfCategories.some(
      (category) =>
        category.id === categoryId &&
        expected.attributes.accessory_department === category.departmentId &&
        expected.attributes.accessory_department_label === category.department,
    )
  );
}

/** Vinted verwendet je Konto einen gemeinsamen oder nach Zielgruppe getrennten Verkaufsbaum. */
export async function resolveVintedScarfCategory(
  page: Page,
  content: VintedListingContent,
  categoryPath: readonly number[],
  authorize: () => Promise<void>,
): Promise<{ content: VintedListingContent; categoryPath: readonly number[] }> {
  const original = { content, categoryPath };
  const isOriginalCategory = ({ id, path }: { id: number; path: readonly number[] }) =>
    content.categoryId === id &&
    path.length === categoryPath.length &&
    path.every((id, index) => id === categoryPath[index]);
  const legacyCategory = legacyScarfCategories.find(isOriginalCategory);
  if (!legacyCategory && !isOriginalCategory(sharedScarfCategory)) return original;

  const groups = page.getByRole('button').and(page.locator('[id^="catalog-"]'));
  const visibleChoices = groups
    .or(page.getByRole('radio').and(page.locator('[id^="catalog-"]')))
    .filter({ visible: true })
    .first();
  const openMenu = async () => {
    await authorize();
    await openVintedListingChoiceTrigger(page, 'category', 5000, authorize);
    await groups.filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  };
  const closeMenu = async () => {
    await closeVintedListingChoices(page, 'category');
    if (await visibleChoices.isVisible()) {
      await page
        .locator(vintedListingFormSelector + ' input[name="title"]')
        .click({ timeout: 5000 });
      await visibleChoices.waitFor({ state: 'hidden', timeout: 1000 });
    }
  };
  const waitForChoice = async (choice: Locator) => {
    try {
      await choice.waitFor({ state: 'visible', timeout: 5000 });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return false;
      throw error;
    }
    return true;
  };
  const hasCategory = async ({ id, path }: { id: number; path: readonly number[] }) => {
    for (const [level, parentId] of path.entries()) {
      const group = groups.and(page.locator(`#catalog-${parentId}`));
      const visible = level === 0 ? await group.isVisible() : await waitForChoice(group);
      if (!visible) return false;
      if (!(await group.isEnabled())) throw invalid();
      await authorize();
      await group.click({ timeout: 5000 });
    }
    const leaf = page
      .getByRole('radio', { name: scarfCategoryLabel, exact: true })
      .and(page.locator(`#catalog-${id}`));
    if (!(await waitForChoice(leaf))) return false;
    if (!(await leaf.isEnabled())) throw invalid();
    return true;
  };
  try {
    await openMenu();
    if (await hasCategory(legacyCategory ?? sharedScarfCategory)) return original;
    await closeMenu();
    await openMenu();
    const {
      accessory_department: departmentId,
      accessory_department_label: department,
      ...attributes
    } = content.attributes;
    if (legacyCategory) {
      if (
        (departmentId !== undefined && departmentId !== legacyCategory.departmentId) ||
        (department !== undefined && department !== legacyCategory.department) ||
        !(await hasCategory(sharedScarfCategory))
      )
        throw invalid();
      return {
        content: {
          ...content,
          categoryId: sharedScarfCategory.id,
          categoryLabel: scarfCategoryLabel,
          attributes: {
            ...attributes,
            accessory_department: legacyCategory.departmentId,
            accessory_department_label: legacyCategory.department,
          },
        },
        categoryPath: sharedScarfCategory.path,
      };
    }

    if (
      !legacyScarfCategories.some(
        (category) => category.departmentId === departmentId && category.department === department,
      )
    )
      throw invalid();

    // Gleichnamige Kategorien kommen auch im Sport- und Kinderbereich vor.
    const readId = async (choice: Locator) => {
      const id = /^catalog-([1-9][0-9]*)$/.exec(
        (await choice.getAttribute('id', { timeout: 5000 })) ?? '',
      );
      const categoryId = Number(id?.[1]);
      if (!Number.isSafeInteger(categoryId) || !(await choice.isEnabled())) throw invalid();
      return categoryId;
    };
    const nativePath: number[] = [];
    for (const name of [department, 'Accessoires']) {
      await authorize();
      const group = groups.and(page.getByRole('button', { name, exact: true }));
      nativePath.push(await readId(group));
      await group.click({ timeout: 5000 });
    }
    await authorize();
    const leaf = page.getByRole('radio', { name: scarfCategoryLabel, exact: true });
    const categoryId = await readId(leaf);
    return {
      content: {
        ...content,
        categoryId,
        categoryLabel: scarfCategoryLabel,
        attributes: { ...attributes, flipbaseListingForm: '1' },
      },
      categoryPath: nativePath,
    };
  } finally {
    await closeMenu();
  }
}

/** Wählt nur die Kategorie in einer leeren Neuanlagemaske; keine Artikeltexte, Fotos oder Speicherung. */
export async function selectVintedListingNewCategory(
  page: Page,
  accountId: string,
  categoryId: number,
  categoryPath: readonly number[],
  authorize: () => Promise<void>,
  options: {
    allowRememberedChoices?: boolean;
    categoryLabel?: string;
    existingExternalId?: string;
  } = {},
): Promise<string> {
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !Number.isSafeInteger(categoryId) ||
    categoryId <= 0 ||
    !Array.isArray(categoryPath) ||
    categoryPath.length > 30 ||
    categoryPath.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
    new Set(categoryPath).size !== categoryPath.length ||
    categoryPath.includes(categoryId)
  )
    throw invalid();
  const check = async () => {
    const url = new URL(page.url());
    if (options.existingExternalId && !/^[1-9][0-9]{0,31}$/.test(options.existingExternalId))
      throw invalid();
    const expectedPath = options.existingExternalId
      ? `/items/${options.existingExternalId}/edit`
      : '/items/new';
    if (url.origin !== 'https://www.vinted.de' || url.pathname !== expectedPath) throw invalid();
    await authorize();
    if ((await readVintedAccountIdentity(page))?.id !== accountId) throw invalid();
    const current = new URL(page.url());
    if (current.origin !== url.origin || current.pathname !== url.pathname) throw invalid();
  };
  await check();
  if (!options.existingExternalId) {
    for (const selector of [
      'input[name="title"]',
      'textarea[name="description"]',
      'input[name="price"]',
    ]) {
      const input = page.locator(vintedListingFormSelector + ' ' + selector);
      if ((await input.count()) > 1) throw invalid();
      if (
        (await input.count()) === 1 &&
        (await input.inputValue()).trim() &&
        !(options.allowRememberedChoices === true && selector.startsWith('#'))
      )
        throw invalid();
    }
    for (const field of [
      'category',
      'accessory_department',
      'brand',
      'size',
      'condition',
      'color',
      'material',
    ] as const) {
      const control = await vintedListingFormControl(page, field, true);
      if (control && control.value && options.allowRememberedChoices !== true) throw invalid();
    }
    if (
      (await page.locator(vintedListingFormSelector + ' [data-testid^="image-wrapper-"]').count()) >
      0
    )
      throw invalid();
  }
  const category = await readVintedListingChoices(page, accountId, null, 'category', categoryPath, {
    allowRememberedCategory:
      options.allowRememberedChoices === true || !!options.existingExternalId,
    targetCategoryId: categoryId,
    categoryLabel: options.categoryLabel,
  });
  const target = category.choices.find((choice) => choice.id === categoryId);
  if (!target || target.disabled) throw invalid();
  await check();
  try {
    if (!target.selected) {
      await openVintedListingChoices(page, 'category', categoryPath, {
        targetCategoryId: categoryId,
        categoryLabel: options.categoryLabel,
        authorize: check,
      });
      await check();
      await page
        .locator(
          `[role="radio"]#catalog-${categoryId},[role="radio"]#catalog-suggestion-${categoryId},[role="radio"]#catalog-search-${categoryId}-result`,
        )
        .filter({ visible: true })
        .first()
        .waitFor({ state: 'visible', timeout: 5000 });
      const candidates = await page
        .locator(
          `[role="radio"]#catalog-${categoryId},[role="radio"]#catalog-suggestion-${categoryId},[role="radio"]#catalog-search-${categoryId}-result`,
        )
        .filter({ visible: true })
        .all();
      const current = parseVintedListingChoices(
        'category',
        await page.evaluate(collectVintedListingChoices, 'category' as const),
      );
      const currentTarget = current.choices.find((choice) => choice.id === categoryId);
      if (!currentTarget || currentTarget.disabled || currentTarget.label !== target.label)
        throw invalid();
      // Gleiche Vorschläge mit gleicher Kennung/Bezeichnung sind bereits gemeinsam geprüft.
      const enabled: Locator[] = [];
      for (const choice of candidates)
        if ((await choice.isEnabled()) && (await choice.getAttribute('aria-disabled')) !== 'true')
          enabled.push(choice);
      if (enabled.length === 0) throw invalid();
      await enabled[0]!.click({ timeout: 5000 });
      await waitForVintedListingControlValue(page, 'category', target.label);
    }
  } finally {
    await page.keyboard.press('Escape');
  }
  const text = await vintedListingControlValue(page, 'category');
  if (!text.trim()) throw invalid();
  await check();
  await readVintedListingChoices(page, accountId, categoryId, 'category', categoryPath, {
    categoryLabel: options.categoryLabel,
  });
  await check();
  return text;
}

/** Liest Anbieterwerte ausschließlich auf einer neuen reservierten Seite und schließt diese danach. */
export async function readVintedListingNewCategory(
  page: Page,
  accountId: string,
  categoryId: number,
  categoryPath: readonly number[],
  authorize: () => Promise<void>,
  categoryLabel?: string,
): Promise<VintedListingCategoryFields> {
  if (page.url() !== 'about:blank') throw new Error('Die Inseratseite ist nicht neu reserviert.');
  let step: VintedListingReadStep = 'authorize';
  try {
    await authorize();
    step = 'navigate';
    await page.goto('https://www.vinted.de/items/new', {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    step = 'form';
    await page
      .locator(vintedListingFormSelector + ' input[name="title"]')
      .waitFor({ state: 'visible', timeout: 15_000 });
    step = 'category';
    const text = await selectVintedListingNewCategory(
      page,
      accountId,
      categoryId,
      categoryPath,
      authorize,
      { allowRememberedChoices: true, categoryLabel },
    );
    const check = async () => {
      await authorize();
      if (
        page.url() !== 'https://www.vinted.de/items/new' ||
        (await readVintedAccountIdentity(page))?.id !== accountId ||
        (await vintedListingControlValue(page, 'category')) !== text
      )
        throw invalid();
    };
    step = 'identity';
    await check();
    const fields = await readVintedListingCategoryFields(
      page,
      accountId,
      categoryId,
      categoryPath,
      {
        authorize: check,
        onReadField: (field) => {
          step = field;
        },
      },
    );
    step = 'changed';
    await check();
    step = 'parse';
    return parseVintedListingCategoryFields(fields, categoryId);
  } catch (error) {
    if (
      error instanceof VintedInteractionRequiredError ||
      error instanceof VintedVerificationRequiredError
    )
      throw error;
    throw new VintedListingReadError(step);
  } finally {
    await closeReservedListingPage(page);
  }
}
