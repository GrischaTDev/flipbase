(function exposeInboxEvents(root) {
  const systemMessageTypes = ['status_message', 'action_message', 'payment_message'];
  function notificationKind(message, entity) {
    if (message.entity_type === 'message') return 'message';
    if (message.entity_type === 'offer_request_message') return 'offer_received';
    if (!systemMessageTypes.includes(message.entity_type)) return 'other_status';
    const text = (value) => (typeof value === 'string' ? value.trim() : '');
    const group = text(message.event_group);
    const type = text(message.event_type);
    const title = text(entity.title) || text(entity.status_title) || text(entity.body);
    // Ausschließlich verifizierte Plattformmeldungen klassifizieren, niemals private Chattexte.
    // Vinted ersetzt den Lieferhinweis später durch eine Statuszeile mit wechselnder Gruppierung.
    if (['Geliefert', 'Sendung zugestellt'].includes(title)) return 'delivered';
    if (group === 'sale') {
      if (type === 'not_available') return 'item_unavailable';
      if (['success', 'success_preparing_shipment'].includes(type)) {
        if (/^Verkauft(?:$|[! (])/u.test(title)) return 'sale_sold';
        if (/^Gekauft(?:$|[! (])/u.test(title)) return 'purchase_created';
      }
    }
    if (group === 'cancelation') {
      if (type === 'reuploaded') return 'item_relisted';
      if (type === 'manually') return 'order_cancelled';
    }
    if (group === 'shipment') {
      if (type === 'label_success') return 'shipping_label_ready';
      if (['shipped_tracked', 'tracking_pending'].includes(type)) return 'shipment_sent';
      if (type === 'held_at_post_office') return 'ready_for_pickup';
      if (type === 'shipment_completed') {
        if (title === 'Der Käufer hat die Bestellung storniert.') return 'order_cancelled';
        if (
          ['Die Transaktion wurde abgebrochen', 'Du hast die Transaktion abgebrochen'].includes(
            title,
          )
        )
          return 'transaction_cancelled';
        if (title === 'Verschickt') return 'shipment_sent';
      }
    }
    if (group === 'delivery') {
      if (type === 'delivered') return 'delivered';
      if (type === 'suspended_by_buyer') return 'order_suspended';
    }
    if (group === 'completion' && type === 'completed') return 'order_completed';
    if (group === 'order_complaint' && type === 'raised_issue') return 'issue_reported';
    if (group === 'refund') {
      if (type === 'refund_processing') return 'refund_started';
      if (
        ['refund_success', 'refund_success_wallet', 'refund_success_multiple_sources'].includes(
          type,
        )
      )
        return 'refund_completed';
    }
    if (group === 'refund_offer' && type === 'refund_offer_accepted') return 'refund_accepted';
    if (group === 'return_shipment' && type === 'return_shipment_completed')
      return 'return_shipped';
    if (
      group === 'feedback' &&
      ['buyer_feedback_left', 'seller_feedback_left', 'system_feedback_left'].includes(type)
    ) {
      if (title === 'Bewertung abgegeben!') return 'feedback_sent';
      if (
        ['Du hast eine neue Bewertung!', 'Du hast eine automatische Bewertung bekommen!'].includes(
          title,
        )
      )
        return 'feedback_received';
    }
    if (group === 'support_ticket' && type === 'ticket_closed') return 'support_closed';
    if (!group && !type) {
      if (title === 'Angekommen!') return 'ready_for_pickup';
      if (title === 'Sendung wurde an Käufer verschickt.') return 'shipment_sent';
    }
    return 'other_status';
  }
  function systemIdentity(message, entity, occurredAt) {
    const text = (value) => (typeof value === 'string' ? value.trim() : null);
    return JSON.stringify({
      type: message.entity_type,
      occurredAt,
      eventGroup: text(message.event_group),
      eventType: text(message.event_type),
      title: text(entity.title),
      body: text(entity.body),
      text: text(entity.text),
      message: text(entity.message) ?? text(record(entity.message)?.body),
      statusTitle: text(entity.status_title),
      priceLabel: text(entity.price_label),
      sender: identifier(entity.user_id ?? entity.sender_id),
      photos: Array.isArray(entity.photos)
        ? entity.photos.slice(0, 20).map((photo) => text(record(photo)?.url))
        : [],
    });
  }
  function record(input) {
    return input !== null && typeof input === 'object' && !Array.isArray(input) ? input : null;
  }
  function identifier(input) {
    const candidate =
      typeof input === 'number' && Number.isSafeInteger(input) ? String(input) : input;
    return typeof candidate === 'string' && /^[1-9][0-9]{0,31}$/.test(candidate) ? candidate : null;
  }
  function timestamp(input) {
    if (typeof input !== 'string') return null;
    const match =
      /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(
        input,
      );
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const zone = match[7];
    if (
      year < 2000 ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > days ||
      Number(match[4]) > 23 ||
      Number(match[5]) > 59 ||
      Number(match[6]) > 59 ||
      (zone !== 'Z' &&
        (!zone ||
          Number(zone.slice(1, 3)) > 14 ||
          Number(zone.slice(4)) > 59 ||
          (Number(zone.slice(1, 3)) === 14 && Number(zone.slice(4)) !== 0)))
    )
      return null;
    const instant = Date.parse(input);
    return Number.isFinite(instant) ? new Date(instant).toISOString() : null;
  }
  async function parse(input, accountId, observedAt) {
    const empty = { observedAt, events: [], complete: false, coveredConversationIds: [] };
    const ownId = identifier(accountId);
    const observation = timestamp(observedAt);
    const envelope = record(input);
    const conversation = record(envelope?.conversation);
    const conversationId = identifier(conversation?.id);
    const partnerId = identifier(record(conversation?.opposite_user)?.id);
    const messages = conversation?.messages;
    if (
      !ownId ||
      !observation ||
      !conversationId ||
      !partnerId ||
      partnerId === ownId ||
      !Array.isArray(messages) ||
      (envelope?.code !== undefined && envelope.code !== 0)
    )
      return empty;
    let complete = messages.length <= 200;
    const events = new Map();
    const known = new Map();
    const conflicts = new Set();
    for (const raw of messages.slice(0, 200)) {
      const message = record(raw);
      const type = message?.entity_type;
      const system = systemMessageTypes.includes(type);
      if (type !== 'message' && type !== 'offer_request_message' && !system) continue;
      const entity = record(message?.entity);
      const rawId = type === 'message' ? entity?.id : (message?.id ?? entity?.id);
      let messageId = identifier(rawId);
      const rawSender = entity?.user_id ?? (system ? entity?.sender_id : undefined);
      const senderId = identifier(rawSender);
      const platformSender = system && (rawSender == null || rawSender === 0);
      const occurredAt = timestamp(message?.created_at_ts);
      if (system && message && entity && rawId == null && occurredAt) {
        const digest = await root.crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(systemIdentity(message, entity, occurredAt)),
        );
        messageId =
          'event:' +
          [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      }
      if (
        !entity ||
        !messageId ||
        (!platformSender && (!senderId || (senderId !== ownId && senderId !== partnerId))) ||
        !occurredAt ||
        occurredAt > observation
      ) {
        complete = false;
        continue;
      }
      const externalId = `${type}:${messageId}`;
      const signature = `${platformSender ? 'system' : senderId}:${occurredAt}`;
      if (known.has(externalId) && known.get(externalId) !== signature) {
        complete = false;
        conflicts.add(externalId);
        events.delete(externalId);
        continue;
      }
      known.set(externalId, signature);
      if (senderId === ownId || conflicts.has(externalId)) continue;
      events.set(externalId, {
        externalId,
        externalConversationId: conversationId,
        occurredAt,
        direction: 'inbound',
        source: 'conversation_snapshot',
        notificationKind: notificationKind(message, entity),
      });
    }
    return {
      observedAt,
      events: [...events.values()],
      complete,
      coveredConversationIds: complete ? [conversationId] : [],
    };
  }
  const messagingId = (value) =>
    typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  function partner(row) {
    const user = row.opposite_users?.length === 1 ? row.opposite_users[0]?.data : null;
    if (!identifier(user?.id)) return null;
    return {
      id: user.id,
      login: user.login_name,
      photo: user.photo,
      last_logged_in_at: user.last_logged_in_at ?? user.last_loged_on_ts,
      feedback_count: user.feedback_count,
      feedback_reputation: user.feedback_reputation,
    };
  }
  function partnerMetadata(user) {
    const raw = user?.last_logged_in_at ?? user?.last_loged_on_ts;
    const time =
      (typeof raw === 'number' || typeof raw === 'string') && /^\d{10}(?:\d{3})?$/.test(String(raw))
        ? new Date(Number(raw) * (String(raw).length === 10 ? 1000 : 1)).toISOString()
        : timestamp(raw);
    const count = user?.feedback_count;
    const reputation = user?.feedback_reputation;
    return {
      ...(time && Date.parse(time) > 0 && Date.parse(time) <= Date.now()
        ? { lastActiveAt: time }
        : {}),
      ...(Number.isSafeInteger(count) && count >= 0 && count < 1e9
        ? { partnerFeedbackCount: count }
        : {}),
      ...(Number.isFinite(reputation) && reputation >= 0 && reputation <= 1
        ? { partnerFeedbackReputation: reputation }
        : {}),
    };
  }
  // Nur beim Einzelabruf des bestätigten Gesprächs, nie für die gesamte Postfachliste.
  async function completePartnerProfile(user, accountId, read) {
    const id = identifier(user?.id);
    if (!id || id === accountId) return;
    const known = partnerMetadata(user);
    if (
      known.lastActiveAt &&
      (known.partnerFeedbackCount === 0 ||
        (known.partnerFeedbackCount != null && known.partnerFeedbackReputation != null))
    )
      return;
    const profile = (await read('/api/v2/users/' + id))?.user;
    if (identifier(profile?.id) !== id) return;
    const details = partnerMetadata(profile);
    if (details.lastActiveAt) user.last_logged_in_at = details.lastActiveAt;
    if (details.partnerFeedbackCount != null) user.feedback_count = details.partnerFeedbackCount;
    if (details.partnerFeedbackReputation != null)
      user.feedback_reputation = details.partnerFeedbackReputation;
  }
  function normalizeInboxConversation(row) {
    if (!messagingId(row?.id) || typeof row.is_unread_by_current_user !== 'boolean') return null;
    const last = row.last_message;
    if (last && last.conversation_id !== row.id) return null;
    const items = row.data?.inventory_items;
    return {
      id: row.id,
      opposite_user: partner(row),
      unread: row.is_unread_by_current_user,
      updated_at: last?.created_at ?? row.created_at,
      description: last?.data?.is_message_content_hidden === true ? null : last?.data?.content,
      item: items?.length === 1 ? items[0] : null,
    };
  }
  // Die Messaging-Antwort nennt zur Transaktion nur Kennung und Seite. Artikel, Käufer und
  // Verkäufer für die Angebotsprüfung stammen aus den Transaktionsdetails derselben Kennung.
  function withNegotiationTransaction(conversation, response) {
    const relation = record(conversation?.transaction);
    const transaction = record(record(response)?.transaction);
    const order = record(transaction?.order);
    const transactionId = identifier(relation?.id);
    if (!transactionId || !transaction || !order || identifier(transaction.id) !== transactionId)
      return conversation;
    const itemIds = Array.isArray(order.item_ids) ? order.item_ids : null;
    const orderItems = Array.isArray(order.items) ? order.items : null;
    const messagingItem = record(conversation.item);
    if (
      !itemIds ||
      itemIds.length !== 1 ||
      !messagingItem ||
      identifier(messagingItem.inventory_item_id) === null ||
      identifier(messagingItem.inventory_item_id) !== identifier(itemIds[0]) ||
      (identifier(order.transaction_id) !== null &&
        identifier(order.transaction_id) !== transactionId)
    )
      return conversation;
    const orderItem = orderItems?.length === 1 ? record(orderItems[0]) : null;
    return {
      ...conversation,
      item: orderItem ? { ...(messagingItem ?? {}), ...orderItem } : conversation.item,
      // Alle Transaktionsangaben bleiben erhalten, damit jede bisherige Gegenprüfung greift.
      transaction: {
        ...transaction,
        ...relation,
        item_ids: itemIds,
        item_count: order.item_count,
      },
    };
  }
  function hasPendingOffer(conversation) {
    const transactionId = identifier(record(conversation?.transaction)?.id);
    return (
      !!transactionId &&
      conversation.messages.some((message) => {
        const entity = record(message?.entity);
        return (
          message?.entity_type === 'offer_request_message' &&
          entity?.status === 10 &&
          entity.current === true &&
          identifier(entity.transaction_id) === transactionId
        );
      })
    );
  }
  // Nur die von Vinted gelieferte bisherige Kennung verbindet einen Chat mit dem Bestand.
  // Mit readTransaction ergänzt der Abruf Chats mit offenem Käuferangebot um die Transaktion.
  async function readMessagingConversation(read, id, readTransaction) {
    if (!messagingId(id)) return null;
    const body = await read(conversationUrl + id);
    return normalizeMessagingConversation(body, id, readTransaction);
  }
  async function normalizeMessagingConversation(body, id, readTransaction) {
    const externalId = identifier(body?.core_id_deprecated);
    if (
      !externalId ||
      body.id !== id ||
      !Array.isArray(body.messages) ||
      typeof body.is_unread_by_current_user !== 'boolean' ||
      body.messages.some((message) => message?.conversation_id !== id || !record(message.data))
    )
      return null;
    const data = body.data;
    const items = data?.items;
    const transactionId = identifier(data?.transaction_id);
    const transaction = transactionId
      ? { id: transactionId, current_user_side: data.current_user_side }
      : null;
    const conversation = {
      id: externalId,
      opposite_user: partner(body),
      read_by_current_user: !body.is_unread_by_current_user,
      unread: body.is_unread_by_current_user,
      messages: body.messages.map((message) => message.data),
      transaction,
      ...(body.conversation_type === 'order' && data?.transaction_id == null
        ? { escrowOrderId: identifier(data?.escrow_order_id) }
        : {}),
      item: items?.length === 1 ? items[0] : null,
    };
    if (!readTransaction || !hasPendingOffer(conversation)) return { conversation };
    try {
      const response = await readTransaction('/api/v2/transactions/' + transaction.id);
      return { conversation: withNegotiationTransaction(conversation, response) };
    } catch {
      // Ohne Transaktionsdetails bleibt das Angebot unbestätigt; der Chat selbst ist gültig.
      return { conversation };
    }
  }
  // Aufträge kennen die bisherige Gesprächsnummer. Die Messaging-UUID kommt aus dem gespeicherten
  // Gespräch oder aus dem Postfach und wird immer am Gespräch gegen `core_id_deprecated` bestätigt.
  const conversationUrl = 'https://api.vinted.de/messaging/main/conversations/';
  const knownMessagingIds = new Map();
  function rememberMessagingId(key, uuid) {
    if (knownMessagingIds.size >= 500 && !knownMessagingIds.has(key))
      knownMessagingIds.delete(knownMessagingIds.keys().next().value);
    knownMessagingIds.set(key, uuid);
  }
  const isConversationGone = (error) => [404, 410].includes(error?.httpStatus ?? error?.status);
  async function readKnownConversation(read, uuid) {
    try {
      const body = await read(conversationUrl + uuid);
      return body?.id === uuid ? body : null;
    } catch (error) {
      if (isConversationGone(error)) return null;
      throw error;
    }
  }
  async function findMessagingConversation(read, accountId, coreId, storedMessagingId) {
    if (!identifier(accountId) || !identifier(coreId)) return null;
    const key = accountId + ':' + coreId;
    for (const uuid of new Set([knownMessagingIds.get(key), storedMessagingId])) {
      if (!messagingId(uuid)) continue;
      const body = await readKnownConversation(read, uuid);
      if (identifier(body?.core_id_deprecated) === coreId) {
        rememberMessagingId(key, uuid);
        return body;
      }
    }
    knownMessagingIds.delete(key);
    const otherConversations = new Set(
      [...knownMessagingIds].flatMap(([known, uuid]) =>
        known.startsWith(accountId + ':') ? [uuid] : [],
      ),
    );
    const readInbox = createInboxReader(read);
    let detailReads = 0;
    for (let page = 1; page <= 5; page++) {
      const response = await readInbox(page);
      const rows = response?.conversations;
      const totalPages = record(response?.pagination)?.total_pages;
      if (!Array.isArray(rows) || !Number.isSafeInteger(totalPages)) return null;
      for (const row of rows) {
        const uuid = record(row)?.id;
        if (!messagingId(uuid) || otherConversations.has(uuid)) continue;
        if (detailReads >= 50) return null;
        detailReads++;
        const body = await readKnownConversation(read, uuid);
        const foundId = identifier(body?.core_id_deprecated);
        if (!foundId) continue;
        rememberMessagingId(accountId + ':' + foundId, uuid);
        if (foundId === coreId) return body;
      }
      if (page >= totalPages) break;
    }
    return null;
  }
  async function resolveMessagingConversation(
    read,
    accountId,
    coreId,
    storedMessagingId,
    readTransaction,
  ) {
    const body = await findMessagingConversation(read, accountId, coreId, storedMessagingId);
    return body ? normalizeMessagingConversation(body, body.id, readTransaction) : null;
  }

  // Cursor sind an einen einzigen Kontoabruf gebunden. Keine Fortsetzung aus einem anderen Konto.
  const inboxUrl = 'https://api.vinted.de/messaging/main/inbox';
  function createInboxReader(read) {
    const urls = [inboxUrl];
    return async function readPage(page) {
      if (!Number.isInteger(page) || page < 1 || page > 150) return null;
      // Lokale Folgeabrufe starten mit einer Seitennummer, ohne gespeicherten Anbieter-Cursor.
      for (let index = Math.min(page, urls.length); index <= page; index++) {
        const url = urls[index - 1];
        if (!url) return null;
        const response = await read(url);
        const rows = response?.conversations;
        const pagination = response?.pagination;
        if (!Array.isArray(rows) || rows.length > 100 || !record(pagination)) return null;
        if (!Object.hasOwn(pagination, 'has_next')) {
          if (!Number.isSafeInteger(pagination.total_pages) || pagination.total_pages < 0)
            return null;
          if (index < pagination.total_pages)
            urls[index] = inboxUrl + '?page=' + (index + 1) + '&per_page=20';
          if (index === page) return response;
          continue;
        }
        if (typeof pagination.has_next !== 'boolean') return null;
        const conversations = rows.map(normalizeInboxConversation);
        if (
          conversations.includes(null) ||
          new Set(conversations.map((row) => row.id)).size !== rows.length
        )
          return null;
        if (pagination.has_next) {
          const next = pagination.next_cursor;
          const temporary = response.pagination_temp?.next_cursor;
          if (!rows.length || typeof next !== 'string' || !next.trim() || next.length > 2048)
            return null;
          const params = new URLSearchParams({ next_cursor: next });
          if (temporary != null) {
            if (typeof temporary !== 'string' || temporary.length > 2048) return null;
            if (temporary) params.set('next_cursor_temp', temporary);
          }
          const nextUrl = inboxUrl + '?' + params;
          if (urls.slice(0, index).includes(nextUrl)) return null;
          urls[index] = nextUrl;
        }
        if (index === page)
          return {
            conversations,
            pagination: { total_pages: index + Number(pagination.has_next) },
          };
        if (!pagination.has_next) return null;
      }
      return null;
    };
  }
  const api = {
    parse,
    notificationKind,
    partnerMetadata,
    completePartnerProfile,
    createInboxReader,
    readMessagingConversation,
    findMessagingConversation,
    resolveMessagingConversation,
    withNegotiationTransaction,
    messagingId,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FlipbaseVintedInboxEvents = api;
})(globalThis);
