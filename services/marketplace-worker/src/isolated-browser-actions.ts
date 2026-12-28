import { isMessagingId } from './vinted-inbox-events.ts';
import { randomUUID } from 'node:crypto';
import { parseVintedTransferSource } from '../../../supabase/functions/_shared/kleinanzeigen-listing-validation.mts';
import { isVintedWalletBalance } from './vinted-wallet-balance.ts';
import { parseVintedAccountRestrictionProbe } from './vinted-account-restriction-probe.ts';
import { reportVintedSessionRefresh, type VintedSessionRefresh } from './vinted-session-renewal.ts';
import { parseVintedSellingTree } from '../../../supabase/functions/_shared/vinted-selling-tree.mjs';
import { parseVintedListingDeleteResult } from './vinted-browser-listing-delete.ts';
import {
  parseVintedListingSaveDiagnostic,
  type VintedListingSaveDiagnostic,
} from './vinted-browser-listing-save.ts';
import type { VintedListingPriceUnconfirmedReason } from './vinted-browser-listing-price.ts';
import { parseVintedWriteRequestShapes } from './vinted-write-request-shape.ts';
import {
  isMarketplaceInboxNotificationKind,
  marketplaceInboxEventMaxBytes,
} from '../../../supabase/functions/_shared/marketplace-inbox-notification-kinds.mjs';
import {
  isVintedNegotiationCommand,
  isVintedNegotiationOffer,
  isConfirmedNegotiationOffer,
  isVintedNegotiationResult,
  isVintedNegotiationEvent,
} from './vinted-negotiation-contracts.ts';
import type {
  BrowserInfo,
  BrowserDragPoint,
  VintedListingDeletionReceipt,
} from './cloud-browser-contracts.ts';
import type { MarketplaceSyncStageProgress } from './supabase-marketplace-operation-store.ts';

import {
  writeVintedLoginDiagnostic,
  type VintedLoginDiagnosticContext,
  type VintedLoginDiagnosticSink,
} from './vinted-browser-login.ts';
import {
  parseVintedLoginDiagnostic,
  parseVintedLoginDiagnosticContext,
  vintedLoginDiagnosticLimit,
} from './vinted-login-diagnostics.ts';
import { parseLoginObservation } from './vinted-login-observation.ts';
import { beforeVintedWrite } from './vinted-write-authorization.ts';
import { parseVintedListingCatalogRead } from './vinted-listing-catalog.ts';
import {
  parseVintedProfileChanges,
  parseVintedProfileDetails,
  parseVintedProfileOptions,
  parseVintedProfileSaveResult,
} from './vinted-profile-contracts.ts';
import {
  isVintedListingResult,
  parseVintedListingSnapshot,
  parseVintedListingCategoryFields,
  parseVintedListingCurrentContent,
  parseVintedListingEditContent,
  vintedListingPhotoAssetKey,
} from './vinted-listing-contracts.ts';
import { directPhotoFolder } from './vinted-listing-photo-variants.ts';
import {
  createVintedListingPhotoSender,
  createVintedListingEditPhotoSender,
  receiveVintedListingEditPhotos,
  receiveVintedListingPhoto,
  type ListingPhotoAsset,
} from './vinted-listing-photo-transfer.ts';
import { isValidVintedMessageCommand } from './vinted-browser-messages.ts';
import {
  BrowserActionFailedError,
  plainFailureMessage,
  unexpectedFailureDetail,
  VintedListingReadError,
  vintedListingReadSteps,
} from './vinted-listing-read-error.ts';
import type {
  MarketplaceMessageCommand,
  MarketplaceFavoriteMessageCommand,
  MarketplaceFavoriteOfferCommand,
} from '../../../supabase/functions/_shared/marketplace-message-contracts.d.ts';
import {
  VintedImportReadError,
  VintedImportRequestError,
  isVintedSourceReadFailure,
} from './vinted-account-import-errors.ts';
import { isVintedAccountBanState } from './vinted-account-ban.ts';
import type { VintedAccountImport } from './vinted-account-import-contracts.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import {
  parseVintedListingPhotoArrangement,
  withVintedListingPhotoReplacements,
} from './vinted-browser-listing-photo-order.ts';
import {
  isVintedRegistrationStep,
  isVintedRegistrationStepValue,
} from './vinted-browser-registration-steps.ts';
import { parseVintedShippingCarrier } from './vinted-shipping-label-contracts.ts';

import {
  parseVintedPublicationAge,
  parseVintedPublicationState,
  type VintedPublicationVersion,
} from './vinted-publication-age.ts';

import { vintedPublicationCacheLimit } from './vinted-publication-import-limits.ts';

type BrowserImportStage = 'profile' | 'publications' | 'conversations' | 'sales';
type BrowserImportStageCallback = (
  stage: BrowserImportStage,
  progress?: MarketplaceSyncStageProgress,
) => Promise<void>;
export const browserCommandLimit = 8 * 1024 * 1024;
export type BrowserActionName = Exclude<keyof BrowserInfo, 'version'>;
export type BrowserActionEvent =
  | { kind: 'wait' }
  | { kind: 'authorize'; sequence: number }
  | { kind: 'before_write'; sequence: number; preparedPhotos?: readonly string[] }
  | { kind: 'offer_price'; sequence: number; original: number; offered: number }
  | { kind: 'listing_begin'; sequence: number }
  | {
      kind: 'listing_source_deleted';
      sequence: number;
      externalId: string;
      verifiedAt: string;
    }
  | {
      kind: 'listing_photo';
      sequence: number;
      imageId: string;
      offset: number;
      asset?: ListingPhotoAsset;
    }
  | {
      kind: 'stage';
      sequence: number;
      stage: BrowserImportStage;
      progress?: MarketplaceSyncStageProgress;
    }
  | {
      kind: 'result';
      value: unknown;
      saveDiagnostic?: VintedListingSaveDiagnostic;
      savedPhotos?: readonly string[];
    }
  | {
      kind: 'error';
      code: string;
      stage?: string;
      httpStatus?: number;
      reason?: string;
      retryAfter?: string;
      browserReadFailure?: string;
    };

function photoReceipt(input: unknown, prepared = false): readonly string[] {
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > 20 ||
    input.some(
      (url) =>
        typeof url !== 'string' ||
        url.length > 2000 ||
        !(vintedListingPhotoAssetKey(url) || (prepared && directPhotoFolder(url))),
    ) ||
    new Set(input).size !== input.length
  )
    throw new Error('Ungültiger Fotobeleg');
  return input;
}

