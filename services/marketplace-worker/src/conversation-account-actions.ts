import {
  required,
  type AccountActionHandlers,
  type AccountActionRun,
} from './marketplace-account-action-context.ts';
import type {
  VintedAccountImport,
  VintedImportAreaResult,
} from './vinted-account-import-contracts.ts';

/**
 * Ein Gesprächsabruf liest zwangsläufig das ganze Postfach. Gespeichert werden darf aber nur das
 * angefragte Gespräch: Die Datenbank lehnt auftragsgebundene Importe mit fremden Einträgen ab.
 * Listen gelten deshalb höchstens als Teilstand, sonst würden fehlende Einträge gelöscht.
 */
function restrictVintedImportToConversation(
  read: VintedAccountImport,
  conversationExternalId: string,
): VintedAccountImport {
  const partial = (area: VintedImportAreaResult): VintedImportAreaResult =>
    area.status === 'complete' ? { ...area, status: 'partial' } : area;
  const conversation = read.entries.find(
    (entry) => entry.kind === 'conversation' && entry.externalId === conversationExternalId,
  );
  const confirmedSaleId =
    conversation?.body['saleTrackingVersion'] === 3 &&
    conversation.body['detailCheckedAt'] === read.observedAt &&
    conversation.body['saleSellerId'] === read.identity.id
      ? conversation.body['saleTransactionId']
      : null;
  const {
    rejectedSaleIds: _rejectedSaleIds,
    favoriteEvents: _favoriteEvents,
    nativeFavoriteEvents: _nativeFavoriteEvents,
    sellingCategories: _sellingCategories,
    categoryFields: _categoryFields,
    inboxEvents,
    ...rest
  } = read;
  return {
    ...rest,
    entries: read.entries.filter(
      (entry) =>
        entry.kind === 'profile' ||
        (entry.kind === 'conversation' && entry.externalId === conversationExternalId) ||
        (entry.kind === 'message' && entry.parentExternalId === conversationExternalId) ||
        (entry.kind === 'sale' &&
          entry.externalId === confirmedSaleId &&
          entry.body['externalConversationId'] === conversationExternalId &&
          entry.body['sellerId'] === read.identity.id),
    ),
    areas: {
      ...read.areas,
      publications: partial(read.areas.publications),
      conversations: partial(read.areas.conversations),
      messages: partial(read.areas.messages),
      sales: partial(read.areas.sales),
    },
    ...(inboxEvents
      ? {
          inboxEvents: {
            ...inboxEvents,
            events: inboxEvents.events.filter(
              (event) => event.externalConversationId === conversationExternalId,
            ),
            complete: false,
            coveredConversationIds: inboxEvents.coveredConversationIds.filter(
              (id) => id === conversationExternalId,
            ),
          },
        }
      : {}),
  };
}

async function readConversation({
  account,
  external,
  payload: p,
  scope,
  sessionId,
  browser,
  authorize,
  imports,
}: AccountActionRun) {
  const previous = await imports.conversationVersions(scope, sessionId);
  const read = await required(browser.importAccount)(
    authorize,
    undefined,
    previous,
    { accountId: account, externalId: external },
    [],
  );
  if (
    read.identity.id !== account ||
    !read.entries.some(
      (entry) =>
        entry.kind === 'conversation' &&
        entry.externalId === external &&
        entry.body['detailCheckedAt'] === read.observedAt,
    )
  )
    throw new Error('Gespräch nicht bestätigt');
  await authorize();
  await imports.write(scope, sessionId, restrictVintedImportToConversation(read, external));
  return { conversationId: p.conversationId, observedAt: read.observedAt };
}

export const conversationAccountActions: AccountActionHandlers = {
  conversations_read: readConversation,
};
