import type { Page, Locator } from 'playwright';
import type {
  VintedListingCategoryFields,
  VintedListingChoiceField,
  VintedListingChoiceSnapshot,
  VintedListingContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import {
  VintedListingReadError,
  vintedListingChoiceReadError,
  vintedListingReadSteps,
  type vintedListingOpenFailures,
} from './vinted-listing-read-error.ts';
import {
  collectVintedListingChoices,
  collectVintedListingFormMetadata,
  vintedListingFormSelector,
  parseVintedListingChoices,
} from './vinted-listing-contracts.ts';
import {
  VintedListingControlError,
  vintedListingFormControl,
  vintedListingControlValue,
} from './vinted-listing-form-controls.ts';

function assertListingForm(page: Page): void {
  const url = new URL(page.url());
  if (
    url.origin !== 'https://www.vinted.de' ||
    !/^\/items\/(?:new|[1-9][0-9]*\/edit)$/.test(url.pathname)
  )
    throw new Error('Vinted-Formular nicht verfügbar.');
}

/**
 * Beschreibt das Element, das einen Klick abfängt, nur über Tag, Rolle, Test-ID
 * und CSS-Klassen. Seitentext und Attributwerte mit Nutzerdaten verlassen den
 * Browser nicht; so bleibt ein verdeckendes Vinted-Pop-up im Protokoll erkennbar.
 */
export function describeVintedClickBlocker(message: string): string {
  const line = message.split('\n').find((candidate) => candidate.includes('intercepts pointer'));
  const tag = line?.match(/<([a-z][a-z0-9-]{0,30})\b([^>]*)>/i);
  if (!tag) return 'unknown';
  const attributes = tag[2] ?? '';
  const attribute = (name: string) =>
    attributes.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '';
  const token = /^[A-Za-z0-9_-]{1,60}$/;
  const parts = [tag[1]!.toLowerCase()];
  const role = attribute('role');
  if (token.test(role)) parts.push(`role=${role}`);
  if (attribute('aria-modal') === 'true') parts.push('aria-modal');
  const testId = attribute('data-testid');
  if (token.test(testId)) parts.push(`testid=${testId}`);
  const classes = attribute('class')
    .split(/\s+/)
    .filter((name) => token.test(name))
    .slice(0, 4);
  if (classes.length) parts.push(`class=${classes.join('.')}`);
  return parts.join(' ');
}

/**
 * Neue Vinted-Konten bekommen nach der Registrierung Werbe-Pop-ups (gemeldet:
 * „Behalte 100 % deiner Einnahmen …“), die im Cloud-Browser niemand wegklickt
 * und die dann die Inseratmaske verdecken. Geschlossen wird nur ein sichtbarer
 * Dialog außerhalb der Maske über seinen eigenen Schließen-Knopf, nie über eine
 * Aktion im Dialog.
 */
export async function dismissCoveringVintedDialog(page: Page): Promise<boolean> {
  const dialogs = page
    .locator('[role="dialog"], [aria-modal="true"], dialog[open], [data-testid$="-modal"]')
    .filter({ visible: true })
    .filter({ hasNot: page.locator(vintedListingFormSelector) });
  if ((await dialogs.count()) === 0) return false;
  await page.keyboard.press('Escape');
  await dialogs
    .first()
    .waitFor({ state: 'hidden', timeout: 500 })
    .catch(() => undefined);
  for (let attempt = 0; attempt < 3 && (await dialogs.count()) > 0; attempt += 1) {
    const dialog = dialogs.first();
    const close = dialog
      .getByRole('button', { name: /^(schließen|schliessen|close)$/i })
      .or(dialog.locator('[data-testid$="close" i], [data-testid$="close-button" i]'))
      .filter({ visible: true });
    if ((await close.count()) === 0) break;
    await close
      .first()
      .click({ timeout: 2000 })
      .catch(() => undefined);
    await dialog.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => undefined);
  }
  const dismissed = (await dialogs.count()) === 0;
  process.stderr.write(
    JSON.stringify({ event: 'vinted_listing_dialog_dismissed', dismissed }) + '\n',
  );
  return dismissed;
}

