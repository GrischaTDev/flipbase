// Reine Verträge und Parser; Chrome-Zugriff bleibt im Hintergrundadapter.
(function exposeVintedLocalCore(root) {
  const requestTypes = new Set([
    'PREPARE',
    'READINESS',
    'RECHECK',
    'BIND',
    'SYNC',
    'INBOX_SYNC',
    'INBOX_DETAIL',
    'SOURCE_DETAILS',
    'MESSAGES_SEND',
    'FAVORITES_SYNC',
    'FAVORITES_SEND',
    'NEGOTIATIONS_SEND',
    'DISCONNECT',
  ]);
  const negotiationPauseCodes = [
    'identity_changed',
    'login_required',
    'interaction_required',
    'verification_required',
    'session_blocked',
    'local_binding_invalid',
  ];
  function persistNegotiationPause(installation, outcome, now) {
    if (outcome.errorCode === 'rate_limited')
      installation.schedule = {
        ...installation.schedule,
        retryAfter: outcome.retryAfter ?? now + 300_000,
      };
    else if (negotiationPauseCodes.includes(outcome.errorCode))
      installation.schedule = {
        ...installation.schedule,
        pauseReason: outcome.errorCode,
      };
  }
  function throwNegotiationError(outcome, installation) {
    if (outcome.errorCode) {
      const error = new Error(
        'Die Vinted-Sitzung wurde pausiert. Pr�fe sie vor weiteren Vorg�ngen.',
      );
      error.code = outcome.errorCode;
      if (outcome.errorCode === 'rate_limited')
        error.retryAfter = installation.schedule?.retryAfter;
      throw error;
    }
  }
  const storageKey = 'vinted_local_installation';
  const requestPrefix = 'FLIPBASE_VINTED_LOCAL_';
  class LocalBindingInvalidError extends Error {
    constructor() {
      super(
        'Die lokale Verbindung ist nicht mehr gültig. Prüfe das Konto erneut und erteile eine neue Freigabe.',
      );
      this.code = 'local_binding_invalid';
    }
  }
  // Belegte Erweiterung ist kein Fehler des Abrufs; die App wartet und versucht es erneut.
  function localBusyError(message) {
    const error = new Error(message);
    error.code = 'local_busy';
    return error;
  }
  function identityChangedError() {
    const error = new Error('Das Vinted-Konto wurde gewechselt.');
    error.code = 'identity_changed';
    return error;
  }
  const identifier = (value) => {
    const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
    return typeof text === 'string' && /^[1-9][0-9]{0,31}$/.test(text) ? text : null;
  };
  const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const uuid = (value) =>
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const hex = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const decimal = (value) => {
    const amount =
      typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : value;
    return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 ? amount : null;
  };
  const image = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch {
      return null;
    }
  };

  function isAppOrigin(origin) {
    try {
      const url = new URL(origin);
      return (
        url.origin === origin &&
        ((url.protocol === 'https:' && ['app.flipbase.de', 'flipbase.de'].includes(url.hostname)) ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
      );
    } catch {
      return false;
    }
  }

  function isApiUrl(address, appOrigin) {
    try {
      const url = new URL(address);
      const app = new URL(appOrigin);
      return (
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === '/functions/v1/marketplace-local-extension' &&
        (url.origin === 'https://api.flipbase.de' ||
          (['localhost', '127.0.0.1'].includes(app.hostname) &&
            app.protocol === 'http:' &&
            ['http://127.0.0.1:54351', 'http://localhost:54351'].includes(url.origin)))
      );
    } catch {
      return false;
    }
  }

  function parseRequest(message, origin) {
    if (
      !isAppOrigin(origin) ||
      !record(message) ||
      typeof message.type !== 'string' ||
      !message.type.startsWith(requestPrefix) ||
      typeof message.requestId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(message.requestId)
    )
      return null;
    const action = message.type.slice(requestPrefix.length);
    if (!requestTypes.has(action)) return null;
    const allowedKeys = ['PREPARE', 'READINESS', 'RECHECK'].includes(action)
      ? ['type', 'requestId']
      : ['type', 'requestId', 'payload'];
    if (Object.keys(message).some((key) => !allowedKeys.includes(key))) return null;
    if (['PREPARE', 'READINESS', 'RECHECK'].includes(action))
      return { action, requestId: message.requestId };
    const payload = message.payload;
    if (!record(payload) || !uuid(payload.workspaceId) || !uuid(payload.connectionId)) return null;
    const payloadKeys =
      action === 'BIND'
        ? ['workspaceId', 'connectionId', 'externalAccountId', 'apiUrl', 'expiresAt', 'tokenHash']
        : action === 'SOURCE_DETAILS'
          ? ['workspaceId', 'connectionId', 'entryId', 'externalId']
          : action === 'INBOX_DETAIL'
            ? ['workspaceId', 'connectionId', 'conversationId']
            : ['workspaceId', 'connectionId'];
    if (Object.keys(payload).some((key) => !payloadKeys.includes(key))) return null;
    if (action === 'SOURCE_DETAILS' && (!uuid(payload.entryId) || !identifier(payload.externalId)))
      return null;
    if (action === 'INBOX_DETAIL' && !uuid(payload.conversationId)) return null;
    if (
      action === 'BIND' &&
      (!identifier(payload.externalAccountId) ||
        !hex(payload.tokenHash) ||
        !isApiUrl(payload.apiUrl, origin) ||
        typeof payload.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(payload.expiresAt)))
    )
      return null;
    return { action, requestId: message.requestId, payload };
  }

  function parseIdentity(profile) {
    const user = record(profile) && record(profile.user) ? profile.user : null;
    const id = identifier(user?.id);
    const username = user?.login ?? user?.username;
    if (
      !id ||
      typeof username !== 'string' ||
      !/^[^\p{Cc}]{1,120}$/u.test(username) ||
      !username.trim()
    ) {
      throw new Error(
        'Vinted-Anmeldung nicht bestätigt. Melde Dich im reservierten Vinted-Tab an und versuche es erneut.',
      );
    }
    return { id, username: username.trim() };
  }

  function detectPageState({
    pathname = '',
    text: pageText = '',
    hasPassword = false,
    hasChallenge = false,
  }) {
    if (/deine sitzung wurde blockiert|your session (?:has been|was) blocked/i.test(pageText))
      return 'session_blocked';
    if (hasChallenge || /bist du ein mensch|verify you are human|mensch.prüfung/i.test(pageText))
      return 'interaction_required';
    if (pathname.includes('/2fa') || /bestätigungscode|verification code|sms.code/i.test(pageText))
      return 'verification_required';
    if (hasPassword || pathname.startsWith('/member/login')) return 'login_required';
    return 'ready';
  }

  function assertPageReady(state) {
    const errors = {
      session_blocked:
        'Vinted hat die Sitzung blockiert. Der Abgleich wurde gestoppt. Prüfe die Sitzung direkt bei Vinted.',
      interaction_required:
        'Vinted verlangt eine manuelle Prüfung. Löse sie im reservierten Vinted-Tab und versuche es erneut.',
      verification_required:
        'Vinted verlangt einen Bestätigungscode. Gib ihn direkt im reservierten Vinted-Tab ein.',
      login_required: 'Melde Dich zuerst im reservierten Vinted-Tab an und versuche es erneut.',
    };
    if (state !== 'ready') {
      const error = new Error(errors[state] ?? 'Der Vinted-Browser ist nicht bereit.');
      error.code = state;
      throw error;
    }
  }

  // Artikel-Erstellung ist getrennt von einer bestätigten Veröffentlichung.
  function itemCreationTime(item, observedAt) {
    for (const value of [item.created_at_ts, item.created_at]) {
      let milliseconds;
      if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value))) {
        const numeric = Number(value);
        milliseconds = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
      } else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        const [year = 0, month = 0, day = 0] = value.slice(0, 10).split('-').map(Number);
        if (
          day < 1 ||
          month < 1 ||
          month > 12 ||
          day > new Date(Date.UTC(year, month, 0)).getUTCDate()
        )
          continue;
        milliseconds = Date.parse(value);
      } else continue;
      if (
        Number.isFinite(milliseconds) &&
        milliseconds > 0 &&
        milliseconds <= Date.parse(observedAt)
      )
        return new Date(milliseconds).toISOString();
    }
    return null;
  }

  function publicationState(item) {
    if (item.is_draft === true) return 'draft';
    if (item.is_closed === true) return 'ended';
    if (item.item_alert_type === 'delayed_publication' || item.is_processing === true)
      return 'processing';
    if (item.is_hidden === true) return 'hidden';
    if (
      ['is_draft', 'is_hidden', 'is_closed', 'is_reserved', 'is_visible', 'is_processing'].some(
        (field) => item[field] != null && typeof item[field] !== 'boolean',
      )
    )
      return 'unknown';
    if (item.is_reserved === true) return 'reserved';
    // Vinteds eigene Kleiderschrankliste liefert die fünf Zustandsflags ohne is_visible.
    if (
      item.is_visible !== false &&
      ['is_draft', 'is_hidden', 'is_closed', 'is_reserved', 'is_processing'].every(
        (field) => item[field] === false,
      )
    )
      return 'active';
    return item.is_visible === true ? 'active' : 'unknown';
  }

  function parseAccountBan(profile) {
    const user = record(profile) && record(profile.user) ? profile.user : null;
    if (typeof user?.is_account_banned !== 'boolean') return null;
    if (!user.is_account_banned) {
      // Befristete Sperre (z. B. 5 Tage): Vinted meldet sie nur als Einschränkung mit Ablaufdatum.
      const restriction = record(user.action_restriction) ? user.action_restriction : null;
      const end =
        typeof restriction?.expiration_date === 'string'
          ? Date.parse(restriction.expiration_date.trim())
          : Number.NaN;
      return Number.isFinite(end) && end > 0
        ? { banned: true, banDate: new Date(end).toISOString() }
        : { banned: false, banDate: null };
    }
    const raw = user.account_ban_date;
    let banDate = null;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = /^\d{10,13}$/.test(raw.trim())
        ? Number(raw.trim()) < 10_000_000_000
          ? Number(raw.trim()) * 1000
          : Number(raw.trim())
        : Date.parse(raw.trim());
      if (Number.isFinite(parsed) && parsed > 0) banDate = new Date(parsed).toISOString();
    } else if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
      if (Number.isFinite(ms)) banDate = new Date(ms).toISOString();
    }
    return { banned: true, banDate };
  }

  function parseSnapshot(identity, profile, items, observedAt, publicationsComplete) {
    if (parseIdentity(profile).id !== identity.id)
      throw new Error('Das Vinted-Konto wurde gewechselt. Verbinde es erneut.');
    const user = profile.user;
    const bio = user.about ?? user.bio;
    const entries = [
      {
        kind: 'profile',
        externalId: identity.id,
        sortAt: observedAt,
        body: {
          username: identity.username,
          displayName: text(user.name) ?? identity.username,
          location: text(user.city),
          bio: typeof bio === 'string' ? bio : null,
          bioState: typeof bio === 'string' ? 'loaded' : 'not_loaded',
          imageUrl: image(user.photo?.url),
          feedbackCount: count(user.feedback_count),
          feedbackReputation: decimal(user.feedback_reputation),
          positiveFeedbackCount: count(user.positive_feedback_count),
          neutralFeedbackCount: count(user.neutral_feedback_count),
          negativeFeedbackCount: count(user.negative_feedback_count),
          itemCount: count(user.item_count),
          observedAt,
        },
      },
    ];
    const ids = new Set();
    for (const item of items) {
      const id = record(item) ? identifier(item.id) : null;
      if (!id || identifier(item.user_id) !== identity.id || ids.has(id)) {
        throw new Error(
          'Vinted lieferte unvollständige oder fremde Anzeigen. Es wurden keine Daten importiert.',
        );
      }
      ids.add(id);
      const state = publicationState(item);
      if (state === 'ended') continue;
      const createdAt = itemCreationTime(item, observedAt);
      const photos = Array.isArray(item.photos) ? item.photos.slice(0, 20) : [];
      entries.push({
        kind: 'publication',
        externalId: id,
        sortAt: createdAt ?? '1970-01-01T00:00:00.000Z',
        body: {
          title: text(item.title) ?? 'Inserat',
          publicationState: state,
          createdAt,
          occurredAt: null,
          text: typeof item.description === 'string' ? item.description : null,
          textState: typeof item.description === 'string' ? 'loaded' : 'not_loaded',
          price: decimal(item.price?.amount),
          currency:
            typeof item.price?.currency_code === 'string' &&
            /^[A-Z]{3}$/.test(item.price.currency_code)
              ? item.price.currency_code
              : 'EUR',
          status: text(item.status),
          imageUrl: image(photos[0]?.url),
          imageUrls: photos.map((photo) => image(photo?.url)).filter(Boolean),
          promoted: typeof item.promoted === 'boolean' ? item.promoted : null,
          isClosed: typeof item.is_closed === 'boolean' ? item.is_closed : null,
          isReserved: typeof item.is_reserved === 'boolean' ? item.is_reserved : null,
          brand: text(item.brand),
          size: text(item.size),
          metrics: {
            views: count(item.view_count),
            favorites: count(item.favourite_count),
            observedAt,
          },
        },
      });
    }
    const accountBan = parseAccountBan(profile);
    return {
      identity,
      observedAt,
      entries,
      publicationsComplete,
      ...(accountBan ? { accountBan } : {}),
    };
  }

  async function readSnapshot(readJson, expectedId, now = () => new Date().toISOString()) {
    const profile = await readJson('/api/v2/users/current');
    const identity = parseIdentity(profile);
    if (identity.id !== expectedId)
      throw new Error('Das Vinted-Konto wurde gewechselt. Verbinde es erneut.');
    const accountBan = parseAccountBan(profile);
    if (accountBan?.banned) {
      return parseSnapshot(identity, profile, [], now(), false);
    }
    const items = [];
    let complete = false;
    let totalPages;
    for (let page = 1; page <= 25; page++) {
      if (parseIdentity(await readJson('/api/v2/users/current')).id !== expectedId)
        throw identityChangedError();
      const response = await readJson(
        `/api/v2/wardrobe/${expectedId}/items?page=${page}&per_page=20`,
      );
      const currentTotal = count(response?.pagination?.total_pages);
      if (
        !record(response) ||
        !Array.isArray(response.items) ||
        response.items.length > 20 ||
        currentTotal === null ||
        (currentTotal < page &&
          !(page === 1 && currentTotal === 0 && response.items.length === 0)) ||
        (totalPages !== undefined && totalPages !== currentTotal)
      )
        throw new Error(
          'Vinted lieferte keine gültige vollständige Seitenfolge. Versuche den Abgleich später erneut.',
        );
      totalPages = currentTotal;
      items.push(...response.items);
      if (page >= totalPages) {
        complete = true;
        break;
      }
    }
    if (parseIdentity(await readJson('/api/v2/users/current')).id !== expectedId)
      throw identityChangedError();
    return parseSnapshot(identity, profile, items, now(), complete);
  }

  const publicBinding = (binding) => ({
    workspaceId: binding.workspaceId,
    connectionId: binding.connectionId,
    externalAccountId: binding.externalAccountId,
    expiresAt: binding.expiresAt,
  });

  function inboxDate(input) {
    if (typeof input === 'string' && /^[0-9]{10,13}$/.test(input)) input = Number(input);
    if (typeof input === 'number' && Number.isFinite(input) && input > 0)
      input = input < 10_000_000_000 ? input * 1000 : input;
    const parsed = new Date(input);
    if (
      (typeof input !== 'string' && typeof input !== 'number') ||
      !Number.isFinite(parsed.getTime())
    )
      throw new Error('Vinted lieferte eine ungültige Nachrichtenzeit.');
    return parsed.toISOString();
  }

  // Vinteds Verfügbarkeitsstatus gehört in den Verlauf, ist aber keine neue Chataktivität.
  function isUnavailableItemText(value) {
    return (
      typeof value === 'string' &&
      /^(?:(?:(?:dieser|der) )?artikel(?: ist)? nicht(?: mehr)? verfügbar|(?:this )?item (?:is )?(?:no longer available|not available|unavailable))[.!…]*$/u.test(
        value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de'),
      )
    );
  }
  function isUnavailableItemNotice(body) {
    return (
      ['status_message', 'action_message', 'payment_message'].includes(
        String(body['messageType']),
      ) &&
      (isUnavailableItemText(body['title']) || isUnavailableItemText(body['text']))
    );
  }

  function inboxMessageDate(message) {
    for (const input of [
      message.created_at_ts,
      message.entity?.created_at_ts,
      message.created_at,
      message.entity?.created_at,
    ]) {
      if (input === null || input === undefined) continue;
      try {
        return inboxDate(input);
      } catch {
        // Eine weitere vom Anbieter gelieferte Zeit kann gültig sein.
      }
    }
    throw new Error('Vinted lieferte eine ungültige Nachrichtenzeit.');
  }

  function inboxOfferPrice(entity) {
    const price = record(entity.price) ? entity.price : {};
    const original = record(entity.original_price) ? entity.original_price : {};
    const amount = decimal(price.amount ?? entity.price);
    const originalAmount = decimal(original.amount ?? entity.original_price);
    const currency = text(price.currency_code ?? original.currency_code);
    if (amount === null || !currency || !/^[A-Z]{3}$/.test(currency))
      return text(entity.price_label);
    const formatter = new Intl.NumberFormat('de-DE', { style: 'currency', currency });
    // Beide belegten Preise passen in den vorhandenen Preislabel-Vertrag.
    return (
      formatter.format(amount) +
      (originalAmount !== null &&
      originalAmount > amount &&
      (!original.currency_code || original.currency_code === currency)
        ? ` statt ${formatter.format(originalAmount)}`
        : '')
    );
  }

  async function inboxMessageEntry(message, conversationId, accountId, conversation, observedAt) {
    if (!record(message) || !record(message.entity))
      throw new Error('Vinted lieferte eine unvollständige Nachricht.');
    const entity = message.entity;
    const occurredAt = inboxMessageDate(message);
    const sourceType = text(message.entity_type);
    const sourceTitle = text(entity.title) ?? sourceType ?? 'Nachricht';
    const sourceText =
      text(entity.body) ??
      text(entity.text) ??
      text(entity.message) ??
      text(record(entity.message) ? entity.message.body : null) ??
      text(entity.title) ??
      text(entity.status_title);
    const isDeliveryNotice =
      ['status_message', 'action_message'].includes(sourceType) &&
      ['Geliefert', 'Sendung zugestellt'].includes(sourceTitle) &&
      sourceText === sourceTitle;
    const messageType = isDeliveryNotice ? 'status_message' : sourceType;
    const title = isDeliveryNotice ? 'Geliefert' : sourceTitle;
    const messageText = isDeliveryNotice ? 'Geliefert' : sourceText;
    const eventGroup = isDeliveryNotice ? null : text(message.event_group);
    const eventType = isDeliveryNotice ? null : text(message.event_type);
    const isSystemMessage = ['status_message', 'action_message', 'payment_message'].includes(
      messageType,
    );
    const senderId = identifier(entity.user_id) ?? identifier(entity.sender_id);
    const direction = senderId ? (senderId === accountId ? 'outbound' : 'inbound') : 'unknown';
    const priceLabel = ['offer_request_message', 'offer_message'].includes(message.entity_type)
      ? inboxOfferPrice(entity)
      : text(entity.price_label);
    const imageUrls = [
      ...new Set(
        [
          ...(Array.isArray(entity.photos)
            ? entity.photos.map((photo) =>
                typeof photo === 'string'
                  ? photo
                  : (photo?.url ?? photo?.full_size_url ?? photo?.image_url ?? photo?.thumbnail),
              )
            : []),
          ...(Array.isArray(entity.photo_urls) ? entity.photo_urls : []),
        ]
          .map(image)
          .filter(Boolean),
      ),
    ].slice(0, 10);
    let externalId = identifier(message.id) ?? identifier(entity.id);
    if (!externalId) {
      const source = JSON.stringify({
        conversationId,
        // Gleiche Ereignisidentität wie im Cloudimport; veränderliche Templates zählen nicht dazu.
        ...(isSystemMessage
          ? {
              type: messageType,
              createdAt: occurredAt,
              eventGroup,
              eventType,
              title,
              text: messageText,
              priceLabel,
              direction,
              imageUrls,
            }
          : {
              type: message.entity_type,
              createdAt: message.created_at_ts ?? occurredAt,
              eventGroup: message.event_group,
              eventType: message.event_type,
              entity,
            }),
      });
      const digest = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
      externalId = `event:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    }
    return {
      kind: 'message',
      externalId,
      parentExternalId: conversationId,
      sortAt: occurredAt,
      body: {
        title,
        text: messageText,
        occurredAt,
        direction,
        messageType,
        priceLabel,
        imageUrls,
        eventType,
        eventGroup,
        ...(root.FlipbaseVintedNegotiation?.providerTime(message.created_at_ts, observedAt)
          ? (() => {
              const offer = root.FlipbaseVintedNegotiation?.readOffer(
                message,
                conversation,
                accountId,
              );
              return offer ? { negotiationOffer: offer } : {};
            })()
          : {}),
        offerStatus:
          typeof entity.status === 'number' && Number.isSafeInteger(entity.status)
            ? ({ 10: 'pending', 20: 'accepted', 30: 'rejected', 40: 'cancelled' }[entity.status] ??
              text(entity.status_title) ??
              String(entity.status))
            : (text(entity.status) ?? text(entity.status_title)),
      },
    };
  }

  // `inbox:<Seite>` und `conversation:<Nummer>` löst der Vinted-Tab über Vinteds Messaging-Adressen auf.
  async function readInbox(readJson, expectedId, state, now = () => new Date().toISOString()) {
    if (
      !record(state) ||
      !Number.isInteger(state.nextPage) ||
      state.nextPage < 1 ||
      state.nextPage > 20 ||
      !Array.isArray(state.versions) ||
      state.versions.length > 400
    )
      throw new Error('Der gespeicherte Postfachstand ist ungültig.');
    const identity = parseIdentity(await readJson('/api/v2/users/current'));
    if (identity.id !== expectedId) throw identityChangedError();
    const observedAt = now();
    const page = state.mode === 'latest' ? 1 : state.nextPage;
    const response = await readJson(`inbox:${page}`);
    if (
      !record(response) ||
      !Array.isArray(response.conversations) ||
      response.conversations.length > 20 ||
      !record(response.pagination) ||
      !Number.isInteger(response.pagination.total_pages) ||
      response.pagination.total_pages < 0
    )
      throw new Error('Vinted lieferte eine unvollständige Gesprächsliste.');
    const totalPages = response.pagination.total_pages;
    if (totalPages === 0 && response.conversations.length > 0)
      throw new Error('Vinted lieferte eine widersprüchliche Gesprächsliste.');
    const entries = [];
    const conversationIds = new Set();
    const messageIds = new Set();
    const versions = new Map(state.versions.map((version) => [version.externalId, version]));
    let detailReads = 0;
    let messageCount = 0;
    const eventParser = root.FlipbaseVintedInboxEvents;
    const eventBatches = [];
    const candidates = [...response.conversations].sort((left, right) => {
      if (!!left.detailPrepared !== !!right.detailPrepared) return left.detailPrepared ? -1 : 1;
      const previousLeft = versions.get(identifier(left.id));
      const previousRight = versions.get(identifier(right.id));
      const leftUnchanged =
        previousLeft?.sourceUpdatedAt === inboxDate(left.updated_at) &&
        !isUnavailableItemText(previousLeft?.text);
      const rightUnchanged =
        previousRight?.sourceUpdatedAt === inboxDate(right.updated_at) &&
        !isUnavailableItemText(previousRight?.text);
      return (
        Number(leftUnchanged) - Number(rightUnchanged) ||
        (Date.parse(previousLeft?.detailCheckedAt ?? '') || 0) -
          (Date.parse(previousRight?.detailCheckedAt ?? '') || 0)
      );
    });
    for (const conversation of candidates) {
      const externalId = record(conversation) ? identifier(conversation.id) : null;
      if (!externalId || conversationIds.has(externalId))
        throw new Error('Vinted lieferte mehrdeutige Gespräche.');
      conversationIds.add(externalId);
      const sourceUpdatedAt = inboxDate(conversation.updated_at);
      const previous = versions.get(externalId);
      const reusable =
        previous?.sourceUpdatedAt === sourceUpdatedAt &&
        Number.isFinite(Date.parse(previous.detailCheckedAt));
      const keepActivity =
        reusable ||
        (isUnavailableItemText(conversation.description) &&
          previous &&
          Number.isFinite(Date.parse(previous.occurredAt ?? '')));
      const activityAt = keepActivity ? previous.occurredAt : sourceUpdatedAt;
      const other = record(conversation.opposite_user) ? conversation.opposite_user : {};
      const entry = {
        kind: 'conversation',
        externalId,
        sortAt: activityAt,
        body: {
          title: text(other.login) ?? 'Gespräch',
          text: keepActivity ? previous.text : text(conversation.description),
          occurredAt: activityAt,
          sourceUpdatedAt,
          detailCheckedAt: reusable ? previous.detailCheckedAt : null,
          unread: typeof conversation.unread === 'boolean' ? conversation.unread : null,
          imageUrl: image(record(other.photo) ? other.photo.url : null),
          ...inboxMetadata(conversation),
        },
      };
      entries.push(entry);
      const checkedAt = reusable ? Date.parse(previous.detailCheckedAt) : NaN;
      const canReadUnread = Boolean(
        eventParser && conversation.unread === true && identifier(other.id),
      );
      if (
        (conversation.unread !== false && !canReadUnread) ||
        detailReads >= 3 ||
        messageCount >= 200 ||
        (Number.isFinite(checkedAt) &&
          !conversation.detailPrepared &&
          !canReadUnread &&
          !isUnavailableItemText(previous?.text) &&
          checkedAt <= Date.parse(observedAt) &&
          Date.parse(observedAt) - checkedAt < 86_400_000)
      )
        continue;
      if (parseIdentity(await readJson('/api/v2/users/current')).id !== expectedId)
        throw identityChangedError();
      const detail = await readJson(`conversation:${externalId}`);
      detailReads++;
      if (
        !record(detail) ||
        !record(detail.conversation) ||
        identifier(detail.conversation.id) !== externalId ||
        !Array.isArray(detail.conversation.messages)
      )
        throw new Error('Vinted lieferte einen anderen oder unvollständigen Gesprächsverlauf.');
      if (canReadUnread) {
        const check = await readJson(`inbox:${page}`);
        const same = check?.conversations?.find(
          (candidate) => identifier(candidate.id) === externalId,
        );
        if (
          same?.unread !== true ||
          detail.conversation.read_by_current_user !== false ||
          identifier(detail.conversation.opposite_user?.id) !== identifier(other.id)
        )
          throw new Error(
            'Vinted hat den Lesestatus beim Abruf verändert. Der Postfachabruf wurde beendet.',
          );
      }
      if (eventParser) {
        const events = await eventParser.parse(detail, expectedId, observedAt);
        eventBatches.push(events);
      }
      const relation = detail.conversation.transaction;
      if (
        root.FlipbaseVintedNegotiation &&
        identifier(relation?.id) &&
        (identifier(relation?.seller_id) === expectedId ||
          relation?.current_user_side === 'seller') &&
        messageCount < 200
      ) {
        const transaction = await readJson(`/api/v2/transactions/${relation.id}`);
        const purchase = root.FlipbaseVintedNegotiation.readPurchase(
          transaction?.transaction,
          detail.conversation,
          expectedId,
          observedAt,
        );
        if (purchase) {
          const digest = await root.crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('purchase:' + purchase.event.transactionId),
          );
          const externalId = `event:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
          entries.push({
            kind: 'message',
            externalId,
            parentExternalId: entry.externalId,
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
          messageIds.add(externalId);
          messageCount++;
        }
      }
      const remaining = 200 - messageCount;
      const messages = detail.conversation.messages;
      for (const [field, value] of Object.entries(inboxMetadata(detail.conversation))) {
        if (value !== null) entry.body[field] = value;
      }
      // Eine begrenzte Teilkopie bestätigt niemals die vollständige Detailrevision.
      if (messages.length <= remaining) entry.body.detailCheckedAt = observedAt;
      let latestMessageAt = null;
      for (const message of [...messages]
        .sort((left, right) => inboxMessageDate(right).localeCompare(inboxMessageDate(left)))
        .slice(0, remaining)) {
        const messageEntry = await inboxMessageEntry(
          message,
          externalId,
          expectedId,
          detail.conversation,
          observedAt,
        );
        if (messageIds.has(messageEntry.externalId)) {
          if (
            messageEntry.externalId.startsWith('event:') &&
            ['status_message', 'action_message', 'payment_message'].includes(
              messageEntry.body.messageType,
            )
          )
            continue;
          throw new Error('Vinted lieferte mehrdeutige Nachrichten.');
        }
        messageIds.add(messageEntry.externalId);
        entries.push(messageEntry);
        messageCount++;
        if (isUnavailableItemNotice(messageEntry.body)) {
          if (
            latestMessageAt === null &&
            previous &&
            Number.isFinite(Date.parse(previous.occurredAt ?? ''))
          ) {
            entry.body.text = previous.text;
            entry.body.occurredAt = previous.occurredAt;
            entry.sortAt = previous.occurredAt;
          }
          continue;
        }
        if (
          messageEntry.body.text &&
          (latestMessageAt === null || messageEntry.sortAt > latestMessageAt)
        ) {
          latestMessageAt = messageEntry.sortAt;
          entry.body.text = messageEntry.body.text;
          entry.body.occurredAt = messageEntry.sortAt;
          entry.sortAt = messageEntry.sortAt;
        }
      }
    }
    if (parseIdentity(await readJson('/api/v2/users/current')).id !== expectedId)
      throw identityChangedError();
    const batch = {
      identity: { id: identity.id },
      observedAt,
      page,
      nextPage: response.partial
        ? page
        : state.mode === 'latest' && state.nextPage > 1
          ? state.nextPage
          : page < Math.min(totalPages, 20)
            ? page + 1
            : 1,
      conversationsComplete:
        !response.partial && (totalPages === 0 || page === totalPages) && totalPages <= 20,
      entries,
      ...(eventParser
        ? {
            inboxEvents: {
              version: 1,
              observedAt,
              events: eventBatches.flatMap((events) => events.events),
              complete:
                !response.partial &&
                (totalPages === 0 || page === totalPages) &&
                (eventBatches.length > 0 || (page === 1 && response.conversations.length === 0)) &&
                eventBatches.every((events) => events.complete),
              coveredConversationIds: eventBatches.flatMap(
                (events) => events.coveredConversationIds,
              ),
            },
          }
        : {}),
    };
    // Reserve für RPC-Hülle und die größere JSONB-Darstellung auf dem Server.
    const encoder = new TextEncoder();
    let bytes = encoder.encode(JSON.stringify(batch)).length;
    for (let index = entries.length - 1; bytes > 400 * 1024 && index >= 0; index--) {
      const entry = entries[index];
      if (entry.kind !== 'message') continue;
      bytes -= encoder.encode(JSON.stringify(entry)).length + 1;
      entries.splice(index, 1);
      const conversation = entries.find(
        (parent) => parent.kind === 'conversation' && parent.externalId === entry.parentExternalId,
      );
      if (conversation) conversation.body.detailCheckedAt = null;
    }
    if (bytes > 400 * 1024)
      throw new Error(
        'Die Gesprächsliste überschreitet die maximale Größe dieses Lesepiloten. Es wurde nichts importiert.',
      );
    return batch;
  }

  function inboxMetadata(conversation) {
    const item = record(conversation.item) ? conversation.item : {};
    const transaction = record(conversation.transaction) ? conversation.transaction : {};
    const other = record(conversation.opposite_user) ? conversation.opposite_user : {};
    // Ein privates Angebot ist kein Artikelpreis.
    const price = item.price;
    const photos = item.photos ?? conversation.item_photos;
    const photo = Array.isArray(photos) ? photos[0] : null;
    let lastActiveAt = null;
    try {
      if (other.last_logged_in_at ?? other.last_loged_on_ts)
        lastActiveAt = inboxDate(other.last_logged_in_at ?? other.last_loged_on_ts);
    } catch {
      /* Unbekannte Aktivitätsangaben bleiben leer. */
    }
    return {
      itemId: identifier(
        conversation.item_id ??
          item.id ??
          transaction.item_id ??
          (Array.isArray(transaction.item_ids) && transaction.item_ids.length === 1
            ? transaction.item_ids[0]
            : null),
      ),
      itemTitle: text(conversation.item_title ?? item.title ?? transaction.item_title),
      itemImageUrl: image(
        photo?.thumbnails?.find((thumbnail) => thumbnail.type === 'thumb310x430')?.url ??
          photo?.url ??
          conversation.item_photo?.url ??
          item.photo?.url ??
          transaction.item_photo?.url,
      ),
      itemPrice: decimal(record(price) ? price.amount : price),
      itemCurrency: text(record(price) ? price.currency_code : null),
      partnerId: identifier(other.id),
      lastActiveAt,
      transactionStatus: text(transaction.status_title),
    };
  }

  async function readInboxDetail(readJson, expectedId, state, now) {
    const externalId = identifier(state.externalConversationId);
    if (!externalId) throw new Error('Das Gespräch wurde nicht bestätigt.');
    let detail;
    const batch = await readInbox(
      async (path) => {
        if (path.startsWith('inbox:')) {
          detail = await readJson(`conversation:${externalId}`);
          if (identifier(detail?.conversation?.id) !== externalId)
            throw new Error('Das Gespräch wurde gewechselt.');
          // Details enthalten nicht immer updated_at. Keine Abrufzeit erfinden:
          // die neueste echte Nachrichtenzeit bzw. bekannte Listenrevision verwenden.
          const messageDates = Array.isArray(detail.conversation.messages)
            ? detail.conversation.messages.map(inboxMessageDate).sort()
            : [];
          const sourceUpdatedAt =
            detail.conversation.updated_at ??
            messageDates.at(-1) ??
            state.versions.find((version) => version.externalId === externalId)?.sourceUpdatedAt;
          return {
            conversations: [{ ...detail.conversation, updated_at: sourceUpdatedAt, unread: false }],
            pagination: { total_pages: 1 },
          };
        }
        if (path === `conversation:${externalId}`) return detail;
        return readJson(path);
      },
      expectedId,
      {
        ...state,
        nextPage: 1,
        mode: 'latest',
        versions: state.versions.map((version) => ({ ...version, detailCheckedAt: null })),
      },
      now,
    );
    batch.nextPage = state.nextPage;
    batch.conversationsComplete = false;
    const conversation = batch.entries.find((entry) => entry.kind === 'conversation');
    conversation.body.unread =
      typeof detail.conversation.unread === 'boolean' ? detail.conversation.unread : null;
    return batch;
  }

  function createRuntime(adapter) {
    let running = false;
    const readinessStates = {
      login_required: 'login_required',
      identity_changed: 'identity_mismatch',
      permission_required: 'permission_required',
      interaction_required: 'challenge_required',
      verification_required: 'challenge_required',
      session_blocked: 'blocked',
      local_binding_revoked: 'revoked',
      local_binding_paused: 'paused',
      local_binding_expired: 'expired',
      local_binding_invalid: 'unavailable',
    };
    function publicReadiness(installation, state, checkedAt = adapter.now()) {
      const binding = installation?.binding;
      return {
        state,
        workspaceId: binding?.workspaceId ?? null,
        connectionId: binding?.connectionId ?? null,
        externalAccountId: binding?.externalAccountId ?? null,
        checkedAt: new Date(checkedAt).toISOString(),
        version: adapter.version ?? '1.7.0',
      };
    }
    function readStatus(installation) {
      if (!installation?.binding) return publicReadiness(null, 'unbound');
      if (!(Date.parse(installation.binding.expiresAt) > adapter.now()))
        return publicReadiness(installation, 'expired');
      const pauseReason = installation.schedule?.pauseReason;
      if (pauseReason)
        return publicReadiness(
          installation,
          readinessStates[pauseReason] ?? 'paused',
          installation.readiness?.checkedAt ?? adapter.now(),
        );
      if (installation.schedule?.retryAfter > adapter.now())
        return publicReadiness(installation, 'paused');
      return publicReadiness(
        installation,
        installation.readiness?.state ?? 'unavailable',
        installation.readiness?.checkedAt ?? adapter.now(),
      );
    }
    async function checkReadiness(origin, { explicit = false } = {}) {
      let installation = await adapter.load();
      if (!installation?.binding || installation.binding.appOrigin !== origin)
        return publicReadiness(null, 'unbound');
      if (running || installation.leaseUntil > adapter.now())
        return publicReadiness(installation, 'unavailable');
      running = true;
      adapter.begin?.({ action: 'READINESS' });
      let acquired = false;
      let state = 'unavailable';
      try {
        if (!(Date.parse(installation.binding.expiresAt) > adapter.now())) {
          state = 'expired';
        } else {
          const pauseReason = installation.schedule?.pauseReason;
          if (
            pauseReason &&
            !['login_required', 'local_binding_invalid', 'permission_required'].includes(
              pauseReason,
            ) &&
            !(explicit && ['interaction_required', 'verification_required'].includes(pauseReason))
          ) {
            state = readinessStates[pauseReason] ?? 'paused';
          } else if (installation.schedule?.retryAfter > adapter.now()) {
            state = 'paused';
          } else {
            installation = { ...installation, leaseUntil: adapter.now() + 55_000 };
            await adapter.save(installation);
            acquired = true;
            await heartbeat(installation.binding, installation.secret);
            const current = await adapter.readIdentity(installation.tabId);
            if (current.identity.id !== installation.binding.externalAccountId)
              throw identityChangedError();
            installation.tabId = current.tabId;
            installation.identity = current.identity;
            installation.schedule = { ...installation.schedule };
            delete installation.schedule.pauseReason;
            delete installation.schedule.lastError;
            state = 'ready';
          }
        }
      } catch (error) {
        state = readinessStates[error.code] ?? 'unavailable';
        installation = await adapter.load();
        if (installation && error.code) {
          installation.schedule = { ...installation.schedule, lastError: error.code };
          if (readinessStates[error.code]) installation.schedule.pauseReason = error.code;
          if (error.code === 'rate_limited')
            installation.schedule.retryAfter = error.retryAfter ?? adapter.now() + 300_000;
        }
      } finally {
        try {
          if (installation?.binding) {
            if (acquired) delete installation.leaseUntil;
            installation.readiness = { state, checkedAt: adapter.now() };
            await adapter.save(installation);
          }
        } finally {
          running = false;
        }
      }
      return publicReadiness(installation, state);
    }
    async function run(request, origin) {
      if (['READINESS', 'RECHECK'].includes(request.action))
        return checkReadiness(origin, { explicit: request.action === 'RECHECK' });
      if (running)
        throw localBusyError('Ein lokaler Vorgang läuft bereits. Warte bis er beendet ist.');
      running = true;
      adapter.begin?.(request);
      let acquired = false;
      try {
        let installation = await adapter.load();
        if (
          installation?.schedule?.retryAfter > adapter.now() &&
          request.action !== 'DISCONNECT' &&
          !(
            ['MESSAGES_SEND', 'FAVORITES_SEND', 'NEGOTIATIONS_SEND'].includes(request.action) &&
            installation.pendingFinish
          )
        ) {
          const error = new Error(
            'Vinted begrenzt die Abrufe. Warte bis die Pause abgelaufen ist.',
          );
          error.code = 'rate_limited';
          error.retryAfter = installation.schedule.retryAfter;
          throw error;
        }
        if (installation?.leaseUntil > adapter.now())
          throw localBusyError(
            'Ein lokaler Vorgang wird noch ausgeführt. Warte kurz und versuche es erneut.',
          );
        installation = { ...installation, leaseUntil: adapter.now() + 55_000 };
        await adapter.save(installation);
        acquired = true;
        const { action, payload } = request;
        if (action === 'DISCONNECT') {
          const scope = installation.binding ?? installation.pendingScope;
          if (
            !scope ||
            scope.workspaceId !== payload.workspaceId ||
            scope.connectionId !== payload.connectionId ||
            scope.appOrigin !== origin
          ) {
            throw new Error('Diese Verbindung gehört nicht zu diesem Browserprofil.');
          }
          await adapter.remove();
          return { disconnected: true };
        }
        if (action === 'PREPARE') {
          if (installation.binding) {
            try {
              await heartbeat(installation.binding, installation.secret);
            } catch (error) {
              if (!(error instanceof LocalBindingInvalidError)) throw error;
              // Nur eine definitive Serverablehnung entfernt die alte Installation.
              installation = { tabId: installation.tabId, leaseUntil: installation.leaseUntil };
              await adapter.save(installation);
            }
          }
          const identity = await adapter.readIdentity(installation.tabId);
          if (
            installation.binding &&
            installation.binding.externalAccountId !== identity.identity.id
          )
            throw new Error(
              'Im Browser ist ein anderes Vinted-Konto aktiv. Verwende dafür ein separates Browserprofil mit Flipbase-Erweiterung.',
            );
          if (
            !installation.secret ||
            (!installation.binding && installation.pendingUntil <= adapter.now())
          ) {
            const secret = adapter.randomSecret();
            installation.secret = secret;
            installation.tokenHash = await adapter.hash(secret);
            delete installation.pendingScope;
          }
          installation.identity = identity.identity;
          installation.tabId = identity.tabId;
          installation.pendingUntil = adapter.now() + 5 * 60_000;
          await adapter.save(installation);
          return { tokenHash: installation.tokenHash, identity: installation.identity };
        }
        if (!installation.secret || !installation.identity)
          throw new Error('Bereite die lokale Verbindung zuerst erneut vor.');
        if (action === 'BIND') {
          if (
            installation.tokenHash !== payload.tokenHash ||
            installation.identity.id !== payload.externalAccountId ||
            (!installation.binding && installation.pendingUntil <= adapter.now()) ||
            Date.parse(payload.expiresAt) <= adapter.now()
          )
            throw new Error(
              'Die vorbereitete Verbindung ist abgelaufen oder passt nicht zum Vinted-Konto.',
            );
          const existingScope = installation.binding ?? installation.pendingScope;
          if (
            existingScope &&
            (existingScope.workspaceId !== payload.workspaceId ||
              existingScope.connectionId !== payload.connectionId ||
              existingScope.appOrigin !== origin)
          )
            throw new Error(
              'Dieses Browserprofil ist bereits mit einem anderen Konto verbunden. Verwende für ein weiteres Konto ein separates Browserprofil mit Flipbase-Erweiterung.',
            );
          // Seitennachrichten dürfen die Freigabe im Erweiterungsfenster nicht ersetzen.
          if (
            !adapter.confirmBinding ||
            !(await adapter.confirmBinding(
              { ...payload, appOrigin: origin },
              installation.identity,
            ))
          )
            throw new Error('Die Verbindung wurde in der Erweiterung nicht bestätigt.');
          installation.pendingScope = {
            workspaceId: payload.workspaceId,
            connectionId: payload.connectionId,
            appOrigin: origin,
          };
          await adapter.save(installation);
          const current = await adapter.readIdentity(installation.tabId);
          if (current.identity.id !== payload.externalAccountId) throw identityChangedError();
          const binding = { ...payload, appOrigin: origin };
          await heartbeat(binding, installation.secret);
          installation.binding = binding;
          delete installation.pendingScope;
          installation.tabId = current.tabId;
          await adapter.save(installation);
          return publicBinding(binding);
        }
        const binding = installation.binding;
        if (
          !binding ||
          binding.workspaceId !== payload.workspaceId ||
          binding.connectionId !== payload.connectionId ||
          binding.appOrigin !== origin
        )
          throw new Error(
            'Diese Verbindung gehört nicht zu diesem Browserprofil oder Arbeitsplatz.',
          );
        if (
          ['MESSAGES_SEND', 'FAVORITES_SEND', 'NEGOTIATIONS_SEND'].includes(action) &&
          installation.pendingFinish
        ) {
          const { favorite, favoriteAction, negotiation, retryAfter, ...receipt } =
            installation.pendingFinish;
          if (
            favoriteAction &&
            !['favorite_message_sent', 'favorite_offer_finish'].includes(favoriteAction)
          )
            throw new Error('Das gespeicherte Favoritenergebnis ist ungültig.');
          const finished = await adapter.edge(binding, installation.secret, {
            action: negotiation
              ? 'negotiation_finish'
              : (favoriteAction ?? (favorite ? 'favorite_finish' : 'message_finish')),
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
            ...receipt,
          });
          if (finished?.ok !== true) throw new Error('Das Auftragsergebnis wurde nicht bestätigt.');
          delete installation.pendingFinish;
          await adapter.save(installation);
          if (negotiation) throwNegotiationError({ ...receipt, retryAfter }, installation);
          return { reported: true };
        }
        if (Date.parse(binding.expiresAt) <= adapter.now())
          throw new Error('Die lokale Verbindung ist abgelaufen. Verbinde das Konto erneut.');
        const currentGrant = await heartbeat(binding, installation.secret);
        if (action === 'SOURCE_DETAILS') {
          const scope = { workspaceId: binding.workspaceId, connectionId: binding.connectionId };
          const state = await adapter.edge(binding, installation.secret, {
            action: 'source_details_state',
            ...scope,
            entryId: payload.entryId,
            externalId: payload.externalId,
          });
          const matches = (value) =>
            record(value) &&
            value.ok === true &&
            value.workspaceId === scope.workspaceId &&
            value.connectionId === scope.connectionId &&
            value.entryId === payload.entryId &&
            value.externalId === payload.externalId &&
            value.externalAccountId === binding.externalAccountId &&
            Number.isSafeInteger(value.generation) &&
            value.generation > 0 &&
            Date.parse(value.expiresAt) === Date.parse(binding.expiresAt);
          if (!matches(state)) throw new Error('Die lokale Quellfreigabe wurde nicht bestätigt.');
          const read = await adapter.readTransferSource(
            installation.tabId,
            binding.externalAccountId,
            payload.externalId,
          );
          if (
            !record(read?.source) ||
            read.source.externalAccountId !== binding.externalAccountId ||
            read.source.externalId !== payload.externalId
          )
            throw identityChangedError();
          await heartbeat(binding, installation.secret);
          const imported = await adapter.edge(binding, installation.secret, {
            action: 'source_details_import',
            ...scope,
            entryId: payload.entryId,
            externalId: payload.externalId,
            generation: state.generation,
            source: read.source,
          });
          if (
            !matches(imported) ||
            imported.generation !== state.generation ||
            typeof imported.fingerprint !== 'string' ||
            !/^[a-f0-9]{64}$/u.test(imported.fingerprint)
          )
            throw new Error('Die vollständige Quelle konnte nicht bestätigt werden.');
          installation.tabId = read.tabId;
          await adapter.save(installation);
          return {
            ...scope,
            entryId: payload.entryId,
            externalId: payload.externalId,
            fingerprint: imported.fingerprint,
          };
        }
        if (action === 'NEGOTIATIONS_SEND') {
          if (currentGrant.messagesSend !== true || currentGrant.messagesRead !== true)
            return { skipped: true };
          const scope = { workspaceId: binding.workspaceId, connectionId: binding.connectionId };
          const claim = await adapter.edge(binding, installation.secret, {
            action: 'negotiation_claim',
            ...scope,
          });
          if (claim === null) return { empty: true };
          if (!root.FlipbaseVintedNegotiation?.validClaim(claim, binding, adapter.now()))
            throw new Error('Ungültiger Verhandlungsauftrag.');
          const current = await adapter.readIdentity(installation.tabId, {
            sellerOffers: claim.command.kind === 'seller_offer',
          });
          if (current.identity.id !== binding.externalAccountId) throw identityChangedError();
          installation.tabId = current.tabId;
          const receipt = {
            negotiation: true,
            id: claim.jobId,
            claimToken: claim.claimToken,
            outcome: 'outcome_unknown',
            errorCode: 'begin_unconfirmed',
          };
          // Persist before Begin: restart reports uncertainty, never starts a second provider attempt.
          installation.pendingFinish = receipt;
          await adapter.save(installation);
          const begun = await adapter.edge(binding, installation.secret, {
            action: 'negotiation_start',
            ...scope,
            id: claim.jobId,
            claimToken: claim.claimToken,
          });
          if (begun?.ok !== true) throw new Error('Verhandlungsstart wurde nicht bestätigt.');
          installation.pendingFinish = { ...receipt, errorCode: 'provider_unavailable' };
          await adapter.save(installation);
          let outcome;
          try {
            outcome = (
              await adapter.sendNegotiation(installation.tabId, binding.externalAccountId, claim)
            ).outcome;
          } catch (error) {
            outcome = {
              outcome: 'outcome_unknown',
              errorCode: error.code ?? 'provider_unavailable',
              ...(Number.isFinite(error.retryAfter) && error.retryAfter > 0
                ? { retryAfter: error.retryAfter }
                : {}),
            };
          }
          const { retryAfter, ...providerReceipt } = outcome ?? {};
          if (
            (retryAfter !== undefined && (!Number.isFinite(retryAfter) || retryAfter <= 0)) ||
            !root.FlipbaseVintedNegotiation.isResult(providerReceipt)
          )
            throw new Error('Ungültiges Verhandlungsergebnis.');
          installation.pendingFinish = {
            negotiation: true,
            id: claim.jobId,
            claimToken: claim.claimToken,
            ...providerReceipt,
            ...(retryAfter !== undefined ? { retryAfter } : {}),
          };
          persistNegotiationPause(installation, outcome, adapter.now());
          await adapter.save(installation);
          const finished = await adapter.edge(binding, installation.secret, {
            action: 'negotiation_finish',
            ...scope,
            id: claim.jobId,
            claimToken: claim.claimToken,
            ...providerReceipt,
          });
          if (finished?.ok !== true) throw new Error('Verhandlungsergebnis wurde nicht bestätigt.');
          delete installation.pendingFinish;
          await adapter.save(installation);
          throwNegotiationError(outcome, installation);
          return { outcome: outcome.outcome };
        }
        if (action === 'FAVORITES_SYNC') {
          if (currentGrant.messagesRead !== true) return { skipped: true };
          const state = await adapter.edge(binding, installation.secret, {
            action: 'favorites_state',
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
          });
          if (state?.ok !== true || state.externalAccountId !== binding.externalAccountId)
            throw new Error('Die Favoritenfreigabe wurde nicht bestätigt.');
          if (state.notificationReadEnabled !== true && state.enabled !== true)
            return { skipped: true };
          const favorites = await adapter.readFavorites(
            installation.tabId,
            binding.externalAccountId,
          );
          installation.tabId = favorites.tabId;
          await adapter.save(installation);
          const imported = await adapter.edge(binding, installation.secret, {
            action: 'favorites_import',
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
            events: favorites.events,
            ...(state.enabled !== true ? { notificationOnly: true } : {}),
          });
          if (imported?.ok !== true)
            throw new Error('Der Favoritenabgleich wurde nicht bestätigt.');
          return { imported: true };
        }
        if (action === 'MESSAGES_SEND' || action === 'FAVORITES_SEND') {
          const favorite = action === 'FAVORITES_SEND';
          if (favorite) {
            const state = await adapter.edge(binding, installation.secret, {
              action: 'favorites_state',
              workspaceId: binding.workspaceId,
              connectionId: binding.connectionId,
            });
            if (state?.ok !== true || state.externalAccountId !== binding.externalAccountId)
              throw new Error('Die Favoritenfreigabe wurde nicht bestätigt.');
            if (state.enabled !== true) return { skipped: true };
          }
          const current = await adapter.readIdentity(installation.tabId);
          if (current.identity.id !== binding.externalAccountId) throw identityChangedError();
          installation.tabId = current.tabId;
          await adapter.save(installation);
          const claimed = await adapter.edge(binding, installation.secret, {
            action: favorite ? 'favorite_claim' : 'message_claim',
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
            ...(favorite ? { offerSupported: true } : {}),
          });
          if (claimed?.ok !== true)
            throw new Error('Der Nachrichtenauftrag wurde nicht bestätigt.');
          if (!claimed.command) return { pending: false };
          const command = claimed.command;
          if (
            !uuid(command.id) ||
            !uuid(command.claimToken) ||
            (favorite
              ? !identifier(command.actorId) || !identifier(command.itemId)
              : !identifier(command.externalConversationId))
          )
            throw new Error('Der Nachrichtenauftrag ist ungültig.');
          if (favorite && command.stage === 'offer') {
            if (
              !record(command.offer) ||
              !identifier(command.conversationId) ||
              !identifier(command.transactionId) ||
              !identifier(command.externalMessageId)
            )
              throw new Error('Der Angebotsauftrag ist ungültig.');
            const finishOffer = async (outcome) => {
              const { retryAfter, ...receipt } = outcome;
              installation.pendingFinish = {
                favorite: true,
                favoriteAction: 'favorite_offer_finish',
                id: command.id,
                claimToken: command.claimToken,
                ...receipt,
              };
              if (outcome.errorCode === 'rate_limited')
                installation.schedule = {
                  ...installation.schedule,
                  retryAfter: retryAfter ?? adapter.now() + 300_000,
                };
              await adapter.save(installation);
              const result = await adapter.edge(binding, installation.secret, {
                action: 'favorite_offer_finish',
                workspaceId: binding.workspaceId,
                connectionId: binding.connectionId,
                id: command.id,
                claimToken: command.claimToken,
                ...receipt,
              });
              if (result?.ok !== true)
                throw new Error('Das Angebotsergebnis wurde nicht bestätigt.');
              delete installation.pendingFinish;
              await adapter.save(installation);
              if (outcome.errorCode) {
                const error = new Error('Das Angebot konnte nicht gesendet werden.');
                error.code = outcome.errorCode;
                error.retryAfter = retryAfter;
                throw error;
              }
              return { outcome: 'sent', offerOutcome: outcome.outcome };
            };
            let prepared;
            try {
              const response = await adapter.prepareFavoriteOffer(
                installation.tabId,
                binding.externalAccountId,
                command,
              );
              if (Number.isInteger(response.tabId)) installation.tabId = response.tabId;
              prepared = response.outcome;
            } catch (error) {
              prepared = {
                outcome: 'failed',
                errorCode: error.code ?? 'unavailable',
                ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
              };
            }
            if (prepared?.outcome) return await finishOffer(prepared);
            if (
              !Number.isSafeInteger(prepared?.originalPriceCents) ||
              !Number.isSafeInteger(prepared?.offerPriceCents)
            )
              return await finishOffer({ outcome: 'failed', errorCode: 'invalid_price' });
            let started;
            try {
              started = await adapter.edge(binding, installation.secret, {
                action: 'favorite_offer_start',
                workspaceId: binding.workspaceId,
                connectionId: binding.connectionId,
                id: command.id,
                claimToken: command.claimToken,
                ...prepared,
              });
            } catch (error) {
              if (error instanceof LocalBindingInvalidError) {
                const rejected = new Error(
                  'Dieser Angebotsauftrag wurde vor dem Versand verworfen.',
                );
                rejected.code = 'favorite_not_started';
                throw rejected;
              }
              throw error;
            }
            if (started?.ok !== true)
              throw new Error('Der Angebotsversand wurde nicht freigegeben.');
            installation.pendingFinish = {
              favorite: true,
              favoriteAction: 'favorite_offer_finish',
              id: command.id,
              claimToken: command.claimToken,
              outcome: 'outcome_unknown',
              errorCode: 'interrupted',
            };
            await adapter.save(installation);
            let outcome;
            try {
              const response = await adapter.sendFavoriteOffer(
                installation.tabId,
                binding.externalAccountId,
                { ...command, ...prepared },
              );
              if (Number.isInteger(response.tabId)) installation.tabId = response.tabId;
              outcome = response.outcome;
            } catch (error) {
              outcome = {
                outcome: 'outcome_unknown',
                errorCode: error.code ?? 'interrupted',
                ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
              };
            }
            if (!['sent', 'failed', 'outcome_unknown', 'skipped'].includes(outcome?.outcome))
              throw new Error('Der Angebotsstatus ist ungültig.');
            return await finishOffer(outcome);
          }
          const pendingFinish = {
            ...(favorite ? { favorite: true } : {}),
            id: command.id,
            claimToken: command.claimToken,
            outcome: 'outcome_unknown',
            errorCode: 'interrupted',
          };
          if (!favorite) {
            installation.pendingFinish = pendingFinish;
            await adapter.save(installation);
          }
          let started;
          try {
            started = await adapter.edge(binding, installation.secret, {
              action: favorite ? 'favorite_start' : 'message_start',
              workspaceId: binding.workspaceId,
              connectionId: binding.connectionId,
              id: command.id,
              claimToken: command.claimToken,
            });
          } catch (error) {
            if (favorite && error instanceof LocalBindingInvalidError) {
              // Eine Einstellungsänderung kann den Claim verwerfen; der nächste Heartbeat prüft den Grant.
              const rejected = new Error(
                'Dieser Favoritenauftrag wurde vor dem Versand verworfen.',
              );
              rejected.code = 'favorite_not_started';
              throw rejected;
            }
            throw error;
          }
          if (started?.ok !== true)
            throw new Error('Der Nachrichtenversand wurde nicht freigegeben.');
          if (favorite) {
            // Der Serverzustand verhindert Wiederholung nach einem Abbruch vor dieser Speicherung.
            installation.pendingFinish = pendingFinish;
            await adapter.save(installation);
          }
          let outcome;
          try {
            const sent = await (favorite ? adapter.sendFavorite : adapter.sendMessage)(
              installation.tabId,
              binding.externalAccountId,
              command,
            );
            if (Number.isInteger(sent.tabId)) installation.tabId = sent.tabId;
            outcome = sent.outcome;
          } catch (error) {
            outcome = {
              outcome: 'outcome_unknown',
              errorCode: error.code ?? 'interrupted',
              ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
            };
          }
          if (
            !['sent', 'failed', 'outcome_unknown', ...(favorite ? ['skipped'] : [])].includes(
              outcome?.outcome,
            )
          )
            throw new Error('Der Versandstatus ist ungültig.');
          const { retryAfter, conversationId, transactionId, ...messageOutcome } = outcome;
          const checkpoint = favorite && outcome.outcome === 'sent' && identifier(conversationId);
          const reportedOutcome = checkpoint
            ? {
                externalMessageId: messageOutcome.externalMessageId,
                conversationId,
                transactionId: identifier(transactionId),
              }
            : messageOutcome;
          installation.pendingFinish = {
            ...(favorite ? { favorite: true } : {}),
            ...(checkpoint ? { favoriteAction: 'favorite_message_sent' } : {}),
            id: command.id,
            claimToken: command.claimToken,
            ...reportedOutcome,
          };
          if (outcome.errorCode === 'rate_limited')
            installation.schedule = {
              ...installation.schedule,
              retryAfter: retryAfter ?? adapter.now() + 300_000,
            };
          else if (
            [
              'identity_changed',
              'login_required',
              'interaction_required',
              'verification_required',
              'session_blocked',
            ].includes(outcome.errorCode)
          )
            installation.schedule = { ...installation.schedule, pauseReason: outcome.errorCode };
          await adapter.save(installation);
          const finished = await adapter.edge(binding, installation.secret, {
            action: checkpoint
              ? 'favorite_message_sent'
              : favorite
                ? 'favorite_finish'
                : 'message_finish',
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
            id: command.id,
            claimToken: command.claimToken,
            ...reportedOutcome,
          });
          if (finished?.ok !== true) throw new Error('Das Auftragsergebnis wurde nicht bestätigt.');
          delete installation.pendingFinish;
          await adapter.save(installation);
          if (outcome.errorCode === 'rate_limited') {
            const error = new Error('Vinted begrenzt die Abrufe.');
            error.code = 'rate_limited';
            error.retryAfter = retryAfter;
            throw error;
          }
          if (
            [
              'identity_changed',
              'login_required',
              'interaction_required',
              'verification_required',
              'session_blocked',
            ].includes(outcome.errorCode)
          ) {
            const error = new Error('Die Vinted-Sitzung muss geprüft werden.');
            error.code = outcome.errorCode;
            throw error;
          }
          return { outcome: outcome.outcome };
        }
        if (action === 'INBOX_SYNC' || action === 'INBOX_DETAIL') {
          if (request.automatic && currentGrant.messagesRead !== true) return { skipped: true };
          if (currentGrant.messagesRead !== true)
            throw new Error('Erteile zuerst die Nachrichtenfreigabe für dieses Konto in Flipbase.');
          const inboxState = await adapter.edge(binding, installation.secret, {
            action: action === 'INBOX_DETAIL' ? 'inbox_detail_state' : 'inbox_state',
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
            ...(action === 'INBOX_DETAIL'
              ? { conversationId: payload.conversationId }
              : { mode: request.mode ?? 'latest' }),
          });
          if (
            inboxState?.ok !== true ||
            inboxState.messagesRead !== true ||
            inboxState.externalAccountId !== binding.externalAccountId ||
            Date.parse(inboxState.expiresAt) !== Date.parse(binding.expiresAt)
          )
            throw new Error(
              'Die Nachrichtenfreigabe wurde nicht bestätigt. Prüfe das Konto in Flipbase.',
            );
          const inbox = await adapter.readInbox(installation.tabId, binding.externalAccountId, {
            ...inboxState,
            mode: request.mode ?? 'latest',
            detail: action === 'INBOX_DETAIL',
          });
          if (inbox.batch.identity.id !== binding.externalAccountId) throw identityChangedError();
          if ((await heartbeat(binding, installation.secret)).messagesRead !== true)
            throw new Error('Die Nachrichtenfreigabe ist nicht mehr gültig.');
          const importedInbox = await adapter.edge(binding, installation.secret, {
            action: action === 'INBOX_DETAIL' ? 'inbox_detail_import' : 'inbox_import',
            workspaceId: binding.workspaceId,
            connectionId: binding.connectionId,
            batch: inbox.batch,
            ...(action === 'INBOX_DETAIL'
              ? { conversationId: payload.conversationId }
              : { mode: request.mode ?? 'latest' }),
          });
          if (
            importedInbox?.ok !== true ||
            !record(importedInbox.counts) ||
            count(importedInbox.counts.conversation) === null ||
            count(importedInbox.counts.message) === null ||
            importedInbox.counts.conversation > 20 ||
            importedInbox.counts.message > 200 ||
            !Number.isFinite(Date.parse(importedInbox.observedAt)) ||
            importedInbox.nextPage !== inbox.batch.nextPage ||
            importedInbox.conversationsComplete !== inbox.batch.conversationsComplete
          )
            throw new Error(
              'Der Postfachimport wurde nicht bestätigt. Prüfe den gespeicherten Stand in Flipbase.',
            );
          installation.tabId = inbox.tabId;
          await adapter.save(installation);
          return {
            ...publicBinding(binding),
            counts: importedInbox.counts,
            observedAt: importedInbox.observedAt,
            nextPage: importedInbox.nextPage,
            conversationsComplete: importedInbox.conversationsComplete,
          };
        }
        const read = await adapter.readSnapshot(installation.tabId, binding.externalAccountId);
        if (read.snapshot.identity.id !== binding.externalAccountId) throw identityChangedError();
        // Vor dem Import erneut auf Widerruf prüfen; kein Teilstand bei Lesefehlern.
        await heartbeat(binding, installation.secret);
        const imported = await adapter.edge(binding, installation.secret, {
          action: 'import',
          workspaceId: binding.workspaceId,
          connectionId: binding.connectionId,
          snapshot: read.snapshot,
        });
        if (
          imported?.ok !== true ||
          !record(imported.counts) ||
          count(imported.counts.profile) === null ||
          count(imported.counts.publication) === null ||
          typeof imported.observedAt !== 'string' ||
          !Number.isFinite(Date.parse(imported.observedAt))
        )
          throw new Error(
            'Der Import wurde nicht bestätigt. Prüfe den gespeicherten Stand in Flipbase.',
          );
        installation.tabId = read.tabId;
        await adapter.save(installation);
        return {
          ...publicBinding(binding),
          counts: imported.counts,
          observedAt: imported.observedAt,
          publicationsComplete: read.snapshot.publicationsComplete,
        };
      } catch (error) {
        if (acquired && error.code) {
          const saved = await adapter.load();
          if (saved) {
            const schedule = { ...saved.schedule, lastError: error.code };
            if (error.code === 'rate_limited')
              schedule.retryAfter = error.retryAfter ?? adapter.now() + 300_000;
            else if (
              [
                'identity_changed',
                'login_required',
                'interaction_required',
                'verification_required',
                'session_blocked',
                'local_binding_invalid',
              ].includes(error.code)
            )
              schedule.pauseReason = error.code;
            await adapter.save({ ...saved, schedule });
          }
        }
        throw error;
      } finally {
        try {
          if (acquired) {
            const saved = await adapter.load();
            if (saved) {
              delete saved.leaseUntil;
              await adapter.save(saved);
            }
          }
        } finally {
          running = false;
        }
      }
    }
    async function heartbeat(binding, secret) {
      if (!isApiUrl(binding.apiUrl, binding.appOrigin))
        throw new Error('Die gespeicherte Serveradresse ist nicht erlaubt.');
      const result = await adapter.edge(binding, secret, {
        action: 'heartbeat',
        workspaceId: binding.workspaceId,
        connectionId: binding.connectionId,
      });
      if (
        result?.ok !== true ||
        result.externalAccountId !== binding.externalAccountId ||
        Date.parse(result.expiresAt) !== Date.parse(binding.expiresAt) ||
        Date.parse(result.expiresAt) <= adapter.now()
      )
        throw new Error(
          'Die lokale Verbindung ist abgelaufen oder wurde widerrufen. Verbinde das Konto erneut.',
        );
      return result;
    }
    return { run, readStatus };
  }

  const api = {
    LocalBindingInvalidError,
    storageKey,
    isAppOrigin,
    isApiUrl,
    parseRequest,
    parseIdentity,
    detectPageState,
    assertPageReady,
    parseSnapshot,
    readSnapshot,
    readInbox,
    readInboxDetail,
    createRuntime,
  };
  root.FlipbaseVintedLocal = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
