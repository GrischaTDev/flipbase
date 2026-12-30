import type { BrowserContext, Page } from 'playwright';
import type { BrowserConnection, BrowserInfo } from './cloud-browser-contracts.ts';
import { readVintedListingCatalog } from './vinted-browser-listing-catalog.ts';
import { readVintedListingNewCategory } from './vinted-browser-listing-category.ts';
import { readVintedListingCurrentContent } from './vinted-browser-listing-content.ts';
import { deleteVintedListing, readVintedListingPresence } from './vinted-browser-listing-delete.ts';
import { readVintedListingEdit, updateVintedListing } from './vinted-browser-listing-edit.ts';
import {
  mapVintedListingPhotoIds,
  matchesVintedListingContent,
  readVintedListingItemWithExtras,
} from './vinted-browser-listing-item.ts';
import { updateVintedListingPrice } from './vinted-browser-listing-price.ts';
import { readVintedListingPublicationState } from './vinted-browser-listing-state.ts';
import { submitVintedListing } from './vinted-browser-listing-submit.ts';
import {
  updateVintedListingContent,
  updateVintedListingPhotos,
} from './vinted-browser-listing-update.ts';
import { readVintedAccountIdentity } from './vinted-browser-reader.ts';
import { vintedListingPhotoAssetKey } from './vinted-listing-contracts.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';
import { readVintedSoldListingSource } from './vinted-sold-listing-source.ts';

type VintedListingBrowserActions = Pick<
  BrowserInfo,
  | 'readListingCategory'
  | 'readListingPhotoUrls'
  | 'readListingContent'
  | 'readSoldListingSource'
  | 'readListingPresence'
  | 'readListingPublicationState'
  | 'readListingCatalog'
  | 'readListingEdit'
  | 'submitListing'
  | 'updateListing'
  | 'updateListingContent'
  | 'updateListingPhotos'
  | 'updateListingPrice'
  | 'deleteListing'
>;

