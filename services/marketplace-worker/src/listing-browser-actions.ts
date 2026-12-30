import { parseVintedTransferSource } from '../../../supabase/functions/_shared/kleinanzeigen-listing-validation.mts';
import type { BrowserActionDefinitions, RunBrowserAction } from './browser-action-contracts.ts';
import {
  commandRecord,
  identifier,
  photoReceipt,
  required,
  savedStatus,
  text,
} from './browser-action-input.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import { parseVintedListingDeleteResult } from './vinted-browser-listing-delete.ts';
import {
  parseVintedListingPhotoArrangement,
  withVintedListingPhotoReplacements,
} from './vinted-browser-listing-photo-order.ts';
import type { VintedListingPriceUnconfirmedReason } from './vinted-browser-listing-price.ts';
import { parseVintedListingCatalogRead } from './vinted-listing-catalog.ts';
import {
  isVintedListingResult,
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  parseVintedListingEditContent,
  parseVintedListingSnapshot,
} from './vinted-listing-contracts.ts';
import {
  createVintedListingEditPhotoSender,
  createVintedListingPhotoSender,
  receiveVintedListingEditPhotos,
  receiveVintedListingPhoto,
} from './vinted-listing-photo-transfer.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';
import { parseVintedWriteRequestShapes } from './vinted-write-request-shape.ts';

function parseEditCategoryPath(input: unknown, targetCategoryId: number | null): readonly number[] {
  if (
    !Array.isArray(input) ||
    input.length === 0 ||
    input.length > 30 ||
    input.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) ||
    new Set(input).size !== input.length ||
    (targetCategoryId !== null && input.includes(targetCategoryId))
  )
    throw new Error('Kategoriepfad ungültig');
  return [...(input as number[])];
}

function fields(input: unknown) {
  const result = commandRecord(input);
  if (Object.keys(result).some((key) => !['title', 'description', 'price'].includes(key)))
    throw new Error('Ungültige Inseratfelder');
  return {
    title: text(result.title, 120),
    description: text(result.description, 10000),
    price: text(result.price, 32),
  };
}

