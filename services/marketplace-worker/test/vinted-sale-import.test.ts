import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knownConversations, messagingIdFor } from './messaging-conversation-fixture.ts';
import { parseVintedAccountImport } from '../src/vinted-account-import.ts';
import {
  readVintedAccountImport,
  importPage,
  cachedConversationVersions,
  saleTransaction,
  saleConversation,
} from './vinted-account-import-fixture.ts';

test('a sale arriving during wardrobe import is notified before the read conversation is cached', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-17T19:17:52Z') });
  const sale = saleConversation(700);
  const soldAt = sale.messages[0]!.created_at_ts;
  let detailReads = 0;
  const page = importPage((path) => {
    if (path.startsWith('/api/v2/wardrobe/')) t.mock.timers.tick(10_000);
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: [{ id: sale.id, unread: false, updated_at: soldAt }],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:700') {
      detailReads++;
      return { conversation: sale };
    }
    if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
    return undefined;
  });
  const snapshot = await readVintedAccountImport(page, async () => undefined);
  assert.deepEqual(
    snapshot.inboxEvents?.events.map((event) => event.notificationKind),
    ['sale_sold'],
  );
  assert.equal(snapshot.inboxEvents?.observedAt, snapshot.observedAt);
  assert.ok(snapshot.observedAt >= soldAt && snapshot.observedAt <= new Date().toISOString());
  const cached = cachedConversationVersions(snapshot);
  assert.equal(cached[0]?.detailCheckedAt, snapshot.observedAt);
  t.mock.timers.tick(300_000);
  const next = await readVintedAccountImport(page, async () => undefined, undefined, cached);
  assert.equal(detailReads, 1);
  assert.deepEqual(next.inboxEvents?.events, []);
});

test('a mismatched sale response records a safe transaction diagnosis without confirming the sale', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return { conversations: [{ id: 700, unread: false }], pagination: { total_pages: 1 } };
      if (path === 'conversation:700')
        return { conversation: { id: 700, messages: [], transaction: { id: 71, seller_id: 123 } } };
      if (path === '/api/v2/transactions/71') return { transaction: { id: 72, seller_id: 123 } };
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.sourceReadFailures, [{ area: 'sales', issue: 'transaction_shape' }]);
  assert.equal(snapshot.areas.sales.failure, 'invalid_response');
  assert.equal(
    snapshot.entries.some((entry) => entry.kind === 'sale'),
    false,
  );
});

test('a new sale preview gets a detail slot ahead of the backlog without extending the budget', async () => {
  const sourceUpdatedAt = '2026-11-17T19:18:00.000Z';
  const soldDescription = 'Verkauft (vor dem 24 Nov. 20:18 verschicken)';
  const chats = Array.from({ length: 12 }, (_, index) => ({
    id: 700 + index,
    unread: false,
    updated_at: sourceUpdatedAt,
    description: index >= 10 ? soldDescription : 'Nachricht',
  }));
  const paths: string[] = [];
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return { conversations: chats, pagination: { total_pages: 1 } };
    if (path.startsWith('conversation:')) {
      const id = Number(path.split(':').at(-1));
      paths.push(String(id));
      return id === 711
        ? { conversation: saleConversation(id) }
        : { conversation: { id, messages: [] } };
    }
    if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
    return undefined;
  });
  const snapshot = await readVintedAccountImport(page, async () => undefined, undefined, [
    ...knownConversations(chats.map(({ id }) => id).filter((id) => id !== 710)),
    {
      externalId: '710',
      sourceUpdatedAt,
      detailAttemptedAt: new Date().toISOString(),
      detailCheckedAt: null,
      text: soldDescription,
      occurredAt: null,
    },
  ]);
  assert.deepEqual(paths, ['711', ...chats.slice(0, 9).map(({ id }) => String(id))]);
  assert.equal(
    snapshot.entries.find((entry) => entry.kind === 'sale')?.body.shippingLabelAction,
    'order',
  );
  assert.ok(snapshot.inboxEvents?.events.some((event) => event.notificationKind === 'sale_sold'));
});

