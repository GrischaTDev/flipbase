import { setTimeout as wait } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import type {
  VintedListingContent,
  VintedListingValidationIssue,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import {
  parseVintedListingPriceCents,
  readLoadedVintedListingPhotos,
} from './vinted-browser-listing-content.ts';
import { renderVintedListingPhotoCrops } from './vinted-browser-listing-photo-crop.ts';
import {
  arrangeVintedListingPhotos,
  isAddedVintedListingPhoto,
  replaceVintedListingPhotos,
  sameVintedListingPhotos,
  type VintedListingPhotoReplacement,
} from './vinted-browser-listing-photo-order.ts';
import { fillVintedListingPrice } from './vinted-browser-listing-price-input.ts';
import { assertVintedPhotoExport } from './vinted-browser-photo-export.ts';
import {
  collectVintedListingFormValues,
  validateVintedListingSubmission,
  vintedListingFormSelector,
} from './vinted-listing-contracts.ts';
import {
  invalidVintedListingUpdate,
  type VintedListingUpdateRun,
} from './vinted-listing-update-run.ts';

/** Eingabefelder und Fotoraster, ohne eine Auswahlliste zu öffnen. */
export async function readVintedUpdateFormState(run: VintedListingUpdateRun, tab: Page = run.page) {
  try {
    const values = await tab.evaluate(collectVintedListingFormValues, {
      allowMissingAiPhoto: true,
      allowMissingBump: true,
    });
    const grid = await readLoadedVintedListingPhotos(
      tab,
      tab === run.page && run.uploadReceipts.size ? run.uploadReceipts : undefined,
    );
    if (!values || grid.items.some((entry) => entry.url === null)) return null;
    return {
      values,
      priceCents: parseVintedListingPriceCents(values.price),
      photoUrls: grid.items.map((entry) => entry.url as string),
    };
  } catch {
    return null;
  }
}

/** Geänderte Eingabefelder gegenüber dem Stand, auf dem die Änderung beruht. */
export function changedVintedListingTexts(
  before: VintedListingContent,
  desired: VintedListingContent,
): readonly string[] {
  return [
    ...(desired.title !== before.title ? ['title'] : []),
    ...(desired.description !== before.description ? ['description'] : []),
    ...(desired.priceCents !== before.priceCents ? ['price'] : []),
  ];
}

/**
 * Unveränderte Angaben und unbekannte Zusatzfelder hat Vinted schon akzeptiert; geprüft wird die
 * Änderung. Auch die verbleibenden Fotos sind bereits angenommen, hier zählt nur ihre Anzahl.
 */
export function findVintedUpdateBlocker(
  desired: VintedListingContent,
  photoCount: number,
  acceptedPhotoMimeTypes: readonly string[],
  schema: Parameters<typeof validateVintedListingSubmission>[2],
  changed: ReadonlySet<string>,
): VintedListingValidationIssue | undefined {
  const photos = Array.from({ length: photoCount }, () => ({
    mimeType: acceptedPhotoMimeTypes[0] ?? '',
    byteSize: 1,
  }));
  return validateVintedListingSubmission(desired, photos, schema).find(
    (issue) =>
      ['form', 'bump', 'attributes', 'currency', 'category'].includes(issue.field) ||
      changed.has(issue.field),
  );
}

export function isVintedUpdateBlocked(
  desired: VintedListingContent,
  photoCount: number,
  acceptedPhotoMimeTypes: readonly string[],
  schema: Parameters<typeof validateVintedListingSubmission>[2],
  changed: ReadonlySet<string>,
): boolean {
  return (
    findVintedUpdateBlocker(desired, photoCount, acceptedPhotoMimeTypes, schema, changed) !==
    undefined
  );
}

/** Zugeschnittene Kopien entstehen vor jeder Änderung an der Maske. */
export async function renderVintedUpdateCrops(
  run: VintedListingUpdateRun,
): Promise<readonly VintedListingPhotoReplacement[]> {
  const { page, photos } = run;
  const { preparedReplacements, downloadPhoto } = run.request;
  if (!photos || run.croppedIndexes.length === 0) return [];
  run.step = 'photoCrop';
  await run.check();
  await assertVintedPhotoExport(page);
  if (!photos.crops) return preparedReplacements;
  return [
    ...preparedReplacements,
    ...(await renderVintedListingPhotoCrops(page, photos, downloadPhoto)),
  ];
}

/** Entfernt, ordnet, ersetzt und ergänzt Fotos in der Maske; liefert das danach erwartete Raster. */
export async function applyVintedUpdatePhotos(
  run: VintedListingUpdateRun,
  currentUrls: readonly string[],
  desiredUrls: readonly string[],
  replacements: readonly VintedListingPhotoReplacement[],
): Promise<readonly string[]> {
  const trackStep = (next: 'remove' | 'upload' | 'move') => {
    run.step = next === 'remove' ? 'photoRemove' : next === 'upload' ? 'photoUpload' : 'photoMove';
  };
  const added = new Set(
    desiredUrls.flatMap((url, index) => (isAddedVintedListingPhoto(url) ? [index] : [])),
  );
  let kept = desiredUrls.filter((_, index) => !added.has(index));
  if (!kept.length) {
    // Vinted verlangt immer ein Foto: Das erste neue ersetzt das letzte verbliebene alte.
    kept = currentUrls.slice(0, 1);
    added.delete(0);
  }
  if (run.photosChanged && !sameVintedListingPhotos(currentUrls, kept))
    await arrangeVintedListingPhotos(run.page, currentUrls, kept, run.check, trackStep);
  if (!replacements.length) return kept;
  return replaceVintedListingPhotos(
    run.page,
    kept,
    replacements,
    run.check,
    trackStep,
    undefined,
    run.uploadReceipts,
    run.request.accountId,
    added,
  );
}

export async function fillVintedUpdateTexts(
  run: VintedListingUpdateRun,
  changed: ReadonlySet<string>,
): Promise<void> {
  const { page, desired } = run;
  for (const [name, selector, value] of [
    ['title', 'input[name="title"]', desired.title],
    ['description', 'textarea[name="description"]', desired.description],
    [
      'price',
      'input[name="price"]',
      Math.floor(desired.priceCents! / 100) +
        ',' +
        String(desired.priceCents! % 100).padStart(2, '0'),
    ],
  ] as const) {
    if (!changed.has(name)) continue;
    await run.check();
    const input = page.locator(vintedListingFormSelector + ' ' + selector);
    if (name === 'price') {
      await fillVintedListingPrice(input, value);
      continue;
    }
    await input.fill(value);
    // Das Feld verlassen, damit die Maske die Eingabe vor dem Gegenlesen übernimmt.
    await input.blur();
  }
  if (changed.has('title') || changed.has('description') || changed.has('price')) await wait(200);
}

export async function enabledVintedSaveButton(run: VintedListingUpdateRun): Promise<Locator> {
  const save = run.page
    .locator(vintedListingFormSelector)
    .getByRole('button', { name: 'Speichern', exact: true });
  if ((await save.count()) !== 1 || !(await save.isVisible()) || !(await save.isEnabled()))
    throw invalidVintedListingUpdate();
  return save;
}
