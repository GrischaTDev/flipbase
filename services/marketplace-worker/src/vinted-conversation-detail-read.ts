import type { MarketplaceInboxEventBatch } from '../../../supabase/functions/_shared/marketplace-inbox-event-contracts.d.ts';
import type {
  VintedConversationReadTarget,
  VintedImportAreas,
} from './vinted-account-import-contracts.ts';
import {
  atImportStage,
  VintedImportReadError,
  VintedImportRequestError,
} from './vinted-account-import-errors.ts';
import { isSalePreview, isUnavailableItemText } from './vinted-conversation-import.ts';
import type { VintedConversationList } from './vinted-conversation-list-read.ts';
import {
  completePartnerProfile,
  createInboxReader,
  isMessagingId,
  parseVintedInboxEvents,
  readMessagingConversation,
} from './vinted-inbox-events.ts';
import { dateOrFallback, identifierOrNull, recordOrNull } from './vinted-response-values.ts';
import { readVintedConversationSale } from './vinted-sale-import.ts';
import {
  areaReadFailure,
  readListPages,
  readVintedJson,
  type SourceReadContext,
  type VintedReadSource,
} from './vinted-source-read.ts';

function isPermanentlyUnavailableConversation(error: VintedImportRequestError): boolean {
  const failure = error.sourceReadFailure;
  return (
    failure?.area === 'messages' &&
    failure.issue === 'http_status' &&
    (failure.status === 404 || failure.status === 410)
  );
}

function isVintedPortalConversation(relation: Record<string, unknown> | null): boolean {
  const messages = relation?.['messages'];
  return (
    Array.isArray(messages) &&
    messages.some((message) => recordOrNull(message)?.['entity_type'] === 'portal_message')
  );
}

interface ConversationDetailReadOptions {
  readonly source: VintedReadSource;
  readonly reads: SourceReadContext;
  readonly list: VintedConversationList;
  /** Abrufstörungen werden hier je Bereich vermerkt. */
  readonly areas: VintedImportAreas;
  readonly accountId: string;
  readonly isAccountBanned: boolean;
  readonly requestedConversation: VintedConversationReadTarget | undefined;
  readonly observedAt: string;
}

export interface VintedConversationDetails {
  readonly details: unknown[];
  readonly eventBatches: MarketplaceInboxEventBatch[];
  /** Zeitpunkt des letzten Versuchs je Gespräch, auch ohne Erfolg. */
  readonly detailAttempts: ReadonlyMap<string, string>;
  /** Verschiebt sich, wenn während des Abrufs neue Meldungen eingegangen sind. */
  readonly observedAt: string;
}

