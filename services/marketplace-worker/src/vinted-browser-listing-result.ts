import type { Page } from 'playwright';
import {
  vintedListingExtraAttributes,
  vintedListingExtrasMatch,
  vintedListingFormExtrasMatch,
} from './vinted-browser-listing-extras.ts';
import { setTimeout as wait } from 'node:timers/promises';
import {
  readVintedListingItemWithExtras,
  mapVintedListingPhotoIds,
} from './vinted-browser-listing-item.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import {
  vintedListingFormSelector,
  hasVintedActiveListingEvidence,
} from './vinted-listing-contracts.ts';
import {
  collectVintedListingFormValues,
  collectVintedListingPhotoState,
  vintedListingFormMatches,
  vintedListingPhotosMatch,
} from './vinted-listing-contracts.ts';
import { readVintedListingCategoryFields } from './vinted-browser-listing-form.ts';
import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import {
  directPhotosMatchSaved,
  type VintedUploadedListingPhoto,
} from './vinted-browser-listing-photos.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';

type SavedReadStep =
  VintedListingReadStep | 'measurements' | 'navigation' | 'form_match' | 'photos_match';

/** Öffnet eine bekannte ID frisch zur Inhaltsprüfung. Speichert nichts und beweist allein keine Neuanlage. */
export async function verifyVintedListingSavedContent(
  page: Page,
  accountId: string,
  externalId: string,
  snapshot: MarketplaceListingSnapshot,
  uploaded: readonly VintedUploadedListingPhoto[],
  categoryPath: readonly number[],
  authorize: () => Promise<void>,
  onStep: (step: SavedReadStep) => void = () => undefined,
  onDelayedPublication?: () => void,
): Promise<boolean> {
  if (
    typeof accountId !== 'string' ||
    typeof externalId !== 'string' ||
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !/^[1-9][0-9]{0,31}$/.test(externalId) ||
    !snapshot.content.categoryId
  )
    throw invalid();
  const target = 'https://www.vinted.de/items/' + externalId + '/edit';
  const check = async (exact: boolean) => {
    await authorize();
    if (
      new URL(page.url()).origin !== 'https://www.vinted.de' ||
      (exact && page.url() !== target) ||
      (await readVintedAccountIdentity(page))?.id !== accountId
    )
      throw invalid();
    await authorize();
  };
  await check(false);
  // Die bekannte Neuanlage ist bereits gespeichert, bevor ihre Bearbeitungsmaske verfügbar ist.
  // Die Nummer aus der Formularquittung bleibt bis zur vollständigen Inhalts- und Fotoprüfung vorläufig.
  const hasTextExtras =
    Object.keys(vintedListingExtraAttributes(snapshot.content.attributes).texts).length > 0;
  if (
    !hasTextExtras &&
    !snapshot.aiPhoto &&
    !snapshot.bump &&
    (snapshot.content.brandId !== null || snapshot.content.brandLabel === 'Keine Marke')
  ) {
    let saved: Awaited<ReturnType<typeof readVintedListingItemWithExtras>> = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      saved = await readVintedListingItemWithExtras(page, externalId);
      await check(false);
      if (saved) break;
      if (attempt < 2) await wait(300);
    }
    if (saved) {
      const item = saved.item;
      const content = snapshot.content;
      const sameIds = (actual: readonly number[], expected: readonly number[]) =>
        actual.length === expected.length && expected.every((id) => actual.includes(id));
      onStep('form_match');
      if (
        item.title !== content.title ||
        item.description !== content.description ||
        item.priceCents !== content.priceCents ||
        item.categoryId !== content.categoryId ||
        item.brandId !== content.brandId ||
        item.sizeId !== content.sizeId ||
        item.conditionId !== content.conditionId ||
        item.accessoryDepartmentId !==
          (content.attributes.accessory_department
            ? Number(content.attributes.accessory_department)
            : null) ||
        item.packageSizeId !== content.packageSizeId ||
        !sameIds(item.colorIds, content.colorIds) ||
        !sameIds(item.materialIds, content.materialIds) ||
        !vintedListingExtrasMatch(content.attributes, saved.extraAttributes)
      )
        return false;
      onStep('photos_match');
      const uploadUrls = uploaded.map((photo) => photo.previewUrl);
      const matched = uploaded.some((photo) => photo.directImageId)
        ? directPhotosMatchSaved(
            uploaded,
            snapshot.images.map((image) => image.id),
            item.photos.map((photo) => photo.urls),
          )
        : uploaded.length === snapshot.images.length &&
          uploaded.every((photo, index) => photo.sourceImageId === snapshot.images[index]?.id) &&
          mapVintedListingPhotoIds(
            uploadUrls,
            item.photos,
            snapshot.relistStage === 'publish' ? uploadUrls : undefined,
          ) !== null;
      if (
        matched &&
        saved.delayedPublication &&
        (saved.ownerId === null || saved.ownerId === accountId)
      )
        onDelayedPublication?.();
      return matched;
    }
  }
  onStep(hasTextExtras ? 'measurements' : 'navigation');
  await page.goto(target, { waitUntil: 'load', timeout: 15_000 });
  onStep(hasTextExtras ? 'measurements' : 'form');
  await page
    .locator(vintedListingFormSelector + ' input[name="title"]')
    .waitFor({ state: 'visible', timeout: 15_000 });
  await check(true);
  onStep('measurements');
  if (!(await vintedListingFormExtrasMatch(page, snapshot.content.attributes, () => check(true))))
    return false;
  const schema = await readVintedListingCategoryFields(
    page,
    accountId,
    snapshot.content.categoryId,
    categoryPath,
    { brand: snapshot.content, sizeId: snapshot.content.sizeId, onReadField: onStep },
  );
  await check(true);
  onStep('values');
  const values = await page.evaluate(collectVintedListingFormValues, { allowMissingAiPhoto: true });
  onStep('photos');
  const photos = await page.evaluate(collectVintedListingPhotoState);
  onStep('form_match');
  const formMatches = vintedListingFormMatches(
    snapshot.content,
    snapshot.images,
    schema,
    values,
    snapshot.aiPhoto,
  );
  let matches = false;
  if (formMatches) {
    onStep('photos_match');
    matches = uploaded.some((photo) => photo.directImageId)
      ? photos.valid &&
        photos.items.every((photo, index) => photo.ready && photo.index === index && photo.url) &&
        directPhotosMatchSaved(
          uploaded,
          snapshot.images.map((image) => image.id),
          photos.items.map((photo) => [photo.url!]),
        )
      : vintedListingPhotosMatch(
          uploaded,
          photos,
          snapshot.images.map((image) => image.id),
        );
  }
  await check(true);
  return matches;
}