/** Inserate lesen, bearbeiten, löschen und veröffentlichen. */
export const listingBrowserActions = {
  readListingEdit: {
    argumentCounts: [2],
    async execute(browser, argumentsList) {
      return required(browser.readListingEdit)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
      );
    },
    checkResult: fields,
  },
  readListingPresence: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.readListingPresence)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        authorize,
      );
    },
    checkResult(input) {
      if (!['present', 'absent', 'unknown'].includes(String(input)))
        throw new Error('Ungültige Inseratprüfung');
      return input;
    },
  },
  readListingPublicationState: {
    argumentCounts: [3],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.readListingPublicationState)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        text(argumentsList[2], 20000),
        authorize,
      );
    },
    checkResult(input) {
      if (!['active', 'processing', 'unknown'].includes(String(input)))
        throw new Error('Ungültige Inseratprüfung');
      return input;
    },
  },
  readListingCategory: {
    argumentCounts: [3, 4],
    async execute(browser, argumentsList, { authorize }) {
      const categoryId = argumentsList[1],
        parents = argumentsList[2];
      if (
        typeof categoryId !== 'number' ||
        !Number.isSafeInteger(categoryId) ||
        categoryId <= 0 ||
        !Array.isArray(parents) ||
        parents.length > 30 ||
        parents.some(
          (id) =>
            typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || id === categoryId,
        ) ||
        new Set(parents).size !== parents.length
      )
        throw new Error('Vinted-Kategoriebindung ungültig');
      return parseVintedListingCategoryFields(
        await required(browser.readListingCategory)(
          identifier(argumentsList[0]),
          categoryId,
          parents,
          authorize,
          argumentsList.length === 4 ? text(argumentsList[3], 2000) : undefined,
        ),
        categoryId,
      );
    },
    checkResult(input) {
      const value = commandRecord(input);
      if (typeof value['categoryId'] !== 'number') throw new Error('Ungültige Vinted-Kategorie');
      return parseVintedListingCategoryFields(input, value['categoryId']);
    },
  },
  readListingCatalog: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      const request = commandRecord(argumentsList[1]);
      const categoryIds = request.categoryIds;
      if (
        Object.keys(request).some(
          (key) => !['categoryIds', 'includeTree', 'budgetMs'].includes(key),
        ) ||
        typeof request.includeTree !== 'boolean' ||
        (request.budgetMs !== undefined &&
          (typeof request.budgetMs !== 'number' ||
            !Number.isSafeInteger(request.budgetMs) ||
            request.budgetMs < 1000 ||
            request.budgetMs > 600_000)) ||
        !Array.isArray(categoryIds) ||
        categoryIds.length > 200 ||
        new Set(categoryIds).size !== categoryIds.length ||
        categoryIds.some(
          (id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || id > 2147483647,
        )
      )
        throw new Error('Ungültiger Katalogauftrag');
      return required(browser.readListingCatalog)(
        identifier(argumentsList[0]),
        {
          categoryIds: categoryIds as number[],
          includeTree: request.includeTree,
          ...(request.budgetMs === undefined ? {} : { budgetMs: request.budgetMs as number }),
        },
        authorize,
      );
    },
    checkResult: parseVintedListingCatalogRead,
  },
  readListingContent: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      const accountId = identifier(argumentsList[0]),
        externalId = identifier(argumentsList[1]);
      const listing = await required(browser.readListingContent)(accountId, externalId, authorize);
      try {
        return parseVintedListingCurrentContent(listing, accountId, externalId);
      } catch {
        throw new VintedListingReadError('result');
      }
    },
    checkResult(input) {
      const value = commandRecord(input);
      return parseVintedListingCurrentContent(
        input,
        identifier(value['externalAccountId']),
        identifier(value['externalId']),
      );
    },
  },
  readListingPhotoUrls: {
    argumentCounts: [3],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.readListingPhotoUrls)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        authorize,
        parseVintedListingEditContent(argumentsList[2]),
      );
    },
    checkResult(input) {
      return input === null ? null : photoReceipt(input);
    },
  },
  readSoldListingSource: {
    argumentCounts: [2, 3],
    async execute(browser, argumentsList, { authorize }) {
      const accountId = identifier(argumentsList[0]),
        externalId = identifier(argumentsList[1]);
      const source = parseVintedTransferSource(
        await required(browser.readSoldListingSource)(
          accountId,
          externalId,
          authorize,
          argumentsList.length === 3 ? identifier(argumentsList[2]) : undefined,
        ),
        accountId,
        externalId,
      );
      if (!source) throw new VintedListingReadError('result');
      return source;
    },
    checkResult(input) {
      const value = commandRecord(input);
      const source = parseVintedTransferSource(
        input,
        identifier(value['externalAccountId']),
        identifier(value['externalId']),
      );
      if (!source) throw new VintedListingReadError('result');
      return source;
    },
  },
  submitListing: {
    argumentCounts: [4],
    async execute(browser, argumentsList, { authorize, listing }) {
      if (!listing) throw new Error('Inseratübergabe fehlt');
      const snapshotInput = commandRecord(argumentsList[2]);
      const images = snapshotInput['images'];
      if (!Array.isArray(images) || !images[0]) throw new Error('Originalfotos fehlen');
      const path = commandRecord(images[0])['storagePath'];
      if (typeof path !== 'string' || typeof snapshotInput['connectionId'] !== 'string')
        throw new Error('Inseratbindung ungültig');
      const snapshot = parseVintedListingSnapshot(
        snapshotInput,
        path.split('/')[0]!,
        snapshotInput['connectionId'],
      );
      const kind = argumentsList[1],
        parents = argumentsList[3];
      if (
        !['publish', 'vinted_draft'].includes(String(kind)) ||
        typeof kind !== 'string' ||
        !Array.isArray(parents) ||
        parents.length > 30 ||
        parents.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
        new Set(parents).size !== parents.length
      )
        throw new Error('Inseratauftrag ungültig');
      return required(browser.submitListing)(
        identifier(argumentsList[0]),
        kind as 'publish' | 'vinted_draft',
        snapshot,
        listing.beginWrite,
        authorize,
        (id) => {
          const original = snapshot.images.find((image) => image.id === id);
          if (!original) return Promise.reject(new Error('Originalfoto nicht aufgenommen'));
          return receiveVintedListingPhoto(original, listing.readPhotoChunk, snapshot.photoOptions);
        },
        parents as number[],
        {
          recordSourceDeletion: async (receipt) => {
            const answer = commandRecord(await listing.recordSourceDeletion(receipt));
            if (Object.keys(answer).length !== 1 || typeof answer.isPublishDue !== 'boolean')
              throw new Error('Löschbeleg nicht bestätigt');
            return answer.isPublishDue;
          },
          onSaveDiagnostic: listing.onSaveDiagnostic,
        },
      );
    },
    checkResult(input) {
      const value = commandRecord(input);
      const action = value['action'] === 'vinted_draft' ? 'vinted_draft' : 'publish';
      const account =
        typeof value['externalAccountId'] === 'string' ? value['externalAccountId'] : '1';
      if (!isVintedListingResult(input, action, account))
        throw new Error('Ungültiges Inseratergebnis');
      return input;
    },
  },
  updateListing: {
    argumentCounts: [3],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.updateListing)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        fields(argumentsList[2]),
        authorize,
      );
    },
    checkResult: savedStatus,
  },
  updateListingPrice: {
    argumentCounts: [4],
    async execute(browser, argumentsList, { authorize }) {
      const expected = argumentsList[2],
        price = argumentsList[3];
      if (
        typeof expected !== 'number' ||
        typeof price !== 'number' ||
        ![expected, price].every(
          (value) => Number.isSafeInteger(value) && value > 0 && value <= 99_999_999,
        )
      )
        throw new Error('Ungültiger Verkaufspreis');
      return required(browser.updateListingPrice)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        expected,
        price,
        authorize,
      );
    },
    checkResult(input) {
      const result = commandRecord(input);
      if (
        Object.keys(result).some(
          (key) => !['status', 'fields', 'priceCents', 'reason', 'requestShapes'].includes(key),
        ) ||
        !['confirmed', 'unconfirmed', 'conflict'].includes(String(result.status))
      )
        throw new Error('Ungültiges Speicherergebnis');
      if (result.status !== 'unconfirmed' && Object.hasOwn(result, 'reason'))
        throw new Error('Ungültiger Bestätigungsgrund');
      const shapes = Object.hasOwn(result, 'requestShapes')
        ? { requestShapes: parseVintedWriteRequestShapes(result.requestShapes) }
        : {};
      if (result.status === 'conflict' && Object.hasOwn(result, 'requestShapes'))
        throw new Error('Ungültige Messung');
      if (result.status === 'confirmed') {
        if (Object.hasOwn(result, 'priceCents')) throw new Error('Ungültiger Verkaufspreis');
        return { status: 'confirmed', fields: fields(result.fields), ...shapes };
      }
      if (Object.hasOwn(result, 'fields')) throw new Error('Unbestätigte Inseratfelder');
      if (result.status === 'conflict') {
        const price = result.priceCents;
        if (
          typeof price !== 'number' ||
          !Number.isSafeInteger(price) ||
          price <= 0 ||
          price > 99_999_999
        )
          throw new Error('Ungültiger Verkaufspreis');
        return { status: 'conflict', priceCents: price };
      }
      if (Object.hasOwn(result, 'priceCents')) throw new Error('Unbestätigter Verkaufspreis');
      if (result.reason === undefined) return { status: result.status, ...shapes };
      if (
        !['save_click', 'save_rejected', 'item_unreadable', 'price_pending'].includes(
          String(result.reason),
        )
      )
        throw new Error('Ungültiger Bestätigungsgrund');
      return {
        status: result.status,
        reason: result.reason as VintedListingPriceUnconfirmedReason,
        ...shapes,
      };
    },
  },
  updateListingContent: {
    argumentCounts: [4, 5, 6, 7],
    async execute(browser, argumentsList, { authorize, listing }) {
      const update = required(browser.updateListingContent);
      const account = identifier(argumentsList[0]);
      const external = identifier(argumentsList[1]);
      const base = parseVintedListingEditContent(argumentsList[2]);
      const desired = parseVintedListingEditContent(argumentsList[3]);
      const hasCategoryPath = argumentsList.length === 7;
      const categoryPath = hasCategoryPath
        ? parseEditCategoryPath(argumentsList[6], desired.categoryId)
        : undefined;
      const photos =
        argumentsList.length >= 5 && !(hasCategoryPath && argumentsList[4] === null)
          ? parseVintedListingPhotoArrangement(argumentsList[4])
          : undefined;
      const hasOriginals =
        argumentsList.length >= 6 && !(hasCategoryPath && argumentsList[5] === null);
      if (!hasOriginals)
        return update(
          account,
          external,
          base,
          desired,
          authorize,
          photos,
          undefined,
          undefined,
          undefined,
          categoryPath,
        );
      if (!listing || !photos) throw new Error('Fotoübergabe fehlt');
      const files = await receiveVintedListingEditPhotos(
        argumentsList[5],
        photos,
        listing.readPhotoChunk,
      );
      return update(
        account,
        external,
        base,
        desired,
        authorize,
        withVintedListingPhotoReplacements(photos, files),
        files,
        listing.onSavedPhotos,
        listing.onPreparedPhotos,
        categoryPath,
      );
    },
    checkResult: savedStatus,
  },
  updateListingPhotos: {
    argumentCounts: [4],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.updateListingPhotos)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        parseVintedListingEditContent(argumentsList[2]),
        parseVintedListingPhotoArrangement(argumentsList[3]),
        authorize,
      );
    },
    checkResult(input) {
      const result = commandRecord(input);
      if (result.status === 'confirmed' && Object.keys(result).length === 2)
        return { status: result.status, content: parseVintedListingEditContent(result.content) };
      if (
        Object.keys(result).length === 1 &&
        (result.status === 'unconfirmed' || result.status === 'conflict')
      )
        return { status: result.status };
      throw new Error('Ungültiges Ergebnis der Fotoänderung');
    },
  },
  deleteListing: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      return parseVintedListingDeleteResult(
        await required(browser.deleteListing)(
          identifier(argumentsList[0]),
          identifier(argumentsList[1]),
          authorize,
        ),
      );
    },
    checkResult: parseVintedListingDeleteResult,
  },
} satisfies BrowserActionDefinitions;

