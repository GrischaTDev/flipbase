import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeVintedNegotiation } from '../src/vinted-browser-negotiation.ts';
import {
  readVintedNegotiationOffer,
  readVintedNegotiationPurchase,
  isVintedNegotiationCommand,
} from '../src/vinted-negotiation-contracts.ts';
import type { MarketplaceNegotiationCommand } from '../../../supabase/functions/_shared/marketplace-negotiation-contracts.d.ts';
const entity = {
  offer_request_id: 44,
  transaction_id: 66,
  user_id: 73,
  price: '80.00',
  original_price: { amount: '100.00' },
  currency: 'EUR',
  current: true,
  status: 10,
};
const incoming = {
  id: 11,
  entity_type: 'offer_request_message',
  created_at_ts: 1791540000,
  entity,
};
const conversation = {
  id: 77,
  opposite_user: { id: 73 },
  item_id: 42,
  item: { id: 42, price: { amount: '100.00', currency_code: 'EUR' } },
  transaction: { id: 66, seller_id: 9, buyer_id: 73, item_id: 42, item_count: 1, item_ids: [42] },
  messages: [incoming],
};
const messagingId = '00000000-0000-4000-8000-000000000077';
// Vinted liefert Gespräche nur noch über Messaging; Artikel und Parteien stammen aus der Transaktion.
function messagingRead(
  path: string,
  detail: Omit<typeof conversation, 'messages'> & { messages: unknown[] },
  onDetail: () => void = () => undefined,
): unknown {
  if (path === 'https://api.vinted.de/messaging/main/inbox')
    return {
      conversations: [{ id: messagingId, is_unread_by_current_user: false, last_message: null }],
      pagination: { has_next: false },
    };
  if (path === 'https://api.vinted.de/messaging/main/conversations/' + messagingId) {
    onDetail();
    return {
      id: messagingId,
      core_id_deprecated: detail.id,
      is_unread_by_current_user: false,
      opposite_users: [{ type: 'member', data: { id: String(detail.opposite_user.id) } }],
      data: {
        transaction_id: String(detail.transaction.id),
        current_user_side: 'seller',
        items: [{ inventory_item_id: String(detail.item_id) }],
      },
      messages: detail.messages.map((data) => ({ conversation_id: messagingId, data })),
    };
  }
  if (path === '/api/v2/transactions/' + detail.transaction.id) {
    const { item_ids, item_count, ...transaction } = detail.transaction;
    return {
      transaction: {
        ...transaction,
        user_side: 'seller',
        order: { id: 5, item_ids, item_count, items: [detail.item] },
      },
    };
  }
  return undefined;
}
const command: Extract<MarketplaceNegotiationCommand, { kind: 'offer' }> = {
  kind: 'offer',
  action: 'counter',
  externalConversationId: '77',
  transactionId: '66',
  itemId: '42',
  buyerId: '73',
  offerId: '44',
  originalPriceCents: 10000,
  offeredPriceCents: 8000,
  priceCents: 9500,
  currency: 'EUR',
};
const publication = {
  id: 42,
  is_closed: false,
  is_reserved: false,
  price: { amount: '100.00', currency_code: 'EUR' },
};
function fixture(
  options: {
    status?: number;
    writeLost?: boolean;
    afterUnconfirmed?: boolean;
    mutate?: (detail: typeof conversation) => void;
    rejectAuthorization?: boolean;
  } = {},
) {
  const detail = structuredClone(conversation),
    writes: { path: string; method: string; body: unknown }[] = [],
    calls: string[] = [];
  if (options.status !== undefined) {
    const message = detail.messages[0];
    assert.ok(message);
    message.entity.status = options.status;
  }
  options.mutate?.(detail);
  const adapter = {
    authorize: async () => {
      calls.push('authorize');
      if (options.rejectAuthorization) throw new Error('revoked');
    },
    read: async (path: string) => {
      calls.push(path);
      return path.endsWith('/current')
        ? { user: { id: 9 } }
        : path.includes('/wardrobe/')
          ? { items: [publication], pagination: { total_pages: 1 } }
          : messagingRead(path, detail);
    },
    write: async (path: string, method: 'PUT' | 'POST', body?: Record<string, unknown>) => {
      writes.push({ path, method, body });
      if (options.writeLost) throw new Error('lost');
      if (method === 'PUT' && !options.afterUnconfirmed) {
        const message = detail.messages[0];
        assert.ok(message);
        message.entity.status = path.endsWith('/accept') ? 20 : 30;
      }
      return { offer: { id: 88 } };
    },
    sendMessage: async (
      _message: Extract<MarketplaceNegotiationCommand, { kind: 'message' }>,
      authorize: () => Promise<void>,
    ) => {
      await authorize();
      calls.push('message');
      return { outcome: 'sent' as const, externalId: '91' };
    },
  };
  return { adapter, writes, calls, detail };
}
test('imports only current structured EUR buyer offers with full account and article context', () => {
  assert.deepEqual(readVintedNegotiationOffer(incoming, conversation, '9'), {
    offerId: '44',
    transactionId: '66',
    itemId: '42',
    buyerId: '73',
    sellerId: '9',
    originalPriceCents: 10000,
    offeredPriceCents: 8000,
    currency: 'EUR',
    status: 'pending',
  });
  for (const change of [
    { status: 20 },
    { current: false },
    { currency: 'USD' },
    { user_id: 8 },
    { transaction_id: 99 },
    { price: '80,00' },
  ])
    assert.equal(
      readVintedNegotiationOffer(
        { ...incoming, entity: { ...entity, ...change } },
        conversation,
        '9',
      ),
      null,
    );
  assert.equal(
    readVintedNegotiationOffer(incoming, { ...conversation, is_bundle: true }, '9'),
    null,
  );
  assert.equal(
    readVintedNegotiationOffer(
      incoming,
      { ...conversation, transaction: { id: 66, seller_id: 9 } },
      '9',
    ),
    null,
  );
  assert.equal(
    isVintedNegotiationCommand({ ...command, action: 'accept', priceCents: 9500 }),
    false,
  );
  assert.equal(isVintedNegotiationCommand({ ...command, priceCents: 15000 }), false);
});
test('counter submits one proven POST with exact cents and a numeric provider receipt', async () => {
  const { adapter, writes } = fixture();
  assert.deepEqual(await executeVintedNegotiation(adapter, '9', command, null, null), {
    outcome: 'sent',
    externalId: '88',
  });
  assert.deepEqual(writes, [
    {
      path: '/api/v2/transactions/66/offers',
      method: 'POST',
      body: { offer: { price: '95.00', currency: 'EUR' } },
    },
  ]);
});