/** Nur feste Zustände verlassen die Browsergrenze; native Meldungen bleiben im Browser. */
async function listingChoiceOpenError(
  page: Page,
  input: Locator,
  field: VintedListingChoiceField,
  error: unknown,
): Promise<VintedListingReadError> {
  let reason: (typeof vintedListingOpenFailures)[number] = 'failed';
  try {
    if (page.isClosed()) reason = 'closed';
    else {
      const count = await input.count();
      if (count === 0) reason = 'missing';
      else if (count > 1) reason = 'multiple';
      else if (!(await input.isVisible())) reason = 'hidden';
      else if (!(await input.isEnabled({ timeout: 250 }))) reason = 'disabled';
      else if (error instanceof Error) {
        if (error.message.includes('intercepts pointer events')) {
          reason = 'covered';
          process.stderr.write(
            JSON.stringify({
              event: 'vinted_listing_choice_covered',
              field,
              blocker: describeVintedClickBlocker(error.message),
            }) + '\n',
          );
        } else if (error.message.includes('element is not stable')) reason = 'unstable';
        else if (error.name === 'TimeoutError') reason = 'timeout';
      }
    }
  } catch {
    // Die Seite kann während der rein lesenden Diagnose geschlossen werden.
    if (page.isClosed()) reason = 'closed';
  }
  const step = vintedListingReadSteps.find((candidate) => candidate === `${field}_open_${reason}`);
  return step ? new VintedListingReadError(step) : vintedListingChoiceReadError(field, 'open');
}

async function readVisibleListingChoices(
  page: Page,
  field: VintedListingChoiceField,
  allowEmptyBrandChoices = false,
  deadline?: number,
): Promise<VintedListingChoiceSnapshot | null> {
  try {
    let collected = await page.evaluate(collectVintedListingChoices, field);
    // Playwright zählt auch transparente Optionen als sichtbar. Der Collector
    // muss denselben tatsächlich lesbaren Zustand innerhalb des Optionsbudgets sehen.
    while (
      Array.isArray(collected) &&
      collected.length === 0 &&
      !allowEmptyBrandChoices &&
      deadline !== undefined &&
      performance.now() < deadline
    ) {
      await page.waitForTimeout(Math.min(50, Math.max(1, deadline - performance.now())));
      collected = await page.evaluate(collectVintedListingChoices, field);
    }
    if (field === 'package' && Array.isArray(collected)) {
      if (collected.length === 0) throw new VintedListingReadError('package_options');
      if (collected.some((choice) => typeof choice.label === 'string' && !choice.label.trim()))
        throw new VintedListingReadError('package_label');
    }
    if (
      field === 'brand' &&
      allowEmptyBrandChoices &&
      Array.isArray(collected) &&
      collected.length === 0
    )
      return null;
    return parseVintedListingChoices(field, collected);
  } catch (error) {
    if (field === 'package')
      throw error instanceof VintedListingReadError
        ? error
        : new VintedListingReadError('package_parse');
    throw vintedListingChoiceReadError(field, 'parse');
  }
}

async function clickVintedListingChoiceTrigger(
  page: Page,
  field: Exclude<VintedListingChoiceField, 'package'>,
  timeoutMs: number,
): Promise<void> {
  let input = page.locator(`#${field}`);
  try {
    input = (await vintedListingFormControl(page, field))!.locator;
    // Verankerte Auswahllisten brauchen unter dem Kontrollfeld Platz im Viewport.
    await input.evaluate(
      (element) =>
        element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }),
      undefined,
      { timeout: Math.max(1, timeoutMs) },
    );
    await input.click({ timeout: Math.max(1, timeoutMs) });
  } catch (error) {
    if (error instanceof VintedListingControlError) {
      const step = vintedListingReadSteps.find(
        (candidate) => candidate === `${field}_open_${error.reason}`,
      );
      throw step ? new VintedListingReadError(step) : vintedListingChoiceReadError(field, 'open');
    }
    throw await listingChoiceOpenError(page, input, field, error);
  }
}

export async function openVintedListingChoiceTrigger(
  page: Page,
  field: Exclude<VintedListingChoiceField, 'package'>,
  timeoutMs: number,
  authorize?: () => Promise<void>,
): Promise<void> {
  try {
    await clickVintedListingChoiceTrigger(page, field, timeoutMs);
  } catch (error) {
    // Nur ein tatsächlich geschlossener Vinted-Dialog erlaubt einen zweiten Klick.
    if (!(error instanceof VintedListingReadError) || error.step !== `${field}_open_covered`)
      throw error;
    await authorize?.();
    if (!(await dismissCoveringVintedDialog(page))) throw error;
    await authorize?.();
    await clickVintedListingChoiceTrigger(page, field, 5000);
  }
}