export function commandRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Ungültiger Browserauftrag');
  return input as Record<string, unknown>;
}
function required<T>(operation: T | undefined): T {
  if (operation === undefined) throw new Error('Browseraktion fehlt');
  return operation;
}
function text(input: unknown, limit = 65536): string {
  if (typeof input !== 'string' || input.length > limit) throw new Error('Ungültiger Browsertext');
  return input;
}
function identifier(input: unknown): string {
  const result = text(input, 32);
  if (!/^[1-9][0-9]*$/.test(result)) throw new Error('Ungültige Vinted-Kennung');
  return result;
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

function messageCommand(input: unknown): MarketplaceMessageCommand {
  const command = commandRecord(input);
  if (
    Object.keys(command).length !== (command.messagingId === undefined ? 3 : 4) ||
    !Object.hasOwn(command, 'attachment')
  )
    throw new Error('Ungültiger Nachrichtenauftrag');
  let attachment: MarketplaceMessageCommand['attachment'] = null;
  if (command.attachment !== null) {
    const photo = commandRecord(command.attachment);
    if (
      Object.keys(photo).length !== 3 ||
      !['image/png', 'image/jpeg'].includes(String(photo.mimeType))
    )
      throw new Error('Ungültiges Nachrichtenbild');
    attachment = {
      name: text(photo.name, 120),
      mimeType: photo.mimeType as 'image/png' | 'image/jpeg',
      base64: text(photo.base64, 349528),
    };
  }
  const parsed = {
    externalConversationId: identifier(command.externalConversationId),
    ...(command.messagingId === undefined ? {} : { messagingId: text(command.messagingId, 36) }),
    text: text(command.text, 5000),
    attachment,
  };
  if (!isValidVintedMessageCommand(parsed)) throw new Error('Ungültiger Nachrichtenauftrag');
  return parsed;
}
function favoriteCommand(input: unknown, offerPhase: false): MarketplaceFavoriteMessageCommand;
function favoriteCommand(input: unknown, offerPhase: true): MarketplaceFavoriteOfferCommand;
function favoriteCommand(
  input: unknown,
  offerPhase: boolean,
): MarketplaceFavoriteMessageCommand | MarketplaceFavoriteOfferCommand {
  const command = commandRecord(input);
  const keys = [
    'recipientId',
    'itemId',
    'text',
    ...(offerPhase ? ['conversationId', 'transactionId', 'externalMessageId', 'offer'] : []),
  ];
  if (
    Object.keys(command).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(command, key))
  )
    throw new Error('Ungültiger Favoritenauftrag');
  const parsed = {
    recipientId: identifier(command.recipientId),
    itemId: identifier(command.itemId),
    text: text(command.text, 2000),
  };
  if (
    !parsed.text.trim() ||
    [...parsed.text].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 && code !== 9 && code !== 10 && code !== 13;
    })
  )
    throw new Error('Ungültiger Favoritentext');
  if (!offerPhase) return parsed;
  const offer = commandRecord(command.offer);
  if (
    Object.keys(offer).length !== 2 ||
    (offer.type !== 'amount' && offer.type !== 'percentage') ||
    typeof offer.value !== 'number' ||
    !Number.isFinite(offer.value) ||
    offer.value <= 0 ||
    (offer.type === 'percentage' && offer.value > 50) ||
    Math.abs(Math.round(offer.value * 100) - offer.value * 100) > 0.000001
  )
    throw new Error('Ungültiges Preisangebot');
  return {
    ...parsed,
    conversationId: identifier(command.conversationId),
    transactionId: identifier(command.transactionId),
    externalMessageId: identifier(command.externalMessageId),
    offer: { type: offer.type, value: offer.value },
  };
}

