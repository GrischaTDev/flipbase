(function exposeMessages(root) {
  const identifier = (input) => {
    const text = typeof input === 'number' && Number.isSafeInteger(input) ? String(input) : input;
    return typeof text === 'string' && /^[1-9][0-9]{0,31}$/.test(text) ? text : null;
  };
  function readCsrfToken(document) {
    const validToken = (token) => typeof token === 'string' && token.trim() && token.length <= 512;
    const metadata = document.querySelector('meta[name="csrf-token"]')?.content;
    if (validToken(metadata)) return metadata;
    // Aktuelle Vinted-Seiten liefern den Schutzwert in einem Next.js-JSON-Frame.
    // Nur JSON lesen; ausgelieferte Skripte niemals ausführen.
    for (const script of document.scripts) {
      if (script.src) continue;
      const frame = script.textContent?.trim().match(/^self\.__next_f\.push\(([\s\S]*)\);?$/);
      if (!frame) continue;
      try {
        const payload = JSON.parse(frame[1]);
        const match =
          typeof payload?.[1] === 'string'
            ? payload[1].match(/"CSRF_TOKEN"\s*:\s*("(?:[^"\\]|\\.)*")/)
            : null;
        const token = match ? JSON.parse(match[1]) : null;
        if (validToken(token)) return token;
      } catch {
        // Unvollständige oder andere Frames sind keine Sitzungsfreigabe.
      }
    }
    return null;
  }
  function attachmentBytes(attachment) {
    if (!attachment) return null;
    if (
      !['image/jpeg', 'image/png'].includes(attachment.mimeType) ||
      typeof attachment.name !== 'string' ||
      attachment.name.length > 200 ||
      typeof attachment.base64 !== 'string' ||
      attachment.base64.length > 350_000 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.base64)
    )
      throw new Error('Ungültiger Bildanhang.');
    const bytes = Uint8Array.from(root.atob(attachment.base64), (character) =>
      character.charCodeAt(0),
    );
    const valid =
      attachment.mimeType === 'image/png'
        ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!valid || bytes.length > 256 * 1024) throw new Error('Ungültiger Bildanhang.');
    return bytes;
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
  function hasVisiblePhoto(photos) {
    return (
      Array.isArray(photos) &&
      photos.some(
        (photo) =>
          typeof photo?.url === 'string' &&
          photo.url.startsWith('https://') &&
          photo.is_hidden !== true &&
          photo.hidden_at == null,
      )
    );
  }
  /** Eigene neue Bildnachricht mit dem gesendeten Text; liefert deren Vinted-Nummer. */
  function newPhotoMessageId(message, accountId, expectedText, baseline) {
    const data = message?.data;
    const entity = data?.entity;
    const id = identifier(data?.id) ?? identifier(entity?.id);
    const sender = identifier(message?.sender_id) ?? identifier(entity?.user_id);
    return id &&
      !baseline.has(id) &&
      sender === accountId &&
      normalizeLineEndings(entity?.body ?? data?.content ?? '') === expectedText &&
      entity?.is_hidden !== true &&
      data?.is_message_content_hidden !== true &&
      (hasVisiblePhoto(entity?.photos) || hasVisiblePhoto(data?.photos))
      ? id
      : null;
  }
  async function send(
    adapter,
    accountId,
    command,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    const conversationId = identifier(command.externalConversationId);
    if (
      !conversationId ||
      (command.text !== null &&
        (typeof command.text !== 'string' || command.text.length > 10_000)) ||
      (!command.text?.trim() && !command.attachment)
    )
      throw new Error('Ungültiger Nachrichtenauftrag.');
    const bytes = attachmentBytes(command.attachment);
    async function identity() {
      if (identifier((await adapter.read('/api/v2/users/current'))?.user?.id) !== accountId) {
        const error = new Error('Das Vinted-Konto wurde gewechselt.');
        error.code = 'identity_changed';
        throw error;
      }
    }
    function conversationDetail(body) {
      const list = body?.messages;
      if (
        identifier(body?.core_id_deprecated) !== conversationId ||
        !isMessagingId(body.id) ||
        !Array.isArray(list) ||
        list.some((message) => message?.conversation_id !== body.id)
      )
        throw Object.assign(new Error('Vinted bestätigt den Gesprächsverlauf nicht.'), {
          code: 'reply_unconfirmed',
        });
      return { messagingId: body.id, allowReply: body.allow_reply, messages: list };
    }
    async function readMessagesAfterReply(messagingId, readToken) {
      const detail = conversationDetail(
        await adapter.read(
          `${messagingUrl}/conversations/${messagingId}`,
          readToken ? { readAfterWriteToken: readToken } : undefined,
        ),
      );
      return detail.messagingId === messagingId ? detail.messages : [];
    }
    function messagingMessageIds(list) {
      return new Set(
        list
          .map((message) => identifier(message?.data?.id) ?? identifier(message?.data?.entity?.id))
          .filter(Boolean),
      );
    }
    let temporaryPhotos = [];
    async function uploadAttachment() {
      const form = new FormData();
      form.append('photo[type]', 'user_msg');
      form.append(
        'photo[file]',
        new Blob([bytes], { type: command.attachment.mimeType }),
        command.attachment.name,
      );
      const uploaded = await adapter.write('/api/v2/photos', { body: form, csrf: adapter.csrf });
      const temporaryId = uploaded?.photo_temp_uuid ?? uploaded?.temp_uuid;
      if (typeof temporaryId !== 'string' || !/^[0-9a-f-]{36}$/i.test(temporaryId))
        throw new Error('Vinted bestätigt den Bildanhang nicht.');
      temporaryPhotos = [temporaryId];
    }
    let replyAttempted = false;
    let replyAccepted = false;
    try {
      if (typeof adapter.csrf !== 'string' || !adapter.csrf.trim() || adapter.csrf.length > 512) {
        const error = new Error('Vinted bestätigt die Browserfreigabe nicht. Öffne Vinted erneut.');
        error.code = 'login_required';
        throw error;
      }
      await identity();
      const found = await root.FlipbaseVintedInboxEvents.findMessagingConversation(
        (url) => adapter.read(url),
        accountId,
        conversationId,
      );
      if (!found)
        throw Object.assign(new Error('Vinted findet dieses Gespräch nicht mehr.'), {
          code: 'conversation_unconfirmed',
        });
      const conversation = conversationDetail(found);
      if (conversation.allowReply === false)
        throw Object.assign(new Error('Vinted erlaubt in diesem Gespräch keine Antwort.'), {
          code: 'provider_rejected',
          httpStatus: 403,
        });
      const baseline = messagingMessageIds(conversation.messages);
      if (bytes) await uploadAttachment();
      replyAttempted = true;
      // Das Gespräch gehört dem eben geprüften Konto; ein anderes Konto lehnt Vinted hier ab.
      const result = await adapter.write(
        `${messagingUrl}/conversations/${conversation.messagingId}/replies`,
        {
          body: JSON.stringify({
            content: command.text ?? '',
            is_personal_data_sharing_check_skipped: false,
            photo_temp_uuids: temporaryPhotos,
          }),
          csrf: adapter.csrf,
          json: true,
        },
      );
      replyAccepted = true;
      const replyId = result?.id;
      const replyData = result?.data;
      const replyEntity = replyData?.entity;
      const expectedText = normalizeLineEndings(command.text ?? '');
      const replyReadToken = nonEmptyToken(result?.read_after_write_token);
      const retryDelays = [500, 1200, 2500];
      if (bytes) {
        const directId = newPhotoMessageId(result, accountId, expectedText, baseline);
        if (
          isMessagingId(replyId) &&
          result?.conversation_id === conversation.messagingId &&
          identifier(result?.sender_id) === accountId &&
          directId
        )
          return { outcome: 'sent', externalMessageId: directId };
        const replySender = identifier(result?.sender_id) ?? identifier(replyEntity?.user_id);
        if (
          (replySender && replySender !== accountId) ||
          (result?.conversation_id != null && result.conversation_id !== conversation.messagingId)
        )
          return { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
        // Die direkte Antwort enthält das Bild nicht immer vollständig. Der Verlauf belegt den Versand,
        // wenn dort seit dem Ausgangsstand genau eine eigene Bildnachricht mit diesem Text neu ist.
        for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
          const after = await readMessagesAfterReply(conversation.messagingId, replyReadToken);
          const added = after.flatMap((message) => {
            const id = newPhotoMessageId(message, accountId, expectedText, baseline);
            return id ? [{ id, isReply: message.id === replyId }] : [];
          });
          const confirmed =
            added.find((message) => message.isReply) ?? (added.length === 1 ? added[0] : undefined);
          if (confirmed) return { outcome: 'sent', externalMessageId: confirmed.id };
          if (added.length > 1 || attempt === retryDelays.length) break;
          await wait(retryDelays[attempt]);
        }
        return { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
      }
      const replyType = result?.message_type;
      if (
        !isMessagingId(replyId) ||
        identifier(result?.sender_id) !== accountId ||
        (result?.conversation_id != null && result.conversation_id !== conversation.messagingId) ||
        (replyType != null && replyType !== 'reply_plain') ||
        normalizeLineEndings(replyData?.content) !== expectedText
      )
        return { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
      const directExternalMessageId = identifier(replyData?.id);
      if (
        directExternalMessageId &&
        !baseline.has(directExternalMessageId) &&
        result?.conversation_id === conversation.messagingId
      )
        return { outcome: 'sent', externalMessageId: directExternalMessageId };
      let matches = [];
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        const after = await readMessagesAfterReply(conversation.messagingId, replyReadToken);
        matches = after.filter((raw) => raw?.id === replyId);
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
      return matches.length === 1 &&
        externalMessageId &&
        !baseline.has(externalMessageId) &&
        identifier(message?.sender_id) === accountId &&
        (confirmedPlain || confirmedEntity)
        ? { outcome: 'sent', externalMessageId }
        : { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' };
    } catch (error) {
      const failed =
        !replyAttempted ||
        (!replyAccepted &&
          Number.isInteger(error.httpStatus) &&
          error.httpStatus >= 400 &&
          error.httpStatus < 500 &&
          error.httpStatus !== 408);
      return {
        outcome: failed ? 'failed' : 'outcome_unknown',
        errorCode: error.code ?? 'provider_unavailable',
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
      };
    }
  }
  const api = { send, attachmentBytes, readCsrfToken };
  root.FlipbaseVintedMessages = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