/** Inserataktionen eines Vinted-Browsers: lesen, veröffentlichen, bearbeiten und löschen. */
export function vintedListingBrowserActions(
  connection: BrowserConnection,
  currentPage: () => Page,
  afterSessionRenewal: <Arguments extends unknown[], Result>(
    action: (...argumentsList: Arguments) => Result | Promise<Result>,
  ) => (...argumentsList: Arguments) => Promise<Result>,
): VintedListingBrowserActions {
  const onlyContext = (missing: () => Error): BrowserContext => {
    const contexts = connection.contexts?.();
    if (!contexts || contexts.length !== 1) throw missing();
    return contexts[0]!;
  };
  /** Neuer eigener Tab zum Schreiben; die Seite des Nutzers bleibt unberührt. */
  const openWritePage = (): Promise<Page> =>
    onlyContext(() => new Error('Exklusiver Inseratbrowser fehlt')).newPage();
  /** Neuer eigener Tab zum Lesen; jeder Fehler nennt nur den festen Schritt. */
  const openReadPage = async (authorize: () => Promise<void>): Promise<Page> => {
    try {
      await authorize();
    } catch {
      throw new VintedListingReadError('authorize');
    }
    const context = onlyContext(() => new VintedListingReadError('reserve'));
    try {
      return await context.newPage();
    } catch {
      throw new VintedListingReadError('reserve');
    }
  };
  return {
    readListingCategory: afterSessionRenewal(
      async (accountId, categoryId, categoryPath, authorize, categoryLabel) =>
        readVintedListingNewCategory(
          await openReadPage(authorize),
          accountId,
          categoryId,
          categoryPath,
          authorize,
          categoryLabel,
        ),
    ),
    readListingPhotoUrls: afterSessionRenewal(
      async (accountId, externalId, authorize, expected) => {
        await authorize();
        const page = currentPage();
        if ((await readVintedAccountIdentity(page))?.id !== accountId)
          throw new VintedListingReadError('identity');
        const record = await readVintedListingItemWithExtras(page, externalId);
        if (!record || !matchesVintedListingContent(record, expected, accountId)) return null;
        const photos = record.item.photos;
        if (!photos.length || photos.length > 20) return null;
        const urls = photos.map(({ urls }) => {
          const variants = urls.filter(vintedListingPhotoAssetKey);
          return variants.find((url) => url.includes('/f800/')) ?? variants[0] ?? '';
        });
        await authorize();
        return mapVintedListingPhotoIds(urls, photos) ? urls : null;
      },
    ),
    readListingContent: afterSessionRenewal(async (accountId, externalId, authorize) =>
      readVintedListingCurrentContent(
        await openReadPage(authorize),
        accountId,
        externalId,
        authorize,
      ),
    ),
    readSoldListingSource: afterSessionRenewal(
      async (accountId, externalId, authorize, transactionId) => {
        await authorize();
        const context = onlyContext(() => new VintedListingReadError('reserve'));
        return readVintedSoldListingSource(
          await context.newPage(),
          accountId,
          externalId,
          authorize,
          transactionId,
        );
      },
    ),
    readListingPresence: afterSessionRenewal((accountId, externalId, authorize) =>
      readVintedListingPresence(currentPage(), accountId, externalId, authorize),
    ),
    readListingPublicationState: afterSessionRenewal((accountId, externalId, title, authorize) =>
      readVintedListingPublicationState(currentPage(), accountId, externalId, title, authorize),
    ),
    readListingCatalog: afterSessionRenewal(async (accountId, request, authorize) => {
      await authorize();
      const context = connection.contexts?.()[0];
      if (!context) throw new Error('Browserkontext für den Katalog fehlt');
      return readVintedListingCatalog(await context.newPage(), accountId, request, authorize);
    }),
    readListingEdit: afterSessionRenewal((itemId, accountId) =>
      readVintedListingEdit(currentPage(), itemId, accountId),
    ),
    submitListing: afterSessionRenewal(
      async (
        accountId,
        action,
        snapshot,
        beginWrite,
        authorize,
        loadPhoto,
        categoryPath,
        reports,
      ) => {
        if (action !== 'publish') return { outcome: 'failed', errorCode: 'unsupported' };
        await authorize();
        return submitVintedListing(
          await openWritePage(),
          accountId,
          action,
          snapshot,
          beginWrite,
          authorize,
          loadPhoto,
          categoryPath,
          reports,
        );
      },
    ),
    updateListing: afterSessionRenewal((itemId, accountId, fields, authorize) =>
      updateVintedListing(currentPage(), itemId, accountId, fields, authorize),
    ),
    updateListingContent: afterSessionRenewal(
      async (
        accountId,
        externalId,
        base,
        desired,
        authorize,
        photos,
        replacements,
        onSavedPhotos,
        onPreparedPhotos,
        categoryPath,
      ) => {
        await authorize();
        return updateVintedListingContent(
          await openWritePage(),
          accountId,
          externalId,
          base,
          desired,
          authorize,
          undefined,
          photos,
          undefined,
          undefined,
          replacements,
          onSavedPhotos,
          onPreparedPhotos,
          categoryPath,
        );
      },
    ),
    updateListingPhotos: afterSessionRenewal(
      async (accountId, externalId, base, photos, authorize) => {
        await authorize();
        return updateVintedListingPhotos(
          await openWritePage(),
          accountId,
          externalId,
          base,
          photos,
          authorize,
        );
      },
    ),
    updateListingPrice: afterSessionRenewal(
      async (itemId, accountId, expectedPriceCents, priceCents, authorize) => {
        await authorize();
        return updateVintedListingPrice(
          await openWritePage(),
          itemId,
          accountId,
          expectedPriceCents,
          priceCents,
          authorize,
        );
      },
    ),
    deleteListing: afterSessionRenewal(async (accountId, externalId, authorize) => {
      await authorize();
      const context = onlyContext(() => new Error('Exklusiver Inseratbrowser fehlt'));
      return deleteVintedListing(() => context.newPage(), externalId, accountId, authorize);
    }),
  };
}
