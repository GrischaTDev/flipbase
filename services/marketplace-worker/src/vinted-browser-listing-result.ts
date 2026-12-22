import type { Frame, Page } from 'playwright';
import { BrowserStepTimeoutError, withBrowserStepLimit } from './browser-step-limit.ts';
import {
  vintedListingExtraAttributes,
  vintedListingExtrasMatch,
  vintedListingFormExtrasMatch,
} from './vinted-browser-listing-extras.ts';
import { setTimeout as wait } from 'node:timers/promises';
import {
  fetchVintedListingItemRecord,
  parseVintedListingItemRecord,
  parseVintedListingItemPriceCents,
  parseVintedListingItemPhotos,
  type VintedListingItemPhoto,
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

function matchesSavedItem(
  saved: NonNullable<ReturnType<typeof parseVintedListingItemRecord>>,
  snapshot: MarketplaceListingSnapshot,
  uploaded: readonly VintedUploadedListingPhoto[],
  onStep: (step: SavedReadStep) => void,
): boolean {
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
  return matchesSavedPhotos(item.photos, snapshot, uploaded);
}

function matchesSavedPhotos(
  photos: readonly VintedListingItemPhoto[],
  snapshot: MarketplaceListingSnapshot,
  uploaded: readonly VintedUploadedListingPhoto[],
): boolean {
  const uploadUrls = uploaded.map((photo) => photo.previewUrl);
  return uploaded.some((photo) => photo.directImageId)
    ? directPhotosMatchSaved(
        uploaded,
        snapshot.images.map((image) => image.id),
        photos.map((photo) => photo.urls),
      )
    : uploaded.length === snapshot.images.length &&
        uploaded.every((photo, index) => photo.sourceImageId === snapshot.images[index]?.id) &&
        mapVintedListingPhotoIds(
          uploadUrls,
          photos,
          snapshot.relistStage === 'publish' ? uploadUrls : undefined,
        ) !== null;
}

/** Ohne Freitext, KI-Kennzeichnung oder Zusatzkauf kann die Einzelabfrage die Maske ersetzen. */
export function canVerifyVintedListingByItem(snapshot: MarketplaceListingSnapshot): boolean {
  return (
    !snapshot.bump &&
    !snapshot.aiPhoto &&
    !Object.keys(vintedListingExtraAttributes(snapshot.content.attributes).texts).length &&
    (snapshot.content.brandId !== null || snapshot.content.brandLabel === 'Keine Marke')
  );
}

type PublicationEvidence = 'active' | 'processing' | 'content' | 'mismatch' | null;

function publicationEvidence(
  value: unknown,
  accountId: string,
  externalId: string,
  snapshot: MarketplaceListingSnapshot,
  uploaded: readonly VintedUploadedListingPhoto[],
  onStep: (step: SavedReadStep) => void = () => undefined,
): PublicationEvidence {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const disagrees = (actual: unknown, expected: string) =>
    actual != null &&
    actual !== expected &&
    !(Number.isSafeInteger(actual) && String(actual) === expected);
  const price = item['price'];
  const currency =
    price && typeof price === 'object' && 'currency_code' in price
      ? price.currency_code
      : undefined;
  const alert = item['item_alert'];
  const processing =
    item['is_processing'] === true ||
    item['item_alert_type'] === 'delayed_publication' ||
    (alert !== null &&
      typeof alert === 'object' &&
      'item_alert_type' in alert &&
      alert.item_alert_type === 'delayed_publication');
  const description = item['description'];
  const openFlags = ['is_draft', 'is_closed', 'is_reserved'];
  if (
    disagrees(item['id'], externalId) ||
    disagrees(item['user_id'], accountId) ||
    (item['title'] != null && item['title'] !== snapshot.content.title) ||
    (typeof description === 'string' &&
      description.replace(/\r\n?/g, '\n') !== snapshot.content.description) ||
    (!processing && (item['is_hidden'] === true || item['is_visible'] === false)) ||
    openFlags.some((key) => item[key] != null && item[key] !== false) ||
    (item['bump'] != null && item['bump'] !== snapshot.bump) ||
    (item['ai_photo'] != null && item['ai_photo'] !== snapshot.aiPhoto) ||
    (currency !== undefined && currency !== snapshot.content.currency)
  )
    return 'mismatch';

  const saved = parseVintedListingItemRecord(item, externalId);
  if (!saved || !canVerifyVintedListingByItem(snapshot)) {
    // Auch ein unvollständiger Datensatz kann einem späteren schwächeren Treffer widersprechen.
    const cents = parseVintedListingItemPriceCents(item, externalId);
    const photos = parseVintedListingItemPhotos(item, externalId);
    if (
      (cents !== null && cents !== snapshot.content.priceCents) ||
      (item['photos'] != null && (!photos || !matchesSavedPhotos(photos, snapshot, uploaded)))
    )
      return 'mismatch';
    return null;
  }
  if (!matchesSavedItem(saved, snapshot, uploaded, onStep)) return 'mismatch';
  if (!saved.ownerId || !currency || !openFlags.every((key) => item[key] === false))
    return 'content';
  if (processing) return 'processing';
  return item['is_hidden'] === false &&
    item['is_processing'] === false &&
    (item['is_visible'] === undefined || item['is_visible'] === true)
    ? 'active'
    : 'content';
}

function unavailableOnTimeout(error: unknown): null {
  if (error instanceof BrowserStepTimeoutError) return null;
  throw error;
}

function readSavedItem(page: Page, externalId: string): Promise<unknown> {
  return withBrowserStepLimit(fetchVintedListingItemRecord(page, externalId), 2_500).catch(
    unavailableOnTimeout,
  );
}

/** Nur ein frischer Abruf bestätigt das Inserat. Die Klickantwort kann Widersprüche liefern. */
export async function readVintedPublishedListing(
  page: Page,
  accountId: string,
  externalId: string,
  snapshot: MarketplaceListingSnapshot,
  uploaded: readonly VintedUploadedListingPhoto[],
  authorize: () => Promise<void>,
  createdItem?: unknown,
): Promise<PublicationEvidence> {
  if (
    !/^[1-9][0-9]{0,31}$/.test(accountId) ||
    !/^[1-9][0-9]{0,31}$/.test(externalId) ||
    snapshot.relistExternalId === externalId ||
    !snapshot.images.length
  )
    return 'mismatch';
  if (publicationEvidence(createdItem, accountId, externalId, snapshot, uploaded) === 'mismatch')
    return 'mismatch';
  if (!canVerifyVintedListingByItem(snapshot)) return null;
  let navigated = false;
  const onNavigation = (frame: Frame) => {
    if (frame === page.mainFrame()) navigated = true;
  };
  page.on('framenavigated', onNavigation);
  try {
    await authorize();
    const identity = await withBrowserStepLimit(readVintedAccountIdentity(page), 2_000).catch(
      unavailableOnTimeout,
    );
    if (navigated || !identity) return null;
    if (identity.id !== accountId) return 'mismatch';
    await authorize();
    if (navigated) return null;
    const record = await readSavedItem(page, externalId);
    await authorize();
    if (navigated || page.isClosed() || new URL(page.url()).origin !== 'https://www.vinted.de')
      return null;
    return publicationEvidence(record, accountId, externalId, snapshot, uploaded);
  } finally {
    page.off('framenavigated', onNavigation);
  }
}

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
  previousItemRead = false,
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
  if (canVerifyVintedListingByItem(snapshot)) {
    for (let attempt = previousItemRead ? 1 : 0; attempt < 3; attempt++) {
      if (attempt > 0) await wait(300);
      const record = await readSavedItem(page, externalId);
      await check(false);
      const evidence = publicationEvidence(
        record,
        accountId,
        externalId,
        snapshot,
        uploaded,
        onStep,
      );
      if (evidence === null) continue;
      if (evidence === 'processing') onDelayedPublication?.();
      return evidence !== 'mismatch';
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