const sellerOffer: Extract<MarketplaceNegotiationCommand, { kind: 'seller_offer' }> = {
  kind: 'seller_offer',
  externalConversationId: '77',
  itemId: '42',
  buyerId: '73',
  originalPriceCents: 10000,
  priceCents: 9000,
  currency: 'EUR',
};

function sellerOfferFixture() {
  const normalConversation = {
    ...structuredClone(conversation),
    messages: [
      { id: 21, entity_type: 'message', entity: { user_id: 9, body: 'Danke fürs Favorisieren.' } },
      { id: 22, entity_type: 'message', entity: { user_id: 73, body: 'Hallo!' } },
    ],
  };
  const item = structuredClone(publication);
  const writes: { path: string; method: string; body: unknown }[] = [];
  let conversationReads = 0;
  let beforeConversationRead = (_count: number): void => undefined;
  const adapter = {
    authorize: async () => undefined,
    read: async (path: string): Promise<unknown> => {
      if (path.endsWith('/current')) return { user: { id: 9 } };
      if (path.includes('/wardrobe/')) return { items: [item], pagination: { total_pages: 1 } };
      return messagingRead(path, normalConversation, () =>
        beforeConversationRead(++conversationReads),
      );
    },
    write: async (path: string, method: 'PUT' | 'POST', body?: Record<string, unknown>) => {
      writes.push({ path, method, body });
      return { offer: { id: 98 } };
    },
    sendMessage: async () => {
      throw new Error('Ein Angebot im bestehenden Chat darf keine Nachricht mitsenden.');
    },
  };
  return {
    adapter,
    writes,
    item,
    conversation: normalConversation,
    beforeConversationRead: (callback: (count: number) => void) => {
      beforeConversationRead = callback;
    },
  };
}