test('ein Bestellchat ohne frühere Transaktionsnummer holt Verkauf und Versand nach', async () => {
  const id = '00000000-0000-4000-8000-000000000701';
  const message = saleConversation(700).messages[0]!;
  const sourceUpdatedAt = message.created_at_ts;
  const photo = 'https://images1.vinted.net/item.jpg';
  const previous = {
    externalId: '700',
    messagingId: id,
    saleTrackingVersion: 2 as const,
    sourceUpdatedAt,
    detailCheckedAt: new Date().toISOString(),
    text: message.entity.title,
    occurredAt: sourceUpdatedAt,
  };
  const transaction = {
    ...saleTransaction,
    user_side: 'seller',
    buyer_id: 91,
    user_msg_thread_id: id,
    order: { ...saleTransaction.order, transaction_id: 71, user_msg_thread_id: 700 },
    shipment: { id: 73 },
    available_actions: ['order_shipping_label'],
  };
  const page = importPage((path) => {
    if (path.endsWith('/inbox'))
      return {
        conversations: [
          {
            id,
            is_unread_by_current_user: false,
            last_message: { conversation_id: id, created_at: sourceUpdatedAt, data: {} },
            data: { inventory_items: [{ id: 81, title: 'Schneeanzug', photos: [{ url: photo }] }] },
          },
        ],
        pagination: { has_next: false },
      };
    if (path.endsWith('/' + id))
      return {
        id,
        core_id_deprecated: 700,
        conversation_type: 'order',
        data: { escrow_order_id: '71', order_id: '71' },
        is_unread_by_current_user: false,
        opposite_users: [{ data: { id: 91 } }],
        messages: [{ conversation_id: id, data: { ...message, event_type: 'success' } }],
      };
    if (path === '/api/v2/transactions/71') return { transaction };
    if (path === '/api/v2/shipments/73/label_options')
      return { label_options: { carrier: { name: 'DHL' } } };
    return undefined;
  });
  const run = (requested = false) =>
    readVintedAccountImport(
      page,
      async () => undefined,
      undefined,
      [previous],
      requested ? { externalId: '700', accountId: '123' } : undefined,
    );
  for (const result of [await run(), await run(true)]) {
    const sale = result.entries.find((e) => e.kind === 'sale');
    assert.equal(sale?.externalId, '71');
    assert.equal(sale.body.externalConversationId, '700');
    assert.equal(sale.body.title, 'Schneeanzug');
    assert.equal(sale.body.imageUrl, photo);
    assert.equal(sale.body.shippingLabelAction, 'order');
    assert.equal(sale.body.shipmentId, '73');
    assert.equal(sale.body.shippingCarrierName, 'DHL');
    assert.equal(
      result.entries.find((e) => e.kind === 'conversation')?.body.saleTrackingVersion,
      3,
    );
  }
  transaction.order.user_msg_thread_id = 701;
  const rejected = await run();
  assert.equal(
    rejected.entries.some((e) => e.kind === 'sale'),
    false,
  );
  assert.equal(rejected.areas.sales.status, 'partial');
});

test('a saved open shipping preview is rechecked even when the inbox omits its description', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-17T19:22:00Z') });
  const sourceUpdatedAt = '2026-11-17T19:18:00.000Z';
  const paths: string[] = [];
  const page = importPage((path) => {
    paths.push(path);
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: [
          {
            id: 456,
            unread: false,
            updated_at: sourceUpdatedAt,
          },
        ],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:456') return { conversation: saleConversation(456) };
    if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
    return undefined;
  });
  const refreshed = await readVintedAccountImport(page, async () => undefined, undefined, [
    {
      externalId: '456',
      sourceUpdatedAt,
      detailCheckedAt: '2026-11-17T19:20:00.000Z',
      saleTrackingVersion: 2,
      saleTransactionId: '71',
      saleSellerId: '123',
      text: 'Verkauft (vor dem 24 Nov. 20:18 verschicken)',
      occurredAt: sourceUpdatedAt,
    },
  ]);
  assert.equal(
    refreshed.entries.find(({ kind }) => kind === 'sale')?.body.shippingLabelAction,
    'order',
  );
  paths.length = 0;
  await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    cachedConversationVersions(refreshed),
  );
  assert.ok(!paths.includes('conversation:456'));
});

