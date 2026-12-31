import { parseVintedAccountBan } from './vinted-account-ban.ts';
import type {
  VintedAccountImport,
  VintedConversationReadTarget,
  VintedConversationVersion,
  VintedImportAreas,
  VintedImportEntry,
  VintedStageProgress,
} from './vinted-account-import-contracts.ts';
import { atImportStage } from './vinted-account-import-errors.ts';
import { readVintedAccountRestrictionFields } from './vinted-account-restriction-probe.ts';
import { parseVintedAccountIdentity, type VintedAccountIdentity } from './vinted-browser-reader.ts';
import { readVintedConversationDetails } from './vinted-conversation-detail-read.ts';
import {
  applyConversationDetail,
  applyLatestMessage,
  vintedConversationEntries,
} from './vinted-conversation-import.ts';
import { readVintedConversationList } from './vinted-conversation-list-read.ts';
import { VintedDirectReader } from './vinted-direct-reader.ts';
import { vintedMessageEntries } from './vinted-message-import.ts';
import {
  readBrowserProfile,
  readVintedFeedback,
  readVintedWallet,
  vintedProfileEntry,
} from './vinted-profile-import.ts';
import type { VintedPublicationVersion } from './vinted-publication-age.ts';
import {
  applyPublicationDetails,
  readVintedPublicationDetails,
} from './vinted-publication-detail-read.ts';
import { readVintedWardrobe, vintedPublicationEntries } from './vinted-publication-import.ts';
import { identifierOrNull, recordOrNull, vintedFieldNames } from './vinted-response-values.ts';
import {
  addVintedSaleEntry,
  rejectedVintedSaleId,
  vintedPurchaseEntry,
} from './vinted-sale-import.ts';
import { vintedSessionRenewalWaitMs } from './vinted-session-renewal.ts';
import {
  readVintedJson,
  type SourceReadContext,
  type VintedListRead,
  type VintedReadSource,
} from './vinted-source-read.ts';

/** Nur Felder aus den beobachteten Vinted-Antworten verlassen den Browser. */
export function parseVintedAccountImport(
  identity: VintedAccountIdentity,
  profileValue: unknown,
  itemValues: unknown[],
  conversationValues: unknown[],
  detailValues: unknown[],
  observedAt: string,
  previousConversations: VintedConversationVersion[] = [],
  feedbackValues: unknown[] = [],
  areas: VintedImportAreas = {
    profile: { status: 'complete' },
    publications: { status: 'complete' },
    conversations: { status: 'complete' },
    messages: { status: 'partial' },
    sales: { status: 'partial' },
    feedback: { status: 'complete' },
  },
): VintedAccountImport {
  const user = recordOrNull(recordOrNull(profileValue)?.['user']);
  if (identifierOrNull(user?.['id']) !== identity.id)
    throw new Error('Vinted-Konto stimmt nicht überein');
  const previousById = new Map(previousConversations.map((entry) => [entry.externalId, entry]));
  const profileEntry = vintedProfileEntry(identity, user, feedbackValues, observedAt);
  if (areas.feedback.status === 'failed') delete profileEntry.body['feedbacks'];
  const conversationEntries = new Map(
    vintedConversationEntries(
      conversationValues,
      previousById,
      observedAt,
      identity.id,
      detailValues,
    ).map((entry) => [entry.externalId, entry]),
  );
  const entries: VintedImportEntry[] = [
    profileEntry,
    ...vintedPublicationEntries(identity.id, itemValues, observedAt),
    ...conversationEntries.values(),
  ];
  const rejectedSaleIds = new Set<string>();
  const messageIds = new Set<string>();
  for (const raw of detailValues) {
    const detail = recordOrNull(raw);
    const conversation = recordOrNull(detail?.['conversation']);
    const conversationId = identifierOrNull(conversation?.['id']);
    const conversationEntry = conversationEntries.get(conversationId ?? '');
    if (!conversationId || !conversationEntry) continue;
    const previous = previousById.get(conversationId);
    const transaction = recordOrNull(recordOrNull(detail?.['transaction'])?.['transaction']);
    applyConversationDetail(conversationEntry, conversation, observedAt);
    const messages = vintedMessageEntries(
      conversation,
      conversationId,
      identity.id,
      observedAt,
      messageIds,
    );
    applyLatestMessage(conversationEntry, messages, previous);
    entries.push(...messages);
    const purchase = vintedPurchaseEntry(
      transaction,
      conversation,
      conversationId,
      identity.id,
      observedAt,
    );
    if (purchase) entries.push(purchase);
    const rejectedSaleId = rejectedVintedSaleId(conversation, transaction, identity.id);
    if (rejectedSaleId) rejectedSaleIds.add(rejectedSaleId);
    addVintedSaleEntry(
      entries,
      conversationEntry,
      detail,
      transaction,
      previous,
      identity.id,
      observedAt,
    );
  }
  const publicationFieldNames = vintedFieldNames(
    itemValues.map(recordOrNull).find(Boolean) ?? null,
  );
  return {
    identity,
    observedAt,
    entries,
    areas,
    rejectedSaleIds: [...rejectedSaleIds],
    ...(publicationFieldNames.length ? { publicationFieldNames } : {}),
  };
}

/**
 * Liest ein angemeldetes Konto ein: erst Profil und Inserate, dann Gespräche mit ihren
 * Verkäufen, zuletzt Bewertungen und Geldbeutel.
 */