/** Öffnet eine aktuelle Auswahl; der Aufrufer schließt sie auch bei Fehlern mit Escape. */
export async function openVintedListingChoices(
  page: Page,
  field: VintedListingChoiceField,
  categoryPath: readonly number[] = [],
  options: {
    brand?: Pick<VintedListingContent, 'brandId' | 'brandLabel'>;
    /** Gesuchte Größe; ihre Gruppe wird bei Bedarf in der Auswahl angezeigt. */
    sizeId?: number | null;
    targetCategoryId?: number;
    categoryLabel?: string;
    authorize?: () => Promise<void>;
  } = {},
): Promise<VintedListingChoiceSnapshot> {
  if (
    options.targetCategoryId !== undefined &&
    (!Number.isSafeInteger(options.targetCategoryId) || options.targetCategoryId <= 0)
  )
    throw new Error('Vinted-Kategorie ungültig.');
  if (field === 'package') {
    const choices = await readVisibleListingChoices(page, field);
    if (!choices) throw new VintedListingReadError('package_parse');
    return choices;
  }
  const openingTimeout = field === 'brand' ? 15_000 : 5000;
  await openVintedListingChoiceTrigger(page, field, openingTimeout, options.authorize);
  if (field === 'category') {
    for (const parentId of categoryPath) {
      // Kategoriegruppen öffnen; Endkategorien niemals zur bloßen Prüfung auswählen.
      await options.authorize?.();
      await page
        .getByRole('button')
        .and(page.locator(`#catalog-${parentId}`))
        .click({ timeout: 5000 });
    }
    if (categoryPath.length === 0 && options.targetCategoryId !== undefined) {
      const label = options.categoryLabel ?? (await vintedListingControlValue(page, 'category'));
      if (label.trim()) {
        if (
          label.length > 2000 ||
          [...label].some(
            (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
          )
        )
          throw new VintedListingReadError('category');
        const search = page.locator('input#catalog-search-input');
        await options.authorize?.();
        if ((await search.count()) === 1)
          await search.fill(label.split(' > ').at(-1) ?? label, { timeout: 5000 });
      }
    }
  }
  const brand = options.brand;
  const canSearchBrand = field === 'brand' && brand !== undefined && brand.brandId !== null;
  const brandSearchSelector = 'input#brand-search-input[data-testid="brand-search--input"]';
  // Eine leere Markensuche braucht keinen zufälligen populären Treffer als Startbedingung.
  const selector =
    field === 'size'
      ? '[role="checkbox"][data-testid^="size-group-"]'
      : field === 'category'
        ? options.targetCategoryId === undefined
          ? '[role="radio"][id^="catalog-"]'
          : `[role="radio"]#catalog-${options.targetCategoryId},[role="radio"]#catalog-suggestion-${options.targetCategoryId},[role="radio"]#catalog-search-${options.targetCategoryId}-result`
        : field === 'brand'
          ? '[role="radio"][id^="brand-"],[role="radio"][id^="suggested-brand-"],[role="radio"]#empty-brand' +
            (canSearchBrand ? ',' + brandSearchSelector : '')
          : field === 'color'
            ? '[role="checkbox"][id^="color-"],[role="checkbox"][data-testid^="filter-grid-option-"]:has([data-testid^="color-"])'
            : `[role="${field === 'material' ? 'checkbox' : 'radio'}"][id^="${field}-"]`;
  const optionsDeadline = performance.now() + openingTimeout;
  // Beliebte Marken erscheinen teils vor der eigenen Option „Keine Marke“.
  const optionsLocator = page
    .locator(field === 'brand' && brand?.brandId === null ? '[role="radio"]#empty-brand' : selector)
    .filter({ visible: true })
    .first();
  try {
    if (field === 'brand') {
      // Nach einem Kategorienwechsel kann der erste Klick auf das Markenfeld verpuffen,
      // bevor Vinted den Popup-Handler neu gebunden hat. Innerhalb des bestehenden Zeitbudgets
      // erneut öffnen statt 15 Sekunden auf ein geschlossenes Menü zu warten.
      for (let attempt = 0; attempt < 3; attempt++) {
        const remaining = optionsDeadline - performance.now();
        const sliceTimeout = attempt < 2 ? Math.min(3500, remaining) : remaining;
        try {
          await optionsLocator.waitFor({ state: 'visible', timeout: Math.max(1, sliceTimeout) });
          break;
        } catch (error) {
          const retryBudget = optionsDeadline - performance.now();
          if (
            attempt === 2 ||
            !(error instanceof Error) ||
            error.name !== 'TimeoutError' ||
            retryBudget <= 500
          )
            throw error;
          await options.authorize?.();
          await clickVintedListingChoiceTrigger(page, field, retryBudget);
        }
      }
    } else {
      await optionsLocator.waitFor({
        state: 'visible',
        timeout: Math.max(1, optionsDeadline - performance.now()),
      });
    }
  } catch (error) {
    if (error instanceof VintedListingReadError) throw error;
    if (field === 'category')
      throw new Error('Die Vinted-Kategorie ist nicht verfügbar.', { cause: error });
    throw vintedListingChoiceReadError(field, 'options');
  }
  let choices = await readVisibleListingChoices(page, field, canSearchBrand, optionsDeadline);
  if (
    field === 'size' &&
    options.sizeId &&
    choices &&
    !choices.choices.some((choice) => choice.id === options.sizeId)
  )
    choices = (await showVintedListingSizeGroup(page, options.sizeId)) ?? choices;
  if (
    field === 'brand' &&
    brand &&
    brand.brandId !== null &&
    !choices?.choices.some((choice) => choice.id === brand.brandId)
  ) {
    if (
      !Number.isSafeInteger(brand.brandId) ||
      brand.brandId <= 0 ||
      !brand.brandLabel.trim() ||
      brand.brandLabel.length > 2000 ||
      [...brand.brandLabel].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    )
      throw new VintedListingReadError('brand_search');
    const search = page.locator(brandSearchSelector);
    if ((await search.count()) !== 1) throw new VintedListingReadError('brand_search');
    let searchOptionsDeadline: number;
    try {
      await search.fill(brand.brandLabel, { timeout: 15_000 });
      searchOptionsDeadline = performance.now() + 15_000;
      // Der gewünschte Treffer fehlte zuvor. Damit reicht kein alter Vorschlag als Suchbeleg.
      await page
        .locator(
          `[role="radio"]#brand-${brand.brandId},[role="radio"]#suggested-brand-${brand.brandId}`,
        )
        .filter({ visible: true })
        .first()
        .waitFor({
          state: 'visible',
          timeout: Math.max(1, searchOptionsDeadline - performance.now()),
        });
    } catch {
      throw new VintedListingReadError('brand_search');
    }
    choices = await readVisibleListingChoices(page, field, false, searchOptionsDeadline);
  }
  if (!choices) throw new VintedListingReadError('brand_parse');
  return choices;
}

/**
 * Vinted zeigt bei mehreren Größengruppen teils nur die aktive (z. B. S/M/L, EU, UK, FR, IT, US
 * bei Damenjeans, gemessen am 06.11.2026). Schaltet die Gruppen der geöffneten Auswahl durch,
 * bis die gesuchte Größe sichtbar ist. Umschalten wählt nichts aus und speichert nichts.
 */
async function showVintedListingSizeGroup(
  page: Page,
  sizeId: number,
): Promise<VintedListingChoiceSnapshot | null> {
  if (!Number.isSafeInteger(sizeId) || sizeId <= 0) return null;
  const chips = page.locator('button.web_ui__Chip__chip').filter({ visible: true });
  const count = await chips.count();
  if (count < 2 || count > 30) return null;
  const option = page
    .locator(`[role="checkbox"][data-testid^="size-group-"][data-testid$="-grid-option-${sizeId}"]`)
    .filter({ visible: true })
    .first();
  for (let index = 0; index < count; index++) {
    const chip = chips.nth(index);
    if ((await chip.getAttribute('aria-pressed')) === 'true') continue;
    try {
      await chip.click({ timeout: 3000 });
      await option.waitFor({ state: 'visible', timeout: 1500 });
    } catch {
      continue;
    }
    return readVisibleListingChoices(page, 'size', false, performance.now() + 3000);
  }
  return null;
}

export async function closeVintedListingChoices(
  page: Page,
  field: VintedListingChoiceField,
): Promise<void> {
  try {
    await page.keyboard.press('Escape');
    if (field !== 'brand') return;
    const openSearch = page
      .locator('input#brand-search-input[data-testid="brand-search--input"]')
      .filter({ visible: true })
      .first();
    try {
      await openSearch.waitFor({ state: 'hidden', timeout: 250 });
      return;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
    }
    // Ein erfolgreicher Tastendruck bestätigt nicht das Schließen des Vinted-Popups.
    assertListingForm(page);
    const title = page.locator(vintedListingFormSelector + ' input[name="title"]');
    if ((await title.count()) !== 1) throw new Error('Vinted-Formular nicht eindeutig.');
    await title.click({ timeout: 5000 });
    await openSearch.waitFor({ state: 'hidden', timeout: 1000 });
  } catch {
    throw vintedListingChoiceReadError(field, 'close');
  }
}

async function readPopup(
  page: Page,
  field: VintedListingChoiceField,
  categoryPath: readonly number[] = [],
  options: {
    brand?: Pick<VintedListingContent, 'brandId' | 'brandLabel'>;
    /** Gesuchte Größe; ihre Gruppe wird bei Bedarf in der Auswahl angezeigt. */
    sizeId?: number | null;
    targetCategoryId?: number;
    categoryLabel?: string;
    authorize?: () => Promise<void>;
  } = {},
): Promise<VintedListingChoiceSnapshot> {
  let result: VintedListingChoiceSnapshot;
  try {
    await options.authorize?.();
    result = await openVintedListingChoices(page, field, categoryPath, options);
    await options.authorize?.();
  } catch (error) {
    try {
      await closeVintedListingChoices(page, field);
    } catch {
      // Das Aufräumen darf einen bereits belegten Lese- oder Rechtefehler nicht ersetzen.
    }
    throw error;
  }
  await closeVintedListingChoices(page, field);
  return result;
}

/** Liest Auswahl und Sperren. Öffnen/Schließen eines Popups speichert nichts bei Vinted. */
export async function readVintedListingChoices(
  page: Page,
  accountId: string,
  expectedCategoryId: number | null,
  field: VintedListingChoiceField,
  categoryPath: readonly number[] = [],
  options: {
    allowRememberedCategory?: boolean;
    targetCategoryId?: number;
    categoryLabel?: string;
    brand?: Pick<VintedListingContent, 'brandId' | 'brandLabel'>;
    /** Gesuchte Größe; ihre Gruppe wird bei Bedarf in der Auswahl angezeigt. */
    sizeId?: number | null;
    /**
     * Beim Bearbeiten öffnet Vinted die Kategorieauswahl ganz oben im Katalog und markiert die
     * gewählte Kategorie dort nicht. Die Kennung kommt dann aus dem Inserat selbst.
     */
    readCategoryId?: () => Promise<number | null>;
  } = {},
): Promise<VintedListingChoiceSnapshot> {
  assertListingForm(page);
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    (expectedCategoryId !== null &&
      (!Number.isSafeInteger(expectedCategoryId) || expectedCategoryId <= 0)) ||
    !Array.isArray(categoryPath) ||
    categoryPath.length > 30 ||
    categoryPath.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
    new Set(categoryPath).size !== categoryPath.length
  )
    throw new Error('Vinted-Formularangaben ungültig.');
  if ((await readVintedAccountIdentity(page))?.id !== accountId)
    throw new Error('Vinted-Konto stimmt nicht überein.');
  const category = options.readCategoryId
    ? undefined
    : await readPopup(page, 'category', categoryPath, {
        targetCategoryId: options.targetCategoryId ?? expectedCategoryId ?? undefined,
        categoryLabel: options.categoryLabel,
      });
  const categoryId = options.readCategoryId
    ? await options.readCategoryId()
    : (category?.choices.find((choice) => choice.selected)?.id ?? null);
  if (
    categoryId !== expectedCategoryId &&
    !(
      options.allowRememberedCategory === true &&
      expectedCategoryId === null &&
      field === 'category'
    )
  )
    throw new Error('Die Vinted-Kategorie wurde inzwischen geändert.');
  const result =
    field === 'category'
      ? (category ?? (await readPopup(page, 'category', categoryPath)))
      : await readPopup(page, field, [], options);
  assertListingForm(page);
  if ((await readVintedAccountIdentity(page))?.id !== accountId)
    throw new Error('Vinted-Konto wurde inzwischen geändert.');
  return result;
}