/** Liest ausgewählte Gespräche vollständig ein, ohne ungelesene Chats als gelesen zu markieren. */
export async function readVintedConversationDetails(
  options: ConversationDetailReadOptions,
): Promise<VintedConversationDetails> {
  const { source, reads, list, areas, accountId, isAccountBanned, requestedConversation } = options;
  let observedAt = options.observedAt;
  const details: unknown[] = [];
  const eventBatches: MarketplaceInboxEventBatch[] = [];
  const detailAttempts = new Map<string, string>();
  const missingConversations = new Map<string, VintedImportRequestError>();
  const canReadDetail = () =>
    !reads.blocked &&
    (requestedConversation !== undefined || Date.now() - list.detailReadsStartedAt < 45_000);
  let detailReads = list.detailReadCount;
  if (
    requestedConversation &&
    !list.values.some(
      (conversation) =>
        identifierOrNull(recordOrNull(conversation)?.['id']) === requestedConversation.externalId,
    )
  )
    throw new VintedImportReadError('messages', new VintedImportRequestError('invalid_response'));
  const candidates = conversationDetailCandidates(
    list,
    accountId,
    requestedConversation !== undefined,
  );
  const detailReadLimit =
    candidates.filter((candidate) => candidate.needsCatchUp).length > 5 ? 10 : 5;
  let stopUnreadDetailReads = false;
  for (const { id, wasUnread, partnerId, previous, skipForCache } of candidates) {
    if (requestedConversation && id !== requestedConversation.externalId) continue;
    const prepared = list.preparedDetails.has(id);
    if (!requestedConversation && !prepared && (detailReads >= detailReadLimit || !canReadDetail()))
      continue;
    if (!requestedConversation && skipForCache && !list.preparedDetails.has(id)) continue;
    if (!requestedConversation && wasUnread && stopUnreadDetailReads) continue;
    await atImportStage('messages', reads.authorize);
    if (!requestedConversation && !prepared && !canReadDetail()) continue;
    if (!prepared) detailReads++;
    detailAttempts.set(id, new Date(Date.now()).toISOString());
    let conversation: unknown;
    try {
      conversation = await readConversationDetail(source, reads, list, id);
    } catch (error) {
      if (requestedConversation) throw new VintedImportReadError('messages', error);
      if (error instanceof VintedImportRequestError && error.reason === 'invalid_response') {
        missingConversations.set(id, error);
        continue;
      }
      areas.messages = areaReadFailure('messages', error, true);
      areas.sales = areaReadFailure('transaction', error, true);
      continue;
    }
    const detailObservedAt = new Date().toISOString();
    const relation = recordOrNull(recordOrNull(conversation)?.['conversation']);
    if (!requestedConversation && wasUnread) {
      await atImportStage('messages', reads.authorize);
      let check: Record<string, unknown> | null;
      try {
        check = await list.readInbox(list.inboxPages.get(id) ?? 1);
      } catch (error) {
        if (!isAccountBanned) throw error;
        areas.messages = areaReadFailure('messages', error, true);
        stopUnreadDetailReads = true;
        continue;
      }
      const issue = unreadConversationIssue(
        check,
        relation,
        list.messagingIds.get(id),
        partnerId,
        isAccountBanned,
      );
      if (issue) {
        // Liste und Detail können zeitlich auseinanderliegen. Den bisherigen Chat unverändert lassen.
        if (reads.sourceFailures.length < 8) reads.sourceFailures.push({ area: 'messages', issue });
        list.values = list.values.filter(
          (value) => identifierOrNull(recordOrNull(value)?.['id']) !== id,
        );
        list.result.status = 'partial';
        if (!areas.messages.failure) areas.messages.failure = 'invalid_response';
        stopUnreadDetailReads = true;
        continue;
      }
    }
    // Während des Abrufs eingegangene Meldungen zählen bereits vor dem Zwischenspeichern
    // des Gesprächs. Die spätere Ungelesen-Prüfung verschiebt die Zeitgrenze nicht.
    const batch = parseVintedInboxEvents(conversation, accountId, detailObservedAt);
    eventBatches.push(batch);
    if (batch.events.some((event) => event.occurredAt > observedAt)) observedAt = detailObservedAt;
    const sale = await readVintedConversationSale({
      source,
      reads,
      areas,
      accountId,
      conversationId: id,
      messagingId: list.messagingIds.get(id),
      relation,
      previous,
      hasSoldEvent: batch.events.some((event) => event.notificationKind === 'sale_sold'),
      isRequested: requestedConversation !== undefined,
      observedAt,
      canReadDetail,
    });
    const partner = recordOrNull(relation?.['opposite_user']);
    if (
      requestedConversation &&
      !reads.blocked &&
      partnerId &&
      identifierOrNull(partner?.['id']) === partnerId
    ) {
      await completePartnerProfile(partner, accountId, async (path) => {
        await atImportStage('messages', reads.authorize);
        try {
          return await readVintedJson(source, path, reads);
        } catch (error) {
          if (error instanceof VintedImportRequestError) return null;
          throw error;
        }
      });
    }
    details.push({ ...recordOrNull(conversation), ...sale });
  }
  if (missingConversations.size)
    await confirmMissingConversations(source, reads, list, areas, missingConversations);
  return { details, eventBatches, detailAttempts, observedAt };
}

