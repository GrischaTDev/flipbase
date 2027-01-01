import { parseVintedTransferSource } from '../../../supabase/functions/_shared/kleinanzeigen-listing-validation.mts';
import type { VintedListingContent } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import {
  resolveVintedListingBasicEditIntent,
  resolveVintedListingEditIntent,
  type VintedListingEditIntent,
} from '../../../supabase/functions/_shared/vinted-listing-edit-intent.mjs';
import {
  required,
  updateCache,
  type AccountActionHandlers,
  type AccountActionRun,
} from './marketplace-account-action-context.ts';
import { editFields, isLocalPhotoList, price } from './marketplace-account-action-payload.ts';
import { loadMarketplaceListingCategoryPath } from './marketplace-listing-category.ts';
import { actionBinding, actionUuid } from './supabase-marketplace-account-action-store.ts';
import {
  croppedVintedListingPhotoIndexes,
  parseVintedListingPhotoArrangement,
  sameVintedListingPhotoAssets,
} from './vinted-browser-listing-photo-order.ts';
import {
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  parseVintedListingEditContent,
} from './vinted-listing-contracts.ts';
import {
  isPhotoOnlyListingEdit,
  readEditSource,
  savedPhotosMatch,
} from './vinted-listing-edit-source.ts';
import { prepareLocalListingPhotos } from './vinted-local-listing-photos.ts';
import { loadUploadedListingPhotos } from './vinted-uploaded-listing-photos.ts';

async function readListingFields({ account, external, browser }: AccountActionRun) {
  return { fields: await required(browser.readListingEdit)(external, account) };
}

async function readListingState({
  account,
  external,
  target,
  browser,
  authorize,
}: AccountActionRun) {
  // Automatische Nachprüfung eines frisch veröffentlichten Inserats, das Vinted noch prüft.
  // Die Datenbank übernimmt nur einen belegten Aktivstatus und plant sonst den nächsten Versuch.
  const title = typeof target.body?.title === 'string' ? target.body.title : '';
  const publicationState =
    title && target.body?.publicationState === 'processing'
      ? await required(browser.readListingPublicationState)(account, external, title, authorize)
      : 'unknown';
  await authorize();
  return { externalId: external, publicationState, verifiedAt: new Date().toISOString() };
}

async function readListingContent({
  account,
  external,
  payload: p,
  scope,
  browser,
  authorize,
  listings,
}: AccountActionRun) {
  if (typeof p.saleItemId === 'string') {
    const source = parseVintedTransferSource(
      await required(browser.readSoldListingSource)(account, p.saleItemId, authorize, external),
      account,
      p.saleItemId,
    );
    if (!source) throw new Error('Der gelesene Artikel passt nicht zum Verkauf.');
    await authorize();
    return { source };
  }
  const listing = parseVintedListingCurrentContent(
    await required(browser.readListingContent)(account, external, authorize),
    account,
    external,
  );
  await authorize();
  await listings.saveTransferSource(scope, actionUuid(p.entryId), listing);
  await listings.saveCategoryFields(scope, account, listing.schema);
  return { listing };
}

async function readListingCategory({
  account,
  payload: p,
  scope,
  browser,
  authorize,
  options,
  listings,
}: AccountActionRun) {
  const categoryId = Number(p.categoryId);
  const path = await loadMarketplaceListingCategoryPath(
    {
      url: options.url,
      serviceRoleKey: options.serviceRoleKey,
      request: options.fetch ?? fetch,
    },
    categoryId,
    async () => {
      await authorize();
      return true;
    },
  );
  const fields = parseVintedListingCategoryFields(
    await required(browser.readListingCategory)(
      account,
      categoryId,
      path,
      authorize,
      p.categoryLabel as string | undefined,
    ),
    categoryId,
  );
  await authorize();
  await listings.saveCategoryFields(scope, account, fields);
  return { fields };
}

async function savePrice({
  account,
  external,
  payload: p,
  scope,
  browser,
  authorize,
  listings,
}: AccountActionRun) {
  const result = {
    ...(await required(browser.updateListingPrice)(
      external,
      account,
      price(p.expectedPriceCents),
      price(p.priceCents),
      authorize,
    )),
  };
  return updateCache(authorize, result, () =>
    listings.save(
      scope,
      actionUuid(p.entryId),
      external,
      result.fields ?? {
        title: '',
        description: '',
        price: String(Number(p.priceCents) / 100),
      },
      true,
    ),
  );
}

async function deleteListing({
  account,
  external,
  payload: p,
  scope,
  browser,
  authorize,
  listings,
}: AccountActionRun) {
  const result = await required(browser.deleteListing)(account, external, authorize);
  return updateCache(authorize, { ...result }, () =>
    listings.remove(scope, actionUuid(p.entryId), external),
  );
}

async function saveListingFields({
  account,
  external,
  payload: p,
  scope,
  browser,
  authorize,
  listings,
}: AccountActionRun) {
  const fields = editFields(p.fields),
    status = await required(browser.updateListing)(external, account, fields, authorize);
  return updateCache(authorize, { status }, () =>
    listings.save(scope, actionUuid(p.entryId), external, fields, true),
  );
}

