import type { Page, Locator } from 'playwright';
import type {
  VintedListingContent,
  VintedListingPhotoMetadata,
  VintedListingCategoryFields,
  VintedListingChoiceField,
  VintedListingChoiceSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { readVintedIdentityStatus, VintedLoginPendingError } from './vinted-browser-reader.ts';
import {
  readVintedListingCategoryFields,
  openVintedListingChoices,
  closeVintedListingChoices,
} from './vinted-browser-listing-form.ts';
import {
  vintedListingFormSelector,
  collectVintedListingChoices,
  parseVintedListingChoices,
  validateVintedListingSubmission,
} from './vinted-listing-contracts.ts';
import { selectVintedListingNewCategory } from './vinted-browser-listing-category.ts';
import { resolveFlipbaseVintedListingContent } from './vinted-listing-form-mapping.ts';
import { fillVintedListingExtras } from './vinted-browser-listing-extras.ts';
import {
  VintedListingReadError,
  vintedListingChoiceReadError,
  listingFieldError,
  type VintedListingReadStep,
} from './vinted-listing-read-error.ts';
import {
  vintedListingControlValue,
  waitForVintedListingControlValue,
} from './vinted-listing-form-controls.ts';

function invalid(): Error {
  return new Error('Die Vinted-Inseratangaben konnten nicht übernommen werden.');
}
function assertNewForm(page: Page): void {
  const url = new URL(page.url());
  if (url.origin !== 'https://www.vinted.de' || url.pathname !== '/items/new') throw invalid();
}

/** Unterscheidet eine verweigerte Auskunft von einem nachweislich anderen Konto. */
export async function assertVintedListingAccount(page: Page, accountId: string): Promise<void> {
  let httpStatus: number | undefined;
  const identity = await readVintedIdentityStatus(page, 'identify', (status) => {
    httpStatus = status;
  }).catch((error: unknown) => {
    if (error instanceof VintedLoginPendingError)
      throw new VintedListingReadError('identity_login', 401);
    throw error;
  });
  if (identity === 'forbidden') throw new VintedListingReadError('identity_denied', 403);
  if (!identity) throw new VintedListingReadError('identity', httpStatus);
  if (identity.id !== accountId) throw new VintedListingReadError('identity_mismatch');
}

function wanted(
  content: VintedListingContent,
  field: VintedListingChoiceField,
): readonly (number | null)[] {
  switch (field) {
    case 'accessory_department':
      return [
        content.attributes['accessory_department']
          ? Number(content.attributes['accessory_department'])
          : null,
      ];
    case 'brand':
      return [content.brandId];
    case 'size':
      return [content.sizeId];
    case 'condition':
      return [content.conditionId];
    case 'package':
      return [content.packageSizeId];
    case 'color':
      return content.colorIds;
    case 'material':
      return content.materialIds;
    default:
      throw invalid();
  }
}
function choiceLocator(
  page: Page,
  field: VintedListingChoiceField,
  id: number | null,
  group: number | null,
): Locator {
  if (field === 'package') {
    const nativeInputId = 'package_type_selector_' + id;
    const nativeCell = page
      .locator(`[id="${id}-package-size"],[id="package-size-${id}"]`)
      .and(
        page.locator(
          `[data-testid="${id}-package-size--cell"],[data-testid="package-size-${id}--cell"]`,
        ),
      );
    return page
      .getByRole('button')
      .and(page.locator('#package-size-' + id))
      .or(
        nativeCell.locator(
          `label[for="${nativeInputId}"]:has(input#${nativeInputId}),label:not([for]):has(input#${nativeInputId})`,
        ),
      );
  }
  if (field === 'brand')
    return page.locator(
      id === null
        ? '[role="radio"]#empty-brand'
        : `[role="radio"]#brand-${id},[role="radio"]#suggested-brand-${id}`,
    );
  if (field === 'size')
    return page
      .getByRole('checkbox')
      .and(page.getByTestId(`size-group-${group}-grid-option-${id}`));
  if (field === 'category')
    return page.locator(`[role="radio"]#catalog-${id},[role="radio"]#catalog-suggestion-${id}`);
  if (field === 'color')
    return page.locator(
      `[role="checkbox"]#color-${id},[role="checkbox"][data-testid="filter-grid-option-${id}"]:has([data-testid="color-${id}"])`,
    );
  return page.locator(`[role="${field === 'material' ? 'checkbox' : 'radio'}"]#${field}-${id}`);
}
async function clickEnabled(locator: Locator): Promise<void> {
  const choices = await locator.filter({ visible: true }).all();
  for (const choice of choices) {
    if ((await choice.isEnabled()) && (await choice.getAttribute('aria-disabled')) !== 'true') {
      await choice.click({ timeout: 5000 });
      return;
    }
  }
  throw invalid();
}
function selectedMatches(
  field: VintedListingChoiceSnapshot,
  ids: readonly (number | null)[],
): boolean {
  const selected = field.choices.filter((choice) => choice.selected).map((choice) => choice.id);
  return selected.length === ids.length && selected.every((id) => ids.includes(id));
}
/** Stellt eine Auswahl in der geöffneten Maske auf genau die gewünschten Werte. */
export async function selectVintedListingField(
  page: Page,
  expected: VintedListingChoiceSnapshot,
  ids: readonly (number | null)[],
  check: () => Promise<void>,
): Promise<void> {
  const brand =
    expected.field === 'brand'
      ? expected.choices.find((choice) => ids.includes(choice.id))
      : undefined;
  let actual: VintedListingChoiceSnapshot | null = null;
  let hasOpenedChoices = false;
  try {
    for (let step = 0; step < 8; step++) {
      await check();
      if (!actual) {
        if (hasOpenedChoices && expected.field !== 'package')
          await closeVintedListingChoices(page, expected.field);
        hasOpenedChoices = true;
        actual = await openVintedListingChoices(page, expected.field, [], {
          brand: brand ? { brandId: brand.id, brandLabel: brand.label } : undefined,
          // Größen aus einer anderen Gruppe als der angezeigten erst sichtbar machen.
          sizeId: expected.field === 'size' ? (ids[0] ?? null) : null,
        });
      }
      const visibleChoices = actual.choices;
      if (
        ids.some((id) => {
          const previous = expected.choices.find((choice) => choice.id === id),
            current = visibleChoices.find((choice) => choice.id === id);
          return !previous || !current || previous.label !== current.label;
        })
      )
        throw vintedListingChoiceReadError(expected.field, 'match');
      if (selectedMatches(actual, ids)) return;
      const multiple = expected.field === 'color' || expected.field === 'material';
      const change =
        (multiple
          ? actual.choices.find((choice) => choice.selected && !ids.includes(choice.id))
          : undefined) ??
        actual.choices.find((choice) => ids.includes(choice.id) && !choice.selected);
      if (!change || change.disabled) throw vintedListingChoiceReadError(expected.field, 'match');
      await check();
      try {
        await clickEnabled(
          choiceLocator(page, expected.field, change.id, change.sizeGroupId ?? actual.sizeGroupId),
        );
      } catch {
        throw vintedListingChoiceReadError(expected.field, 'choice');
      }
      if (expected.field === 'brand') {
        try {
          await waitForVintedListingControlValue(page, 'brand', change.label);
        } catch {
          throw new VintedListingReadError('brand_selected');
        }
      }
      // Geöffnete Mehrfachauswahlen direkt gegenlesen, statt sie je Wert neu zu öffnen.
      const selectionDeadline = performance.now() + 5000;
      for (;;) {
        await check();
        const collected = await page.evaluate(collectVintedListingChoices, expected.field);
        if (Array.isArray(collected) && collected.length === 0) {
          actual = null;
          break;
        }
        try {
          actual = parseVintedListingChoices(expected.field, collected);
        } catch {
          throw vintedListingChoiceReadError(expected.field, 'parse');
        }
        const selected = actual.choices.find((choice) => choice.id === change.id);
        if (selected && selected.selected !== change.selected) break;
        if (performance.now() >= selectionDeadline)
          throw vintedListingChoiceReadError(expected.field, 'match');
        await page.waitForTimeout(50);
      }
    }
    throw vintedListingChoiceReadError(expected.field, 'match');
  } finally {
    if (hasOpenedChoices && expected.field !== 'package')
      await closeVintedListingChoices(page, expected.field);
  }
}
function priceMatches(text: string, cents: number): boolean {
  let value = text.replace(/[€\s]/gu, '');
  if (value.includes('.') && value.includes(',')) {
    if (!/^[0-9]{1,3}(?:\.[0-9]{3})+,[0-9]{1,2}$/.test(value)) return false;
    value = value.replaceAll('.', '');
  }
  const match = /^([0-9]+)(?:[,.]([0-9]{1,2}))?$/.exec(value);
  return (
    !!match &&
    BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0') === BigInt(cents)
  );
}

/** Vinted blendet die Paketwahl teilweise erst nach dem Fotoupload ein. */
function preparationIssues(
  content: VintedListingContent,
  photos: readonly VintedListingPhotoMetadata[],
  schema: VintedListingCategoryFields,
) {
  const deferredPackage =
    !schema.fields.some((field) => field.field === 'package') &&
    content.packageSizeId !== null &&
    Number.isSafeInteger(content.packageSizeId) &&
    content.packageSizeId > 0;
  return validateVintedListingSubmission(content, photos, schema).filter(
    (issue) => !(deferredPackage && issue.field === 'package' && issue.code === 'unsupported'),
  );
}

/** Bereitet eine leere Neuanlagemaske vor; ruft weder Upload noch Speichern auf. */
export async function prepareVintedListingFields(
  page: Page,
  accountId: string,
  content: VintedListingContent,
  photos: readonly VintedListingPhotoMetadata[],
  categoryPath: readonly number[],
  authorize: () => Promise<void>,
  /** Nur für eine vom Ausführer frisch geöffnete, exklusiv reservierte Maske. */
  options: {
    allowRememberedChoices?: boolean;
    onPrepareStep?: (step: VintedListingReadStep) => void;
  } = {},
): Promise<VintedListingCategoryFields> {
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !Number.isSafeInteger(content.categoryId) ||
    !content.categoryId ||
    content.categoryId < 0 ||
    categoryPath.length > 30 ||
    categoryPath.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
    new Set(categoryPath).size !== categoryPath.length
  )
    throw invalid();
  let preparationStep: VintedListingReadStep = 'category';
  const reportPreparationStep = (nextStep: VintedListingReadStep) => {
    preparationStep = nextStep;
    options.onPrepareStep?.(nextStep);
  };
  reportPreparationStep('category');
  const categoryText = await selectVintedListingNewCategory(
    page,
    accountId,
    content.categoryId!,
    categoryPath,
    authorize,
    { ...options, categoryLabel: content.categoryLabel },
  );
  const check = async () => {
    const previousStep = preparationStep;
    reportPreparationStep('form');
    assertNewForm(page);
    reportPreparationStep('authorize');
    await authorize();
    reportPreparationStep('identity');
    await assertVintedListingAccount(page, accountId);
    reportPreparationStep('form');
    assertNewForm(page);
    reportPreparationStep('category');
    if ((await vintedListingControlValue(page, 'category')) !== categoryText) throw invalid();
    reportPreparationStep(previousStep);
  };
  await check();
  const schema = await readVintedListingCategoryFields(
    page,
    accountId,
    content.categoryId!,
    categoryPath,
    { brand: content, sizeId: content.sizeId, onReadField: reportPreparationStep },
  );
  reportPreparationStep('values');
  content = resolveFlipbaseVintedListingContent(content, schema, { deferPackage: true });
  const [issue] = preparationIssues(content, photos, schema);
  if (issue) throw listingFieldError(issue.field, issue.code);
  await check();
  await page.locator(vintedListingFormSelector + ' input[name="title"]').fill(content.title);
  await check();
  await page
    .locator(vintedListingFormSelector + ' textarea[name="description"]')
    .fill(content.description);
  await check();
  const price = content.priceCents!;
  await page
    .locator(vintedListingFormSelector + ' input[name="price"]')
    .fill(Math.floor(price / 100) + ',' + String(price % 100).padStart(2, '0'));
  for (const field of schema.fields) {
    reportPreparationStep(field.field);
    await selectVintedListingField(page, field, wanted(content, field.field), check);
  }
  reportPreparationStep('values');
  await fillVintedListingExtras(page, content.attributes, {}, check);
  await check();
  const final = await readVintedListingCategoryFields(
    page,
    accountId,
    content.categoryId!,
    categoryPath,
    { brand: content, sizeId: content.sizeId, onReadField: reportPreparationStep },
  );
  reportPreparationStep('changed');
  const [changed] = preparationIssues(content, photos, final);
  if (changed) throw listingFieldError(changed.field, changed.code);
  const mismatch = final.fields.find(
    (field) => !selectedMatches(field, wanted(content, field.field)),
  );
  if (mismatch) throw listingFieldError(mismatch.field);
  if (
    (await page.locator(vintedListingFormSelector + ' input[name="title"]').inputValue()) !==
    content.title
  )
    throw listingFieldError('title');
  if (
    (await page
      .locator(vintedListingFormSelector + ' textarea[name="description"]')
      .inputValue()) !== content.description
  )
    throw listingFieldError('description');
  if (
    !priceMatches(
      await page.locator(vintedListingFormSelector + ' input[name="price"]').inputValue(),
      price,
    )
  )
    throw listingFieldError('price');
  await check();
  return final;
}