/**
 * Zielgruppe eines gespeicherten Inserats. Mit gesetztem Wert enthält Vinteds Menü teils Einträge,
 * die nicht eindeutig lesbar sind. Die Kennung kommt dann aus dem Inserat, die Bezeichnung aus
 * dem sichtbaren Feld; ein lesbares Menü mit markierter Auswahl hat Vorrang.
 */
async function readSavedAccessoryDepartment(
  page: Page,
  savedId: number,
  options: Parameters<typeof readPopup>[3],
): Promise<VintedListingChoiceSnapshot> {
  const field = 'accessory_department';
  let menu: VintedListingChoiceSnapshot | null = null;
  let menuError: unknown = new VintedListingReadError(field);
  try {
    menu = await readPopup(page, field, [], options);
    if (menu.choices.some((choice) => choice.selected)) return menu;
  } catch (error) {
    // Ein Rechteverlust fällt bei der folgenden Prüfung erneut auf und bricht dort ab.
    menuError = error;
  }
  await options?.authorize?.();
  const label = await vintedListingControlValue(page, field).catch(() => '');
  const others = (menu?.choices ?? []).filter((choice) => choice.id !== savedId);
  const listed = menu?.choices.find((choice) => choice.id === savedId);
  // Eine Bezeichnung, die zu einer anderen Kennung gehört, belegt keine gemeinsame Auswahl.
  if (
    !label ||
    others.some((choice) => choice.label === label) ||
    (listed && listed.label !== label)
  )
    throw menuError;
  return {
    field,
    sizeGroupId: null,
    choices: [
      ...others,
      { id: savedId, label, selected: true, disabled: false, sizeGroupId: null },
    ],
  };
}

