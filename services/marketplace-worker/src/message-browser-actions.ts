import type {
  MarketplaceFavoriteMessageCommand,
  MarketplaceFavoriteOfferCommand,
  MarketplaceMessageCommand,
} from '../../../supabase/functions/_shared/marketplace-message-contracts.d.ts';
import type { BrowserActionDefinitions, RunBrowserAction } from './browser-action-contracts.ts';
import { commandRecord, identifier, required, text } from './browser-action-input.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import { isValidVintedMessageCommand } from './vinted-browser-messages.ts';
import {
  isConfirmedNegotiationOffer,
  isVintedNegotiationCommand,
  isVintedNegotiationOffer,
  isVintedNegotiationResult,
} from './vinted-negotiation-contracts.ts';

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

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sendResult(
  name: 'sendMessage' | 'sendFavoriteMessage' | 'sendFavoriteOffer',
  input: unknown,
) {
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
    !['sent', 'failed', 'outcome_unknown', ...(name === 'sendMessage' ? [] : ['skipped'])].includes(
      String(result.outcome),
    )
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

/** Nachrichten, Preisverhandlungen und Favoriten. */
export const messageBrowserActions = {
  sendMessage: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.sendMessage)(
        identifier(argumentsList[0]),
        messageCommand(argumentsList[1]),
        authorize,
      );
    },
    checkResult: (input) => sendResult('sendMessage', input),
  },
  sendNegotiation: {
    argumentCounts: [4],
    async execute(browser, argumentsList, { authorize }) {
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
    },
    checkResult(input) {
      if (!isVintedNegotiationResult(input)) throw new Error('Ungültiges Verhandlungsergebnis');
      return input;
    },
  },
  readFavoriteEvents: {
    argumentCounts: [1, 2],
    async execute(browser, argumentsList, { authorize }) {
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
    },
    checkResult(input) {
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
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            event.externalId,
          ) ||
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
    },
  },
  sendFavoriteMessage: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize }) {
      return required(browser.sendFavoriteMessage)(
        identifier(argumentsList[0]),
        favoriteCommand(argumentsList[1], false),
        authorize,
      );
    },
    checkResult: (input) => sendResult('sendFavoriteMessage', input),
  },
  sendFavoriteOffer: {
    argumentCounts: [2],
    async execute(browser, argumentsList, { authorize, confirmPrice }) {
      return required(browser.sendFavoriteOffer)(
        identifier(argumentsList[0]),
        favoriteCommand(argumentsList[1], true),
        authorize,
        confirmPrice,
      );
    },
    checkResult: (input) => sendResult('sendFavoriteOffer', input),
  },
} satisfies BrowserActionDefinitions;

export const messageBrowserRequests = (run: RunBrowserAction) =>
  ({
    sendMessage: async (account, command, authorize) =>
      (await run('sendMessage', [account, command], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['sendMessage']>>
      >,
    sendNegotiation: async (account, command, sourceOffer, confirmedOffer, authorize) =>
      (await run(
        'sendNegotiation',
        [account, command, sourceOffer, confirmedOffer],
        authorize,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['sendNegotiation']>>>,
    readFavoriteEvents: async (account, authorize, readOptions) =>
      (await run(
        'readFavoriteEvents',
        readOptions ? [account, readOptions] : [account],
        authorize,
      )) as Awaited<ReturnType<NonNullable<BrowserInfo['readFavoriteEvents']>>>,
    sendFavoriteMessage: async (account, command, authorize) =>
      (await run('sendFavoriteMessage', [account, command], authorize)) as Awaited<
        ReturnType<NonNullable<BrowserInfo['sendFavoriteMessage']>>
      >,
    sendFavoriteOffer: async (account, command, authorize, confirmPrice) =>
      (await run('sendFavoriteOffer', [account, command], authorize, { confirmPrice })) as Awaited<
        ReturnType<NonNullable<BrowserInfo['sendFavoriteOffer']>>
      >,
  }) satisfies Partial<BrowserInfo>;