/** Feste Aktionen statt übertragener Skripte oder zentral ausgewerteter Browserobjekte. */
export async function executeBrowserAction(
  browser: BrowserInfo,
  input: unknown,
  authorize: () => Promise<void>,
  onStage: BrowserImportStageCallback,
  confirmPrice: (original: number, offered: number) => Promise<boolean> = async () => false,
  listing?: {
    beginWrite: () => Promise<void>;
    recordSourceDeletion: (receipt: VintedListingDeletionReceipt) => Promise<unknown>;
    onSavedPhotos?: (urls: readonly string[]) => void;
    onPreparedPhotos?: (urls: readonly string[]) => Promise<void>;
    readPhotoChunk: (
      imageId: string,
      offset: number,
      asset?: ListingPhotoAsset,
    ) => Promise<unknown>;
    onSaveDiagnostic?: (diagnostic: VintedListingSaveDiagnostic) => void;
  },
  beforeWrite?: () => Promise<void>,
  onLoginDiagnostic?: VintedLoginDiagnosticSink,
  onSessionRefresh?: (outcome: VintedSessionRefresh) => void,
): Promise<unknown> {
  if (beforeWrite) Object.assign(authorize, { beforeWrite });
  const action = commandRecord(input);
  if (
    Object.keys(action).some((key) => !['name', 'arguments'].includes(key)) ||
    !Array.isArray(action.arguments)
  )
    throw new Error('Ungültiger Browserauftrag');
  const argumentsList = action.arguments;
  const counts: Record<string, number[]> = {
    initialize: [0],
    loginObservation: [0],
    canEnterSetupInput: [0],
    openWalletPayout: [0],
    openUsernameChange: [1],
    capture: [0],
    click: [2],
    drag: [1],
    type: [1],
    press: [1],
    identify: [0],
    importAccount: [2, 3, 4],
    login: [1, 2],
    register: [1],
    verify: [1],
    registrationStep: [2],
    readListingEdit: [2],
    readListingPresence: [2],
    readListingPublicationState: [3],
    readListingCategory: [3, 4],
    readListingContent: [2],
    readListingPhotoUrls: [3],
    readSoldListingSource: [2, 3],
    deleteListing: [2],
    updateListingContent: [4, 5, 6],
    updateListingPhotos: [4],
    updateListing: [3],
    updateListingPrice: [4],
    readProfileAbout: [1],
    readProfileDetails: [1],
    searchProfileCities: [2],
    updateProfileDetails: [3],
    updateProfileAbout: [3],
    sendNegotiation: [4],
    sendMessage: [2],
    readFavoriteEvents: [1, 2],
    readListingCatalog: [2],
    sendFavoriteMessage: [2],
    sendFavoriteOffer: [2],
    submitListing: [4],
  };
  if (
    typeof action.name !== 'string' ||
    !Object.hasOwn(counts, action.name) ||
    !counts[action.name]?.includes(argumentsList.length)
  )
    throw new Error('Nicht erlaubte Browseraktion');
  await authorize();
  switch (action.name) {
    case 'readListingPresence':
      return required(browser.readListingPresence)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        authorize,
      );
    case 'readListingPublicationState':
      return required(browser.readListingPublicationState)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        text(argumentsList[2], 20000),
        authorize,
      );
    case 'readListingCategory': {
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
    }
    case 'readSoldListingSource': {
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
    }
    case 'readListingPhotoUrls':
      return required(browser.readListingPhotoUrls)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        authorize,
        parseVintedListingEditContent(argumentsList[2]),
      );
    case 'readListingContent': {
      const accountId = identifier(argumentsList[0]),
        externalId = identifier(argumentsList[1]);
      const listing = await required(browser.readListingContent)(accountId, externalId, authorize);
      try {
        return parseVintedListingCurrentContent(listing, accountId, externalId);
      } catch {
        throw new VintedListingReadError('result');
      }
    }
    case 'deleteListing':
      return parseVintedListingDeleteResult(
        await required(browser.deleteListing)(
          identifier(argumentsList[0]),
          identifier(argumentsList[1]),
          authorize,
        ),
      );
    case 'updateListingContent': {
      const update = required(browser.updateListingContent);
      const account = identifier(argumentsList[0]);
      const external = identifier(argumentsList[1]);
      const base = parseVintedListingEditContent(argumentsList[2]);
      const desired = parseVintedListingEditContent(argumentsList[3]);
      const photos =
        argumentsList.length >= 5
          ? parseVintedListingPhotoArrangement(argumentsList[4])
          : undefined;
      if (argumentsList.length !== 6)
        return update(account, external, base, desired, authorize, photos);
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
      );
    }
    case 'updateListingPhotos':
      return required(browser.updateListingPhotos)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        parseVintedListingEditContent(argumentsList[2]),
        parseVintedListingPhotoArrangement(argumentsList[3]),
        authorize,
      );
    case 'submitListing': {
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
    }
    case 'sendNegotiation': {
      const command = argumentsList[1],
        sourceOffer = argumentsList[2],
        confirmedOffer = argumentsList[3];
      if (
        !isVintedNegotiationCommand(command) ||
        (sourceOffer !== null && !isVintedNegotiationOffer(sourceOffer)) ||
        (confirmedOffer !== null && !isConfirmedNegotiationOffer(confirmedOffer)) ||
        (sourceOffer && confirmedOffer) ||
        (command.kind !== 'message' && (sourceOffer || confirmedOffer)) ||
        (confirmedOffer &&
          command.externalConversationId !== confirmedOffer.command.externalConversationId)
      )
        throw new Error('Ungültiger Verhandlungsauftrag');
      return required(browser.sendNegotiation)(
        identifier(argumentsList[0]),
        command,
        sourceOffer,
        confirmedOffer,
        authorize,
      );
    }
    case 'sendMessage':
      return required(browser.sendMessage)(
        identifier(argumentsList[0]),
        messageCommand(argumentsList[1]),
        authorize,
      );
    case 'readFavoriteEvents': {
      let readOptions: { readonly knownActorIds?: readonly string[] } | undefined;
      if (argumentsList.length === 2 && argumentsList[1] !== undefined) {
        const rawOptions = commandRecord(argumentsList[1]);
        if (
          Object.keys(rawOptions).some((key) => key !== 'knownActorIds') ||
          (rawOptions.knownActorIds !== undefined &&
            (!Array.isArray(rawOptions.knownActorIds) || rawOptions.knownActorIds.length > 500))
        )
          throw new Error('Ungültige Favoritenabrufoptionen');
        if (Array.isArray(rawOptions.knownActorIds)) {
          readOptions = {
            knownActorIds: rawOptions.knownActorIds.map((entry) => identifier(entry)),
          };
        }
      }
      return required(browser.readFavoriteEvents)(
        identifier(argumentsList[0]),
        authorize,
        readOptions,
      );
    }
    case 'readListingCatalog': {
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
    }
    case 'sendFavoriteMessage':
      return required(browser.sendFavoriteMessage)(
        identifier(argumentsList[0]),
        favoriteCommand(argumentsList[1], false),
        authorize,
      );
    case 'sendFavoriteOffer':
      return required(browser.sendFavoriteOffer)(
        identifier(argumentsList[0]),
        favoriteCommand(argumentsList[1], true),
        authorize,
        confirmPrice,
      );
    case 'initialize':
      await required(browser.initialize)();
      return null;
    case 'loginObservation':
      return parseLoginObservation(await required(browser.loginObservation)());
    case 'canEnterSetupInput':
      return (await required(browser.canEnterSetupInput)()) === true;
    case 'openUsernameChange':
      await required(browser.openUsernameChange)(identifier(argumentsList[0]));
      return null;
    case 'openWalletPayout':
      await required(browser.openWalletPayout)();
      return null;
    case 'capture':
      return Buffer.from(await required(browser.capture)()).toString('base64');
    case 'click': {
      if (
        argumentsList.some(
          (value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1,
        )
      )
        throw new Error('Ungültige Browserposition');
      await required(browser.click)(argumentsList[0] as number, argumentsList[1] as number);
      return null;
    }
    case 'drag': {
      const points = argumentsList[0];
      if (!Array.isArray(points) || points.length < 1 || points.length > 256)
        throw new Error('Ungültige Browserbewegung');
      const checked: BrowserDragPoint[] = points.map((inputPoint) => {
        const point = commandRecord(inputPoint);
        if (
          Object.keys(point).some((key) => !['x', 'y', 'elapsedMs'].includes(key)) ||
          typeof point.x !== 'number' ||
          typeof point.y !== 'number' ||
          typeof point.elapsedMs !== 'number' ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) ||
          point.x < 0 ||
          point.x > 1 ||
          point.y < 0 ||
          point.y > 1 ||
          !Number.isSafeInteger(point.elapsedMs) ||
          point.elapsedMs < 0 ||
          point.elapsedMs > 15000
        )
          throw new Error('Ungültige Browserbewegung');
        return { x: point.x, y: point.y, elapsedMs: point.elapsedMs };
      });
      await required(browser.drag)(checked);
      return null;
    }
    case 'type':
      await required(browser.type)(text(argumentsList[0], 4096));
      return null;
    case 'press': {
      const key = text(argumentsList[0], 16);
      if (!['Enter', 'Tab', 'Escape', 'Backspace'].includes(key))
        throw new Error('Ungültige Browsertaste');
      await required(browser.press)(key as 'Enter' | 'Tab' | 'Escape' | 'Backspace');
      return null;
    }
    case 'identify':
      return required(browser.identify)();
    case 'login': {
      const credentials = commandRecord(argumentsList[0]);
      if (Object.keys(credentials).some((key) => !['username', 'password'].includes(key)))
        throw new Error('Ungültige Anmeldung');
      const diagnosticContext = parseVintedLoginDiagnosticContext(argumentsList[1]);
      return required(browser.login)(
        { username: text(credentials.username, 1024), password: text(credentials.password, 1024) },
        authorize,
        diagnosticContext,
        diagnosticContext && onLoginDiagnostic
          ? (event) => {
              const diagnostic = parseVintedLoginDiagnostic(event);
              if (diagnostic?.attemptId === diagnosticContext.attemptId)
                writeVintedLoginDiagnostic(diagnostic, onLoginDiagnostic);
            }
          : undefined,
      );
    }
    case 'register': {
      const details = commandRecord(argumentsList[0]);
      if (
        Object.keys(details).some(
          (key) => !['username', 'email', 'password', 'termsAccepted'].includes(key),
        ) ||
        details.termsAccepted !== true
      )
        throw new Error('Ungültige Registrierung');
      return required(browser.register)(
        {
          username: text(details.username, 1024),
          email: text(details.email, 1024),
          password: text(details.password, 1024),
          termsAccepted: true,
        },
        authorize,
      );
    }
    case 'verify':
      return required(browser.verify)(text(argumentsList[0], 8), authorize);
    case 'registrationStep': {
      const step = argumentsList[0];
      const value = text(argumentsList[1], 16);
      if (!isVintedRegistrationStep(step) || !isVintedRegistrationStepValue(step, value))
        throw new Error('Ungültiger Registrierungsschritt');
      return required(browser.registrationStep)(step, value, authorize);
    }
    case 'readListingEdit':
      return required(browser.readListingEdit)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
      );
    case 'updateListingPrice': {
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
    }
    case 'updateListing':
      return required(browser.updateListing)(
        identifier(argumentsList[0]),
        identifier(argumentsList[1]),
        fields(argumentsList[2]),
        authorize,
      );
    case 'readProfileAbout':
      return required(browser.readProfileAbout)(identifier(argumentsList[0]));
    case 'readProfileDetails':
      return required(browser.readProfileDetails)(identifier(argumentsList[0]));
    case 'searchProfileCities':
      return required(browser.searchProfileCities)(
        identifier(argumentsList[0]),
        text(argumentsList[1], 80),
      );
    case 'updateProfileDetails':
      return required(browser.updateProfileDetails)(
        identifier(argumentsList[0]),
        parseVintedProfileChanges(argumentsList[1]),
        parseVintedProfileDetails(argumentsList[2]),
        authorize,
      );
    case 'updateProfileAbout':
      return required(browser.updateProfileAbout)(
        identifier(argumentsList[0]),
        text(argumentsList[1], 10000),
        authorize,
        argumentsList[2] === null ? undefined : text(argumentsList[2], 10000),
      );
    case 'importAccount': {
      const previous = argumentsList[0];
      if (!Array.isArray(previous) || previous.length > 500)
        throw new Error('Ungültiger Gesprächscache');
      const versions = previous.map((inputVersion) => {
        const version = commandRecord(inputVersion);
        if (
          Object.keys(version).some(
            (key) =>
              ![
                'externalId',
                'sourceUpdatedAt',
                'detailCheckedAt',
                'messagingId',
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
          detailCheckedAt:
            version.detailCheckedAt === null ? null : text(version.detailCheckedAt, 64),
          text: version.text === null ? null : text(version.text),
          occurredAt: version.occurredAt === null ? null : text(version.occurredAt, 64),
          ...Object.fromEntries(
            [
              'itemId',
              'itemTitle',
              'itemImageUrl',
              'itemPrice',
              'itemCurrency',
              'transactionStatus',
            ]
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
      });
      const target = argumentsList[1] === null ? undefined : commandRecord(argumentsList[1]);
      if (target && Object.keys(target).some((key) => !['accountId', 'externalId'].includes(key)))
        throw new Error('Ungültiger Gesprächsauftrag');
      const publications = argumentsList[2] ?? [];
      if (!Array.isArray(publications) || publications.length > vintedPublicationCacheLimit)
        throw new Error('Ungültiger Inseratcache');
      const publicationVersions = publications.map((raw): VintedPublicationVersion => {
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
      });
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
    }
  }
  throw new Error('Nicht erlaubte Browseraktion');
}

export function browserActionError(error: unknown): BrowserActionEvent {
  if (error instanceof VintedImportRequestError)
    return {
      kind: 'error',
      code: 'request',
      reason: error.reason,
      retryAfter: error.retryAfter,
      ...(error.restrictionProbe ? { restrictionProbe: error.restrictionProbe } : {}),
    };
  for (const [constructor, code] of [
    [VintedInteractionRequiredError, 'interaction_required'],
    [VintedLoginPendingError, 'login_pending'],
    [VintedLoginRejectedError, 'login_rejected'],
    [VintedVerificationRequiredError, 'verification_required'],
  ] as const)
    if (error instanceof constructor) return { kind: 'error', code };
  if (error instanceof VintedImportReadError)
    return {
      kind: 'error',
      code: 'import',
      stage: error.stage,
      ...(error.cause instanceof VintedImportRequestError
        ? {
            reason: error.cause.reason,
            retryAfter: error.cause.retryAfter,
            browserReadFailure: error.cause.browserReadFailure,
            ...(error.cause.restrictionProbe
              ? { restrictionProbe: error.cause.restrictionProbe }
              : {}),
          }
        : {}),
    };
  if (error instanceof VintedListingReadError)
    return {
      kind: 'error',
      code: 'listing_read',
      stage: error.step,
      ...(error.httpStatus && { httpStatus: error.httpStatus }),
    };
  return { kind: 'error', code: 'failed', reason: unexpectedFailureDetail(error) };
}
function throwBrowserError(event: Record<string, unknown>): never {
  if (event.code === 'interaction_required') throw new VintedInteractionRequiredError();
  if (event.code === 'login_pending') throw new VintedLoginPendingError();
  if (event.code === 'login_rejected') throw new VintedLoginRejectedError();
  if (event.code === 'verification_required') throw new VintedVerificationRequiredError();
  if (event.code === 'listing_read') {
    const step = vintedListingReadSteps.find((step) => step === event.stage);
    if (step) throw new VintedListingReadError(step, event.httpStatus);
  }
  if (event.code === 'import' || event.code === 'request') {
    const stages = [
      'navigation',
      'identity',
      'profile',
      'publications',
      'conversations',
      'messages',
      'transaction',
      'parse',
    ] as const;
    const stage = stages.find((stage) => stage === event.stage);
    const reasons = [
      'unauthorized',
      'forbidden',
      'rate_limited',
      'provider_unavailable',
      'invalid_response',
      'timeout',
      'network',
      'browser_context',
    ] as const;
    const reason = reasons.find((reason) => reason === event.reason);
    const failures = [
      'navigation',
      'navigation_interrupted',
      'navigation_aborted',
      'timeout',
      'network',
      'closed',
      'script',
      'unknown',
    ] as const;
    const failure = failures.find((failure) => failure === event.browserReadFailure);
    const restrictionProbe = parseVintedAccountRestrictionProbe(event.restrictionProbe);
    if (event.code === 'request') {
      if (!reason) throw new Error('Ungültiger Browserfehler');
      throw new VintedImportRequestError(
        reason,
        event.retryAfter === undefined ? undefined : text(event.retryAfter, 64),
        undefined,
        undefined,
        restrictionProbe,
      );
    }
    if (!stage || (event.reason !== undefined && !reason))
      throw new Error('Ungültiger Browserfehler');
    throw new VintedImportReadError(
      stage,
      reason
        ? new VintedImportRequestError(
            reason,
            event.retryAfter === undefined ? undefined : text(event.retryAfter, 64),
            failure,
            undefined,
            restrictionProbe,
          )
        : undefined,
    );
  }
  // Die Kurzbeschreibung wird auf dieser Seite erneut geprüft, bevor sie ins Protokoll gelangt.
  if (event.code === 'failed' && typeof event.reason === 'string') {
    const [name, message, ...rest] = event.reason.split(': ');
    if (
      rest.length === 0 &&
      /^[A-Za-z]{1,40}$/.test(name ?? '') &&
      (message === undefined || plainFailureMessage.test(message))
    )
      throw new BrowserActionFailedError(event.reason);
  }
  throw new Error('Browseraktion fehlgeschlagen');
}

export interface BrowserCommandTransport {
  request(input: Record<string, unknown>): Promise<unknown>;
}

export function isolatedBrowserActions(transport: BrowserCommandTransport): BrowserInfo {
  async function cancel(id: string, requireConfirmation: boolean): Promise<void> {
    try {
      const result = commandRecord(await transport.request({ action: 'cancel', id }));
      if (requireConfirmation && (Object.keys(result).length !== 1 || result.cancelled !== true))
        throw new Error('Browserabbruch nicht bestätigt');
    } catch {
      // Ein offener Befehl darf nach Transportverlust oder mit einem alten Controllervertrag
      // nicht als beendet gelten. Ein schon erhaltenes Endergebnis bleibt dagegen erhalten.
      if (requireConfirmation) throw new Error('Browserabbruch nicht bestätigt');
    }
  }
  async function run(
    name: BrowserActionName,
    argumentsList: unknown[],
    authorize: () => Promise<void> = async () => undefined,
    accountImport?: {
      onStage?: BrowserImportStageCallback;
      onSessionRefresh?: (outcome: VintedSessionRefresh) => void;
    },
    confirmPrice?: (original: number, offered: number) => Promise<boolean>,
    listing?: {
      beginWrite?: () => Promise<void>;
      recordSourceDeletion?: (receipt: VintedListingDeletionReceipt) => Promise<boolean>;
      onSavedPhotos?: (urls: readonly string[]) => void;
      onPreparedPhotos?: (urls: readonly string[]) => Promise<void>;
      photoChunk: (imageId: string, offset: number, asset?: ListingPhotoAsset) => Promise<unknown>;
      onSaveDiagnostic?: (diagnostic: VintedListingSaveDiagnostic) => void;
    },
    login?: {
      context: VintedLoginDiagnosticContext;
      onDiagnostic?: VintedLoginDiagnosticSink;
    },
  ): Promise<unknown> {
    await authorize();
    const started = commandRecord(
      await transport.request({ action: 'start', operation: { name, arguments: argumentsList } }),
    );
    const id = text(started.id, 36);
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Ungültiger Browserauftrag');
    let sequence = 0;
    let payload: unknown;
    let terminalReceived = false;
    const deadline = Date.now() + 12 * 60_000;
    try {
      while (Date.now() < deadline) {
        const event = commandRecord(
          await transport.request({
            action: 'poll',
            id,
            sequence,
            ...(payload === undefined ? {} : { payload }),
          }),
        );
        terminalReceived = event.kind === 'result' || event.kind === 'error';
        if (name === 'importAccount' && event.sessionRefresh !== undefined)
          reportVintedSessionRefresh(event.sessionRefresh, accountImport?.onSessionRefresh);
        // Auch vor einer entzogenen Freigabe den bereits begonnenen Versuch übernehmen.
        if (
          name === 'login' &&
          login &&
          Array.isArray(event.loginDiagnostics) &&
          event.loginDiagnostics.length <= vintedLoginDiagnosticLimit
        ) {
          for (const input of event.loginDiagnostics) {
            const diagnostic = parseVintedLoginDiagnostic(input);
            if (diagnostic?.attemptId === login.context.attemptId)
              writeVintedLoginDiagnostic(diagnostic, login.onDiagnostic);
          }
        }
        payload = undefined;
        if (event.kind === 'wait') {
          await authorize();
          continue;
        }
        if (
          event.kind === 'authorize' ||
          event.kind === 'before_write' ||
          event.kind === 'stage' ||
          event.kind === 'offer_price' ||
          event.kind === 'listing_begin' ||
          event.kind === 'listing_source_deleted' ||
          event.kind === 'listing_photo'
        ) {
          if (event.sequence !== sequence + 1 || sequence >= 10000)
            throw new Error('Ungültige Browserfreigabe');
          // Eine bereits bestätigte Löschung wird auch nach einer entzogenen Freigabe festgehalten.
          if (event.kind !== 'listing_source_deleted') await authorize();
          if (event.kind === 'before_write') {
            if (name === 'updateListingContent' && listing?.onPreparedPhotos)
              await listing.onPreparedPhotos(photoReceipt(event.preparedPhotos, true));
            await beforeVintedWrite(authorize);
          }
          if (event.kind === 'listing_begin') {
            if (name !== 'submitListing' || !listing?.beginWrite || Object.keys(event).length !== 2)
              throw new Error('Inseratbeginn ungültig');
            await listing.beginWrite();
          }
          if (event.kind === 'listing_source_deleted') {
            if (
              name !== 'submitListing' ||
              !listing?.recordSourceDeletion ||
              Object.keys(event).length !== 4
            )
              throw new Error('Löschbeleg ungültig');
            payload = {
              isPublishDue: await listing.recordSourceDeletion({
                externalId: identifier(event.externalId),
                verifiedAt: text(event.verifiedAt, 24),
              }),
            };
          }
          if (event.kind === 'listing_photo') {
            const asset = event.asset;
            if (
              (name !== 'submitListing' &&
                (name !== 'updateListingContent' || asset !== undefined)) ||
              !listing ||
              Object.keys(event).length !== (asset === undefined ? 4 : 5) ||
              (asset !== undefined && asset !== 'mask' && asset !== 'replacement') ||
              typeof event.imageId !== 'string' ||
              !Number.isSafeInteger(event.offset) ||
              Number(event.offset) < 0
            )
              throw new Error('Originalfotoanfrage ungültig');
            payload = await listing.photoChunk(event.imageId, Number(event.offset), asset);
          }
          if (event.kind === 'offer_price') {
            if (
              name !== 'sendFavoriteOffer' ||
              typeof event.original !== 'number' ||
              typeof event.offered !== 'number' ||
              !Number.isSafeInteger(event.original) ||
              !Number.isSafeInteger(event.offered) ||
              event.original <= 0 ||
              event.offered <= 0 ||
              event.offered >= event.original ||
              !(await confirmPrice?.(event.original, event.offered))
            )
              throw new Error('Preisangebot nicht bestätigt');
          }
          if (event.kind === 'stage') {
            const stages = ['profile', 'publications', 'conversations', 'sales'] as const;
            const stage = stages.find((stage) => stage === event.stage);
            if (!stage) throw new Error('Ungültiger Abrufschritt');
            const value = event.progress;
            const progress =
              value &&
              typeof value === 'object' &&
              'current' in value &&
              typeof value.current === 'number' &&
              Number.isSafeInteger(value.current) &&
              value.current >= 0
                ? {
                    current: value.current,
                    total:
                      'total' in value &&
                      typeof value.total === 'number' &&
                      Number.isSafeInteger(value.total) &&
                      value.total >= value.current
                        ? value.total
                        : null,
                  }
                : undefined;
            await accountImport?.onStage?.(stage, progress);
          }
          sequence += 1;
          continue;
        }
        if (
          event.kind === 'result' &&
          name === 'submitListing' &&
          event.saveDiagnostic !== undefined
        ) {
          // Nur die festen Diagnosefelder übernehmen; ein ungültiger Wert ändert das Ergebnis nicht.
          const diagnostic = parseVintedListingSaveDiagnostic(event.saveDiagnostic);
          if (diagnostic) {
            try {
              listing?.onSaveDiagnostic?.(diagnostic);
            } catch {
              // Das Protokoll darf das Inseratergebnis nicht verändern.
            }
          }
        }
        // Ein bereits belegtes Ergebnis erteilt keine neue Browserfreigabe.
        if (
          event.kind === 'result' &&
          [
            'sendMessage',
            'sendFavoriteMessage',
            'sendFavoriteOffer',
            'sendNegotiation',
            'submitListing',
          ].includes(name)
        )
          return validateBrowserResult(name, event.value);
        await authorize();
        if (event.kind === 'error') throwBrowserError(event);
        if (event.kind !== 'result') throw new Error('Ungültige Browserantwort');
        if (
          name === 'updateListingContent' &&
          event.value === 'confirmed' &&
          event.savedPhotos !== undefined
        )
          listing?.onSavedPhotos?.(photoReceipt(event.savedPhotos));
        return validateBrowserResult(name, event.value);
      }
      throw new Error('Browseraktion abgelaufen');
    } finally {
      await cancel(id, !terminalReceived);
    }
  }
  return {
    version: () => 'isolated-session-v1',
    loginObservation: async () => parseLoginObservation(await run('loginObservation', [])),
    canEnterSetupInput: async () => (await run('canEnterSetupInput', [])) === true,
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
          undefined,
          undefined,
          { ...reports, beginWrite, photoChunk: sender.chunk },
        );
        if (!isVintedListingResult(result, action, account))
          throw new Error('Inseratergebnis nicht gebunden');
        return result;
      } finally {
        sender.close();
      }
    },
    sendNegotiation: async (account, command, sourceOffer, confirmedOffer, authorize) =>
      (await run(
        'sendNegotiation',
        [account, command, sourceOffer, confirmedOffer],
        authorize,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['sendNegotiation']>>>,
    sendMessage: async (account, command, authorize) =>
      (await run('sendMessage', [account, command], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['sendMessage']>>
      >,
    readFavoriteEvents: async (account, authorize, readOptions) =>
      (await run(
        'readFavoriteEvents',
        readOptions ? [account, readOptions] : [account],
        authorize,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['readFavoriteEvents']>>>,
    readListingCatalog: async (account, request, authorize) =>
      (await run('readListingCatalog', [account, request], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['readListingCatalog']>>
      >,
    sendFavoriteMessage: async (account, command, authorize) =>
      (await run('sendFavoriteMessage', [account, command], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['sendFavoriteMessage']>>
      >,
    sendFavoriteOffer: async (account, command, authorize, confirmPrice) =>
      (await run(
        'sendFavoriteOffer',
        [account, command],
        authorize,
        undefined,
        confirmPrice,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['sendFavoriteOffer']>>>,
    initialize: async () => {
      await run('initialize', []);
    },
    openUsernameChange: async (accountId) => {
      await run('openUsernameChange', [accountId]);
    },
    openWalletPayout: async () => {
      await run('openWalletPayout', []);
    },
    capture: async () => Buffer.from((await run('capture', [])) as string, 'base64'),
    click: async (x, y) => {
      await run('click', [x, y]);
    },
    drag: async (points) => {
      await run('drag', [points]);
    },
    type: async (value) => {
      await run('type', [value]);
    },
    press: async (key) => {
      await run('press', [key]);
    },
    identify: async () =>
      (await run('identify', [])) as Awaited<ReturnType<NonNullable<BrowserInfo['identify']>>>,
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
        { onStage, onSessionRefresh },
      )) as VintedAccountImport,
    login: async (credentials, authorize, diagnosticContext, onDiagnostic) => {
      const context =
        parseVintedLoginDiagnosticContext(diagnosticContext) ??
        (onDiagnostic ? { attemptId: randomUUID(), elapsedMs: 0 } : undefined);
      return (await run(
        'login',
        context ? [credentials, context] : [credentials],
        authorize,
        undefined,
        undefined,
        undefined,
        context ? { context, onDiagnostic } : undefined,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['login']>>>;
    },
    register: async (details, authorize) =>
      (await run('register', [details], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['register']>>
      >,
    verify: async (code, authorize) =>
      (await run('verify', [code], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['verify']>>
      >,
    registrationStep: async (step, value, authorize) =>
      (await run('registrationStep', [step, value], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['registrationStep']>>
      >,
    readListingEdit: async (itemId, accountId) =>
      (await run('readListingEdit', [itemId, accountId])) as Awaited<
        ReturnType<NonNullable<BrowserInfo['readListingEdit']>>
      >,
    readListingCategory: async (accountId, categoryId, parents, authorize, categoryLabel) =>
      parseVintedListingCategoryFields(
        await run(
          'readListingCategory',
          [accountId, categoryId, parents, ...(categoryLabel ? [categoryLabel] : [])],
          authorize,
        ),
        categoryId,
      ),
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
    readListingPhotoUrls: async (accountId, externalId, authorize, expected) =>
      (await run('readListingPhotoUrls', [accountId, externalId, expected], authorize)) as
        readonly string[] | null,
    readListingContent: async (accountId, externalId, authorize) => {
      const listing = await run('readListingContent', [accountId, externalId], authorize);
      try {
        return parseVintedListingCurrentContent(listing, accountId, externalId);
      } catch {
        throw new VintedListingReadError('result');
      }
    },
    readListingPresence: async (account, external, authorize) =>
      (await run('readListingPresence', [account, external], authorize)) as
        'present' | 'absent' | 'unknown',
    readListingPublicationState: async (account, external, title, authorize) =>
      (await run('readListingPublicationState', [account, external, title], authorize)) as
        'active' | 'processing' | 'unknown',
    deleteListing: async (accountId, externalId, authorize) =>
      parseVintedListingDeleteResult(
        await run('deleteListing', [accountId, externalId], authorize),
      ),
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
    ) => {
      const bound = withVintedListingPhotoReplacements(photos, replacements);
      const args: unknown[] = [accountId, externalId, base, desired];
      if (bound) {
        const { replacementIndexes: _, ...arrangement } = bound;
        args.push(arrangement);
      }
      const sender = replacements.length
        ? createVintedListingEditPhotoSender(replacements)
        : undefined;
      try {
        if (sender) args.push(sender.originals);
        const result = await run(
          'updateListingContent',
          args,
          authorize,
          undefined,
          undefined,
          sender ? { photoChunk: sender.chunk, onSavedPhotos, onPreparedPhotos } : undefined,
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
    updateListingPrice: async (itemId, accountId, expected, price, authorize) =>
      (await run('updateListingPrice', [itemId, accountId, expected, price], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['updateListingPrice']>>
      >,
    updateListing: async (itemId, accountId, fields, authorize) =>
      (await run('updateListing', [itemId, accountId, fields], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['updateListing']>>
      >,
    readProfileAbout: async (accountId) => (await run('readProfileAbout', [accountId])) as string,
    readProfileDetails: async (accountId) =>
      parseVintedProfileDetails(await run('readProfileDetails', [accountId])),
    searchProfileCities: async (accountId, query) =>
      parseVintedProfileOptions(await run('searchProfileCities', [accountId, query]), true),
    updateProfileDetails: async (accountId, changes, expected, authorize) =>
      parseVintedProfileSaveResult(
        await run('updateProfileDetails', [accountId, changes, expected], authorize),
      ),
    updateProfileAbout: async (accountId, about, authorize, expected) =>
      (await run('updateProfileAbout', [accountId, about, expected ?? null], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['updateProfileAbout']>>
      >,
  };
}

/** Auch ein vollständig übernommener Auswerter darf keine Schreibziele bestimmen. */
export function validateBrowserResult(name: BrowserActionName, input: unknown): unknown {
  if (name === 'loginObservation') return parseLoginObservation(input);
  if (name === 'canEnterSetupInput') return input === true;
  if (name === 'readListingPresence') {
    if (!['present', 'absent', 'unknown'].includes(String(input)))
      throw new Error('Ungültige Inseratprüfung');
    return input;
  }
  if (name === 'readListingPublicationState') {
    if (!['active', 'processing', 'unknown'].includes(String(input)))
      throw new Error('Ungültige Inseratprüfung');
    return input;
  }
  if (Buffer.byteLength(JSON.stringify(input) ?? '') > browserCommandLimit)
    throw new Error('Browserantwort zu groß');
  if (name === 'submitListing') {
    const value = commandRecord(input);
    const action = value['action'] === 'vinted_draft' ? 'vinted_draft' : 'publish';
    const account =
      typeof value['externalAccountId'] === 'string' ? value['externalAccountId'] : '1';
    if (!isVintedListingResult(input, action, account))
      throw new Error('Ungültiges Inseratergebnis');
    return input;
  }
  if (name === 'sendNegotiation') {
    if (!isVintedNegotiationResult(input)) throw new Error('Ungültiges Verhandlungsergebnis');
    return input;
  }
  if (name === 'readListingCatalog') return parseVintedListingCatalogRead(input);
  if (name === 'readFavoriteEvents') {
    if (!Array.isArray(input) || input.length > 200)
      throw new Error('Ungültige Favoritenereignisse');
    const allowedKeys = new Set([
      'externalId',
      'actorId',
      'itemId',
      'eventAt',
      'actorName',
      'actorAvatarUrl',
      'actorLastActiveAt',
      'actorFeedbackCount',
      'actorFeedbackReputation',
    ]);
    for (const entry of input) {
      const event = commandRecord(entry);
      if (
        Object.keys(event).some((key) => !allowedKeys.has(key)) ||
        typeof event.externalId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.externalId) ||
        !Number.isFinite(Date.parse(text(event.eventAt, 64)))
      )
        throw new Error('Ungültiges Favoritenereignis');
      identifier(event.actorId);
      identifier(event.itemId);
      if (
        event.actorName !== undefined &&
        (typeof event.actorName !== 'string' ||
          !event.actorName.trim() ||
          event.actorName.length > 120 ||
          hasControlCharacters(event.actorName))
      )
        throw new Error('Ungültiges Favoritenereignis');
      if (
        event.actorAvatarUrl !== undefined &&
        (typeof event.actorAvatarUrl !== 'string' ||
          event.actorAvatarUrl.length > 2048 ||
          !/^https:\/\//.test(event.actorAvatarUrl))
      )
        throw new Error('Ungültiges Favoritenereignis');
      if (
        event.actorLastActiveAt !== undefined &&
        (typeof event.actorLastActiveAt !== 'string' ||
          !Number.isFinite(Date.parse(event.actorLastActiveAt)))
      )
        throw new Error('Ungültiges Favoritenereignis');
      if (
        event.actorFeedbackCount !== undefined &&
        (typeof event.actorFeedbackCount !== 'number' ||
          !Number.isSafeInteger(event.actorFeedbackCount) ||
          event.actorFeedbackCount < 0)
      )
        throw new Error('Ungültiges Favoritenereignis');
      if (
        event.actorFeedbackReputation !== undefined &&
        (typeof event.actorFeedbackReputation !== 'number' ||
          !Number.isFinite(event.actorFeedbackReputation) ||
          event.actorFeedbackReputation < 0 ||
          event.actorFeedbackReputation > 1)
      )
        throw new Error('Ungültiges Favoritenereignis');
    }
    return input;
  }
  if (name === 'sendMessage' || name === 'sendFavoriteMessage' || name === 'sendFavoriteOffer') {
    const result = commandRecord(input);
    const keys = [
      'outcome',
      'errorCode',
      ...(name === 'sendFavoriteOffer'
        ? ['externalOfferId']
        : [
            'externalMessageId',
            ...(name === 'sendFavoriteMessage' ? ['conversationId', 'transactionId'] : []),
          ]),
    ];
    if (
      Object.keys(result).some((key) => !keys.includes(key)) ||
      ![
        'sent',
        'failed',
        'outcome_unknown',
        ...(name === 'sendMessage' ? [] : ['skipped']),
      ].includes(String(result.outcome))
    )
      throw new Error('Ungültiges Versandergebnis');
    if (result.errorCode !== undefined && !/^[a-z_]{1,64}$/.test(text(result.errorCode, 64)))
      throw new Error('Ungültiger Versandfehler');
    for (const key of keys.filter((key) => key !== 'outcome' && key !== 'errorCode'))
      if (result[key] !== undefined) identifier(result[key]);
    if (result.outcome === 'sent') {
      identifier(result[name === 'sendFavoriteOffer' ? 'externalOfferId' : 'externalMessageId']);
      if (name === 'sendFavoriteMessage') identifier(result.conversationId);
    }
    return result;
  }
  if (
    [
      'initialize',
      'openWalletPayout',
      'openUsernameChange',
      'click',
      'drag',
      'type',
      'press',
    ].includes(name)
  ) {
    if (input !== null) throw new Error('Ungültige Browserantwort');
    return null;
  }
  if (name === 'capture') {
    const image = text(input, 1024 * 1024);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(image)) throw new Error('Ungültiges Browserbild');
    return image;
  }
  if (name === 'readProfileAbout') return text(input, 10000);
  if (name === 'readProfileDetails') return parseVintedProfileDetails(input);
  if (name === 'searchProfileCities') return parseVintedProfileOptions(input, true);
  if (name === 'updateProfileDetails') return parseVintedProfileSaveResult(input);
  if (name === 'updateListingPrice') {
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
  }
  if (name === 'readListingEdit') return fields(input);
  if (name === 'readListingCategory') {
    const value = commandRecord(input);
    if (typeof value['categoryId'] !== 'number') throw new Error('Ungültige Vinted-Kategorie');
    return parseVintedListingCategoryFields(input, value['categoryId']);
  }
  if (name === 'deleteListing') return parseVintedListingDeleteResult(input);
  if (name === 'readSoldListingSource') {
    const value = commandRecord(input);
    const source = parseVintedTransferSource(
      input,
      identifier(value['externalAccountId']),
      identifier(value['externalId']),
    );
    if (!source) throw new VintedListingReadError('result');
    return source;
  }
  if (name === 'readListingPhotoUrls') return input === null ? null : photoReceipt(input);
  if (name === 'readListingContent') {
    const value = commandRecord(input);
    return parseVintedListingCurrentContent(
      input,
      identifier(value['externalAccountId']),
      identifier(value['externalId']),
    );
  }
  if (name === 'login' || name === 'verify' || name === 'register' || name === 'registrationStep') {
    const result = text(input, 32);
    if (
      ![
        'submitted',
        'interaction_required',
        'form_unavailable',
        'submission_unconfirmed',
        ...(name === 'login' ? ['verification_required'] : []),
        ...(name === 'registrationStep' ? ['filled'] : []),
      ].includes(result)
    )
      throw new Error('Ungültiges Anmeldeergebnis');
    return result;
  }
  if (name === 'updateListingPhotos') {
    const result = commandRecord(input);
    if (result.status === 'confirmed' && Object.keys(result).length === 2)
      return { status: result.status, content: parseVintedListingEditContent(result.content) };
    if (
      Object.keys(result).length === 1 &&
      (result.status === 'unconfirmed' || result.status === 'conflict')
    )
      return { status: result.status };
    throw new Error('Ungültiges Ergebnis der Fotoänderung');
  }
  if (
    name === 'updateListing' ||
    name === 'updateListingContent' ||
    name === 'updateProfileAbout'
  ) {
    if (typeof input !== 'string' || !['confirmed', 'unconfirmed', 'conflict'].includes(input))
      throw new Error('Ungültiges Speicherergebnis');
    return input;
  }
  function identity(input: unknown) {
    const result = commandRecord(input);
    if (Object.keys(result).some((key) => !['id', 'username'].includes(key)))
      throw new Error('Ungültige Kontoidentität');
    return { id: identifier(result.id), username: text(result.username, 120) };
  }
  if (name === 'identify') return input === null ? null : identity(input);
  const snapshot = commandRecord(input);
  if (snapshot.sellingCategories !== undefined)
    snapshot.sellingCategories = parseVintedSellingTree(snapshot.sellingCategories);
  if (snapshot.categoryFields !== undefined) {
    if (!Array.isArray(snapshot.categoryFields) || snapshot.categoryFields.length > 50)
      throw new Error('Ungültiger Kontoabruf');
    snapshot.categoryFields = snapshot.categoryFields.map((fields) =>
      parseVintedListingCategoryFields(fields, commandRecord(fields).categoryId as number),
    );
  }
  if (
    Object.keys(snapshot).some(
      (key) =>
        ![
          'identity',
          'observedAt',
          'entries',
          'areas',
          'rejectedSaleIds',
          'sourceRequestCount',
          'browserReadFailures',
          'sourceReadFailures',
          'listingReadFailures',
          'inboxEvents',
          'publicationFieldNames',
          'sellingCategories',
          'categoryFields',
          'wallet',
          'accountBan',
          'accountRestrictionProbe',
        ].includes(key),
    ) ||
    !Array.isArray(snapshot.entries) ||
    snapshot.entries.length > 20000
  )
    throw new Error('Ungültiger Kontoabruf');
  identity(snapshot.identity);
  if (snapshot.wallet !== undefined && !isVintedWalletBalance(snapshot.wallet))
    throw new Error('Ungültiger Kontoabruf');
  if (snapshot.accountBan !== undefined && !isVintedAccountBanState(snapshot.accountBan))
    throw new Error('Ungültiger Kontoabruf');
  if (snapshot.accountRestrictionProbe !== undefined) {
    // Reiner Messwert: Ein unbrauchbarer Wert fällt weg, statt den Abgleich zu verwerfen.
    const probe = parseVintedAccountRestrictionProbe(snapshot.accountRestrictionProbe);
    if (probe) snapshot.accountRestrictionProbe = probe;
    else delete snapshot.accountRestrictionProbe;
  }
  if (snapshot.inboxEvents !== undefined) {
    const batch = commandRecord(snapshot.inboxEvents);
    if (
      Object.keys(batch).length !== 5 ||
      batch.version !== 1 ||
      typeof batch.complete !== 'boolean' ||
      !Number.isFinite(Date.parse(text(batch.observedAt, 64))) ||
      !Array.isArray(batch.events) ||
      batch.events.length > 2000 ||
      !Array.isArray(batch.coveredConversationIds) ||
      batch.coveredConversationIds.length > 10 ||
      Buffer.byteLength(JSON.stringify(batch)) > marketplaceInboxEventMaxBytes
    )
      throw new Error('Ungültige Postfachereignisse');
    batch.coveredConversationIds.forEach(identifier);
    for (const entry of batch.events) {
      const event = commandRecord(entry);
      if (
        Object.keys(event).length !== (Object.hasOwn(event, 'notificationKind') ? 6 : 5) ||
        Object.keys(event).some(
          (key) =>
            ![
              'externalId',
              'externalConversationId',
              'occurredAt',
              'direction',
              'source',
              'notificationKind',
            ].includes(key),
        ) ||
        typeof event.externalId !== 'string' ||
        !/^((message|offer_request_message):[1-9][0-9]{0,31}|(status_message|action_message|payment_message):([1-9][0-9]{0,31}|event:[0-9a-f]{64}))$/.test(
          event.externalId,
        ) ||
        (Object.hasOwn(event, 'notificationKind') &&
          !isMarketplaceInboxNotificationKind(event.notificationKind, event.externalId)) ||
        event.direction !== 'inbound' ||
        event.source !== 'conversation_snapshot' ||
        !Number.isFinite(Date.parse(text(event.occurredAt, 64)))
      )
        throw new Error('Ungültiges Postfachereignis');
      identifier(event.externalConversationId);
    }
  }
  if (!Number.isFinite(Date.parse(text(snapshot.observedAt, 64))))
    throw new Error('Ungültiger Abrufzeitpunkt');
  for (const inputEntry of snapshot.entries) {
    const entry = commandRecord(inputEntry);
    if (
      Object.keys(entry).some(
        (key) => !['kind', 'externalId', 'parentExternalId', 'sortAt', 'body'].includes(key),
      ) ||
      typeof entry.kind !== 'string' ||
      !['profile', 'publication', 'conversation', 'message', 'sale'].includes(entry.kind)
    )
      throw new Error('Ungültiger Abrufeintrag');
    if (typeof entry.externalId !== 'string' || !/^[A-Za-z0-9:_-]{1,128}$/.test(entry.externalId))
      throw new Error('Ungültige Eintragskennung');
    if (entry.parentExternalId !== undefined) identifier(entry.parentExternalId);
    if (!Number.isFinite(Date.parse(text(entry.sortAt, 64))))
      throw new Error('Ungültiger Eintragszeitpunkt');
    const body = commandRecord(entry.body);
    if (
      body.messagingId !== undefined &&
      (entry.kind !== 'conversation' || !isMessagingId(body.messagingId))
    )
      throw new Error('Ungültige Gesprächszuordnung');
    if (
      body.negotiationOffer !== undefined &&
      (entry.kind !== 'message' ||
        body.direction !== 'inbound' ||
        !isVintedNegotiationOffer(body.negotiationOffer) ||
        body.negotiationOffer.sellerId !== commandRecord(snapshot.identity).id)
    )
      throw new Error('Ungültiges Verhandlungsangebot');
    if (
      body.negotiationEvent !== undefined &&
      (entry.kind !== 'message' || !isVintedNegotiationEvent(body.negotiationEvent))
    )
      throw new Error('Ungültiges Verhandlungsereignis');
  }
  const areas = commandRecord(snapshot.areas);
  const names = ['profile', 'publications', 'conversations', 'messages', 'sales', 'feedback'];
  if (Object.keys(areas).some((key) => !names.includes(key)))
    throw new Error('Ungültiger Abrufbereich');
  for (const name of names) {
    const area = commandRecord(areas[name]);
    if (
      Object.keys(area).some((key) => !['status', 'failure', 'retryAfter'].includes(key)) ||
      typeof area.status !== 'string' ||
      !['complete', 'partial', 'failed'].includes(area.status)
    )
      throw new Error('Ungültiger Abrufstand');
    if (
      area.failure !== undefined &&
      (typeof area.failure !== 'string' ||
        ![
          'unauthorized',
          'forbidden',
          'rate_limited',
          'provider_unavailable',
          'invalid_response',
          'timeout',
          'network',
          'browser_context',
        ].includes(area.failure))
    )
      throw new Error('Ungültiger Abruffehler');
    if (area.retryAfter !== undefined) text(area.retryAfter, 64);
  }
  if (
    snapshot.publicationFieldNames !== undefined &&
    (!Array.isArray(snapshot.publicationFieldNames) ||
      snapshot.publicationFieldNames.length > 400 ||
      snapshot.publicationFieldNames.some(
        (name) => typeof name !== 'string' || !/^[a-z0-9_.]{1,80}$/.test(name),
      ))
  )
    throw new Error('Ungültige Feldnamen');
  if (
    snapshot.sourceRequestCount !== undefined &&
    (typeof snapshot.sourceRequestCount !== 'number' ||
      !Number.isSafeInteger(snapshot.sourceRequestCount) ||
      snapshot.sourceRequestCount < 0)
  )
    throw new Error('Ungültige Abrufanzahl');
  if (snapshot.rejectedSaleIds !== undefined) {
    if (!Array.isArray(snapshot.rejectedSaleIds) || snapshot.rejectedSaleIds.length > 20000)
      throw new Error('Ungültige Verkaufskennungen');
    snapshot.rejectedSaleIds.forEach(identifier);
  }
  if (
    snapshot.browserReadFailures !== undefined &&
    (!Array.isArray(snapshot.browserReadFailures) ||
      snapshot.browserReadFailures.length > 8 ||
      snapshot.browserReadFailures.some(
        (failure) =>
          typeof failure !== 'string' ||
          ![
            'navigation',
            'navigation_interrupted',
            'navigation_aborted',
            'timeout',
            'network',
            'closed',
            'script',
            'unknown',
          ].includes(failure),
      ))
  )
    throw new Error('Ungültige Browserdiagnose');
  if (
    snapshot.sourceReadFailures !== undefined &&
    (!Array.isArray(snapshot.sourceReadFailures) ||
      snapshot.sourceReadFailures.length > 8 ||
      snapshot.sourceReadFailures.some((failure) => !isVintedSourceReadFailure(failure)))
  )
    throw new Error('Ungültige Anbieterdiagnose');
  if (
    snapshot.listingReadFailures !== undefined &&
    (!Array.isArray(snapshot.listingReadFailures) ||
      snapshot.listingReadFailures.length > 10 ||
      !snapshot.listingReadFailures.every((step) => vintedListingReadSteps.includes(step)))
  )
    throw new Error('Ungültige Inseratdiagnose');
  return snapshot;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
