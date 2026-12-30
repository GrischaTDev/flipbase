import type {
  VintedListingCategoryFields,
  VintedListingCurrentContent,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import { selectVintedListingNewCategory } from './vinted-browser-listing-category.ts';
import {
  readOpenVintedListingContent,
  readVintedListingItemReference,
} from './vinted-browser-listing-content.ts';
import type { VintedEditResult } from './vinted-browser-listing-edit.ts';
import {
  fillVintedListingExtras,
  vintedListingExtrasMatch,
  vintedListingFormExtrasMatch,
} from './vinted-browser-listing-extras.ts';
import { selectVintedListingField } from './vinted-browser-listing-fields.ts';
import {
  readVintedListingCategoryFields,
  readVintedListingChoices,
} from './vinted-browser-listing-form.ts';
import {
  resolveVintedListingPhotoOrder,
  sameVintedListingPhotos,
} from './vinted-browser-listing-photo-order.ts';
import { saveVintedListingUpdate } from './vinted-browser-listing-update-confirmation.ts';
import {
  applyVintedUpdatePhotos,
  changedVintedListingTexts,
  enabledVintedSaveButton,
  fillVintedUpdateTexts,
  findVintedUpdateBlocker,
  renderVintedUpdateCrops,
} from './vinted-browser-listing-update-form.ts';
import {
  editableVintedChoiceFields,
  sameVintedChoice,
  sameVintedListingContent,
  wantedVintedChoiceIds,
} from './vinted-listing-content-comparison.ts';
import { listingFieldError } from './vinted-listing-read-error.ts';
import {
  invalidVintedListingUpdate,
  type VintedListingUpdateRun,
} from './vinted-listing-update-run.ts';

function readChangedCategoryFields(
  run: VintedListingUpdateRun,
): Promise<VintedListingCategoryFields> {
  const { page, desired } = run;
  const { accountId } = run.request;
  const categoryPath = run.request.categoryPath ?? [];
  if (desired.categoryId === null) throw invalidVintedListingUpdate();
  run.step = 'fields';
  return readVintedListingCategoryFields(page, accountId, desired.categoryId, categoryPath, {
    authorize: run.check,
    brand: desired,
    sizeId: desired.sizeId,
    onReadField: (field) => {
      run.detail = field;
    },
  });
}

/** Wählt zuerst die neue Kategorie; erst danach stehen ihre Merkmale in der Maske. */
async function openChangedCategory(
  run: VintedListingUpdateRun,
): Promise<VintedListingCategoryFields> {
  const { page, desired } = run;
  const { accountId, externalId } = run.request;
  const categoryPath = run.request.categoryPath ?? [];
  if (desired.categoryId === null) throw invalidVintedListingUpdate();
  run.step = 'fields';
  run.detail = 'category';
  await selectVintedListingNewCategory(
    page,
    accountId,
    desired.categoryId,
    categoryPath,
    run.check,
    {
      existingExternalId: externalId,
      categoryLabel: desired.categoryLabel,
    },
  );
  return readChangedCategoryFields(run);
}

/**
 * Eine neu gesuchte Marke steht nicht in Vinteds Vorschlägen, eine Größe kann in einer nicht
 * angezeigten Größengruppe liegen. Solche Felder werden mit Suche bzw. Gruppenwechsel neu gelesen.
 */
async function readMissingChoices(
  run: VintedListingUpdateRun,
  shown: VintedListingCategoryFields,
  changed: ReadonlySet<string>,
): Promise<VintedListingCategoryFields> {
  const { page, desired } = run;
  const { accountId, externalId } = run.request;
  let schema = shown;
  for (const [field, wantedId] of [
    ['brand', desired.brandId],
    ['size', desired.sizeId],
  ] as const) {
    if (
      !changed.has(field) ||
      wantedId === null ||
      desired.categoryId === null ||
      schema.fields
        .find((entry) => entry.field === field)
        ?.choices.some((choice) => choice.id === wantedId)
    )
      continue;
    run.step = 'fields';
    run.detail = field;
    // Die Bearbeitungsmaske markiert die Kategorie nicht; ihre Kennung kommt aus dem Inserat.
    const reread = await readVintedListingChoices(page, accountId, desired.categoryId, field, [], {
      brand: desired,
      sizeId: desired.sizeId,
      readCategoryId: async () =>
        (await readVintedListingItemReference(page, externalId))?.categoryId ?? null,
    });
    await run.check();
    schema = {
      ...schema,
      fields: schema.fields.map((entry) => (entry.field === field ? reread : entry)),
    };
  }
  return schema;
}

/** Liest die ausgefüllte Maske vollständig gegen; erst danach darf gespeichert werden. */
async function verifyFilledForm(
  run: VintedListingUpdateRun,
  before: VintedListingCurrentContent,
  photoUrls: readonly string[],
  categoryChanged: boolean,
): Promise<void> {
  const { page, base, desired } = run;
  const { accountId, externalId } = run.request;
  run.step = 'verify';
  const prepared = await readOpenVintedListingContent(
    page,
    accountId,
    externalId,
    run.check,
    (next) => {
      run.detail = next;
    },
    desired,
    categoryChanged,
    run.uploadReceipts,
    before.photoUrls,
    categoryChanged ? (run.request.categoryPath ?? []) : [],
  );
  run.detail = 'inhalt';
  if (!sameVintedListingContent(prepared.content, desired)) throw invalidVintedListingUpdate();
  if (
    run.verifiesExtras &&
    !(await vintedListingFormExtrasMatch(
      page,
      desired.attributes,
      run.check,
      base.attributes,
      categoryChanged,
    ))
  )
    throw invalidVintedListingUpdate();
  run.detail = 'fotos';
  if (
    !sameVintedListingPhotos(prepared.photoUrls, photoUrls) ||
    prepared.aiPhoto !== before.aiPhoto
  )
    throw invalidVintedListingUpdate();
}

/** Vollständiger Weg über die Maske: liest alle Auswahllisten, ändert, liest gegen und speichert. */
export async function updateVintedListingThroughForm(
  run: VintedListingUpdateRun,
): Promise<VintedEditResult> {
  const { page, photos, photosChanged, extrasChanged, base, desired } = run;
  const { accountId, externalId } = run.request;
  const current = await readOpenVintedListingContent(page, accountId, externalId, run.check);
  run.step = 'check';
  if (!sameVintedListingContent(current.content, base)) return 'conflict';
  if (
    run.verifiesExtras &&
    !vintedListingExtrasMatch(
      base.attributes,
      current.content.attributes,
      current.content.attributes,
    )
  )
    return 'conflict';
  // Fotos, die inzwischen bei Vinted geändert wurden, werden nicht überschrieben.
  const desiredPhotos = photos
    ? resolveVintedListingPhotoOrder(photos, current.photoUrls)
    : current.photoUrls;
  if (!desiredPhotos) return 'conflict';
  if (current.bump) throw invalidVintedListingUpdate();
  const categoryChanged = desired.categoryId !== current.content.categoryId;
  const changedChoices = new Set<string>(
    editableVintedChoiceFields.filter(
      (field) => categoryChanged || !sameVintedChoice(current.content, desired, field),
    ),
  );
  let schema = categoryChanged
    ? await openChangedCategory(run)
    : await readMissingChoices(run, current.schema, changedChoices);
  const changed = new Set([
    ...changedChoices,
    ...(categoryChanged ? ['category'] : []),
    ...changedVintedListingTexts(current.content, desired),
  ]);
  run.detail = 'values';
  let blocked = findVintedUpdateBlocker(
    desired,
    desiredPhotos.length,
    current.schema.acceptedPhotoMimeTypes,
    schema,
    changed,
  );
  if (
    blocked &&
    categoryChanged &&
    (blocked.field === 'form' ||
      (editableVintedChoiceFields as readonly string[]).includes(blocked.field))
  ) {
    // Nach einem Kategoriewechsel lädt Vinted die Details unter der Kategorie kurz mit Spinner neu.
    await page.waitForTimeout(1500);
    await run.check();
    schema = await readChangedCategoryFields(run);
    run.detail = 'values';
    blocked = findVintedUpdateBlocker(
      desired,
      desiredPhotos.length,
      current.schema.acceptedPhotoMimeTypes,
      schema,
      changed,
    );
  }
  if (blocked) throw listingFieldError(blocked.field, blocked.code);
  run.detail = undefined;
  if (changed.size === 0 && !photosChanged && !extrasChanged) return 'confirmed';
  const replacements = await renderVintedUpdateCrops(run);
  const photoUrls = await applyVintedUpdatePhotos(
    run,
    current.photoUrls,
    desiredPhotos,
    replacements,
  );
  run.step = 'text';
  await fillVintedUpdateTexts(run, changed);
  run.step = 'fields';
  for (const field of schema.fields)
    if (changed.has(field.field)) {
      run.detail = field.field;
      await selectVintedListingField(
        page,
        field,
        wantedVintedChoiceIds(desired, field.field),
        run.check,
      );
    }
  if (extrasChanged || categoryChanged) {
    run.detail = 'fields';
    await fillVintedListingExtras(
      page,
      desired.attributes,
      current.content.attributes,
      run.check,
      categoryChanged,
    );
  }
  run.detail = undefined;
  await run.check();
  await verifyFilledForm(run, current, photoUrls, categoryChanged);
  run.detail = 'knopf';
  const save = await enabledVintedSaveButton(run);
  run.detail = undefined;
  await run.check();
  return saveVintedListingUpdate(run, save, {
    photoUrls,
    aiPhoto: current.aiPhoto,
    photoIds: null,
  });
}
