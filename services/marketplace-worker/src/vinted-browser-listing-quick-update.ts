import { setTimeout as wait } from 'node:timers/promises';
import type { VintedListingCurrentContent } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { VintedEditResult } from './vinted-browser-listing-edit.ts';
import {
  mapVintedListingPhotoIds,
  readVintedListingItemWithExtras,
} from './vinted-browser-listing-item.ts';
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
  isVintedUpdateBlocked,
  readVintedUpdateFormState,
  renderVintedUpdateCrops,
} from './vinted-browser-listing-update-form.ts';
import {
  editableVintedChoiceFields,
  sameVintedChoice,
  sameVintedListingContent,
  vintedListingContentFromItem,
} from './vinted-listing-content-comparison.ts';
import { collectVintedListingFormMetadata } from './vinted-listing-contracts.ts';
import {
  invalidVintedListingUpdate,
  type VintedListingUpdateRun,
} from './vinted-listing-update-run.ts';

type VintedUpdateFormState = NonNullable<Awaited<ReturnType<typeof readVintedUpdateFormState>>>;

function changesOnlyTextsAndPhotos({
  base,
  desired,
  extrasChanged,
}: VintedListingUpdateRun): boolean {
  return (
    desired.categoryId === base.categoryId &&
    desired.categoryLabel === base.categoryLabel &&
    editableVintedChoiceFields.every((field) => sameVintedChoice(base, desired, field)) &&
    !extrasChanged
  );
}

/** Wartet kurz, bis die Maske die eingetragenen Texte und das neue Raster zeigt. */
async function verifyFilledForm(
  run: VintedListingUpdateRun,
  before: VintedUpdateFormState,
  photoUrls: readonly string[],
): Promise<void> {
  const { desired } = run;
  run.step = 'verify';
  for (const deadline = Date.now() + 3_000; ;) {
    const prepared = await readVintedUpdateFormState(run);
    const contentMatches =
      prepared !== null &&
      prepared.values.title === desired.title &&
      prepared.values.description === desired.description &&
      prepared.priceCents === desired.priceCents &&
      prepared.values.ai_photo === before.values.ai_photo &&
      !prepared.values.bump;
    if (contentMatches && sameVintedListingPhotos(prepared.photoUrls, photoUrls)) return;
    if (Date.now() >= deadline) {
      run.detail = contentMatches ? 'fotos' : 'inhalt';
      throw invalidVintedListingUpdate();
    }
    await wait(150);
  }
}

/**
 * Speichert Änderungen an Titel, Beschreibung, Preis und Fotos ohne geöffnete Auswahlliste.
 * `null` heißt: nicht anwendbar oder nicht eindeutig – dann wurde die Maske noch nicht verändert
 * und der vollständige Weg über die Maske übernimmt.
 */
export async function updateVintedTextsAndPhotos(
  run: VintedListingUpdateRun,
  fresh?: VintedListingCurrentContent,
): Promise<VintedEditResult | null> {
  if (!changesOnlyTextsAndPhotos(run)) return null;
  const { page, photos, photosChanged, base, desired } = run;
  const { accountId, externalId } = run.request;
  const form = await readVintedUpdateFormState(run);
  const record = fresh ? null : await readVintedListingItemWithExtras(page, externalId);
  if (record && record.ownerId !== null && record.ownerId !== accountId) return 'conflict';
  const item = record?.item;
  const categoryId = fresh?.schema.categoryId ?? item?.categoryId;
  if (
    !form ||
    categoryId === undefined ||
    form.values.bump ||
    form.values.title !== base.title ||
    form.values.description !== base.description ||
    form.priceCents !== base.priceCents ||
    (fresh && !sameVintedListingPhotos(form.photoUrls, fresh.photoUrls)) ||
    (item && !sameVintedListingContent(vintedListingContentFromItem(item, base), base))
  )
    return null;
  const desiredPhotos = photos
    ? resolveVintedListingPhotoOrder(photos, form.photoUrls)
    : form.photoUrls;
  if (!desiredPhotos) return null;
  const photoIds = item
    ? mapVintedListingPhotoIds(
        form.photoUrls,
        item.photos,
        photosChanged ? form.photoUrls : undefined,
      )
    : null;
  if (photosChanged && !fresh && !photoIds) return null;
  const changed = new Set(changedVintedListingTexts(base, desired));
  let rules: Awaited<ReturnType<typeof collectVintedListingFormMetadata>>;
  try {
    rules = await page.evaluate(collectVintedListingFormMetadata);
  } catch {
    return null;
  }
  if (
    isVintedUpdateBlocked(
      desired,
      desiredPhotos.length,
      rules.acceptedPhotoMimeTypes,
      { ...rules, categoryId, fields: [] },
      changed,
    )
  )
    return null;
  if (changed.size === 0 && !photosChanged) return 'confirmed';
  const replacements = await renderVintedUpdateCrops(run);
  // Ab hier wird die Maske verändert; ein Abbruch endet ohne Speichern.
  run.step = 'check';
  await run.check();
  const photoUrls = await applyVintedUpdatePhotos(run, form.photoUrls, desiredPhotos, replacements);
  run.step = 'text';
  await fillVintedUpdateTexts(run, changed);
  await run.check();
  await verifyFilledForm(run, form, photoUrls);
  run.detail = 'knopf';
  const save = await enabledVintedSaveButton(run);
  run.detail = undefined;
  await run.check();
  return saveVintedListingUpdate(run, save, {
    photoUrls,
    aiPhoto: form.values.ai_photo,
    photoIds: photoIds && {
      expected: photoUrls.map((url) => photoIds.get(url)),
      known: new Set(photoIds.values()),
    },
  });
}
