import type { Locator } from 'playwright';
import type {
  MarketplaceListingSnapshot,
  VintedListingCategoryFields,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import type { NewVintedListingForm } from './new-vinted-listing-form.ts';
import { resolveVintedScarfCategory } from './vinted-browser-listing-category.ts';
import { vintedListingFormExtrasMatch } from './vinted-browser-listing-extras.ts';
import {
  prepareVintedListingFields,
  selectVintedListingField,
} from './vinted-browser-listing-fields.ts';
import {
  dismissCoveringVintedDialog,
  readVintedListingCategoryFields,
} from './vinted-browser-listing-form.ts';
import {
  readVintedUploadGrid,
  uploadVintedListingPhotos,
  vintedUploadGridMatches,
  type VintedUploadedListingPhoto,
} from './vinted-browser-listing-photos.ts';
import {
  collectVintedListingFormMetadata,
  collectVintedListingFormValues,
  validateVintedListingSubmission,
  vintedListingFormMismatch,
  vintedListingFormSelector,
} from './vinted-listing-contracts.ts';
import { resolveFlipbaseVintedListingContent } from './vinted-listing-form-mapping.ts';
import { listingFieldError, VintedListingReadError } from './vinted-listing-read-error.ts';

/** Die vollständig ausgefüllte und gegengelesene Maske; gespeichert ist noch nichts. */
export interface FilledVintedListingForm {
  readonly snapshot: MarketplaceListingSnapshot;
  readonly uploaded: readonly VintedUploadedListingPhoto[];
  readonly categoryPath: readonly number[];
  readonly button: Locator;
}

/** Trägt Kategorie, Texte und Merkmale ein, solange noch keine Fotos in der Maske liegen. */
async function fillFieldsBeforePhotos(
  form: NewVintedListingForm,
  input: MarketplaceListingSnapshot,
  storedCategoryPath: readonly number[],
) {
  const { page, accountId } = form;
  form.step = 'category';
  const { content: providerContent, categoryPath } = await resolveVintedScarfCategory(
    page,
    input.content,
    storedCategoryPath,
    form.check,
  );
  const prepared = await prepareVintedListingFields(
    page,
    accountId,
    providerContent,
    input.images,
    categoryPath,
    form.check,
    { allowRememberedChoices: true, onPrepareStep: form.enter },
  );
  const content = resolveFlipbaseVintedListingContent(providerContent, prepared, {
    deferPackage: true,
  });
  return { providerContent, categoryPath, prepared, snapshot: { ...input, content } };
}

/**
 * Ohne Fotos fehlen die Foto-Zusatzfelder bei Vinted noch. Bezahlte Extras bleiben gesperrt;
 * die vollständigen Werte werden nach dem Upload geprüft.
 */
async function rejectPaidExtras(form: NewVintedListingForm): Promise<void> {
  const { page } = form;
  form.step = 'metadata';
  const initial = await page.evaluate(collectVintedListingFormMetadata);
  const uniquePhotoOptions = await page.evaluate(() => {
    const roots = document.querySelectorAll(':is(#content, main:not(:has(#content)))');
    return (
      roots.length === 1 &&
      ['ai_photo', 'bump'].every(
        (id) => roots[0]!.querySelectorAll(`input#${id}[type="checkbox"]`).length <= 1,
      )
    );
  });
  if (!uniquePhotoOptions || initial.bump === true)
    throw new Error('Vinted-Zusatzoptionen nicht verfügbar.');
}

async function markAiPhoto(form: NewVintedListingForm, isAiPhoto: boolean): Promise<void> {
  form.step = 'metadata';
  const aiPhoto = form.page.locator(vintedListingFormSelector + ' input#ai_photo[type="checkbox"]');
  const count = await aiPhoto.count();
  if (count === 1) await aiPhoto.setChecked(isAiPhoto, { timeout: 5000 });
  else if (count !== 0 || isAiPhoto) throw new VintedListingReadError('metadata');
}

/** Ergänzt nach dem Upload die Paketgröße und stellt automatisch geänderte Merkmale wieder her. */
async function completeFieldsAfterPhotos(
  form: NewVintedListingForm,
  {
    snapshot: filled,
    providerContent,
    categoryPath,
    prepared,
  }: Awaited<ReturnType<typeof fillFieldsBeforePhotos>>,
): Promise<{ snapshot: MarketplaceListingSnapshot; schema: VintedListingCategoryFields }> {
  const { page, accountId } = form;
  let snapshot = filled;
  const isPackageDeferred = !prepared.fields.some((field) => field.field === 'package');
  if (isPackageDeferred) {
    form.step = 'package';
    await page
      .locator(vintedListingFormSelector + ' input[id^="package_type_selector_"]')
      .first()
      .waitFor({ state: 'attached', timeout: 5000 });
  }
  const formOptions = {
    brand: snapshot.content,
    sizeId: snapshot.content.sizeId,
    confirmedAccessoryDepartment: prepared.fields.find(
      (field) => field.field === 'accessory_department',
    ),
  };
  const readFields = () =>
    readVintedListingCategoryFields(
      page,
      accountId,
      snapshot.content.categoryId!,
      categoryPath,
      formOptions,
    );
  let schema = await readFields();
  if (isPackageDeferred) {
    // Erst die echte Auswahl nach dem Upload zuordnen, auswählen und erneut gegenlesen.
    snapshot = {
      ...snapshot,
      content: resolveFlipbaseVintedListingContent(providerContent, schema),
    };
    const parcel = schema.fields.find((field) => field.field === 'package');
    if (!parcel) throw new VintedListingReadError('package');
    const [issue] = validateVintedListingSubmission(snapshot.content, snapshot.images, schema);
    if (issue) throw listingFieldError(issue.field, issue.code);
    form.step = 'package';
    await selectVintedListingField(page, parcel, [snapshot.content.packageSizeId], form.check);
    schema = await readFields();
  }
  // Vinted befüllt Farben/Materialien nach dem Fotoupload teils automatisch per Bilderkennung;
  // wir stellen den gewünschten Entwurfsstand gezielt wieder her, bevor geprüft und gespeichert wird.
  const wantedIds = { color: snapshot.content.colorIds, material: snapshot.content.materialIds };
  let isRestored = false;
  for (const field of schema.fields) {
    if (field.field !== 'color' && field.field !== 'material') continue;
    const expectedIds = wantedIds[field.field];
    const selectedIds = field.choices
      .filter((choice) => choice.selected)
      .map((choice) => choice.id);
    if (
      selectedIds.length === expectedIds.length &&
      selectedIds.every((id) => id !== null && expectedIds.includes(id))
    )
      continue;
    form.step = field.field;
    await selectVintedListingField(page, field, expectedIds, form.check);
    isRestored = true;
  }
  if (isRestored) schema = await readFields();
  return { snapshot, schema };
}

/** Vor einer möglichen Relist-Löschung auch Überlagerungen und bewegte Bedienelemente prüfen. */
async function readyPublishButton(form: NewVintedListingForm): Promise<Locator> {
  form.step = 'publish_button';
  const button = form.page.locator(
    vintedListingFormSelector + ' [data-testid="upload-form-save-button"]',
  );
  try {
    await button.click({ trial: true, timeout: 5000 });
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('intercepts pointer events'))
      throw new VintedListingReadError('save_button_blocked');
    await form.check();
    if (!(await dismissCoveringVintedDialog(form.page)))
      throw new VintedListingReadError('save_button_blocked');
    // Nach einem verdeckenden Dialog ausschließlich die Bedienbarkeit erneut prüfen.
    await button.click({ trial: true, timeout: 2000 }).catch(() => {
      throw new VintedListingReadError('save_button_blocked');
    });
  }
  return button;
}

