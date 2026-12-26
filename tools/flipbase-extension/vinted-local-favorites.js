(function exposeFavorites(root) {
  const identifier = (input) => {
    const candidate = Number.isSafeInteger(input) ? String(input) : input;
    return typeof candidate === 'string' && /^[1-9][0-9]{0,31}$/.test(candidate) ? candidate : null;
  };
  async function read(readJson, accountId, now = Date.now()) {
    if (identifier((await readJson('/api/v2/users/current'))?.user?.id) !== accountId)
      throw Object.assign(new Error('Das Vinted-Konto wurde gewechselt.'), {
        code: 'identity_changed',
      });
    const events = new Map();
    for (let page = 1; page <= 2; page++) {
      const response = await readJson(
        `/web/api/notifications/notifications?page=${page}&per_page=100&mark_as_read=false`,
      );
      if (!Array.isArray(response?.notifications) || response.notifications.length > 100)
        throw new Error('Vinted bestätigt die Favoriten nicht.');
      for (const notification of response.notifications) {
        if (notification.entry_type !== 20) continue;
        const link = typeof notification.link === 'string' ? notification.link : '';
        const actorId = identifier(
          link.match(/(?:[?&])(?:offering_id|user_id)=([1-9][0-9]{0,31})(?:&|$)/)?.[1],
        );
        const itemId = identifier(notification.subject_id);
        const eventAt =
          typeof notification.updated_at === 'string' &&
          /^\d{4}-\d{2}-\d{2}T/.test(notification.updated_at)
            ? Date.parse(notification.updated_at)
            : NaN;
        if (!actorId || !itemId || !/\/(?:want_it|messaging)(?:\/|\?|$)/.test(link)) continue;
        if (
          typeof notification.id !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            notification.id,
          ) ||
          !Number.isFinite(eventAt) ||
          eventAt > now + 60_000
        )
          throw new Error('Vinted liefert ein ungültiges Favoritenereignis.');
        if (actorId !== accountId) {
          const event = {
            externalId: notification.id,
            actorId,
            itemId,
            eventAt: new Date(eventAt).toISOString(),
          };
          const previous = events.get(notification.id);
          if (previous && JSON.stringify(previous) !== JSON.stringify(event))
            throw new Error('Vinted liefert widersprüchliche Favoritenereignisse.');
          events.set(notification.id, event);
        }
      }
      if (response.notifications.length < 100 || response.pagination?.total_pages <= page) break;
    }
    if (identifier((await readJson('/api/v2/users/current'))?.user?.id) !== accountId)
      throw Object.assign(new Error('Das Vinted-Konto wurde gewechselt.'), {
        code: 'identity_changed',
      });
    return [...events.values()].sort((first, second) =>
      first.eventAt.localeCompare(second.eventAt),
    );
  }
  const messagingUrl = 'https://api.vinted.de/messaging/main';
  const isMessagingId = (value) =>
    typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  const normalizeLineEndings = (value) =>
    typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : null;
  const nonEmptyToken = (value) =>
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 512 &&
    !/[\r\n]/.test(value)
      ? value.trim()
      : undefined;
  // Nachrichten von Vinted, Statusmeldungen und eigene Antworten; kein anderer Absender.
  const isVintedSupportHistory = (messages, accountId) =>
    Array.isArray(messages) &&
    messages.some((message) => message?.entity_type === 'portal_message') &&
    messages.every(
      (message) =>
        ['portal_message', 'action_message', 'status_message'].includes(message?.entity_type) ||
        (message?.entity_type === 'message' && identifier(message.entity?.user_id) === accountId),
    );
  async function hasConversation(adapter, accountId, recipientId) {
    const eventsApi = root.FlipbaseVintedInboxEvents;
    for (let page = 1; page <= 25; page++) {
      const inbox = await adapter.read(`inbox:${page}`);
      const totalPages = inbox?.pagination?.total_pages;
      if (
        !Array.isArray(inbox?.conversations) ||
        inbox.conversations.length > 100 ||
        !Number.isSafeInteger(totalPages) ||
        totalPages < page
      )
        throw Object.assign(new Error('Vinted bestätigt das vollständige Postfach nicht.'), {
          code: 'invalid_response',
        });
      for (const row of inbox.conversations) {
        const partner = identifier(row?.opposite_user?.id);
        if (partner === recipientId) return true;
        if (partner) continue;
        // Nur bestätigte Verläufe mit Vinted selbst dürfen bei der Empfängerprüfung entfallen.
        const id = row?.id;
        // Ungelesene Verläufe öffnet nur die Person selbst, sonst gälten sie bei Vinted als gelesen.
        if (isMessagingId(id) && row.unread !== false)
          throw Object.assign(new Error('Im Vinted-Postfach liegt eine ungelesene Nachricht.'), {
            code: 'unread_support_chat',
          });
        if (!eventsApi?.readMessagingConversation || !isMessagingId(id))
          throw Object.assign(
            new Error('Das Vinted-Postfach konnte nicht vollständig geprüft werden.'),
            {
              code: 'source_partial',
            },
          );
        const detail = (await eventsApi.readMessagingConversation((url) => adapter.read(url), id))
          ?.conversation;
        if (
          detail?.read_by_current_user !== true ||
          detail.opposite_user ||
          detail.transaction ||
          !isVintedSupportHistory(detail.messages, accountId)
        )
          throw Object.assign(
            new Error('Das Vinted-Postfach konnte nicht vollständig geprüft werden.'),
            {
              code: 'source_partial',
            },
          );
      }
      if (page >= totalPages) return false;
    }
    throw Object.assign(new Error('Das Vinted-Postfach konnte nicht vollständig geprüft werden.'), {
      code: 'source_partial',
    });
  }
  async function send(
    adapter,
    accountId,
    command,
    _messages,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    if (
      !identifier(command.actorId) ||
      !identifier(command.itemId) ||
      typeof command.text !== 'string' ||
      !command.text.trim() ||
      command.text.length > 2000
    )
      throw new Error('Ungültiger Favoritenauftrag.');
    let step = 'identity';
    try {
      if (typeof adapter.csrf !== 'string' || !adapter.csrf.trim() || adapter.csrf.length > 512)
        throw Object.assign(new Error('Vinted bestätigt die Browserfreigabe nicht.'), {
          code: 'login_required',
        });
      const verifyIdentity = async () => {
        if (identifier((await adapter.read('/api/v2/users/current'))?.user?.id) !== accountId)
          throw Object.assign(new Error('Das Vinted-Konto wurde gewechselt.'), {
            code: 'identity_changed',
          });
      };
      await verifyIdentity();
      step = 'wardrobe';
      let item;
      for (let page = 1; page <= 25; page++) {
        const wardrobe = await adapter.read(
          `/api/v2/wardrobe/${accountId}/items?page=${page}&per_page=20`,
        );
        if (!Array.isArray(wardrobe?.items) || !Number.isInteger(wardrobe.pagination?.total_pages))
          throw new Error('Vinted bestätigt den Artikelzustand nicht.');
        item = wardrobe.items.find((candidate) => identifier(candidate.id) === command.itemId);
        if (item || page >= wardrobe.pagination.total_pages) break;
      }
      if (!item || item.is_closed !== false || item.is_reserved === true)
        return { outcome: 'skipped', errorCode: 'inactive_item' };
      step = 'inbox';
      // Bereits laufende Unterhaltungen werden nicht mit einer Favoritenvorlage unterbrochen.
      if (await hasConversation(adapter, accountId, command.actorId))
        return { outcome: 'skipped', errorCode: 'existing_conversation' };
      step = 'identity';
      await verifyIdentity();
      step = 'create';
      const created = await adapter.write(`${messagingUrl}/inquiries`, {
        body: JSON.stringify({
          item_ids: [command.itemId],
          receiver_id: command.actorId,
        }),
        json: true,
        csrf: adapter.csrf,
      });
      const id = created?.conversation_id;
      if (!isMessagingId(id))
        throw Object.assign(new Error('Vinted bestätigt das Gespräch nicht.'), {
          code: 'conversation_unconfirmed',
        });
      const initialReadToken = nonEmptyToken(created?.read_after_write_token);
      const readConversation = async (initial, readToken) => {
        const detail = await adapter.read(
          `${messagingUrl}/conversations/${id}`,
          readToken ? { readAfterWriteToken: readToken } : undefined,
        );
        const conversationId = identifier(detail?.core_id_deprecated);
        const partners = detail?.opposite_users;
        const partner = Array.isArray(partners) && partners.length === 1 ? partners[0]?.data : null;
        const data = detail?.data;
        const items = data?.items;
        const itemEntry = Array.isArray(items) && items.length === 1 ? items[0] : null;
        const transactionId = identifier(data?.transaction_id);
        const messages = detail?.messages;
        if (
          !conversationId ||
          detail?.id !== id ||
          data?.current_user_side !== 'seller' ||
          identifier(partner?.id) !== command.actorId ||
          identifier(itemEntry?.inventory_item_id) !== command.itemId ||
          (itemEntry?.is_deleted != null && itemEntry.is_deleted !== false) ||
          (created?.transaction_id != null &&
            (!transactionId || transactionId !== identifier(created.transaction_id))) ||
          !Array.isArray(messages) ||
          messages.some((message) => message?.conversation_id !== id)
        )
          throw Object.assign(new Error('Vinted bestätigt das Gespräch nicht.'), {
            code: 'conversation_unconfirmed',
          });
        if (initial && messages.length > 0) return { conversationId, transactionId, messages };
        if (detail?.conversation_type !== 'inquiry')
          throw Object.assign(new Error('Vinted bestätigt das Gespräch nicht.'), {
            code: 'conversation_unconfirmed',
          });
        if (initial && detail?.allow_reply !== true)
          throw Object.assign(new Error('Vinted erlaubt in diesem Gespräch keine Antwort.'), {
            code: 'reply_not_allowed',
            rejected: true,
          });
        return { conversationId, transactionId, messages };
      };
      step = 'conversation';
      const before = await readConversation(true, initialReadToken);
      if (before.messages.length) return { outcome: 'skipped', errorCode: 'existing_conversation' };
      step = 'identity';
      await verifyIdentity();
      step = 'reply';
      const reply = await adapter.write(`${messagingUrl}/conversations/${id}/replies`, {
        body: JSON.stringify({
          content: command.text,
          is_personal_data_sharing_check_skipped: false,
          photo_temp_uuids: [],
        }),
        json: true,
        csrf: adapter.csrf,
      });
      step = 'confirm';
      const replyId = reply?.id;
      const replyData = reply?.data;
      const replyType = reply?.message_type;
      const expectedText = normalizeLineEndings(command.text);
      if (
        !isMessagingId(replyId) ||
        identifier(reply?.sender_id) !== accountId ||
        (reply?.conversation_id != null && reply.conversation_id !== id) ||
        (replyType != null && replyType !== 'reply_plain') ||
        normalizeLineEndings(replyData?.content) !== expectedText
      )
        throw Object.assign(new Error('Vinted bestätigt die Antwort nicht.'), {
          code: 'reply_unconfirmed',
        });
      const directExternalMessageId = identifier(replyData?.id);
      if (directExternalMessageId && reply?.conversation_id === id) {
        return command.offer
          ? {
              outcome: 'sent',
              externalMessageId: directExternalMessageId,
              conversationId: before.conversationId,
              ...(before.transactionId ? { transactionId: before.transactionId } : {}),
            }
          : { outcome: 'sent', externalMessageId: directExternalMessageId };
      }
      const replyReadToken = nonEmptyToken(reply?.read_after_write_token);
      const retryDelays = [500, 1200, 2500];
      let after = {
        conversationId: before.conversationId,
        transactionId: before.transactionId,
        messages: [],
      };
      let matches = [];
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        await verifyIdentity();
        after = await readConversation(false, replyReadToken);
        matches = after.messages.filter((raw) => raw?.id === replyId);
        if (matches.length > 0 || attempt === retryDelays.length) break;
        await wait(retryDelays[attempt]);
      }
      const message = matches[0];
      const data = message?.data;
      const entity = data?.entity;
      const isPlainReply = message?.message_type === 'reply_plain';
      const externalMessageId = isPlainReply ? identifier(data?.id) : identifier(entity?.id);
      const confirmedPlain =
        isPlainReply &&
        normalizeLineEndings(data?.content) === expectedText &&
        data?.is_message_content_hidden !== true;
      const confirmedEntity =
        !isPlainReply &&
        data?.entity_type === 'message' &&
        identifier(entity?.user_id) === accountId &&
        normalizeLineEndings(entity?.body) === expectedText &&
        entity?.is_hidden !== true &&
        !(Array.isArray(entity?.photos) && entity.photos.length);
      if (
        before.conversationId !== after.conversationId ||
        matches.length !== 1 ||
        !externalMessageId ||
        identifier(message?.sender_id) !== accountId ||
        (!confirmedPlain && !confirmedEntity)
      )
        throw Object.assign(new Error('Vinted bestätigt die Antwort nicht.'), {
          code: 'reply_unconfirmed',
        });
      return command.offer
        ? {
            outcome: 'sent',
            externalMessageId,
            conversationId: after.conversationId,
            ...(after.transactionId ? { transactionId: after.transactionId } : {}),
          }
        : { outcome: 'sent', externalMessageId };
    } catch (error) {
      const attempted = step === 'create' || step === 'conversation' || step === 'reply';
      const rejected =
        error?.rejected === true ||
        (Number.isInteger(error?.httpStatus) &&
          error.httpStatus >= 400 &&
          error.httpStatus < 500 &&
          error.httpStatus !== 408);
      const rawCode = error?.code ?? 'unavailable';
      const code = rejected && rawCode === 'provider_unavailable' ? 'provider_rejected' : rawCode;
      return {
        outcome: step === 'confirm' || (attempted && !rejected) ? 'outcome_unknown' : 'failed',
        errorCode: code === 'provider_rejected' ? `favorite_${step}_rejected` : code,
        ...(error?.retryAfter ? { retryAfter: error.retryAfter } : {}),
      };
    }
  }
  function offerPriceCents(originalPriceCents, offer) {
    if (
      !Number.isSafeInteger(originalPriceCents) ||
      originalPriceCents < 1 ||
      originalPriceCents > 100_000_000 ||
      !offer ||
      !['amount', 'percentage'].includes(offer.type) ||
      Object.keys(offer).some((key) => !['type', 'value'].includes(key)) ||
      typeof offer.value !== 'number' ||
      !Number.isFinite(offer.value) ||
      offer.value <= 0 ||
      Math.abs(offer.value * 100 - Math.round(offer.value * 100)) > 0.000001 ||
      (offer.type === 'percentage' ? offer.value < 1 || offer.value > 50 : offer.value > 1_000_000)
    )
      return null;
    const discount = Math.round(offer.value * 100);
    const price =
      offer.type === 'amount'
        ? originalPriceCents - discount
        : Math.round((originalPriceCents * (10000 - discount)) / 10000);
    return price > 0 && price < originalPriceCents && price >= Math.ceil(originalPriceCents / 2)
      ? price
      : null;
  }
  async function readOfferConversation(adapter, command) {
    // Der gemeinsame Postfachleser kennt Vinteds Cursorparameter (next_cursor) für Folgeseiten.
    const eventsApi = root.FlipbaseVintedInboxEvents;
    if (!eventsApi?.createInboxReader) return null;
    const readInbox = eventsApi.createInboxReader((url) => adapter.read(url));
    let messagingId = null;
    for (let page = 1; page <= 25; page++) {
      const inbox = await readInbox(page);
      const conversations = inbox?.conversations;
      if (!Array.isArray(conversations) || conversations.length === 0) break;
      for (const row of conversations) {
        if (identifier(row?.opposite_user?.id) === command.actorId && isMessagingId(row?.id)) {
          messagingId = row.id;
          break;
        }
      }
      if (messagingId || page >= Number(inbox?.pagination?.total_pages)) break;
    }
    if (!messagingId) return null;
    const detail = await adapter.read(`${messagingUrl}/conversations/${messagingId}`);
    if (detail?.id !== messagingId) return null;
    const partners = detail?.opposite_users;
    const partner = Array.isArray(partners) && partners.length === 1 ? partners[0]?.data : null;
    const items = detail?.data?.items;
    const itemRow = Array.isArray(items) && items.length === 1 ? items[0] : null;
    const rawMessages = Array.isArray(detail?.messages) ? detail.messages : [];
    return {
      id: detail.core_id_deprecated,
      opposite_user: { id: partner?.id },
      transaction: {
        id: detail?.data?.transaction_id,
        item_id: itemRow?.inventory_item_id,
      },
      messages: rawMessages.map((msg) =>
        msg?.message_type === 'reply_plain'
          ? {
              id: msg.data?.id,
              entity: {
                id: msg.data?.id,
                user_id: msg.sender_id,
                body: msg.data?.content,
              },
            }
          : msg?.data,
      ),
    };
  }
  async function checkFavoriteOfferConversation(adapter, accountId, command) {
    const conversation = await readOfferConversation(adapter, command);
    const itemIds = [
      conversation?.item_id,
      conversation?.item?.id,
      conversation?.transaction?.item_id,
    ]
      .map(identifier)
      .filter(Boolean);
    if (
      identifier(conversation?.id) !== command.conversationId ||
      identifier(conversation?.opposite_user?.id) !== command.actorId ||
      identifier(conversation?.transaction?.id) !== command.transactionId ||
      !itemIds.length ||
      itemIds.some((itemId) => itemId !== command.itemId)
    )
      return 'transaction_changed';
    const messages = conversation?.messages;
    if (
      typeof command.text !== 'string' ||
      !command.text.trim() ||
      !Array.isArray(messages) ||
      !messages.some(
        (message) =>
          (identifier(message?.id) ?? identifier(message?.entity?.id)) ===
            command.externalMessageId &&
          identifier(message?.entity?.user_id) === accountId &&
          normalizeLineEndings(message?.entity?.body) === normalizeLineEndings(command.text),
      )
    )
      return 'conversation_unconfirmed';
    return messages.length === 1 ? null : 'existing_conversation';
  }
  async function prepareOffer(adapter, accountId, command) {
    if (
      !identifier(command.actorId) ||
      !identifier(command.itemId) ||
      !identifier(command.conversationId) ||
      !identifier(command.transactionId) ||
      !identifier(command.externalMessageId)
    )
      return { outcome: 'skipped', errorCode: 'missing_transaction' };
    if (identifier((await adapter.read('/api/v2/users/current'))?.user?.id) !== accountId)
      throw Object.assign(new Error('Das Vinted-Konto wurde gewechselt.'), {
        code: 'identity_changed',
      });
    let item;
    for (let page = 1; page <= 25; page++) {
      const wardrobe = await adapter.read(
        `/api/v2/wardrobe/${accountId}/items?page=${page}&per_page=20`,
      );
      if (!Array.isArray(wardrobe?.items) || !Number.isInteger(wardrobe.pagination?.total_pages))
        throw new Error('Vinted bestätigt den Artikelzustand nicht.');
      item = wardrobe.items.find((candidate) => identifier(candidate.id) === command.itemId);
      if (item || page >= wardrobe.pagination.total_pages) break;
    }
    if (!item || item.is_closed !== false || item.is_reserved === true)
      return { outcome: 'skipped', errorCode: 'inactive_item' };
    const amount = item.price?.amount;
    if (
      item.price?.currency_code !== 'EUR' ||
      !/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,2})?$/.test(String(amount))
    )
      return { outcome: 'skipped', errorCode: 'invalid_price' };
    const originalPriceCents = Math.round(Number(amount) * 100);
    const price = offerPriceCents(originalPriceCents, command.offer);
    if (price === null) return { outcome: 'skipped', errorCode: 'invalid_price' };
    const preparationError = await checkFavoriteOfferConversation(adapter, accountId, command);
    if (preparationError) return { outcome: 'skipped', errorCode: preparationError };
    return { originalPriceCents, offerPriceCents: price };
  }
  async function sendOffer(adapter, accountId, command) {
    let attempted = false;
    try {
      if (typeof adapter.csrf !== 'string' || !adapter.csrf.trim() || adapter.csrf.length > 512)
        throw Object.assign(new Error('Vinted bestätigt die Browserfreigabe nicht.'), {
          code: 'login_required',
        });
      const prepared = await prepareOffer(adapter, accountId, command);
      if (prepared.outcome) return prepared;
      if (
        prepared.originalPriceCents !== command.originalPriceCents ||
        prepared.offerPriceCents !== command.offerPriceCents
      )
        return { outcome: 'skipped', errorCode: 'price_changed' };
      if (identifier((await adapter.read('/api/v2/users/current'))?.user?.id) !== accountId)
        throw Object.assign(new Error('Das Vinted-Konto wurde gewechselt.'), {
          code: 'identity_changed',
        });
      // Zwischen Vorbereitung und Versand liegen serverseitige Freigabe und Kontoprüfung.
      const sendingError = await checkFavoriteOfferConversation(adapter, accountId, command);
      if (sendingError) return { outcome: 'skipped', errorCode: sendingError };
      attempted = true;
      const result = await adapter.write(`/api/v2/transactions/${command.transactionId}/offers`, {
        body: JSON.stringify({
          offer: { currency: 'EUR', price: (prepared.offerPriceCents / 100).toFixed(2) },
        }),
        json: true,
        csrf: adapter.csrf,
      });
      const externalOfferId = identifier(result?.offer?.id);
      if (result?.code === 99 || result?.message_code === 'validation_error')
        return { outcome: 'failed', errorCode: 'provider_rejected' };
      // Eine erfolgreiche HTTP-Antwort allein bestätigt kein konkretes Angebot.
      return externalOfferId && !result.code && !result.errors && !result.message_code
        ? { outcome: 'sent', externalOfferId }
        : { outcome: 'outcome_unknown', errorCode: 'offer_unconfirmed' };
    } catch (error) {
      const rejected =
        !attempted ||
        (Number.isInteger(error.httpStatus) &&
          error.httpStatus >= 400 &&
          error.httpStatus < 500 &&
          error.httpStatus !== 408);
      return {
        outcome: rejected ? 'failed' : 'outcome_unknown',
        errorCode:
          rejected && attempted && error.code === 'provider_unavailable'
            ? 'provider_rejected'
            : (error.code ?? 'unavailable'),
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
      };
    }
  }
  const api = { read, send, offerPriceCents, prepareOffer, sendOffer };
  root.FlipbaseVintedFavorites = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