test('an explicit conversation read confirms its own shipping action and sale details in one import', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [
            { id: 456, unread: true },
            { id: 789, unread: false },
          ],
          pagination: { total_pages: 3 },
        };
      if (path === 'conversation:456') return { conversation: saleConversation(456) };
      if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
      if (path === '/api/v2/shipments/73/label_options')
        return { label_options: { carrier: { name: 'DHL' } } };
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([456]),
    { externalId: '456', accountId: '123' },
  );
  assert.deepEqual(paths, [
    '/api/v2/users/current',
    'https://api.vinted.de/messaging/main/inbox',
    `https://api.vinted.de/messaging/main/conversations/${messagingIdFor(456)}`,
    'conversation:456',
    '/api/v2/transactions/71',
    '/api/v2/shipments/73/label_options',
  ]);
  assert.equal(snapshot.areas.conversations.status, 'partial');
  const sale = snapshot.entries.find((entry) => entry.kind === 'sale');
  assert.equal(sale?.body.saleState, 'sold');
  assert.equal(sale?.body.shippingLabelAction, 'order');
  assert.equal(sale?.body.shippingDeadline, '24 Nov. 20:18');
  assert.equal(sale?.body.shippingCarrierName, 'DHL');
  assert.equal(sale?.body.price, 40);
  assert.deepEqual(sale?.body.itemIds, ['81']);
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '456')?.body.saleTrackingVersion,
    3,
  );
});

test('verwirft fremde Artikel und behandelt Angebote ohne Bestellung nicht als Verkauf', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [
      { id: 41, user_id: 999, title: 'Fremder Artikel' },
      { id: 42, user_id: 123, title: 'Eigenes Inserat' },
      { id: 42, user_id: 123, title: 'Eigenes Inserat auf weiterer Seite' },
      { id: 43, user_id: 123, title: 'Verkauftes Inserat', is_closed: true },
    ],
    [],
    [{ conversation: { id: 51, messages: [], transaction: { id: 71, seller_id: 123 } } }],
    '2026-09-28T10:00:00Z',
  );
  assert.equal(result.entries.filter((entry) => entry.kind === 'publication').length, 1);
  assert.equal(
    result.entries.some((entry) => entry.kind === 'sale'),
    false,
  );
});

test('eine leere Bestellung und ein Angebot erzeugen keinen Verkauf', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [{ id: 41, user_id: 123, title: 'Aktives Inserat' }],
    [{ id: 51, unread: false }],
    [
      {
        conversation: { id: 51, messages: [], transaction: { id: 71, seller_id: 123 } },
        transaction: {
          transaction: {
            id: 71,
            seller_id: 123,
            status_title: 'Angebot',
            order: {},
            item_title: 'Aktives Inserat',
          },
        },
      },
    ],
    '2026-09-28T10:00:00Z',
  );
  assert.equal(result.entries.filter((entry) => entry.kind === 'publication').length, 1);
  assert.equal(result.entries.filter((entry) => entry.kind === 'sale').length, 0);
  assert.deepEqual(result.rejectedSaleIds, ['71']);
});

test('unbekannter Transaktionsstatus löscht keinen historischen Verkauf', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [],
    [{ id: 51, unread: false }],
    [
      {
        conversation: { id: 51, messages: [], transaction: { id: 71, seller_id: 123 } },
        transaction: {
          transaction: { id: 71, seller_id: 123, status_title: 'Unbekannt', order: { id: 81 } },
        },
      },
    ],
    '2026-09-28T10:00:00Z',
  );
  assert.equal(result.entries.filter((entry) => entry.kind === 'sale').length, 0);
  assert.deepEqual(result.rejectedSaleIds, []);
});

test('nicht vertieft gelesene Gespräche behalten ihren bereits geprüften Kaufbeleg', () => {
  const at = '2026-10-23T10:00:00Z';
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'test' },
    { user: { id: 123 } },
    [],
    [51, 52, 53, 54].map((id) => ({ id, updated_at: at })),
    [],
    at,
    [
      {
        externalId: '54',
        sourceUpdatedAt: at,
        detailCheckedAt: at,
        occurredAt: at,
        text: null,
        saleTrackingVersion: 1,
        saleTransactionId: '74',
        saleSellerId: '123',
      },
    ],
  );
  const conversation = snapshot.entries.find(
    (entry) => entry.kind === 'conversation' && entry.externalId === '54',
  );
  assert.equal(conversation?.body['saleTransactionId'], '74');
  assert.equal(conversation?.body['saleSellerId'], '123');
});