/** Kategoriegebundene Auswahl aus dem aktuellen Formular; unbekannte Merkmale bleiben ausdrücklich sichtbar. */
export async function readVintedListingCategoryFields(
  page: Page,
  accountId: string,
  expectedCategoryId: number,
  categoryPath: readonly number[],
  options: {
    brand?: Pick<VintedListingContent, 'brandId' | 'brandLabel'>;
    /** Gesuchte Größe; ihre Gruppe wird bei Bedarf in der Auswahl angezeigt. */
    sizeId?: number | null;
    authorize?: () => Promise<void>;
    readCategoryId?: () => Promise<number | null>;
    onReadField?: (field: VintedListingChoiceField | 'metadata') => void;
    confirmedAccessoryDepartment?: VintedListingChoiceSnapshot;
    /** Zielgruppe laut Vinteds Artikelabfrage, solange die Maske den gespeicherten Stand zeigt. */
    savedAccessoryDepartmentId?: number | null;
  } = {},
): Promise<VintedListingCategoryFields> {
  const category = options.readCategoryId ? { readCategoryId: options.readCategoryId } : {};
  options.onReadField?.('category');
  await options.authorize?.();
  await readVintedListingChoices(
    page,
    accountId,
    expectedCategoryId,
    'category',
    categoryPath,
    category,
  );
  await options.authorize?.();
  options.onReadField?.('condition');
  await (await vintedListingFormControl(page, 'condition'))!.locator.waitFor({
    state: 'visible',
    timeout: 5000,
  });
  options.onReadField?.('metadata');
  const { presentFields, requiredSelections, ...metadata } = await page.evaluate(
    collectVintedListingFormMetadata,
  );
  const department = options.confirmedAccessoryDepartment;
  if (department && !presentFields.includes('accessory_department'))
    throw new VintedListingReadError('accessory_department');
  const fields: VintedListingChoiceSnapshot[] = [];
  for (const field of presentFields) {
    options.onReadField?.(field);
    if (field !== 'accessory_department' || !department) {
      const selection =
        field === 'accessory_department' && options.savedAccessoryDepartmentId
          ? await readSavedAccessoryDepartment(page, options.savedAccessoryDepartmentId, options)
          : await readPopup(page, field, [], options);
      fields.push(
        requiredSelections?.includes(field) ? { ...selection, required: true } : selection,
      );
      continue;
    }
    // Nach den Foto-Uploads zählt der aktuelle Formularwert der zuvor eindeutig
    // geprüften Auswahl. Die übrigen Einträge des Menüs sind dafür ohne Bedeutung.
    await options.authorize?.();
    const selected = department.choices.filter((choice) => choice.selected);
    try {
      const current = await vintedListingControlValue(page, field);
      if (
        selected.length !== 1 ||
        selected[0]!.id === null ||
        selected[0]!.label !== current ||
        department.choices.filter((choice) => choice.label === current).length !== 1
      )
        throw new VintedListingReadError(field);
    } catch (error) {
      if (!(error instanceof VintedListingControlError)) throw error;
      throw new VintedListingReadError(field);
    }
    fields.push(department);
  }
  // Während des Abrufs können Kategorie oder Konto wechseln. Keine gemischte Auswahl zurückgeben.
  options.onReadField?.('category');
  await readVintedListingChoices(
    page,
    accountId,
    expectedCategoryId,
    'category',
    categoryPath,
    category,
  );
  return { categoryId: expectedCategoryId, fields, ...metadata };
}