test('seller offer sends in an existing message-only chat without a buyer offer or extra message', async () => {
  const { adapter, writes } = sellerOfferFixture();
  assert.deepEqual(await executeVintedNegotiation(adapter, '9', sellerOffer, null, null), {
    outcome: 'sent',
    externalId: '98',
  });
  assert.deepEqual(writes, [
    {
      path: '/api/v2/transactions/66/offers',
      method: 'POST',
      body: { offer: { price: '90.00', currency: 'EUR' } },
    },
  ]);
});

test('seller offer validates its own price range without a fictitious buyer offer', () => {
  assert.equal(isVintedNegotiationCommand(sellerOffer), true);
  assert.equal(isVintedNegotiationCommand({ ...sellerOffer, priceCents: 5000 }), true);
  for (const change of [
    { priceCents: 4999 },
    { priceCents: 10000 },
    { priceCents: 9000.5 },
    { originalPriceCents: 1, priceCents: 1 },
    { currency: 'USD' },
    { buyerId: '0' },
    { offerId: '44' },
    { transactionId: '66' },
  ])
    assert.equal(isVintedNegotiationCommand({ ...sellerOffer, ...change }), false);
});

test('seller offer rechecks availability, price, buyer and transaction immediately before writing', async () => {
  for (const [change, errorCode] of [
    [
      (f: ReturnType<typeof sellerOfferFixture>) => {
        f.item.is_closed = true;
      },
      'inactive_item',
    ],
    [
      (f: ReturnType<typeof sellerOfferFixture>) => {
        f.item.is_reserved = true;
      },
      'inactive_item',
    ],
    [
      (f: ReturnType<typeof sellerOfferFixture>) => {
        f.item.price.amount = '99.00';
      },
      'price_changed',
    ],
    [
      (f: ReturnType<typeof sellerOfferFixture>) => {
        f.conversation.transaction.id = 67;
      },
      'transaction_changed',
    ],
    [
      (f: ReturnType<typeof sellerOfferFixture>) => {
        f.conversation.opposite_user.id = 74;
      },
      'transaction_changed',
    ],
    [
      (f: ReturnType<typeof sellerOfferFixture>) => {
        f.conversation.transaction.seller_id = 8;
      },
      'transaction_changed',
    ],
  ] as const) {
    const f = sellerOfferFixture();
    f.beforeConversationRead((count) => {
      if (count === 2) change(f);
    });
    assert.deepEqual(await executeVintedNegotiation(f.adapter, '9', sellerOffer, null, null), {
      outcome: 'skipped',
      errorCode,
    });
    assert.equal(f.writes.length, 0);
  }
});

test('seller offer does not treat lost provider acknowledgement as a safe retry', async () => {
  const f = sellerOfferFixture();
  const write = f.adapter.write;
  f.adapter.write = async (...args) => {
    await write(...args);
    throw new Error('connection lost');
  };
  assert.deepEqual(await executeVintedNegotiation(f.adapter, '9', sellerOffer, null, null), {
    outcome: 'outcome_unknown',
    errorCode: 'provider_unavailable',
  });
  assert.equal(f.writes.length, 1);
});