function invalid(): Error {
  return new Error('Der aktive Vinted-Inseratstatus konnte nicht gelesen werden.');
}

/** Liest auf einer reservierten Seite nur den Aktiv-Status; belegt weder Neuanlage noch vollständigen Inhalt. */
export async function readVintedListingActiveState(
  page: Page,
  accountId: string,
  externalId: string,
  title: string,
  authorize: () => Promise<void>,
  onStep: (step: 'navigation' | 'filter' | 'loading' | 'evidence') => void = () => undefined,
): Promise<boolean> {
  if (
    typeof accountId !== 'string' ||
    typeof externalId !== 'string' ||
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !/^[1-9][0-9]{0,31}$/.test(externalId) ||
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 20000
  )
    throw invalid();
  const check = async () => {
    await authorize();
    if (
      new URL(page.url()).origin !== 'https://www.vinted.de' ||
      (await readVintedAccountIdentity(page))?.id !== accountId
    )
      throw new VintedListingReadError('identity');
    await authorize();
  };
  // Eine frische reservierte Seite enthält noch keine Kontoanzeige. Nach der
  // Navigation ist die Identitätsprüfung zwingend, bevor der Aktiv-Filter benutzt wird.
  if (page.url() === 'about:blank') await authorize();
  else await check();
  onStep('navigation');
  await page.goto('https://www.vinted.de/member/' + accountId, {
    waitUntil: 'load',
    timeout: 15_000,
  });
  onStep('filter');
  await page
    .getByTestId('closet-seller-filters-active')
    .waitFor({ state: 'visible', timeout: 15_000 });
  await check();
  if (
    (await page.getByTestId('closet-seller-filters-active').getAttribute('aria-pressed')) !== 'true'
  ) {
    const loading = page.getByRole('progressbar');
    // Eine kurze Ladeanzeige kann zwischen zwei Prüfungen verschwinden. Die alte
    // Kachel bleibt dagegen als konkreter DOM-Verweis erkennbar, auch nach Ersatz.
    const oldItems = page.locator(
      '#content [data-testid^="product-item-id-"][data-testid$="--overlay-link"]',
    );
    const previous =
      (await oldItems.count()) > 0 ? await oldItems.first().elementHandle({ timeout: 5000 }) : null;
    await page.getByTestId('closet-seller-filters-active').click({ timeout: 5000 });
    onStep('loading');
    try {
      if (previous) await previous.waitForElementState('hidden', { timeout: 15_000 });
    } finally {
      await previous?.dispose();
    }
    await loading.waitFor({ state: 'hidden', timeout: 15_000 });
  }
  await check();
  onStep('evidence');
  const evidence = await page.evaluate(hasVintedActiveListingEvidence, {
    accountId,
    externalId,
    title,
  });
  await check();
  return evidence;
}
