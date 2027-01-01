import {
  isMarketplaceInboxNotificationKind,
  marketplaceInboxEventMaxBytes,
} from '../../../supabase/functions/_shared/marketplace-inbox-notification-kinds.mjs';
import { parseVintedSellingTree } from '../../../supabase/functions/_shared/vinted-selling-tree.mjs';
import { accountIdentity, commandRecord, identifier, text } from './browser-action-input.ts';
import { isVintedAccountBanState } from './vinted-account-ban.ts';
import { isVintedSourceReadFailure } from './vinted-account-import-errors.ts';
import { parseVintedAccountRestrictionProbe } from './vinted-account-restriction-probe.ts';
import { isMessagingId } from './vinted-inbox-events.ts';
import { parseVintedListingCategoryFields } from './vinted-listing-contracts.ts';
import { vintedListingReadSteps } from './vinted-listing-read-error.ts';
import {
  isVintedNegotiationEvent,
  isVintedNegotiationOffer,
} from './vinted-negotiation-contracts.ts';
import { isVintedWalletBalance } from './vinted-wallet-balance.ts';

/** Prüft den vollständigen Kontoabruf aus der Sitzung, bevor er gespeichert wird. */
export function parseVintedAccountImportSnapshot(input: unknown) {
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
  accountIdentity(snapshot.identity);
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
    if (body.buyerConversationId !== undefined) {
      if (
        entry.kind !== 'conversation' ||
        identifier(body.buyerConversationId) !== entry.externalId ||
        identifier(body.partnerId) === commandRecord(snapshot.identity).id ||
        body.saleTransactionId != null ||
        body.saleSellerId != null
      )
        throw new Error('Ungültige Käuferzuordnung');
      identifier(body.itemId);
    }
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