/** Reihenfolge der Einzelabrufe: neue Verkäufe zuerst, danach die am längsten ungeprüften Chats. */
function conversationDetailCandidates(
  list: VintedConversationList,
  accountId: string,
  isRequested: boolean,
) {
  const candidateIds = new Set<string>();
  return list.values
    .flatMap((raw) => {
      const conversation = recordOrNull(raw);
      const id = identifierOrNull(conversation?.['id']);
      const wasUnread = conversation?.['unread'] === true;
      const partnerId = identifierOrNull(recordOrNull(conversation?.['opposite_user'])?.['id']);
      if (
        !id ||
        candidateIds.has(id) ||
        (!isRequested && conversation?.['unread'] !== false && (!wasUnread || !partnerId))
      )
        return [];
      candidateIds.add(id);
      const previous = list.previousById.get(id);
      const sourceUpdatedAt = dateOrFallback(conversation?.['updated_at'], '');
      const sameSource = !!sourceUpdatedAt && previous?.sourceUpdatedAt === sourceUpdatedAt;
      const now = Date.now();
      const pastTime = (value: string | null | undefined) => {
        const timestamp = Date.parse(value ?? '');
        return Number.isFinite(timestamp) && timestamp <= now ? timestamp : 0;
      };
      const checkedAt = sameSource ? pastTime(previous?.detailCheckedAt) : 0;
      // Ohne Anbieterversion zählt nur der Versuch für die Rotation, niemals eine Cachebestätigung.
      const attemptedAt =
        sameSource || !sourceUpdatedAt ? pastTime(previous?.detailAttemptedAt) : 0;
      const unavailablePreview = isUnavailableItemText(previous?.text);
      const salePreview = isSalePreview(conversation?.['description']);
      const needsSaleRecheck =
        previous?.saleTrackingVersion === 2 &&
        ((previous.saleSellerId === accountId && !!previous.saleTransactionId) ||
          (previous.messagingId && !previous.saleTransactionId)) &&
        (salePreview || isSalePreview(previous.text));
      const freshlyChecked =
        sameSource &&
        (previous?.saleTrackingVersion === 3 ||
          (previous?.saleTrackingVersion === 2 && !needsSaleRecheck)) &&
        !unavailablePreview &&
        checkedAt > 0 &&
        now - checkedAt < 24 * 60 * 60 * 1000;
      // Ein neuer Verkauf nutzt einen vorhandenen Detailplatz. Die Vorschau ist kein Verkaufsbeleg.
      const newSalePreview = salePreview && !checkedAt && !attemptedAt;
      return [
        {
          id,
          wasUnread,
          partnerId,
          previous,
          skipForCache: !wasUnread && freshlyChecked,
          // Ungelesene Chats werden weiter gegengeprüft; eine frische Prüfung ist kein Rückstand.
          needsCatchUp: !freshlyChecked,
          // Fehlversuche derselben Version rotieren mit den alten Prüfungen, ohne Erfolg zu belegen.
          priority: newSalePreview ? -1 : attemptedAt || (checkedAt && !unavailablePreview) ? 1 : 0,
          checkedAt: Math.max(checkedAt, attemptedAt),
        },
      ];
    })
    .sort((left, right) => left.priority - right.priority || left.checkedAt - right.checkedAt);
}