export async function readVintedAccountImport(
  page: VintedReadSource,
  authorize: () => Promise<void>,
  onStage?: (
    stage: 'profile' | 'publications' | 'conversations' | 'sales',
    progress?: VintedStageProgress,
  ) => Promise<void>,
  previousConversations: VintedConversationVersion[] = [],
  requestedConversation?: VintedConversationReadTarget,
  options: {
    sessionRenewalWaitMs?: number;
    previousPublications?: VintedPublicationVersion[];
  } = {},
): Promise<VintedAccountImport> {
  const sessionRenewalWaitMs = options.sessionRenewalWaitMs ?? vintedSessionRenewalWaitMs;
  const reads: SourceReadContext = { count: 0, authorize, browserFailures: [], sourceFailures: [] };
  await atImportStage('navigation', async () => {
    if (page instanceof VintedDirectReader) return;
    try {
      if (new URL(page.url()).origin === 'https://www.vinted.de') return;
    } catch {
      // Ein leerer Starttab benötigt zuerst die Vinted-Seite.
    }
    await page.goto('https://www.vinted.de/', { waitUntil: 'domcontentloaded', timeout: 20_000 });
  });
  const profile = await atImportStage('profile', async () => {
    await onStage?.('profile');
    await authorize();
    // Bei abgelehnter Anmeldung übernimmt der Browser die Erneuerung.
    return page instanceof VintedDirectReader
      ? readVintedJson(page, '/api/v2/users/current', reads)
      : readBrowserProfile(page, authorize, reads, sessionRenewalWaitMs);
  });
  const identity = await atImportStage('identity', async () => {
    const account = parseVintedAccountIdentity(profile);
    if (!account) throw new Error('Vinted-Anmeldung nicht bestätigt');
    if (requestedConversation && account.id !== requestedConversation.accountId)
      throw new Error('Vinted-Konto stimmt nicht überein');
    return account;
  });
  const accountBan = parseVintedAccountBan(profile);
  const accountRestrictionProbe = readVintedAccountRestrictionFields(profile);
  const isAccountBanned = accountBan?.banned === true;
  const isFullImport = !requestedConversation && !isAccountBanned;
  const startedAt = new Date().toISOString();
  if (isFullImport) await onStage?.('publications');
  // Beim Öffnen eines Gesprächs oder bei einer Vinted-Kontosperre bleiben gespeicherte
  // Inserate und Bewertungen als Teilstand erhalten, während Postfach und Geldbeutel weiterlaufen.
  const skippedList = (): VintedListRead => ({ values: [], result: { status: 'partial' } });
  const items = isFullImport
    ? await readVintedWardrobe(
        page,
        identity.id,
        reads,
        (progress) => onStage?.('publications', progress) ?? Promise.resolve(),
      )
    : skippedList();
  const publicationDetails = await readVintedPublicationDetails(
    page,
    identity.id,
    items.values,
    options.previousPublications ?? [],
    startedAt,
    reads,
  );
  await onStage?.('conversations');
  const conversations = await readVintedConversationList(
    page,
    reads,
    previousConversations,
    requestedConversation,
    (progress) => onStage?.('conversations', progress) ?? Promise.resolve(),
  );
  const areas: VintedImportAreas = {
    profile: { status: 'complete' },
    publications: items.result,
    conversations: conversations.result,
    // Details stammen aus sicher lesbaren Gesprächen, nicht aus einem vollständigen Ereignisfeed.
    messages: {
      status: conversations.result.status === 'failed' ? 'failed' : 'partial',
      ...(conversations.result.failure ? { failure: conversations.result.failure } : {}),
    },
    sales: {
      status: conversations.result.status === 'failed' ? 'failed' : 'partial',
      ...(conversations.result.failure ? { failure: conversations.result.failure } : {}),
    },
    feedback: { status: 'failed' },
  };
  const { details, eventBatches, detailAttempts, observedAt } = await readVintedConversationDetails(
    {
      source: page,
      reads,
      list: conversations,
      areas,
      accountId: identity.id,
      isAccountBanned,
      requestedConversation,
      observedAt: startedAt,
    },
  );
  const feedbacks = isFullImport
    ? await readVintedFeedback(page, identity.id, reads)
    : skippedList();
  areas.feedback = feedbacks.result;
  const wallet = requestedConversation ? null : await readVintedWallet(page, reads, observedAt);
  return atImportStage('parse', async () => {
    await onStage?.('sales');
    const snapshot = parseVintedAccountImport(
      identity,
      profile,
      items.values,
      conversations.values,
      details,
      observedAt,
      previousConversations,
      feedbacks.values,
      areas,
    );
    for (const entry of snapshot.entries) {
      if (entry.kind === 'publication')
        applyPublicationDetails(entry, publicationDetails, observedAt);
      const detailAttemptedAt =
        entry.kind === 'conversation' ? detailAttempts.get(entry.externalId) : undefined;
      if (detailAttemptedAt !== undefined) entry.body['detailAttemptedAt'] = detailAttemptedAt;
    }
    return {
      ...snapshot,
      ...(accountBan ? { accountBan } : {}),
      ...(accountRestrictionProbe ? { accountRestrictionProbe } : {}),
      inboxEvents: {
        version: 1,
        observedAt,
        events: eventBatches.flatMap((batch) => batch.events),
        complete:
          conversations.result.status === 'complete' &&
          (eventBatches.length > 0 || conversations.values.length === 0) &&
          eventBatches.every((batch) => batch.complete),
        coveredConversationIds: eventBatches.flatMap((batch) => batch.coveredConversationIds),
      },
      ...(wallet ? { wallet } : {}),
      sourceRequestCount: reads.count,
      ...(reads.browserFailures.length ? { browserReadFailures: reads.browserFailures } : {}),
      ...(reads.sourceFailures.length ? { sourceReadFailures: reads.sourceFailures } : {}),
    };
  });
}
