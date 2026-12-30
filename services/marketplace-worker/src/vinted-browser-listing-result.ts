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
  vintedListingFormMismatch,
  vintedListingPhotoAssetKey,
  vintedListingPhotosMatch,
} from './vinted-listing-contracts.ts';
import { readVintedListingCategoryFields } from './vinted-browser-listing-form.ts';
import { matchesLegacyVintedScarfCategory } from './vinted-browser-listing-category.ts';
import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import {
  directPhotosMatchSaved,
  type VintedUploadedListingPhoto,
} from './vinted-browser-listing-photos.ts';
import { VintedListingReadError, type VintedListingReadStep } from './vinted-listing-read-error.ts';

type SavedReadStep =
  VintedListingReadStep | 'measurements' | 'navigation' | 'form_match' | 'photos_match';

const mismatchFields = [
  'account',
  'item',
  'title',
  'description',
  'price',
  'currency',
  'category',
  'brand',
  'size',
  'condition',
  'accessory_department',
  'package',
  'color',
  'material',
  'attributes',
  'measurements',
  'bump',
  'ai_photo',
  'status',
  'photo_count',
  'photo_order',
  'photos',
  'controls',
] as const;
export type VintedListingMismatch = (typeof mismatchFields)[number];

function savedFieldMismatch(
  saved: NonNullable<ReturnType<typeof parseVintedListingItemRecord>>,
  content: MarketplaceListingSnapshot['content'],
): VintedListingMismatch | null {
  const item = saved.item;
  const sameIds = (actual: readonly number[], expected: readonly number[]) =>
    actual.length === expected.length && expected.every((id) => actual.includes(id));
  const legacyScarf = matchesLegacyVintedScarfCategory(
    content,
    item.categoryId,
    item.accessoryDepartmentId,
  );
  if (item.title !== content.title) return 'title';
  if (item.description !== content.description) return 'description';
  if (item.priceCents !== content.priceCents) return 'price';
  if (item.categoryId !== content.categoryId && !legacyScarf) return 'category';
  if (item.brandId !== content.brandId) return 'brand';
  if (item.sizeId !== content.sizeId) return 'size';
  if (item.conditionId !== content.conditionId) return 'condition';
  if (
    !legacyScarf &&
    item.accessoryDepartmentId !==
      (content.attributes.accessory_department
        ? Number(content.attributes.accessory_department)
        : null)
  )
    return 'accessory_department';
  if (item.packageSizeId !== content.packageSizeId) return 'package';
  if (!sameIds(item.colorIds, content.colorIds)) return 'color';
  if (!sameIds(item.materialIds, content.materialIds)) return 'material';
  return vintedListingExtrasMatch(content.attributes, saved.extraAttributes) ? null : 'attributes';
}

