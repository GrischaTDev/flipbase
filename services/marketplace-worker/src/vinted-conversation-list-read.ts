import type {
  VintedConversationReadTarget,
  VintedConversationVersion,
  VintedImportAreaResult,
  VintedStageProgress,
} from './vinted-account-import-contracts.ts';
import { atImportStage } from './vinted-account-import-errors.ts';
import {
  createInboxReader,
  isMessagingId,
  readMessagingConversation,
} from './vinted-inbox-events.ts';
import { identifierOrNull, recordOrNull } from './vinted-response-values.ts';
import {
  areaReadFailure,
  readListPages,
  readVintedJson,
  type SourceReadContext,
  type VintedReadSource,
} from './vinted-source-read.ts';

/** Beim Erst-Abgleich großer Postfächer gelesene Seiten. */
const maxInitialConversationPages = 5;

/** Postfach eines Kontos mit der Zuordnung von Vinteds Nachrichtenkennungen zu Gesprächsnummern. */
export interface VintedConversationList {
  values: unknown[];
  result: VintedImportAreaResult;
  readonly previousById: ReadonlyMap<string, VintedConversationVersion>;
  /** Nachrichtenkennung zu Gesprächsnummer. */
  readonly mappedIds: ReadonlyMap<string, string>;
  /** Gesprächsnummer zu Nachrichtenkennung. */
  readonly messagingIds: ReadonlyMap<string, string>;
  readonly inboxPages: ReadonlyMap<string, number>;
  /** Beim Zuordnen bereits gelesene Gespräche. */
  readonly preparedDetails: ReadonlyMap<string, unknown>;
  readonly readInbox: ReturnType<typeof createInboxReader>;
  /** Beginn des Zeitrahmens für Einzelabrufe. */
  readonly detailReadsStartedAt: number;
  readonly detailReadCount: number;
}

/** Liest das Postfach und bestätigt neue Gespräche über ihren Einzelabruf. */
export async function readVintedConversationList(
  source: VintedReadSource,
  reads: SourceReadContext,
  previousConversations: VintedConversationVersion[],
  requestedConversation: VintedConversationReadTarget | undefined,
  onProgress: (progress: VintedStageProgress) => Promise<void>,
): Promise<VintedConversationList> {
  const readInbox = createInboxReader((url) => readVintedJson(source, url, reads));
  const previousById = new Map(previousConversations.map((entry) => [entry.externalId, entry]));
  const inboxPages = new Map<string, number>();
  const mappedIds = new Map(
    previousConversations.flatMap((v) =>
      v.messagingId ? [[v.messagingId, v.externalId] as const] : [],
    ),
  );
  const messagingIds = new Map<string, string>();
  const preparedDetails = new Map<string, unknown>();
  const needsRequestedMapping =
    !!requestedConversation && !previousById.get(requestedConversation.externalId)?.messagingId;
  const conversations = await readListPages(
    source,
    async (number) => {
      const response = await readInbox(number);
      if (!response && reads.sourceFailures.length < 8)
        reads.sourceFailures.push({ area: 'inbox', issue: 'inbox_shape' });
      const rows = response?.['conversations'];
      if (Array.isArray(rows))
        for (const row of rows) {
          const key = recordOrNull(row)?.['id'];
          if (isMessagingId(key)) inboxPages.set(key, number);
        }
      return response;
    },
    'conversations',
    reads.authorize,
    'conversations',
    reads,
    requestedConversation
      ? previousById.get(requestedConversation.externalId)?.messagingId
      : undefined,
    {
      // Beim Erst-Abgleich großer Postfächer (~2.000 Chats) zuerst die aktuellsten 5 Seiten
      // übernehmen, damit Vinteds 429-Limit nicht ausgelöst wird.
      ...(previousConversations.length === 0 && !requestedConversation
        ? { maxPages: maxInitialConversationPages, treatLimitAsPartial: true }
        : needsRequestedMapping
          ? { maxPages: 5 }
          : {}),
      onProgress,
    },
  );
  // Die Liste enthält nur UUIDs. Die alte Nummer kommt aus dem Detail desselben
  // Gesprächs. Unvollständig zugeordnete Listen dürfen nie den Bestand bereinigen.
  const detailReadsStartedAt = Date.now();
  let detailReadCount = 0;
  const resolved: unknown[] = [];
  const seenIds = new Set<string>();
  for (const raw of conversations.values) {
    const row = recordOrNull(raw);
    const key = row?.['id'];
    if (!isMessagingId(key)) continue;
    let id = mappedIds.get(key);
    if (
      !id &&
      (!requestedConversation || needsRequestedMapping) &&
      !reads.blocked &&
      (needsRequestedMapping ||
        row?.['unread'] === false ||
        identifierOrNull(recordOrNull(row?.['opposite_user'])?.['id'])) &&
      detailReadCount < 10 &&
      Date.now() - detailReadsStartedAt < 45_000
    ) {
      detailReadCount++;
      await atImportStage('messages', reads.authorize);
      try {
        const detail = await readMessagingConversation(
          (url) => readVintedJson(source, url, reads),
          key,
          (path) => readVintedJson(source, path, reads),
        );
        id = identifierOrNull(detail?.conversation['id']) ?? undefined;
        if (id && detail) {
          const previous = previousById.get(id);
          if (previous?.messagingId && previous.messagingId !== key) id = undefined;
          else if (preparedDetails.has(id)) id = undefined;
          else preparedDetails.set(id, detail);
        }
        if (!id) {
          conversations.result = { status: 'partial', failure: 'invalid_response' };
          if (reads.sourceFailures.length < 8)
            reads.sourceFailures.push({ area: 'messages', issue: 'conversation_shape' });
        }
      } catch (error) {
        conversations.result = areaReadFailure('messages', error, true);
      }
    }
    if (!id || seenIds.has(id)) {
      if (!conversations.result.failure)
        conversations.result = id
          ? { status: 'partial', failure: 'invalid_response' }
          : { status: 'partial' };
      continue;
    }
    seenIds.add(id);
    mappedIds.set(key, id);
    messagingIds.set(id, key);
    inboxPages.set(id, inboxPages.get(key) ?? 1);
    resolved.push({ ...row, id, messagingId: key });
    if (needsRequestedMapping && id === requestedConversation!.externalId) break;
  }
  conversations.values = resolved;
  return {
    ...conversations,
    previousById,
    mappedIds,
    messagingIds,
    inboxPages,
    preparedDetails,
    readInbox,
    detailReadsStartedAt,
    detailReadCount,
  };
}