test('seller offer rejects a current payment or completed transaction despite an active wardrobe item', async () => {
  for (const proof of [
    { debit_processed_at: '2026-10-09T10:10:00Z' },
    { status_title: 'Transaktion erfolgreich beendet.' },
    { status_title: 'Versendet' },
    { status_title: 'Verkauft' },
  ]) {
    const f = sellerOfferFixture();
    f.beforeConversationRead((count) => {
      if (count === 2) Object.assign(f.conversation.transaction, proof);
    });
    assert.deepEqual(await executeVintedNegotiation(f.adapter, '9', sellerOffer, null, null), {
      outcome: 'skipped',
      errorCode: 'inactive_item',
    });
    assert.equal(f.writes.length, 0);
  }
});
test('accept and decline use payload-free PUT and confirm the exact status by readback', async () => {
  for (const action of ['accept', 'decline'] as const) {
    const { adapter, writes } = fixture();
    assert.deepEqual(
      await executeVintedNegotiation(
        adapter,
        '9',
        { ...command, action, priceCents: null },
        null,
        null,
      ),
      { outcome: 'sent', externalId: '44' },
    );
    assert.deepEqual(writes, [
      {
        path: `/api/v2/transactions/66/offer_requests/44/${action === 'accept' ? 'accept' : 'reject'}`,
        method: 'PUT',
        body: undefined,
      },
    ]);
  }
  const { adapter } = fixture({ afterUnconfirmed: true });
  assert.deepEqual(
    await executeVintedNegotiation(
      adapter,
      '9',
      { ...command, action: 'accept', priceCents: null },
      null,
      null,
    ),
    { outcome: 'outcome_unknown', errorCode: 'offer_unconfirmed' },
  );
});
test('cancelled, superseded, wrong actor, bundle and revoked leases never write', async () => {
  const variations = [
    {
      mutate: (detail: typeof conversation) => {
        detail.transaction.item_ids = [];
      },
    },
    {
      mutate: (detail: typeof conversation) => {
        detail.transaction.item_count = 2;
        detail.transaction.item_ids = [42, 81];
      },
    },
    { status: 40 },
    { rejectAuthorization: true },
    {
      mutate: (detail: typeof conversation) => {
        detail.opposite_user.id = 81;
      },
    },
    {
      mutate: (detail: typeof conversation) => {
        detail.transaction.item_id = 81;
      },
    },
    {
      mutate: (detail: typeof conversation) => {
        detail.messages.push({ ...incoming, id: 12, entity: { ...entity, offer_request_id: 45 } });
      },
    },
  ];
  for (const options of variations) {
    const { adapter, writes } = fixture(options);
    assert.equal(
      (await executeVintedNegotiation(adapter, '9', command, null, null)).outcome,
      'skipped',
    );
    assert.equal(writes.length, 0);
  }
});
test('ambiguous writes remain unknown and are never retried', async () => {
  const { adapter, writes } = fixture({ writeLost: true });
  assert.deepEqual(await executeVintedNegotiation(adapter, '9', command, null, null), {
    outcome: 'outcome_unknown',
    errorCode: 'provider_unavailable',
  });
  assert.equal(writes.length, 1);
});
test('message-first checks pending snapshot while own counter follow-up checks its actual current seller offer', async () => {
  const message = { kind: 'message' as const, externalConversationId: '77', text: 'Preis 95 EUR' };
  const offer = readVintedNegotiationOffer(incoming, conversation, '9');
  assert.ok(offer);
  let fixtureState = fixture({ status: 40 });
  assert.equal(
    (await executeVintedNegotiation(fixtureState.adapter, '9', message, offer, null)).outcome,
    'skipped',
  );
  assert.ok(!fixtureState.calls.includes('message'));
  fixtureState = fixture({ status: 40 });
  // Public OfferMessage has id/current/user/price, no status field.
  fixtureState.detail.messages.push({
    id: 12,
    entity_type: 'offer_message',
    entity: {
      id: 88,
      user_id: 9,
      price: '95.00',
      original_price: '100.00',
      currency: 'EUR',
      current: true,
    },
    created_at_ts: 1791540001,
  } as unknown as typeof incoming);
  assert.deepEqual(
    await executeVintedNegotiation(fixtureState.adapter, '9', message, null, {
      command,
      externalId: '88',
    }),
    { outcome: 'sent', externalId: '91' },
  );
  const own = fixtureState.detail.messages[1];
  assert.ok(own);
  own.entity.current = false;
  assert.equal(
    (
      await executeVintedNegotiation(fixtureState.adapter, '9', message, null, {
        command,
        externalId: '88',
      })
    ).outcome,
    'skipped',
  );
});
const paid = {
  id: 66,
  purchase_id: 99,
  user_side: 'seller',
  seller: { id: 9 },
  items_count: 1,
  order: { item_ids: [42] },
  debit_processed_at: '2026-10-09T10:00:00Z',
  offer: { price: { amount: '95.00', currency_code: 'EUR' } },
};
test('purchase requires exact paid seller transaction and article, independent from offer acceptance', () => {
  const now = '2026-10-09T11:00:00Z';
  assert.deepEqual(readVintedNegotiationPurchase(paid, conversation, '9', now), {
    event: {
      id: '99',
      type: 'purchased',
      transactionId: '66',
      confirmed: true,
      originalPriceCents: 10000,
      priceCents: 9500,
      currency: 'EUR',
    },
    occurredAt: '2026-10-09T10:00:00.000Z',
  });
  for (const changes of [
    { debit_processed_at: null },
    { debit_processed_at: 'invalid' },
    { debit_processed_at: '2026-10-10T10:00:00Z' },
    { seller: { id: 8 } },
    { user_side: 'buyer' },
    { order: { item_ids: [42, 43] } },
    { id: 67 },
  ])
    assert.equal(
      readVintedNegotiationPurchase({ ...paid, ...changes }, conversation, '9', now),
      null,
    );
  assert.equal(
    readVintedNegotiationPurchase(
      { ...paid, offer: { price: { amount: '100.00', currency_code: 'USD' } } },
      conversation,
      '9',
      now,
    ),
    null,
  );
});