export const listingBrowserRequests = (run: RunBrowserAction) =>
  ({
    readListingEdit: async (itemId, accountId) =>
      (await run('readListingEdit', [itemId, accountId])) as Awaited<
        ReturnType<NonNullable<BrowserInfo['readListingEdit']>>
      >,
    readListingPresence: async (account, external, authorize) =>
      (await run('readListingPresence', [account, external], authorize)) as
        'present' | 'absent' | 'unknown',
    readListingPublicationState: async (account, external, title, authorize) =>
      (await run('readListingPublicationState', [account, external, title], authorize)) as
        'active' | 'processing' | 'unknown',
    readListingCategory: async (accountId, categoryId, parents, authorize, categoryLabel) =>
      parseVintedListingCategoryFields(
        await run(
          'readListingCategory',
          [accountId, categoryId, parents, ...(categoryLabel ? [categoryLabel] : [])],
          authorize,
        ),
        categoryId,
      ),
    readListingCatalog: async (account, request, authorize) =>
      (await run('readListingCatalog', [account, request], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['readListingCatalog']>>
      >,
    readListingContent: async (accountId, externalId, authorize) => {
      const listing = await run('readListingContent', [accountId, externalId], authorize);
      try {
        return parseVintedListingCurrentContent(listing, accountId, externalId);
      } catch {
        throw new VintedListingReadError('result');
      }
    },
    readListingPhotoUrls: async (accountId, externalId, authorize, expected) =>
      (await run('readListingPhotoUrls', [accountId, externalId, expected], authorize)) as
        readonly string[] | null,
    readSoldListingSource: async (accountId, externalId, authorize, transactionId) => {
      const source = parseVintedTransferSource(
        await run(
          'readSoldListingSource',
          [accountId, externalId, ...(transactionId ? [transactionId] : [])],
          authorize,
        ),
        accountId,
        externalId,
      );
      if (!source) throw new VintedListingReadError('result');
      return source;
    },
    submitListing: async (
      account,
      action,
      snapshot,
      beginWrite,
      authorize,
      loadPhoto,
      categoryPath,
      reports,
    ) => {
      const sender = createVintedListingPhotoSender(
        snapshot.images,
        loadPhoto,
        snapshot.photoOptions,
      );
      try {
        const result = await run(
          'submitListing',
          [account, action, snapshot, categoryPath],
          authorize,
          { listing: { ...reports, beginWrite, photoChunk: sender.chunk } },
        );
        if (!isVintedListingResult(result, action, account))
          throw new Error('Inseratergebnis nicht gebunden');
        return result;
      } finally {
        sender.close();
      }
    },
    updateListing: async (itemId, accountId, fields, authorize) =>
      (await run('updateListing', [itemId, accountId, fields], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['updateListing']>>
      >,
    updateListingPrice: async (itemId, accountId, expected, price, authorize) =>
      (await run('updateListingPrice', [itemId, accountId, expected, price], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['updateListingPrice']>>
      >,
    updateListingContent: async (
      accountId,
      externalId,
      base,
      desired,
      authorize,
      photos,
      replacements = [],
      onSavedPhotos,
      onPreparedPhotos,
      categoryPath,
    ) => {
      const bound = withVintedListingPhotoReplacements(photos, replacements);
      const validatedCategoryPath =
        categoryPath && categoryPath.length > 0
          ? parseEditCategoryPath(categoryPath, desired.categoryId)
          : undefined;
      const args: unknown[] = [accountId, externalId, base, desired];
      const arrangement = bound ? (({ replacementIndexes: _, ...rest }) => rest)(bound) : undefined;
      const sender = replacements.length
        ? createVintedListingEditPhotoSender(replacements)
        : undefined;
      try {
        if (validatedCategoryPath) {
          args.push(arrangement ?? null, sender ? sender.originals : null, validatedCategoryPath);
        } else {
          if (arrangement) args.push(arrangement);
          if (sender) args.push(sender.originals);
        }
        const result = await run(
          'updateListingContent',
          args,
          authorize,
          sender
            ? { listing: { photoChunk: sender.chunk, onSavedPhotos, onPreparedPhotos } }
            : undefined,
        );
        if (sender && result === 'confirmed' && !sender.complete())
          throw new Error('Fotoübergabe unvollständig');
        return result as Awaited<ReturnType<NonNullable<BrowserInfo['updateListingContent']>>>;
      } finally {
        sender?.close();
      }
    },
    updateListingPhotos: async (accountId, externalId, base, photos, authorize) =>
      (await run(
        'updateListingPhotos',
        [accountId, externalId, base, photos],
        authorize,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['updateListingPhotos']>>>,
    deleteListing: async (accountId, externalId, authorize) =>
      parseVintedListingDeleteResult(
        await run('deleteListing', [accountId, externalId], authorize),
      ),
  }) satisfies Partial<BrowserInfo>;
