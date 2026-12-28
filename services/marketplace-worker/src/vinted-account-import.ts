import { createHash } from 'node:crypto';
import type { MarketplaceInboxEventBatch } from '../../../supabase/functions/_shared/marketplace-inbox-event-contracts.d.ts';
import { parseVintedAccountBan } from './vinted-account-ban.ts';
import type {
  VintedAccountImport,
  VintedConversationReadTarget,
  VintedConversationVersion,
  VintedImportAreas,
  VintedImportEntry,
  VintedStageProgress,
} from './vinted-account-import-contracts.ts';
import {
  atImportStage,
  VintedImportReadError,
  VintedImportRequestError,
} from './vinted-account-import-errors.ts';
import { readVintedAccountRestrictionFields } from './vinted-account-restriction-probe.ts';
import { parseVintedAccountIdentity, type VintedAccountIdentity } from './vinted-browser-reader.ts';
import {
  isPermanentlyUnavailableConversation,
  isVintedPortalConversation,
} from './vinted-conversation-detail-read.ts';
import {
  isSalePreview,
  isUnavailableItemNotice,
  isUnavailableItemText,
  maxInitialConversationPages,
  parseConversationItem,
} from './vinted-conversation-import.ts';
import {
  isVintedConversationSaleTransaction,
  isVintedSellerOrder,
  vintedConversationSaleRead,
} from './vinted-conversation-sale-read.ts';
import { VintedDirectReader, VintedDirectReadRejectedError } from './vinted-direct-reader.ts';
import {
  createInboxReader,
  isMessagingId,
  parseVintedInboxEvents,
  readMessagingConversation,
} from './vinted-inbox-events.ts';
import { messageText, offerPriceLabel, vintedOfferStatus } from './vinted-message-import.ts';
import {
  negotiationProviderTime,
  readVintedNegotiationOffer,
  readVintedNegotiationPurchase,
} from './vinted-negotiation-contracts.ts';
import { parseFeedbacks, readBrowserProfile, readVintedWallet } from './vinted-profile-import.ts';
import {
  parseVintedPublicationAge,
  type VintedPublicationAge,
  vintedPublicationAgeLabel,
  type VintedPublicationVersion,
} from './vinted-publication-age.ts';
import {
  descriptionRetryInterval,
  directItemPagePath,
  maxDescriptionReadsPerSync,
  maxPublicationAgeReadsPerSync,
  readDirectPublicationAge,
} from './vinted-publication-detail-read.ts';
import { vintedWardrobeMaxPages } from './vinted-publication-import-limits.ts';
import {
  itemCreationTime,
  publicationDescription,
  publicationPrice,
  publicationSortTime,
  publicationState,
  wardrobePath,
} from './vinted-publication-import.ts';
import {
  countOrNull,
  dateOrFallback,
  decimalOrNull,
  identifierOrNull,
  imageUrlOrNull,
  pastTimestampOrNull,
  recordOrNull,
  textOrNull,
  vintedFieldNames,
} from './vinted-response-values.ts';
import {
  readVintedSale,
  readVintedShippingLabelState,
  vintedShipmentInTransit,
} from './vinted-sales.ts';
import { vintedSessionRenewalWaitMs } from './vinted-session-renewal.ts';
import {
  parseVintedShippingCarrier,
  vintedCarrierName,
  vintedShippingCarrierName,
} from './vinted-shipping-label-contracts.ts';
import {
  areaReadFailure,
  readListPages,
  readVintedJson,
  type SourceReadContext,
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
  const entries: VintedImportEntry[] = [
    {
      kind: 'profile',
      externalId: identity.id,
      sortAt: observedAt,
      body: {
        username: identity.username,
        displayName: textOrNull(user?.['name']) ?? identity.username,
        location: textOrNull(user?.['city']),
        bio:
          typeof (user?.['about'] ?? user?.['bio']) === 'string'
            ? (user?.['about'] ?? user?.['bio'])
            : null,
        bioState: typeof (user?.['about'] ?? user?.['bio']) === 'string' ? 'loaded' : 'not_loaded',
        imageUrl: imageUrlOrNull(recordOrNull(user?.['photo'])?.['url']),
        feedbackCount: countOrNull(user?.['feedback_count']),
        feedbackReputation: decimalOrNull(user?.['feedback_reputation']),
        positiveFeedbackCount: countOrNull(user?.['positive_feedback_count']),
        neutralFeedbackCount: countOrNull(user?.['neutral_feedback_count']),
        negativeFeedbackCount: countOrNull(user?.['negative_feedback_count']),
        itemCount: countOrNull(user?.['item_count']),
        feedbacks: parseFeedbacks(feedbackValues, observedAt),
        observedAt,
      },
    },
  ];
  const publications = new Set<string>();
  for (const raw of itemValues) {
    const item = recordOrNull(raw);
    const id = identifierOrNull(item?.['id']);
    if (!id || publications.has(id) || identifierOrNull(item?.['user_id']) !== identity.id)
      continue;
    const state = publicationState(item!);
    if (state === 'ended') continue;
    publications.add(id);
    const createdAt = itemCreationTime(item!, observedAt);
    const money = publicationPrice(item?.['price']);
    const description = publicationDescription(item?.['description']);
    const photos = Array.isArray(item?.['photos']) ? item['photos'] : [];
    const firstPhoto = recordOrNull(photos[0]);
    const imageUrls = photos
      .slice(0, 20)
      .map((photo) => imageUrlOrNull(recordOrNull(photo)?.['url']))
      .filter((url): url is string => url !== null);
    entries.push({
      kind: 'publication',
      externalId: id,
      sortAt: createdAt ?? '1970-01-01T00:00:00.000Z',
      body: {
        title: textOrNull(item?.['title']) ?? 'Inserat',
        publicationState: state,
        createdAt,
        occurredAt: null,
        text: description,
        textState: description === null ? 'not_loaded' : 'loaded',
        listingSourceUpdatedAt:
          pastTimestampOrNull(item?.['updated_at_ts'], observedAt) ??
          pastTimestampOrNull(item?.['updated_at'], observedAt),
        price: money.amount,
        currency: money.currency,
        status: textOrNull(item?.['status']),
        imageUrl: imageUrlOrNull(firstPhoto?.['url']),
        imageUrls,
        promoted: typeof item?.['promoted'] === 'boolean' ? item['promoted'] : null,
        isClosed: typeof item?.['is_closed'] === 'boolean' ? item['is_closed'] : null,
        isReserved: typeof item?.['is_reserved'] === 'boolean' ? item['is_reserved'] : null,
        brand: textOrNull(item?.['brand']),
        size: textOrNull(item?.['size']),
        metrics: {
          views: countOrNull(item?.['view_count']),
          favorites: countOrNull(item?.['favourite_count']),
          observedAt,
        },
      },
    });
  }
  const conversations = new Set<string>();
  const previousById = new Map(previousConversations.map((entry) => [entry.externalId, entry]));
  for (const raw of conversationValues) {
    const conversation = recordOrNull(raw);
    const id = identifierOrNull(conversation?.['id']);
    if (!id || conversations.has(id)) continue;
    conversations.add(id);
    const other = recordOrNull(conversation?.['opposite_user']);
    const sourceVersion = dateOrFallback(conversation?.['updated_at'], '');
    const sourceUpdatedAt = sourceVersion || observedAt;
    const previous = previousById.get(id);
    const detailAttemptedAt =
      (!sourceVersion || previous?.sourceUpdatedAt === sourceVersion) &&
      typeof previous?.detailAttemptedAt === 'string' &&
      Number.isFinite(Date.parse(previous.detailAttemptedAt))
        ? previous.detailAttemptedAt
        : undefined;
    const reusable =
      previous?.sourceUpdatedAt === sourceUpdatedAt &&
      Number.isFinite(Date.parse(previous.detailCheckedAt ?? ''));
    const keepActivity =
      reusable ||
      (isUnavailableItemText(conversation?.['description']) &&
        previous !== undefined &&
        Number.isFinite(Date.parse(previous.occurredAt ?? '')));
    const activityAt = keepActivity ? (previous?.occurredAt ?? sourceUpdatedAt) : sourceUpdatedAt;
    const item = parseConversationItem(conversation);
    entries.push({
      kind: 'conversation',
      externalId: id,
      sortAt: activityAt,
      body: {
        ...(isMessagingId(conversation?.['messagingId'])
          ? { messagingId: conversation['messagingId'] }
          : {}),
        title: textOrNull(other?.['login']) ?? 'Gespräch',
        text: keepActivity ? (previous?.text ?? null) : textOrNull(conversation?.['description']),
        occurredAt: keepActivity ? (previous?.occurredAt ?? null) : sourceUpdatedAt,
        sourceUpdatedAt,
        detailCheckedAt: reusable ? previous.detailCheckedAt : null,
        ...(detailAttemptedAt === undefined ? {} : { detailAttemptedAt }),
        unread: typeof conversation?.['unread'] === 'boolean' ? conversation['unread'] : null,
        imageUrl: imageUrlOrNull(recordOrNull(other?.['photo'])?.['url']),
        partnerId: identifierOrNull(other?.['id']),
        itemId: item.itemId ?? (reusable ? identifierOrNull(previous.itemId) : null),
        itemTitle: item.itemTitle ?? (reusable ? textOrNull(previous.itemTitle) : null),
        itemImageUrl:
          item.itemImageUrl ?? (reusable ? imageUrlOrNull(previous.itemImageUrl) : null),
        itemPrice: item.itemPrice ?? (reusable ? decimalOrNull(previous.itemPrice) : null),
        itemCurrency:
          item.itemCurrency ??
          (reusable && /^[A-Z]{3}$/.test(previous.itemCurrency ?? '')
            ? previous.itemCurrency
            : null),
        transactionStatus:
          item.transactionStatus ?? (reusable ? textOrNull(previous.transactionStatus) : null),
        ...(reusable && previous?.saleTrackingVersion
          ? { saleTrackingVersion: previous.saleTrackingVersion }
          : {}),
        ...(previous?.saleTransactionId && previous.saleSellerId
          ? { saleTransactionId: previous.saleTransactionId, saleSellerId: previous.saleSellerId }
          : {}),
        ...(previous?.shippingCarrier ? { shippingCarrier: previous.shippingCarrier } : {}),
      },
    });
  }
  const sales = new Set<string>();
  const rejectedSaleIds = new Set<string>();
  const messageIds = new Set<string>();
  for (const raw of detailValues) {
    const detail = recordOrNull(raw);
    const conversation = recordOrNull(detail?.['conversation']);
    const conversationId = identifierOrNull(conversation?.['id']);
    if (!conversationId || !conversations.has(conversationId)) continue;
    const conversationEntry = entries.find(
      (entry) => entry.kind === 'conversation' && entry.externalId === conversationId,
    );
    if (conversationEntry) {
      conversationEntry.body['partnerId'] =
        identifierOrNull(recordOrNull(conversation?.['opposite_user'])?.['id']) ??
        conversationEntry.body['partnerId'];
      conversationEntry.body['detailCheckedAt'] = observedAt;
      for (const [field, value] of Object.entries(parseConversationItem(conversation))) {
        if (value !== null) conversationEntry.body[field] = value;
      }
    }
    let latestMessageAt: string | null = null;
    const messages = Array.isArray(conversation?.['messages']) ? conversation['messages'] : [];
    const previous = previousById.get(conversationId);
    for (const rawMessage of messages) {
      const message = recordOrNull(rawMessage);
      const entity = recordOrNull(message?.['entity']);
      const providerTime = negotiationProviderTime(message?.['created_at_ts'], observedAt);
      const sentAt = providerTime ?? dateOrFallback(message?.['created_at_ts'], observedAt);
      const sourceType = textOrNull(message?.['entity_type']);
      const sourceTitle = textOrNull(entity?.['title']) ?? sourceType ?? 'Nachricht';
      const sourceText =
        messageText(entity) ??
        textOrNull(entity?.['title']) ??
        textOrNull(entity?.['status_title']);
      const isDeliveryNotice =
        (sourceType === 'status_message' || sourceType === 'action_message') &&
        ['Geliefert', 'Sendung zugestellt'].includes(sourceTitle) &&
        sourceText === sourceTitle;
      const messageType = isDeliveryNotice ? 'status_message' : sourceType;
      const title = isDeliveryNotice ? 'Geliefert' : sourceTitle;
      const text = isDeliveryNotice ? 'Geliefert' : sourceText;
      const eventGroup = isDeliveryNotice ? null : textOrNull(message?.['event_group']);
      const eventType = isDeliveryNotice ? null : textOrNull(message?.['event_type']);
      const isSystemMessage = ['status_message', 'action_message', 'payment_message'].includes(
        messageType ?? '',
      );
      const senderId =
        identifierOrNull(entity?.['user_id']) ?? identifierOrNull(entity?.['sender_id']);
      const direction = senderId ? (senderId === identity.id ? 'outbound' : 'inbound') : 'unknown';
      const priceLabel = ['offer_request_message', 'offer_message'].includes(messageType ?? '')
        ? offerPriceLabel(entity)
        : textOrNull(entity?.['price_label']);
      const photos = entity?.['photos'];
      const imageUrls = [
        ...new Set(
          entity?.['is_hidden'] !== true && Array.isArray(photos)
            ? photos.slice(0, 20).flatMap((rawPhoto) => {
                const photo = recordOrNull(rawPhoto);
                if (!photo || photo['is_hidden'] === true || photo['hidden_at'] != null) return [];
                const url = imageUrlOrNull(photo['url']);
                return url ? [url] : [];
              })
            : [],
        ),
      ];
      const id =
        identifierOrNull(message?.['id']) ??
        identifierOrNull(entity?.['id']) ??
        (message
          ? `event:${createHash('sha256')
              .update(
                JSON.stringify({
                  conversationId,
                  // Templates und Schaltflächen ändern sich, ohne ein neues Ereignis zu erzeugen.
                  ...(isSystemMessage
                    ? {
                        type: messageType,
                        createdAt: sentAt,
                        eventGroup,
                        eventType,
                        title,
                        text,
                        priceLabel,
                        direction,
                        imageUrls,
                      }
                    : {
                        type: message['entity_type'],
                        createdAt: message['created_at_ts'],
                        eventGroup: message['event_group'],
                        eventType: message['event_type'],
                        entity,
                      }),
                }),
              )
              .digest('hex')}`
          : null);
      if (!id || messageIds.has(id)) continue;
      messageIds.add(id);
      const entry: VintedImportEntry = {
        kind: 'message',
        externalId: id,
        parentExternalId: conversationId,
        sortAt: sentAt,
        body: {
          title,
          text,
          occurredAt: sentAt,
          direction,
          messageType,
          eventType,
          eventGroup,
          priceLabel,
          ...vintedOfferStatus(textOrNull(message?.['entity_type']), entity),
          ...(providerTime !== null
            ? (() => {
                const offer = readVintedNegotiationOffer(message, conversation, identity.id);
                return offer ? { negotiationOffer: offer } : {};
              })()
            : {}),
          ...(imageUrls.length ? { imageUrls } : {}),
        },
      };
      entries.push(entry);
      if (isUnavailableItemNotice(entry.body)) {
        if (
          conversationEntry &&
          latestMessageAt === null &&
          previous &&
          typeof previous.occurredAt === 'string' &&
          Number.isFinite(Date.parse(previous.occurredAt))
        ) {
          conversationEntry.body['text'] = previous.text;
          conversationEntry.body['occurredAt'] = previous.occurredAt;
          conversationEntry.sortAt = previous.occurredAt;
        }
        continue;
      }
      if (
        conversationEntry &&
        typeof entry.body['text'] === 'string' &&
        (latestMessageAt === null || sentAt >= latestMessageAt)
      ) {
        conversationEntry.body['text'] = entry.body['text'];
        conversationEntry.body['occurredAt'] = sentAt;
        conversationEntry.sortAt = sentAt;
        latestMessageAt = sentAt;
      }
    }
    const relation = recordOrNull(conversation?.['transaction']);
    const transaction = recordOrNull(recordOrNull(detail?.['transaction'])?.['transaction']);
    const saleId = identifierOrNull(transaction?.['id']);
    const purchase = readVintedNegotiationPurchase(
      transaction,
      conversation,
      identity.id,
      observedAt,
    );
    if (purchase)
      entries.push({
        kind: 'message',
        externalId: `event:${createHash('sha256')
          .update('purchase:' + purchase.event.transactionId)
          .digest('hex')}`,
        parentExternalId: conversationId,
        sortAt: purchase.occurredAt,
        body: {
          title: 'Kauf',
          text: null,
          occurredAt: purchase.occurredAt,
          direction: 'unknown',
          messageType: 'purchase',
          priceLabel: null,
          negotiationEvent: purchase.event,
        },
      });
    if (
      saleId &&
      identifierOrNull(relation?.['id']) === saleId &&
      identifierOrNull(transaction?.['seller_id']) === identity.id &&
      textOrNull(transaction?.['status_title']) === 'Angebot'
    )
      rejectedSaleIds.add(saleId);
    const sale = readVintedSale(
      {
        ...conversation,
        item_title: conversation?.['item_title'] ?? conversationEntry?.body['itemTitle'],
        item_id: conversation?.['item_id'] ?? conversationEntry?.body['itemId'],
      },
      transaction,
      identity.id,
      observedAt,
      previous?.saleTransactionId && previous.saleSellerId
        ? { transactionId: previous.saleTransactionId, sellerId: previous.saleSellerId }
        : undefined,
    );
    if (conversationEntry) {
      if (detail?.['saleTrackingChecked'] === true)
        conversationEntry.body['saleTrackingVersion'] = sale ? 3 : 2;
      else if (detail?.['saleTrackingChecked'] === false)
        delete conversationEntry.body['saleTrackingVersion'];
    }
    if (sale && !sales.has(sale.externalId)) {
      sales.add(sale.externalId);
      const shippingCarrier = parseVintedShippingCarrier({
        shipmentId: sale.body.shipmentId,
        name: detail?.['shippingCarrierName'],
      });
      const publication =
        !sale.body.isBundle && sale.body.itemCount === 1 && sale.body.itemIds.length === 1
          ? entries.find(
              (entry) => entry.kind === 'publication' && entry.externalId === sale.body.itemIds[0],
            )
          : undefined;
      entries.push({
        kind: 'sale',
        ...sale,
        body: {
          ...sale.body,
          imageUrl:
            sale.body.imageUrl ??
            (sale.body.itemIds.length === 1 &&
            sale.body.itemIds[0] === conversationEntry?.body['itemId']
              ? (conversationEntry?.body['itemImageUrl'] ?? null)
              : null),
          ...(shippingCarrier ? { shippingCarrierName: shippingCarrier.name } : {}),
          brand: publication?.body['brand'] ?? null,
          size: publication?.body['size'] ?? null,
        },
      });
      if (conversationEntry) {
        const sameSale =
          conversationEntry.body['saleTransactionId'] === sale.externalId &&
          conversationEntry.body['saleSellerId'] === identity.id;
        conversationEntry.body['saleTransactionId'] = sale.externalId;
        conversationEntry.body['saleSellerId'] = identity.id;
        if (shippingCarrier) conversationEntry.body['shippingCarrier'] = shippingCarrier;
        else if (!sameSale || sale.body.shipmentId)
          delete conversationEntry.body['shippingCarrier'];
      }
    }
  }
  if (areas.feedback.status === 'failed') delete entries[0]?.body['feedbacks'];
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
  let observedAt = new Date().toISOString();
  if (!requestedConversation && !isAccountBanned) await onStage?.('publications');
  // Beim Öffnen eines Gesprächs oder bei einer Vinted-Kontosperre bleiben gespeicherte
  // Inserate und Bewertungen als Teilstand erhalten, während Postfach und Geldbeutel weiterlaufen.
  const items =
    requestedConversation || isAccountBanned
      ? { values: [], result: { status: 'partial' as const } }
      : await readListPages(
          page,
          (number) => wardrobePath(identity.id, number),
          'items',
          authorize,
          'publications',
          reads,
          undefined,
          {
            maxPages: vintedWardrobeMaxPages,
            onProgress: (progress) => onStage?.('publications', progress) ?? Promise.resolve(),
          },
        );
  if (
    items.values.some((item) => identifierOrNull(recordOrNull(item)?.['user_id']) !== identity.id)
  )
    items.result = { status: 'partial', failure: 'invalid_response' };
  const previousPublications = new Map(
    (options.previousPublications ?? []).map((entry) => [entry.externalId, entry]),
  );
  const publicationAges = new Map<
    string,
    {
      publicationAge: VintedPublicationAge | null;
      publicationAgeCheckedAt: string | null;
      createdAt: string | null;
      occurredAt: string | null;
    }
  >();
  const candidatesForAge = items.values
    .flatMap((raw) => {
      const item = recordOrNull(raw);
      const id = identifierOrNull(item?.['id']);
      if (!item || !id || identifierOrNull(item['user_id']) !== identity.id) return [];
      const state = publicationState(item);
      if (state === 'ended') return [];
      const previous = previousPublications.get(id);
      const wasDraft = previous?.publicationState === 'draft';
      const unpublished = state === 'draft' || state === 'hidden' || state === 'processing';
      const publicationAge =
        unpublished || wasDraft ? null : parseVintedPublicationAge(previous?.publicationAge);
      const createdAt =
        itemCreationTime(item, observedAt) ?? pastTimestampOrNull(previous?.createdAt, observedAt);
      const occurredAt =
        (state === 'active' || state === 'reserved') && !wasDraft
          ? pastTimestampOrNull(previous?.occurredAt, observedAt)
          : null;
      const checkedAt =
        unpublished || wasDraft ? null : pastTimestampOrNull(previous?.checkedAt, observedAt);
      publicationAges.set(id, {
        publicationAge,
        publicationAgeCheckedAt: checkedAt,
        createdAt,
        occurredAt,
      });
      // Die Erstellung eines Entwurfs belegt keine Veröffentlichung; das Anbieter-Alter ergänzen.
      return unpublished || occurredAt || publicationAge
        ? []
        : [
            {
              id,
              itemPath: directItemPagePath(item, id),
              checkedAt: Date.parse(checkedAt ?? '') || 0,
            },
          ];
    })
    .sort((left, right) => left.checkedAt - right.checkedAt);
  // Fehlende Altersangaben je Lauf begrenzen, damit große Konten (>400 Artikel) nicht in Vinteds
  // 429-Limit laufen; folgende Hintergrund-Abgleiche vervollständigen den Rest automatisch.
  const publicationAgeRetryInterval = 60 * 60 * 1000;
  for (const candidate of candidatesForAge
    .filter((entry) => Date.parse(observedAt) - entry.checkedAt >= publicationAgeRetryInterval)
    .slice(0, maxPublicationAgeReadsPerSync)) {
    if (
      reads.blocked ||
      (page instanceof VintedDirectReader && (page.rejection || page.isRateLimited))
    )
      break;
    await atImportStage('publications', authorize);
    const cached = publicationAges.get(candidate.id)!;
    cached.publicationAgeCheckedAt = observedAt;
    try {
      if (page instanceof VintedDirectReader) {
        const directAge = await readDirectPublicationAge(
          page,
          candidate.itemPath,
          candidate.id,
          reads,
        );
        cached.publicationAge =
          vintedPublicationAgeLabel(directAge.publicationAgeLabel, observedAt) ??
          cached.publicationAge;
        if (directAge.stop) break;
      } else {
        const detail = recordOrNull(await readVintedJson(page, `/items/${candidate.id}`, reads));
        cached.publicationAge =
          vintedPublicationAgeLabel(detail?.['publicationAgeLabel'], observedAt) ??
          cached.publicationAge;
      }
    } catch (error) {
      if (error instanceof VintedDirectReadRejectedError) throw error;
      if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
        throw new VintedImportReadError('publications', error);
      // Ein fehlendes Zusatzfeld macht die vollständige Kleiderschrankliste nicht unvollständig.
      if (reads.blocked) break;
    }
  }
  const descriptions = new Map<
    string,
    {
      text: string;
      textState: 'loaded';
      descriptionReadAt: string | null;
      descriptionSourceUpdatedAt: string | null;
    }
  >();
  const descriptionAttempts = new Map<string, string>();
  const descriptionCandidates: { id: string; updatedAt: string | null; attemptedAt: number }[] = [];
  for (const raw of items.values) {
    const item = recordOrNull(raw);
    const id = identifierOrNull(item?.['id']);
    if (
      !item ||
      !id ||
      identifierOrNull(item['user_id']) !== identity.id ||
      publicationState(item) === 'ended'
    )
      continue;
    const updatedAt =
      pastTimestampOrNull(item['updated_at_ts'], observedAt) ??
      pastTimestampOrNull(item['updated_at'], observedAt);
    const listedText = publicationDescription(item['description']);
    if (listedText !== null) {
      descriptions.set(id, {
        text: listedText,
        textState: 'loaded',
        descriptionReadAt: observedAt,
        descriptionSourceUpdatedAt: updatedAt,
      });
      continue;
    }
    const previous = previousPublications.get(id);
    const lastAttempt = pastTimestampOrNull(previous?.descriptionAttemptedAt, observedAt);
    if (lastAttempt) descriptionAttempts.set(id, lastAttempt);
    const cachedText = publicationDescription(previous?.description);
    const readAt = pastTimestampOrNull(previous?.descriptionReadAt, observedAt);
    const cachedVersion = pastTimestampOrNull(previous?.descriptionSourceUpdatedAt, observedAt);
    if (cachedText !== null)
      descriptions.set(id, {
        text: cachedText,
        textState: 'loaded',
        descriptionReadAt: readAt,
        descriptionSourceUpdatedAt: cachedVersion,
      });
    // Unveränderte Texte nicht mit jedem Intervall erneut laden. Ohne belastbare
    // Änderungsversion einmal täglich abgleichen, damit externe Änderungen sichtbar bleiben.
    const stale = !readAt || Date.parse(observedAt) - Date.parse(readAt) >= 24 * 60 * 60 * 1000;
    const attemptedAt = lastAttempt ? Date.parse(lastAttempt) : 0;
    if (
      (!lastAttempt || Date.parse(observedAt) - attemptedAt >= descriptionRetryInterval) &&
      (cachedText === null || (updatedAt !== null ? cachedVersion !== updatedAt : stale))
    )
      descriptionCandidates.push({ id, updatedAt, attemptedAt });
  }
  // Pro Durchlauf höchstens 30 fehlende Beschreibungen nachladen; der Rest folgt in den nächsten
  // regulären Abgleichen, ohne das Konto in Vinteds Rate-Limit zu treiben.
  for (const candidate of descriptionCandidates
    .sort((left, right) => left.attemptedAt - right.attemptedAt)
    .slice(0, maxDescriptionReadsPerSync)) {
    if (reads.blocked) break;
    await atImportStage('publications', authorize);
    descriptionAttempts.set(candidate.id, observedAt);
    try {
      // Derselbe GET wie in Vinteds eigener Bearbeitungsmaske, ohne Seitennavigation.
      const detail = recordOrNull(
        recordOrNull(
          await readVintedJson(page, `/api/v2/item_upload/items/${candidate.id}`, reads),
        )?.['item'],
      );
      const text = publicationDescription(detail?.['description']);
      if (
        !detail ||
        identifierOrNull(detail['id']) !== candidate.id ||
        (detail['user_id'] != null && identifierOrNull(detail['user_id']) !== identity.id) ||
        text === null
      )
        continue;
      descriptions.set(candidate.id, {
        text,
        textState: 'loaded',
        descriptionReadAt: observedAt,
        descriptionSourceUpdatedAt:
          candidate.updatedAt ??
          pastTimestampOrNull(detail['updated_at_ts'], observedAt) ??
          pastTimestampOrNull(detail['updated_at'], observedAt),
      });
    } catch (error) {
      if (!(error instanceof VintedImportRequestError) || error.reason === 'unauthorized')
        throw new VintedImportReadError('publications', error);
      // Ein fehlgeschlagener Zusatzabruf darf den letzten bestätigten Text nicht löschen.
      if (
        reads.blocked ||
        ['timeout', 'network', 'provider_unavailable', 'browser_context'].includes(error.reason)
      )
        break;
    }
  }
  await onStage?.('conversations');
  const readInbox = createInboxReader((url) => readVintedJson(page, url, reads));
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
    page,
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
    authorize,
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
      onProgress: (progress) => onStage?.('conversations', progress) ?? Promise.resolve(),
    },
  );
  // Die Liste enthält nur UUIDs. Die alte Nummer kommt aus dem Detail desselben
  // Gesprächs. Unvollständig zugeordnete Listen dürfen nie den Bestand bereinigen.
  const mappingStarted = Date.now();
  let newLookups = 0;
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
      newLookups < 10 &&
      Date.now() - mappingStarted < 45_000
    ) {
      newLookups++;
      await atImportStage('messages', authorize);
      try {
        const detail = await readMessagingConversation(
          (url) => readVintedJson(page, url, reads),
          key,
          (path) => readVintedJson(page, path, reads),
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
  const details: unknown[] = [];
  const eventBatches: MarketplaceInboxEventBatch[] = [];
  const detailAttempts = new Map<string, string>();
  const missingConversations = new Map<string, VintedImportRequestError>();
  const canReadDetail = () =>
    !reads.blocked && (requestedConversation !== undefined || Date.now() - mappingStarted < 45_000);
  let detailReads = newLookups;
  if (
    requestedConversation &&
    !conversations.values.some(
      (conversation) =>
        identifierOrNull(recordOrNull(conversation)?.['id']) === requestedConversation.externalId,
    )
  )
    throw new VintedImportReadError('messages', new VintedImportRequestError('invalid_response'));
  const candidateIds = new Set<string>();
  const candidates = conversations.values
    .flatMap((raw) => {
      const conversation = recordOrNull(raw);
      const id = identifierOrNull(conversation?.['id']);
      const wasUnread = conversation?.['unread'] === true;
      const partnerId = identifierOrNull(recordOrNull(conversation?.['opposite_user'])?.['id']);
      if (
        !id ||
        candidateIds.has(id) ||
        (!requestedConversation && conversation?.['unread'] !== false && (!wasUnread || !partnerId))
      )
        return [];
      candidateIds.add(id);
      const previous = previousById.get(id);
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
        ((previous.saleSellerId === identity.id && !!previous.saleTransactionId) ||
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
  const detailReadLimit =
    candidates.filter((candidate) => candidate.needsCatchUp).length > 5 ? 10 : 5;
  let stopUnreadDetailReads = false;
  for (const { id, wasUnread, partnerId, previous, skipForCache } of candidates) {
    if (requestedConversation && id !== requestedConversation.externalId) continue;
    const prepared = preparedDetails.has(id);
    if (!requestedConversation && !prepared && (detailReads >= detailReadLimit || !canReadDetail()))
      continue;
    if (!requestedConversation && skipForCache && !preparedDetails.has(id)) continue;
    if (!requestedConversation && wasUnread && stopUnreadDetailReads) continue;
    await atImportStage('messages', authorize);
    if (!requestedConversation && !prepared && !canReadDetail()) continue;
    if (!prepared) detailReads++;
    detailAttempts.set(id, new Date(Date.now()).toISOString());
    let conversation: unknown;
    try {
      conversation =
        preparedDetails.get(id) ??
        (await readMessagingConversation(
          (url) => readVintedJson(page, url, reads),
          messagingIds.get(id) ?? '',
          (path) => readVintedJson(page, path, reads),
        ));
      const relation = recordOrNull(recordOrNull(conversation)?.['conversation']);
      if (identifierOrNull(relation?.['id']) !== id || !Array.isArray(relation?.['messages'])) {
        const sourceReadFailure = { area: 'messages', issue: 'conversation_shape' } as const;
        if (reads.sourceFailures.length < 8) reads.sourceFailures.push(sourceReadFailure);
        throw new VintedImportRequestError(
          'invalid_response',
          undefined,
          undefined,
          sourceReadFailure,
        );
      }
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
      await atImportStage('messages', authorize);
      let check: Record<string, unknown> | null;
      try {
        check = await readInbox(inboxPages.get(id) ?? 1);
      } catch (error) {
        if (!isAccountBanned) throw error;
        areas.messages = areaReadFailure('messages', error, true);
        stopUnreadDetailReads = true;
        continue;
      }
      const rows = check?.['conversations'];
      const same = Array.isArray(rows)
        ? rows.find((candidate) => recordOrNull(candidate)?.['id'] === messagingIds.get(id))
        : null;
      const inboxStillUnread = recordOrNull(same)?.['unread'] === true;
      const partnerMatches =
        identifierOrNull(recordOrNull(relation?.['opposite_user'])?.['id']) === partnerId;
      const detailPreservedUnread = relation?.['read_by_current_user'] === false;
      const allowPortalUnreadDetail =
        inboxStillUnread && (isAccountBanned || isVintedPortalConversation(relation));
      if (
        !inboxStillUnread ||
        (!allowPortalUnreadDetail && (!detailPreservedUnread || !partnerMatches))
      ) {
        // Liste und Detail können zeitlich auseinanderliegen. Den bisherigen Chat unverändert lassen.
        if (reads.sourceFailures.length < 8)
          reads.sourceFailures.push({
            area: 'messages',
            issue: !inboxStillUnread
              ? 'inbox_changed'
              : !partnerMatches
                ? 'partner_changed'
                : 'detail_read',
          });
        conversations.values = conversations.values.filter(
          (value) => identifierOrNull(recordOrNull(value)?.['id']) !== id,
        );
        conversations.result.status = 'partial';
        if (!areas.messages.failure) areas.messages.failure = 'invalid_response';
        stopUnreadDetailReads = true;
        continue;
      }
    }
    // Während des Abrufs eingegangene Meldungen zählen bereits vor dem Zwischenspeichern
    // des Gesprächs. Die spätere Ungelesen-Prüfung verschiebt die Zeitgrenze nicht.
    const batch = parseVintedInboxEvents(conversation, identity.id, detailObservedAt);
    eventBatches.push(batch);
    if (batch.events.some((event) => event.occurredAt > observedAt)) observedAt = detailObservedAt;
    const previousSale =
      previous?.saleTransactionId && previous.saleSellerId
        ? { transactionId: previous.saleTransactionId, sellerId: previous.saleSellerId }
        : undefined;
    const saleRead = vintedConversationSaleRead(relation, identity.id, observedAt, previousSale);
    const escrowOrderId = identifierOrNull(relation?.['escrowOrderId']);
    const orderSale =
      !!escrowOrderId &&
      (previousSale
        ? previousSale.transactionId === escrowOrderId && previousSale.sellerId === identity.id
        : batch.events.some((event) => event.notificationKind === 'sale_sold'));
    const transactionId = orderSale ? escrowOrderId : saleRead.transactionId;
    let transaction: unknown = null;
    if (
      transactionId &&
      canReadDetail() &&
      (!requestedConversation ||
        orderSale ||
        previousSale?.sellerId === identity.id ||
        readVintedSale(relation, null, identity.id, observedAt) !== null)
    ) {
      await atImportStage('transaction', authorize);
      if (canReadDetail())
        try {
          const response = await readVintedJson(
            page,
            `/api/v2/transactions/${transactionId}`,
            reads,
          );
          const current = recordOrNull(recordOrNull(response)?.['transaction']);
          const buyerId = identifierOrNull(current?.['buyer_id']);
          const valid = orderSale
            ? isVintedSellerOrder(current, transactionId, identity.id, id) &&
              current?.['user_msg_thread_id'] === messagingIds.get(id) &&
              buyerId !== null &&
              buyerId === identifierOrNull(recordOrNull(relation?.['opposite_user'])?.['id'])
            : isVintedConversationSaleTransaction(current, transactionId, identity.id);
          if (!valid) {
            if (reads.sourceFailures.length < 8)
              reads.sourceFailures.push({ area: 'sales', issue: 'transaction_shape' });
            throw new VintedImportRequestError('invalid_response');
          }
          // Der Chat nennt höchstens die Transaktionsnummer; Sendung und Aktionen stehen im Verkauf.
          if (relation && current) {
            const known = recordOrNull(relation['transaction']);
            relation['transaction'] = {
              ...known,
              id: transactionId,
              seller_id: current['seller_id'] ?? known?.['seller_id'],
              shipment_id: recordOrNull(current['shipment'])?.['id'],
              available_actions: current['available_actions'],
            };
          }
          transaction = response;
        } catch (error) {
          areas.sales = areaReadFailure('transaction', error, true);
        }
    }
    const conversationTransaction = recordOrNull(relation?.['transaction']);
    const shipmentId = identifierOrNull(conversationTransaction?.['shipment_id']);
    const shipment = recordOrNull(
      recordOrNull(recordOrNull(transaction)?.['transaction'])?.['shipment'],
    );
    const previousCarrier = previous?.shippingCarrier;
    const cachedCarrierName =
      previousCarrier &&
      previousCarrier.shipmentId === shipmentId &&
      previousSale?.transactionId === transactionId &&
      previousSale?.sellerId === identity.id
        ? previousCarrier.name
        : null;
    let shippingCarrierName = vintedCarrierName(shipment) ?? cachedCarrierName;
    // Im offenen Anforderungsformular kann Vinted den Versanddienst schon vor dem Schein liefern.
    if (
      !shippingCarrierName &&
      transaction &&
      shipmentId &&
      canReadDetail() &&
      (readVintedShippingLabelState(conversationTransaction, relation?.['messages']).action ||
        (requestedConversation && shipment?.['status_title'] === vintedShipmentInTransit))
    ) {
      await atImportStage('transaction', authorize);
      shippingCarrierName = vintedShippingCarrierName(
        await readVintedJson(page, `/api/v2/shipments/${shipmentId}/label_options`, reads).catch(
          () => null,
        ),
      );
    }
    details.push({
      ...recordOrNull(conversation),
      transaction,
      shippingCarrierName,
      saleTrackingChecked: transactionId
        ? transaction !== null
        : saleRead.canConfirmWithoutTransaction,
    });
  }
  if (missingConversations.size) {
    // Eine ungültige Detailantwort belegt keine Löschung; erst die vollständige Liste bestätigt die Entfernung.
    const current = await readListPages(
      page,
      createInboxReader((url) => readVintedJson(page, url, reads)),
      'conversations',
      authorize,
      'conversations',
      reads,
    );
    const currentIds = new Set(
      current.values.map((value) => {
        const key = recordOrNull(value)?.['id'];
        return isMessagingId(key) ? (mappedIds.get(key) ?? null) : null;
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
    conversations.values = conversations.values.filter(
      (value) => !removedIds.has(identifierOrNull(recordOrNull(value)?.['id']) ?? ''),
    );
    if (
      current.result.status === 'complete' &&
      !current.result.failure &&
      (conversations.values.length !== currentIds.size ||
        conversations.values.some(
          (value) => !currentIds.has(identifierOrNull(recordOrNull(value)?.['id'])),
        ))
    )
      conversations.result.status = 'partial';
  }
  const feedbacks =
    requestedConversation || isAccountBanned
      ? { values: [], result: { status: 'partial' as const } }
      : await readListPages(
          page,
          (number) => `/api/v2/feedbacks?user_id=${identity.id}&page=${number}&per_page=20`,
          'user_feedbacks',
          authorize,
          'profile',
          reads,
        );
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
      const detailAttemptedAt =
        entry.kind === 'conversation' ? detailAttempts.get(entry.externalId) : undefined;
      if (detailAttemptedAt !== undefined) entry.body['detailAttemptedAt'] = detailAttemptedAt;
      const description =
        entry.kind === 'publication' ? descriptions.get(entry.externalId) : undefined;
      if (description) {
        Object.assign(entry.body, description);
        if (entry.body['listingSourceUpdatedAt'] === null && description.descriptionSourceUpdatedAt)
          entry.body['listingSourceUpdatedAt'] = description.descriptionSourceUpdatedAt;
      }
      const descriptionAttemptedAt =
        entry.kind === 'publication' ? descriptionAttempts.get(entry.externalId) : undefined;
      if (descriptionAttemptedAt !== undefined)
        entry.body['descriptionAttemptedAt'] = descriptionAttemptedAt;
      const age = entry.kind === 'publication' ? publicationAges.get(entry.externalId) : undefined;
      if (age) {
        Object.assign(entry.body, age);
        entry.sortAt = publicationSortTime(entry.body, observedAt);
      }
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