async function readConversationDetail(
  source: VintedReadSource,
  reads: SourceReadContext,
  list: VintedConversationList,
  id: string,
): Promise<unknown> {
  const conversation =
    list.preparedDetails.get(id) ??
    (await readMessagingConversation(
      (url) => readVintedJson(source, url, reads),
      list.messagingIds.get(id) ?? '',
      (path) => readVintedJson(source, path, reads),
    ));
  const relation = recordOrNull(recordOrNull(conversation)?.['conversation']);
  if (identifierOrNull(relation?.['id']) !== id || !Array.isArray(relation?.['messages'])) {
    const sourceReadFailure = { area: 'messages', issue: 'conversation_shape' } as const;
    if (reads.sourceFailures.length < 8) reads.sourceFailures.push(sourceReadFailure);
    throw new VintedImportRequestError('invalid_response', undefined, undefined, sourceReadFailure);
  }
  return conversation;
}

/** Nennt den Grund, falls ein ungelesener Chat nach dem Abruf nicht mehr sicher ungelesen ist. */
function unreadConversationIssue(
  inboxPage: Record<string, unknown> | null,
  relation: Record<string, unknown> | null,
  messagingId: string | undefined,
  partnerId: string | null,
  isAccountBanned: boolean,
): 'inbox_changed' | 'partner_changed' | 'detail_read' | null {
  const rows = inboxPage?.['conversations'];
  const same = Array.isArray(rows)
    ? rows.find((candidate) => recordOrNull(candidate)?.['id'] === messagingId)
    : null;
  const inboxStillUnread = recordOrNull(same)?.['unread'] === true;
  const partnerMatches =
    identifierOrNull(recordOrNull(relation?.['opposite_user'])?.['id']) === partnerId;
  const detailPreservedUnread = relation?.['read_by_current_user'] === false;
  const allowPortalUnreadDetail =
    inboxStillUnread && (isAccountBanned || isVintedPortalConversation(relation));
  if (!inboxStillUnread) return 'inbox_changed';
  if (allowPortalUnreadDetail || (detailPreservedUnread && partnerMatches)) return null;
  return partnerMatches ? 'detail_read' : 'partner_changed';
}

/** Eine fehlgeschlagene Detailantwort gilt erst als Löschung, wenn die vollständige Liste sie bestätigt. */
async function confirmMissingConversations(
  source: VintedReadSource,
  reads: SourceReadContext,
  list: VintedConversationList,
  areas: VintedImportAreas,
  missingConversations: ReadonlyMap<string, VintedImportRequestError>,
): Promise<void> {
  const current = await readListPages(
    source,
    createInboxReader((url) => readVintedJson(source, url, reads)),
    'conversations',
    reads.authorize,
    'conversations',
    reads,
  );
  const currentIds = new Set(
    current.values.map((value) => {
      const key = recordOrNull(value)?.['id'];
      return isMessagingId(key) ? (list.mappedIds.get(key) ?? null) : null;
    }),
  );
  const removedIds = new Set<string>();
  const listConfirmed =
    current.result.status === 'complete' && !current.result.failure && !currentIds.has(null);
  for (const [id, error] of missingConversations) {
    if (listConfirmed && !currentIds.has(id)) {
      removedIds.add(id);
      reads.sourceFailures = reads.sourceFailures.filter(
        (failure) => failure !== error.sourceReadFailure,
      );
    } else if (listConfirmed && isPermanentlyUnavailableConversation(error)) {
      // Vinted listet das Gespräch weiter, liefert seine Details aber nicht mehr. Nur dieses
      // Gespräch bleibt mit seinen bisherigen Daten stehen; die Diagnose bleibt erhalten.
      continue;
    } else {
      if (!areas.messages.failure) areas.messages = areaReadFailure('messages', error, true);
      if (!areas.sales.failure) areas.sales = areaReadFailure('transaction', error, true);
    }
  }
  list.values = list.values.filter(
    (value) => !removedIds.has(identifierOrNull(recordOrNull(value)?.['id']) ?? ''),
  );
  if (
    current.result.status === 'complete' &&
    !current.result.failure &&
    (list.values.length !== currentIds.size ||
      list.values.some((value) => !currentIds.has(identifierOrNull(recordOrNull(value)?.['id']))))
  )
    list.result.status = 'partial';
}