/** Nur für die Diagnose nach gescheitertem Vergleich. Nie aus der Reihenfolge allein bestätigen. */
function photoMismatch(
  uploaded: readonly VintedUploadedListingPhoto[],
  photos: readonly (readonly string[])[],
): VintedListingMismatch {
  if (uploaded.length !== photos.length) return 'photo_count';
  const folder = (url: string) => vintedListingPhotoAssetKey(url)?.split('/')[0];
  const wanted = uploaded.map((photo) => photo.directImageId ?? folder(photo.previewUrl));
  const actual = photos.map((urls) => {
    const keys = new Set(urls.map(folder).filter(Boolean));
    return keys.size === 1 ? [...keys][0] : undefined;
  });
  return new Set(actual).size === actual.length &&
    new Set(wanted).size === wanted.length &&
    wanted.every((key) => key && actual.includes(key)) &&
    wanted.some((key, index) => key !== actual[index])
    ? 'photo_order'
    : 'photos';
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

type PublicationEvidence = 'active' | 'processing' | 'content' | 'mismatch' | 'unverified' | null;
type ItemEvidence = Exclude<PublicationEvidence, 'mismatch'> | { field: VintedListingMismatch };
type ReportMismatch = (field: VintedListingMismatch) => void;

function mismatch(field: VintedListingMismatch, report?: ReportMismatch): 'mismatch' {
  report?.(field);
  return 'mismatch';
}

function publicationEvidence(
  value: unknown,
  accountId: string,
  externalId: string,
  snapshot: MarketplaceListingSnapshot,
  uploaded: readonly VintedUploadedListingPhoto[],
  onStep?: (step: SavedReadStep) => void,
  receipt = false,
): ItemEvidence {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const disagrees = (actual: unknown, expected: string) =>
    actual != null &&
    actual !== expected &&
    !(Number.isSafeInteger(actual) && String(actual) === expected);
  if (disagrees(item['id'], externalId)) return { field: 'item' };
  if (disagrees(item['user_id'], accountId)) return { field: 'account' };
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
  if (item['title'] != null && item['title'] !== snapshot.content.title) return { field: 'title' };
  if (
    typeof description === 'string' &&
    description.replace(/\r\n?/g, '\n') !== snapshot.content.description
  )
    return { field: 'description' };
  if (
    (!processing && (item['is_hidden'] === true || item['is_visible'] === false)) ||
    openFlags.some((key) => item[key] === true)
  )
    return { field: 'status' };
  if (item['bump'] != null && item['bump'] !== snapshot.bump) return { field: 'bump' };
  if (item['ai_photo'] != null && item['ai_photo'] !== snapshot.aiPhoto)
    return { field: 'ai_photo' };
  if (currency !== undefined && currency !== snapshot.content.currency)
    return { field: 'currency' };
  if (openFlags.some((key) => item[key] != null && typeof item[key] !== 'boolean'))
    return 'unverified';

  const saved = parseVintedListingItemRecord(item, externalId);
  const complete = saved && canVerifyVintedListingByItem(snapshot);
  if (complete) {
    onStep?.('form_match');
    const field = savedFieldMismatch(saved, snapshot.content);
    if (field) return { field };
    onStep?.('photos_match');
  } else {
    // Auch ein unvollständiger Datensatz kann einem späteren schwächeren Treffer widersprechen.
    const cents = parseVintedListingItemPriceCents(item, externalId);
    if (cents !== null && cents !== snapshot.content.priceCents) return { field: 'price' };
  }
  const photos = saved?.item.photos ?? parseVintedListingItemPhotos(item, externalId);
  if (item['photos'] != null) {
    if (!photos) {
      // Doppelte numerische IDs belegen einen Konflikt, eine unlesbare Liste nicht.
      const ids = Array.isArray(item['photos']) ? item['photos'].map((photo) => photo?.id) : [];
      return ids.every(Number.isSafeInteger) && new Set(ids).size < ids.length
        ? { field: 'photos' }
        : 'unverified';
    }
    // Eine leere Fotoreihe im Erstellungsbeleg kann der fertigen Verarbeitung vorausgehen.
    if (receipt && !photos.length) return 'unverified';
    if (!matchesSavedPhotos(photos, snapshot, uploaded)) {
      if (photos.some((photo) => !photo.urls.some(vintedListingPhotoAssetKey))) return 'unverified';
      return {
        field: photoMismatch(
          uploaded,
          photos.map((photo) => photo.urls),
        ),
      };
    }
  }
  if (!complete) return receipt && processing ? 'unverified' : null;
  if (!saved.ownerId || !currency || !openFlags.every((key) => item[key] === false))
    return receipt && processing ? 'unverified' : 'content';
  if (processing) return 'processing';
  return item['is_hidden'] === false &&
    item['is_processing'] === false &&
    (item['is_visible'] === undefined || item['is_visible'] === true)
    ? 'active'
    : 'content';
}

/** Eine abweichende Zwischenantwort ist kein endgültiger Befund. Nur dieselbe ID
 * erneut lesen. Nach einem Konflikt dürfen weder Status allein noch Teilantworten genügen. */
async function checkFreshItem(
  read: () => Promise<ItemEvidence>,
  onMismatch?: ReportMismatch,
  requireFullEvidence = false,
): Promise<PublicationEvidence> {
  const first = await read();
  if (first === 'active' || first === 'processing') return first;
  if (!requireFullEvidence && (first === null || first === 'content')) return first;
  const field = first && typeof first === 'object' ? first.field : null;
  if (field === 'account' || field === 'item') return mismatch(field, onMismatch);
  const delays = field ? [300] : [300, 700];
  for (const delayMs of delays) {
    await wait(delayMs);
    // Abbruch beim Nachlesen (z. B. Sitzungswechsel) beendet die Prüfung ohne
    // weitere Ersatzabfrage. Ein abweichender Erstbefund bleibt so gesperrt.
    const next = await read().catch(() => null);
    if (next === 'active' || next === 'processing') return next;
    if (
      next &&
      typeof next === 'object' &&
      (next.field === 'account' || next.field === 'item' || field === next.field)
    )
      return mismatch(next.field, onMismatch);
    if (field || (next !== null && next !== 'unverified')) break;
  }
  return 'unverified';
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
  onMismatch?: ReportMismatch,
): Promise<PublicationEvidence> {
  if (!/^[1-9][0-9]{0,31}$/.test(accountId)) return mismatch('account', onMismatch);
  if (!/^[1-9][0-9]{0,31}$/.test(externalId) || snapshot.relistExternalId === externalId)
    return mismatch('item', onMismatch);
  if (!snapshot.images.length) return mismatch('photo_count', onMismatch);
  const receipt = publicationEvidence(
    createdItem,
    accountId,
    externalId,
    snapshot,
    uploaded,
    undefined,
    true,
  );
  if (receipt && typeof receipt === 'object') return mismatch(receipt.field, onMismatch);
  if (!canVerifyVintedListingByItem(snapshot)) return receipt === 'unverified' ? receipt : null;
  let attemptNavigated = false;
  const onNavigation = (frame: Frame) => {
    if (frame === page.mainFrame()) attemptNavigated = true;
  };
  page.on('framenavigated', onNavigation);
  try {
    return await checkFreshItem(
      async () => {
        attemptNavigated = false;
        if (page.isClosed()) return null;
        await authorize();
        const identity = await withBrowserStepLimit(readVintedAccountIdentity(page), 2_000).catch(
          unavailableOnTimeout,
        );
        if (attemptNavigated || !identity) return null;
        if (identity.id !== accountId) return { field: 'account' };
        await authorize();
        if (attemptNavigated) return null;
        const record = await readSavedItem(page, externalId);
        await authorize();
        if (
          attemptNavigated ||
          page.isClosed() ||
          new URL(page.url()).origin !== 'https://www.vinted.de'
        )
          return null;
        return publicationEvidence(record, accountId, externalId, snapshot, uploaded);
      },
      onMismatch,
      receipt === 'unverified',
    );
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
  onMismatch?: ReportMismatch,
): Promise<boolean | 'unverified'> {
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
  const extras = vintedListingExtraAttributes(snapshot.content.attributes);
  const hasTextExtras = Object.keys(extras.texts).length > 0;
  if (canVerifyVintedListingByItem(snapshot)) {
    for (let attempt = previousItemRead ? 1 : 0; attempt < 3; attempt++) {
      if (attempt > 0) await wait(300);
      const evidence = await checkFreshItem(async () => {
        await authorize();
        const record = await readSavedItem(page, externalId);
        await check(false);
        return publicationEvidence(record, accountId, externalId, snapshot, uploaded, onStep);
      }, onMismatch);
      if (evidence === null) continue;
      if (evidence === 'unverified') return evidence;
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
  if (!(await vintedListingFormExtrasMatch(page, snapshot.content.attributes, () => check(true)))) {
    onMismatch?.(
      hasTextExtras && !Object.keys(extras.choices).length ? 'measurements' : 'attributes',
    );
    return false;
  }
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
  const field = vintedListingFormMismatch(
    snapshot.content,
    snapshot.images,
    schema,
    values,
    snapshot.aiPhoto,
  );
  await check(true);
  if (!values) return 'unverified';
  if (field) {
    onMismatch?.(mismatchFields.find((name) => name === field) ?? 'controls');
    return false;
  }
  onStep('photos_match');
  if (
    !photos.valid ||
    photos.items.some(
      (photo, index) =>
        !photo.ready ||
        photo.index !== index ||
        !photo.url ||
        !vintedListingPhotoAssetKey(photo.url),
    )
  )
    return 'unverified';
  const urls = photos.items.map((photo) => [photo.url!]);
  const originalIds = snapshot.images.map((image) => image.id);
  const matches = uploaded.some((photo) => photo.directImageId)
    ? directPhotosMatchSaved(uploaded, originalIds, urls)
    : vintedListingPhotosMatch(uploaded, photos, originalIds);
  if (!matches) onMismatch?.(photoMismatch(uploaded, urls));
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
