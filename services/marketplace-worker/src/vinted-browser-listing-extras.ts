import type { Locator, Page } from 'playwright';
import {
  collectVintedListingMeasurements,
  vintedListingFormSelector,
} from './vinted-listing-contracts.ts';

/**
 * Zusatzmerkmale einer Kategorie im Inseratinhalt (`attributes`): Auswahlfelder als `<code>` mit
 * Vinteds Kennungen (z. B. `skirt_length: "392"`), freie Felder als `text_<name>`
 * (z. B. `text_shoulder_width: "45"`). Die Zielgruppe führt das Formular als eigenes Feld.
 */
export function vintedListingExtraAttributes(attributes: Readonly<Record<string, string>>): {
  readonly choices: Record<string, number[]>;
  readonly texts: Record<string, string>;
} {
  const choices: Record<string, number[]> = {};
  const texts: Record<string, string> = {};
  for (const [key, value] of Object.entries(attributes)) {
    const text = /^text_([a-z][a-z0-9_]{0,39})$/.exec(key);
    if (text) {
      const trimmed = value.trim();
      if (trimmed) texts[text[1]!] = trimmed;
    } else if (
      /^[a-z][a-z0-9_]{0,39}$/.test(key) &&
      !key.endsWith('_label') &&
      key !== 'accessory_department'
    ) {
      const ids = value.split(',').filter(Boolean).map(Number);
      if (ids.length) choices[key] = ids;
    }
  }
  return { choices, texts };
}

/** Einheitliche Schlüssel für gespeicherte Entwürfe, unabhängig von der Vinted-Maske. */
export async function readVintedListingMeasurements(
  page: Page,
  requireValid = false,
): Promise<Record<string, string>> {
  const fields = await page.evaluate(collectVintedListingMeasurements, 'measurements' as const);
  if (requireValid) {
    for (const [name, field] of Object.entries(fields)) {
      if (field.required && !field.value)
        throw new Error(`Ein erforderliches Vinted-Maß fehlt (${name}).`);
      if (!field.valid) throw new Error(`Das Vinted-Maß ${name} ist ungültig.`);
    }
  }
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, field]) => field.value !== '')
      .map(([name, field]) => ['text_' + name, field.value]),
  );
}

export function vintedListingMeasurementsMatch(
  attributes: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): boolean {
  return ['text_shoulder_width', 'text_height'].every(
    (key) => (attributes[key]?.trim() ?? '') === (actual[key]?.trim() ?? ''),
  );
}

const sameIds = (left: readonly number[], right: readonly number[]) =>
  left.length === right.length && left.every((id) => right.includes(id));

/** Prüft gesetzte und ausdrücklich entfernte Zusatzangaben, unabhängig von der Auswahlreihenfolge. */
export function vintedListingExtrasMatch(
  wanted: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
  previous: Readonly<Record<string, string>> = {},
): boolean {
  const expected = vintedListingExtraAttributes(wanted);
  const found = vintedListingExtraAttributes(actual);
  const before = vintedListingExtraAttributes(previous);
  return (
    Object.keys({ ...before.texts, ...expected.texts }).every(
      (key) => (expected.texts[key] ?? '') === (found.texts[key] ?? ''),
    ) &&
    Object.keys({ ...before.choices, ...expected.choices }).every((key) =>
      sameIds(expected.choices[key] ?? [], found.choices[key] ?? []),
    )
  );
}

/** Maße und ISBN stammen aus dem Formular; die Inseratabfrage enthält ihre Texte nicht. */
export async function readVintedListingTextAttributes(
  page: Page,
  requireValid = false,
  names: readonly string[] = [],
): Promise<Record<string, string>> {
  const attributes = await readVintedListingMeasurements(page, requireValid);
  for (const name of new Set(['isbn', ...names])) {
    if (name === 'height' || name === 'shoulder_width') continue;
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) throw new Error('Ungültiger Vinted-Feldname.');
    const input = page
      .locator(vintedListingFormSelector)
      .locator(`input#${name}, input[name="${name}"]`)
      .filter({ visible: true });
    const fields = await input.evaluateAll((elements) =>
      (elements as HTMLInputElement[]).map((field) => ({
        text: field.value.trim(),
        valid: field.validity.valid,
      })),
    );
    if (fields.length > 1) throw new Error(`Das Vinted-Feld ${name} ist nicht eindeutig.`);
    if (fields[0]) {
      if (requireValid && !fields[0].valid)
        throw new Error(`Das Vinted-Feld ${name} ist ungültig.`);
      if (fields[0].text) attributes['text_' + name] = fields[0].text;
    }
  }
  return attributes;
}

async function openExtraChoices(page: Page, code: string, check: () => Promise<void>) {
  await check();
  const control = page.locator(`${vintedListingFormSelector} input#${code}`);
  if ((await control.count()) !== 1) throw new Error(`Das Vinted-Feld ${code} fehlt.`);
  await control.click({ timeout: 5000 });
  const options = page.locator(`[role="radio"][id^="${code}-"],[role="checkbox"][id^="${code}-"]`);
  await options.filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  return options;
}