async function loadEditCategoryPath(
  options: AccountActionRun['options'],
  authorize: AccountActionRun['authorize'],
  base: VintedListingContent,
  desired: VintedListingContent,
): Promise<readonly number[] | undefined> {
  if (desired.categoryId === null || desired.categoryId === base.categoryId) return undefined;
  let authError: unknown;
  try {
    const path = await loadMarketplaceListingCategoryPath(
      {
        url: options.url,
        serviceRoleKey: options.serviceRoleKey,
        request: options.fetch ?? fetch,
      },
      desired.categoryId,
      async () => {
        try {
          await authorize();
          return true;
        } catch (error) {
          authError = error;
          throw error;
        }
      },
    );
    return path.length > 0 ? path : undefined;
  } catch {
    if (authError !== undefined) throw authError;
    // Fehlt der Pfad im zentralen Katalog, bleibt die Suche über die Kategoriebezeichnung aktiv.
    return undefined;
  }
}

async function saveListingContent({
  account,
  external,
  payload: p,
  scope,
  browser,
  authorize,
  options,
  listings,
}: AccountActionRun) {
  const base = parseVintedListingEditContent(p.base),
    content = parseVintedListingEditContent(p.content);
  const photos = p.photos === undefined ? undefined : parseVintedListingPhotoArrangement(p.photos);
  const categoryPath = await loadEditCategoryPath(options, authorize, base, content);
  const status = await required(browser.updateListingContent)(
    account,
    external,
    base,
    content,
    authorize,
    photos,
    undefined,
    undefined,
    undefined,
    categoryPath,
  );
  return updateCache(authorize, { status }, async () =>
    listings.saveContent(
      scope,
      actionUuid(p.entryId),
      external,
      content,
      croppedVintedListingPhotoIndexes(photos).length > 0
        ? (await required(browser.readListingContent)(account, external, authorize)).photoUrls
        : photos?.desired,
    ),
  );
}

async function saveListingEdit({
  account,
  external,
  payload: p,
  scope,
  browser,
  authorize,
  options,
  listings,
}: AccountActionRun) {
  const intent = p.intent as VintedListingEditIntent;
  if (!intent.base) {
    const fresh = await required(browser.readListingEdit)(external, account),
      fields = editFields(resolveVintedListingBasicEditIntent(intent, fresh));
    const status = await required(browser.updateListing)(external, account, fields, authorize);
    return updateCache(authorize, { status }, () =>
      listings.save(scope, actionUuid(p.entryId), external, fields, true),
    );
  }
  const photos = intent.photos;
  if (
    photos &&
    !isLocalPhotoList(photos.base) &&
    browser.updateListingPhotos &&
    isPhotoOnlyListingEdit(intent, account, external)
  ) {
    const result = await browser.updateListingPhotos(
      account,
      external,
      intent.base.content,
      photos,
      authorize,
    );
    if (result.status !== 'confirmed') return { status: result.status };
    return updateCache(authorize, { status: result.status }, () =>
      listings.saveContent(scope, actionUuid(p.entryId), external, result.content, photos.desired),
    );
  }
  const live = await readEditSource(browser, account, external, authorize, intent);
  const resolved = resolveVintedListingEditIntent(intent, live);
  const local =
    photos && isLocalPhotoList(photos.base)
      ? await prepareLocalListingPhotos(
          options,
          scope,
          actionUuid(p.entryId),
          account,
          external,
          photos,
          authorize,
          live.photoUrls,
        )
      : undefined;
  if (local === null) return { status: 'conflict' };
  const uploaded = local
    ? undefined
    : await loadUploadedListingPhotos(options, scope, resolved.photos, authorize);
  const categoryPath = await loadEditCategoryPath(
    options,
    authorize,
    resolved.base,
    resolved.content,
  );
  let prepared: readonly string[] | undefined;
  let confirmed: readonly string[] | undefined;
  const status = await required(browser.updateListingContent)(
    account,
    external,
    resolved.base,
    resolved.content,
    authorize,
    (local ?? uploaded)?.photos ?? resolved.photos ?? undefined,
    (local ?? uploaded)?.files,
    (urls) => {
      confirmed = urls;
    },
    local?.files.length
      ? async (urls) => {
          if (prepared || !savedPhotosMatch(urls, local.photos))
            throw new Error('Ungültiger Fotobeleg');
          await authorize();
          if (
            (await options.store.rpc('marketplace_account_action_prepare_photos', {
              ...actionBinding(scope),
              p_photo_urls: urls,
            })) !== true
          )
            throw new Error('Fotobeleg konnte nicht gesichert werden');
          prepared = urls;
        }
      : undefined,
    categoryPath,
  );
  if (local) {
    if (status !== 'confirmed') return { status };
    const saved =
      confirmed ??
      (local.files.length
        ? (await readEditSource(browser, account, external, authorize, intent)).photoUrls
        : local.photos.desired);
    if (
      (prepared ? !sameVintedListingPhotoAssets(saved, prepared) : local.files.length > 1) ||
      !savedPhotosMatch(saved, local.photos) ||
      !(await local.confirm(resolved.content, saved))
    )
      return { status: 'unconfirmed' };
    return { status };
  }
  return updateCache(authorize, { status }, async () =>
    listings.saveContent(
      scope,
      actionUuid(p.entryId),
      external,
      resolved.content,
      // Zugeschnittene Fotos erhalten bei Vinted neue Adressen; nur der frische Stand ist richtig.
      croppedVintedListingPhotoIndexes(resolved.photos ?? undefined).length > 0
        ? (await required(browser.readListingContent)(account, external, authorize)).photoUrls
        : resolved.photos?.desired,
    ),
  );
}

export const listingAccountActions: AccountActionHandlers = {
  listing_edit_read: readListingFields,
  listing_state_read: readListingState,
  listing_content_read: readListingContent,
  listing_category_read: readListingCategory,
  price_save: savePrice,
  listing_delete: deleteListing,
  listing_edit_save: saveListingFields,
  listing_content_save: saveListingContent,
  listing_edit_intent: saveListingEdit,
};