/** Liest die ausgefüllte Maske vollständig gegen und liefert den bedienbaren Speicherknopf. */
async function verifyFilledForm(
  form: NewVintedListingForm,
  snapshot: MarketplaceListingSnapshot,
  schema: VintedListingCategoryFields,
  uploaded: readonly VintedUploadedListingPhoto[],
): Promise<Locator> {
  const { page } = form;
  form.step = 'verify_attributes';
  if (!(await vintedListingFormExtrasMatch(page, snapshot.content.attributes, form.check)))
    throw new VintedListingReadError(form.step);
  const button = await readyPublishButton(form);
  form.step = 'verify_controls';
  const mismatch = vintedListingFormMismatch(
    snapshot.content,
    snapshot.images,
    schema,
    await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true }),
    snapshot.aiPhoto,
  );
  if (mismatch) throw listingFieldError(mismatch);
  form.step = 'verify_photos';
  if (
    !vintedUploadGridMatches(
      uploaded,
      await readVintedUploadGrid(page, uploaded),
      snapshot.images.map((image) => image.id),
    )
  )
    throw new VintedListingReadError(form.step);
  await form.checkAccount();
  return button;
}

/** Füllt die geöffnete Neuanlagemaske vollständig aus, ohne etwas zu speichern. */
export async function fillNewVintedListingForm(
  form: NewVintedListingForm,
  input: MarketplaceListingSnapshot,
  storedCategoryPath: readonly number[],
  loadPhoto: (imageId: string) => Promise<MarketplaceListingPhoto>,
): Promise<FilledVintedListingForm> {
  const { page, accountId } = form;
  const fields = await fillFieldsBeforePhotos(form, input, storedCategoryPath);
  await rejectPaidExtras(form);
  form.step = 'photos';
  const uploaded = await uploadVintedListingPhotos(
    page,
    accountId,
    fields.snapshot.images,
    loadPhoto,
    form.check,
    { photoOptions: fields.snapshot.photoOptions, onStep: form.enter },
  );
  await form.check();
  await markAiPhoto(form, fields.snapshot.aiPhoto);
  const { snapshot, schema } = await completeFieldsAfterPhotos(form, fields);
  const button = await verifyFilledForm(form, snapshot, schema, uploaded);
  return { snapshot, uploaded, categoryPath: fields.categoryPath, button };
}
