import type { BrowserActionDefinitions, RunBrowserAction } from './browser-action-contracts.ts';
import { commandRecord, identifier, required, text } from './browser-action-input.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import type { VintedAccountImport } from './vinted-account-import-contracts.ts';
import { parseVintedAccountImportSnapshot } from './vinted-account-import-snapshot.ts';
import { isMessagingId } from './vinted-inbox-events.ts';
import { parseVintedListingEditContent } from './vinted-listing-contracts.ts';
import {
  parseVintedPublicationAge,
  parseVintedPublicationState,
  type VintedPublicationVersion,
} from './vinted-publication-age.ts';
import { vintedPublicationCacheLimit } from './vinted-publication-import-limits.ts';
import { parseVintedShippingCarrier } from './vinted-shipping-label-contracts.ts';

function cachedConversation(inputVersion: unknown) {
  const version = commandRecord(inputVersion);
  if (
    Object.keys(version).some(
      (key) =>
        ![
          'externalId',
          'sourceUpdatedAt',
          'detailCheckedAt',
          'messagingId',
          'buyerConversationId',
          'partnerId',
          'detailAttemptedAt',
          'text',
          'occurredAt',
          'itemId',
          'itemTitle',
          'itemImageUrl',
          'itemPrice',
          'itemCurrency',
          'transactionStatus',
          'saleTrackingVersion',
          'saleTransactionId',
          'saleSellerId',
          'shippingCarrier',
        ].includes(key),
    )
  )
    throw new Error('Ungültiger Gesprächscache');
  if (
    version.saleTrackingVersion !== undefined &&
    version.saleTrackingVersion !== 1 &&
    version.saleTrackingVersion !== 2 &&
    version.saleTrackingVersion !== 3
  )
    throw new Error('Ungültiger Verkaufsprüfstand');
  const shippingCarrier = parseVintedShippingCarrier(version.shippingCarrier);
  if (version.shippingCarrier !== undefined && !shippingCarrier)
    throw new Error('Ungültiger gespeicherter Versanddienst');
  const detailAttemptedAt = version.detailAttemptedAt;
  if (version.messagingId !== undefined && !isMessagingId(version.messagingId))
    throw new Error('Ungültige Gesprächszuordnung');
  if (version.buyerConversationId !== undefined) {
    if (version.buyerConversationId !== version.externalId)
      throw new Error('Ungültige Käuferzuordnung');
    identifier(version.itemId);
  }
  if (
    detailAttemptedAt !== undefined &&
    detailAttemptedAt !== null &&
    (typeof detailAttemptedAt !== 'string' ||
      detailAttemptedAt.length > 64 ||
      !Number.isFinite(Date.parse(detailAttemptedAt)))
  )
    throw new Error('Ungültiger Gesprächscache');
  return {
    ...(shippingCarrier ? { shippingCarrier } : {}),
    ...(detailAttemptedAt === undefined ? {} : { detailAttemptedAt }),
    ...(isMessagingId(version.messagingId) ? { messagingId: version.messagingId } : {}),
    ...(version.buyerConversationId !== undefined
      ? {
          buyerConversationId: identifier(version.buyerConversationId),
          partnerId: identifier(version.partnerId),
        }
      : {}),
    ...(version.saleTrackingVersion === 1 ||
    version.saleTrackingVersion === 2 ||
    version.saleTrackingVersion === 3
      ? { saleTrackingVersion: version.saleTrackingVersion as 1 | 2 | 3 }
      : {}),
    ...(version.saleTransactionId !== undefined
      ? { saleTransactionId: identifier(version.saleTransactionId) }
      : {}),
    ...(version.saleSellerId !== undefined
      ? { saleSellerId: identifier(version.saleSellerId) }
      : {}),
    externalId: identifier(version.externalId),
    sourceUpdatedAt: text(version.sourceUpdatedAt, 64),
    detailCheckedAt: version.detailCheckedAt === null ? null : text(version.detailCheckedAt, 64),
    text: version.text === null ? null : text(version.text),
    occurredAt: version.occurredAt === null ? null : text(version.occurredAt, 64),
    ...Object.fromEntries(
      ['itemId', 'itemTitle', 'itemImageUrl', 'itemPrice', 'itemCurrency', 'transactionStatus']
        .filter((key) => version[key] !== undefined)
        .map((key) => {
          const value = version[key];
          if (
            value !== null &&
            (key === 'itemPrice'
              ? typeof value !== 'number' || !Number.isFinite(value) || value < 0
              : typeof value !== 'string' || value.length > 2048)
          )
            throw new Error('Ungültiger Artikelcache');
          return [key, value];
        }),
    ),
  };
}