test('erkennt offene Käuferangebote aus Messaging-Gespräch und Transaktionsdetails', async () => {
  const { readMessagingConversation } = await import('../src/vinted-inbox-events.ts');
  const uuid = '01a24a35-58f0-7b12-b82a-bd6acdf64d4d';
  // Aufbau wie live am 18.12.2026 gelesen; der bisherige Gesprächspfad liefert nur noch 404.
  const body = {
    id: uuid,
    core_id_deprecated: 501929571660,
    is_unread_by_current_user: true,
    opposite_users: [{ type: 'member', data: { id: '93053425' } }],
    data: {
      current_user_side: 'seller',
      transaction_id: '24998169015',
      items: [{ inventory_item_id: '11094548282', is_deleted: false }],
    },
    messages: [
      {
        conversation_id: uuid,
        message_type: 'legacy_offer_request',
        data: {
          id: 6470515346,
          entity_type: 'offer_request_message',
          created_at_ts: '2026-12-06T08:16:06+01:00',
          entity: {
            currency: 'EUR',
            current: true,
            offer_request_id: 6470515346,
            original_price: { amount: '12.9', currency_code: 'EUR' },
            price: { amount: '8.0', currency_code: 'EUR' },
            price_fixed: true,
            status: 10,
            transaction_id: 24998169015,
            user_id: 93053425,
          },
        },
      },
    ],
  };
  const transaction = (itemId: number) => ({
    transaction: {
      id: 24998169015,
      item_id: itemId,
      seller_id: 134937300,
      buyer_id: 93053425,
      user_side: 'seller',
      order: {
        id: 24997274987,
        item_ids: [itemId],
        item_count: 1,
        transaction_id: 24998169015,
        items: [{ id: itemId, price: { amount: '12.9', currency_code: 'EUR' } }],
      },
    },
  });
  const read = async (path: string) => {
    if (path.endsWith(uuid)) return body;
    throw new Error('unexpected ' + path);
  };
  const offer = async (itemId: number | null) => {
    const detail = await readMessagingConversation(
      read,
      uuid,
      itemId === null ? undefined : async () => transaction(itemId),
    );
    assert.ok(detail);
    return readVintedNegotiationOffer(
      (detail.conversation['messages'] as unknown[])[0],
      detail.conversation,
      '134937300',
    );
  };
  assert.deepEqual(await offer(11094548282), {
    offerId: '6470515346',
    transactionId: '24998169015',
    itemId: '11094548282',
    buyerId: '93053425',
    sellerId: '134937300',
    originalPriceCents: 1290,
    offeredPriceCents: 800,
    currency: 'EUR',
    status: 'pending',
  });
  // Ohne Transaktionsdetails fehlt der Beleg; ein fremder Artikel wird nie zugeordnet.
  assert.equal(await offer(null), null);
  assert.equal(await offer(99), null);
});

test('skips counter and seller offers without writing when an offer was already accepted or paid', async () => {
  const alreadyAccepted = fixture({
    mutate: (detail) => {
      detail.messages = [
        {
          id: 10,
          entity_type: 'offer_request_message',
          created_at_ts: 1791539000,
          entity: { ...entity, offer_request_id: 40, status: 20, current: false },
        },
        incoming,
      ];
    },
  });
  assert.deepEqual(
    await executeVintedNegotiation(alreadyAccepted.adapter, '9', command, null, null),
    {
      outcome: 'skipped',
      errorCode: 'offer_already_accepted',
    },
  );
  assert.equal(alreadyAccepted.writes.length, 0);

  const alreadyPaid = fixture({
    mutate: (detail) => {
      detail.transaction = {
        ...detail.transaction,
        debit_processed_at: '2026-10-10T10:00:00Z',
      } as typeof detail.transaction;
    },
  });
  assert.deepEqual(await executeVintedNegotiation(alreadyPaid.adapter, '9', command, null, null), {
    outcome: 'skipped',
    errorCode: 'inactive_item',
  });
  assert.equal(alreadyPaid.writes.length, 0);
});