function checkedIds(options: Locator, code: string): Promise<number[]> {
  return options.evaluateAll(
    (entries, fieldCode) =>
      entries
        .filter((entry) => entry.getAttribute('aria-checked') === 'true')
        .map((entry) => Number(new RegExp(`^${fieldCode}-([1-9][0-9]*)$`).exec(entry.id)?.[1]))
        .filter((id) => Number.isSafeInteger(id)),
    code,
  );
}

/** Liest die tatsächlich eingestellten Zusatzmerkmale nach erneutem Rendern des Formulars. */
export async function vintedListingFormExtrasMatch(
  page: Page,
  attributes: Readonly<Record<string, string>>,
  check: () => Promise<void>,
  previous: Readonly<Record<string, string>> = {},
  allowMissingCleared = false,
): Promise<boolean> {
  const wanted = vintedListingExtraAttributes(attributes);
  const expected = vintedListingExtraAttributes({ ...previous, ...attributes });
  const actual = await readVintedListingTextAttributes(page, true, Object.keys(expected.texts));
  if (!vintedListingMeasurementsMatch(attributes, actual)) return false;
  for (const code of Object.keys(expected.choices)) {
    const clearingOnly = allowMissingCleared && !(code in wanted.choices);
    if (
      clearingOnly &&
      (await page.locator(`${vintedListingFormSelector} input#${code}`).count()) === 0
    )
      continue;
    const options = await openExtraChoices(page, code, check);
    try {
      const selected = await checkedIds(options, code);
      if (selected.length) actual[code] = selected.join(',');
    } finally {
      await page.keyboard.press('Escape');
    }
  }
  return vintedListingExtrasMatch(attributes, actual, previous);
}

/**
 * Setzt geänderte Zusatzmerkmale in der geöffneten Maske. Auswahlfelder sind wie „Zustand“ gebaut
 * (`input#<code>`, Optionen `<code>-<id>`, am 06.11.2026 bei „Rocklänge“ beobachtet), Maße und ISBN
 * werden direkt im zugehörigen Eingabefeld gesetzt.
 */
export async function fillVintedListingExtras(
  page: Page,
  wanted: Readonly<Record<string, string>>,
  previous: Readonly<Record<string, string>>,
  check: () => Promise<void>,
  reapplyAll = false,
): Promise<void> {
  const target = vintedListingExtraAttributes(wanted);
  const before = vintedListingExtraAttributes(previous);
  for (const code of Object.keys({ ...before.choices, ...target.choices })) {
    const ids = target.choices[code] ?? [];
    if (!reapplyAll && sameIds(ids, before.choices[code] ?? [])) continue;
    if (
      reapplyAll &&
      !ids.length &&
      (await page.locator(`${vintedListingFormSelector} input#${code}`).count()) === 0
    )
      continue;
    const options = await openExtraChoices(page, code, check);
    try {
      const choices = await options.evaluateAll(
        (entries, code) =>
          entries
            .map((entry) => ({
              id: Number(new RegExp(`^${code}-([1-9][0-9]*)$`).exec(entry.id)?.[1]),
              checked: entry.getAttribute('aria-checked') === 'true',
              multiple: entry.getAttribute('role') === 'checkbox',
            }))
            .filter(({ id }) => Number.isSafeInteger(id)),
        code,
      );
      // Vor dem Hinzufügen Platz in begrenzten Mehrfachauswahlen schaffen.
      const remove = choices.filter(
        ({ id, checked, multiple }) => checked && !ids.includes(id) && (multiple || !ids.length),
      );
      const add = choices.filter(({ id, checked }) => !checked && ids.includes(id));
      for (const { id } of [...remove, ...add]) {
        await check();
        await page.locator(`[id="${code}-${id}"]`).click({ timeout: 5000 });
      }
      if (!(await options.count())) await openExtraChoices(page, code, check);
      if (!sameIds(ids, await checkedIds(options, code)))
        throw new Error(`Die Auswahl für ${code} ist bei Vinted nicht verfügbar.`);
    } finally {
      // Einfachauswahlen schließen sich selbst; ein offenes Auswahlfenster wird geschlossen.
      if (await options.filter({ visible: true }).count()) await page.keyboard.press('Escape');
    }
  }
  const measurements = await page.evaluate(
    collectVintedListingMeasurements,
    'measurements' as const,
  );
  for (const name of Object.keys({ ...before.texts, ...target.texts })) {
    const value = target.texts[name] ?? '';
    if (!reapplyAll && (before.texts[name] ?? '') === value) continue;
    await check();
    const measurement = name === 'height' || name === 'shoulder_width';
    const selector = measurement
      ? measurements[name]?.selector
      : `input#${name}, input[name="${name}"]`;
    if (!selector) {
      if (reapplyAll && !value) continue;
      throw new Error(`Das Vinted-Feld ${name} fehlt.`);
    }
    const input = page
      .locator(vintedListingFormSelector)
      .locator(selector)
      .filter({ visible: true });
    if ((await input.count()) !== 1) {
      if (reapplyAll && !value && (await input.count()) === 0) continue;
      throw new Error(`Das Vinted-Feld ${name} fehlt.`);
    }
    await input.fill(value, { timeout: 5000 });
    await input.blur();
    if ((await input.inputValue()).trim() !== value.trim())
      throw new Error(`Das Vinted-Feld ${name} hat den Wert nicht übernommen.`);
  }
  await readVintedListingTextAttributes(page, true);
}