function cachedPublication(raw: unknown): VintedPublicationVersion {
  const version = commandRecord(raw);
  if (
    Object.keys(version).some(
      (key) =>
        ![
          'externalId',
          'publicationState',
          'createdAt',
          'occurredAt',
          'publicationAge',
          'checkedAt',
          'description',
          'descriptionReadAt',
          'descriptionAttemptedAt',
          'descriptionSourceUpdatedAt',
          'listingContent',
          'listingDetailsReadAt',
          'listingDetailsSourceUpdatedAt',
          'listingDetailsAttemptedAt',
        ].includes(key),
    )
  )
    throw new Error('Ungültiger Inseratcache');
  const timestamp = (value: unknown) => {
    if (value === null) return null;
    const result = text(value, 64);
    if (!Number.isFinite(Date.parse(result))) throw new Error('Ungültiger Inseratcache');
    return result;
  };
  const publicationAge = parseVintedPublicationAge(version.publicationAge);
  if (version.publicationAge !== null && !publicationAge)
    throw new Error('Ungültiger Inseratcache');
  const publicationState = parseVintedPublicationState(version.publicationState);
  if (version.publicationState !== undefined && publicationState !== version.publicationState)
    throw new Error('Ungültiger Inseratcache');
  const description =
    version.description === undefined ? undefined : text(version.description, 2000);
  if (
    description !== undefined &&
    Array.from(description).some((character) => {
      const code = character.charCodeAt(0);
      return code === 127 || (code < 32 && ![9, 10, 13].includes(code));
    })
  )
    throw new Error('Ungültiger Inseratcache');
  return {
    externalId: identifier(version.externalId),
    ...(version.publicationState !== undefined ? { publicationState } : {}),
    ...(version.createdAt !== undefined ? { createdAt: timestamp(version.createdAt) } : {}),
    occurredAt: timestamp(version.occurredAt),
    publicationAge,
    checkedAt: timestamp(version.checkedAt),
    ...(description !== undefined ? { description } : {}),
    ...(version.descriptionAttemptedAt !== undefined
      ? { descriptionAttemptedAt: timestamp(version.descriptionAttemptedAt) }
      : {}),
    ...(version.descriptionReadAt !== undefined
      ? { descriptionReadAt: timestamp(version.descriptionReadAt) }
      : {}),
    ...(version.descriptionSourceUpdatedAt !== undefined
      ? { descriptionSourceUpdatedAt: timestamp(version.descriptionSourceUpdatedAt) }
      : {}),
    ...(version.listingContent !== undefined
      ? { listingContent: parseVintedListingEditContent(version.listingContent) }
      : {}),
    ...(version.listingDetailsReadAt !== undefined
      ? { listingDetailsReadAt: timestamp(version.listingDetailsReadAt) }
      : {}),
    ...(version.listingDetailsSourceUpdatedAt !== undefined
      ? { listingDetailsSourceUpdatedAt: timestamp(version.listingDetailsSourceUpdatedAt) }
      : {}),
    ...(version.listingDetailsAttemptedAt !== undefined
      ? { listingDetailsAttemptedAt: timestamp(version.listingDetailsAttemptedAt) }
      : {}),
  };
}

/** Kontoabgleich mit bereits bekannten Gesprächen und Inseraten. */
export const accountImportBrowserAction = {
  importAccount: {
    argumentCounts: [2, 3, 4],
    async execute(browser, argumentsList, { authorize, onStage, onSessionRefresh }) {
      const previous = argumentsList[0];
      if (!Array.isArray(previous) || previous.length > 500)
        throw new Error('Ungültiger Gesprächscache');
      const versions = previous.map(cachedConversation);
      const target = argumentsList[1] === null ? undefined : commandRecord(argumentsList[1]);
      if (target && Object.keys(target).some((key) => !['accountId', 'externalId'].includes(key)))
        throw new Error('Ungültiger Gesprächsauftrag');
      const publications = argumentsList[2] ?? [];
      if (!Array.isArray(publications) || publications.length > vintedPublicationCacheLimit)
        throw new Error('Ungültiger Inseratcache');
      const publicationVersions = publications.map(cachedPublication);
      let importOptions: { cachedSellingTreeAccountId?: string } | undefined;
      if (argumentsList[3] !== undefined && argumentsList[3] !== null) {
        const rawOptions = commandRecord(argumentsList[3]);
        if (Object.keys(rawOptions).some((key) => key !== 'cachedSellingTreeAccountId'))
          throw new Error('Ungültiger Kontoabruf');
        if (rawOptions.cachedSellingTreeAccountId !== undefined) {
          importOptions = {
            cachedSellingTreeAccountId: identifier(rawOptions.cachedSellingTreeAccountId),
          };
        }
      }
      return required(browser.importAccount)(
        authorize,
        onStage,
        versions,
        target
          ? { externalId: identifier(target.externalId), accountId: identifier(target.accountId) }
          : undefined,
        publicationVersions,
        importOptions,
        onSessionRefresh,
      );
    },
    checkResult: parseVintedAccountImportSnapshot,
  },
} satisfies BrowserActionDefinitions;

export const accountImportBrowserRequest = (run: RunBrowserAction) =>
  ({
    importAccount: async (
      authorize,
      onStage,
      previous = [],
      requested,
      publications = [],
      options,
      onSessionRefresh,
    ) =>
      (await run(
        'importAccount',
        options?.cachedSellingTreeAccountId
          ? [
              previous,
              requested ?? null,
              publications,
              { cachedSellingTreeAccountId: options.cachedSellingTreeAccountId },
            ]
          : [previous, requested ?? null, publications],
        authorize,
        { accountImport: { onStage, onSessionRefresh } },
      )) as VintedAccountImport,
  }) satisfies Partial<BrowserInfo>;
