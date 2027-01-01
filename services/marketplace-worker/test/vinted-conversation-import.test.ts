import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knownConversations, messagingIdFor } from './messaging-conversation-fixture.ts';
import { parseVintedAccountImport } from '../src/vinted-account-import.ts';
import {
  VintedImportReadError,
  VintedImportRequestError,
} from '../src/vinted-account-import-errors.ts';
import type { VintedConversationVersion } from '../src/vinted-account-import-contracts.ts';
import {
  readVintedAccountImport,
  importPage,
  cachedConversationVersions,
  saleTransaction,
  saleConversation,
} from './vinted-account-import-fixture.ts';

test('ordnet einen Käuferchat über die Messaging-Antwort zu und zeigt das eigene Angebot mit Preis', async () => {
  const id = messagingIdFor(51);
  const base = 'https://api.vinted.de/messaging/main/';
  const opposite_users = [{ data: { id: 91, login_name: 'Verkäufer' } }];
  const item = { inventory_item_id: '81', title: 'Jacke' };
  const created_at = '2026-10-04T08:00:00Z';
  const result = await readVintedAccountImport(
    importPage((path) => {
      if (path === base + 'inbox')
        return {
          conversations: [
            {
              id,
              opposite_users,
              is_unread_by_current_user: false,
              created_at,
              data: { inventory_items: [item] },
            },
          ],
          pagination: { has_next: false },
        };
      if (path === base + 'conversations/' + id)
        return {
          id,
          core_id_deprecated: 51,
          is_unread_by_current_user: false,
          opposite_users,
          data: { transaction_id: '71', current_user_side: 'buyer', items: [item] },
          messages: [
            {
              conversation_id: id,
              data: {
                id: 9001,
                entity_type: 'offer_request_message',
                created_at_ts: created_at,
                entity: {
                  user_id: 123,
                  transaction_id: 71,
                  status: 10,
                  current: true,
                  price: { amount: '8.00', currency_code: 'EUR' },
                  original_price: { amount: '10.00', currency_code: 'EUR' },
                },
              },
            },
          ],
        };
      if (path === '/api/v2/transactions/71')
        return {
          transaction: {
            id: 71,
            buyer_id: 123,
            seller_id: 91,
            status_title: 'Angebot',
            order: { id: 99, item_ids: [81], item_count: 1 },
          },
        };
      return undefined;
    }),
    async () => undefined,
  );
  const chat = result.entries.find((entry) => entry.kind === 'conversation')?.body;
  assert.equal(chat?.['buyerConversationId'], '51');
  assert.equal(chat?.['itemId'], '81');
  assert.equal(chat?.['partnerId'], '91');
  const offer = result.entries.find((entry) => entry.kind === 'message')?.body;
  assert.equal(offer?.['messageType'], 'offer_request_message');
  assert.equal(offer?.['direction'], 'outbound');
  assert.equal(offer?.['offerStatus'], 'pending');
  assert.equal(String(offer?.['priceLabel']).replaceAll('\u00a0', ' '), '8,00 € statt 10,00 €');
  assert.equal(offer?.['negotiationOffer'], undefined);
  assert.deepEqual(result.inboxEvents?.events, []);
});

test('verwirft Käuferaktionen bei Widersprüchen, Paketen, Verkäufen und bezahlten Käufen', () => {
  const time = '2026-10-04T08:00:00.000Z';
  const item = { inventory_item_id: 81 };
  const row = {
    id: 51,
    updated_at: time,
    messagingId: messagingIdFor(51),
    opposite_user: { id: 91 },
    item,
  };
  const transaction = { id: 71, current_user_side: 'buyer' };
  const detail = { id: 51, opposite_user: row.opposite_user, item, transaction, messages: [] };
  const read = (details: unknown[], previous: VintedConversationVersion[] = []) =>
    parseVintedAccountImport(
      { id: '123', username: 'testkonto' },
      { user: { id: 123 } },
      [],
      [row],
      details,
      time,
      previous,
    ).entries.find((entry) => entry.kind === 'conversation')!.body;
  const previous: VintedConversationVersion = {
    externalId: '51',
    messagingId: row.messagingId,
    sourceUpdatedAt: time,
    detailCheckedAt: time,
    text: null,
    occurredAt: time,
    buyerConversationId: '51',
    itemId: '81',
    partnerId: '91',
  };
  assert.equal(read([{ conversation: detail }])['buyerConversationId'], '51');
  assert.equal(
    read([{ conversation: detail }], [{ ...previous, transactionStatus: 'Bezahlt' }])[
      'buyerConversationId'
    ],
    undefined,
  );
  assert.equal(read([], [previous])['buyerConversationId'], '51');
  for (const change of [
    { sourceUpdatedAt: '2026-10-04T07:00:00.000Z' },
    { detailCheckedAt: null },
    { buyerConversationId: '52' },
    { partnerId: '92' },
    { itemId: '82' },
    { messagingId: messagingIdFor(52) },
    { transactionStatus: 'Verkauft' },
  ])
    assert.equal(read([], [{ ...previous, ...change }])['buyerConversationId'], undefined);
  for (const change of [
    { transaction: null },
    { transaction: { id: 71 } },
    { opposite_user: { id: 92 } },
    { item: null },
    { item: { ...item, id: 82 } },
    { item: { inventory_item_id: 82 } },
    { item: { ...item, is_sold: true } },
    {
      messages: [
        {
          entity_type: 'action_message',
          event_group: 'sale',
          event_type: 'success',
          entity: { title: 'Gekauft!' },
        },
      ],
    },
    ...[
      { current_user_side: 'seller' },
      { user_side: 'seller' },
      { buyer_id: 91 },
      { seller_id: 92 },
      { seller: { id: 123 } },
      { item_ids: [81, 82] },
      { item_count: 2 },
      { is_bundle: true },
      { order: { transaction_id: 72 } },
      { order: { user_msg_thread_id: 52 } },
      { user_msg_thread_id: messagingIdFor(52) },
      { order: { item_ids: [82] } },
      { debit_processed_at: time },
      { status_title: 'Verkauft' },
      { status: 'completed' },
    ].map((fields) => ({ transaction: { ...transaction, ...fields } })),
  ])
    assert.equal(
      read([{ conversation: { ...detail, ...change } }], [previous])['buyerConversationId'],
      undefined,
      JSON.stringify(change),
    );
  assert.equal(
    read([
      { conversation: detail, transaction: { transaction: { id: 71, debit_processed_at: time } } },
    ])['buyerConversationId'],
    undefined,
  );
});

test('verbindet die UUID im Postfach über die bestätigte Gesprächsnummer mit Nachrichten und Verkäufen', async () => {
  const id = '00000000-0000-4000-8000-000000000701';
  const sale = saleConversation(700);
  const base = 'https://api.vinted.de/messaging/main/';
  const paths: string[] = [];
  const row = {
    id,
    is_unread_by_current_user: false,
    opposite_users: [
      {
        data: {
          id: '91',
          login_name: 'Konto',
          last_loged_on_ts: '2026-10-04T08:00:00Z',
          feedback_count: 14,
          feedback_reputation: 0.96,
        },
      },
    ],
    last_message: {
      conversation_id: id,
      created_at: sale.messages[0]!.created_at_ts,
      data: { content: 'Aktivität' },
    },
    data: { inventory_items: [{ id: '81', title: 'Artikel' }] },
  };
  const page = importPage((path) => {
    paths.push(path);
    if (path === base + 'inbox')
      return {
        conversations: [row],
        pagination: { has_next: true, next_cursor: 'a&b' },
        pagination_temp: { next_cursor: 'z+x' },
      };
    if (path === base + 'inbox?next_cursor=a%26b&next_cursor_temp=z%2Bx')
      return { conversations: [], pagination: { has_next: false } };
    if (path === base + 'conversations/' + id)
      return {
        id,
        core_id_deprecated: 700,
        is_unread_by_current_user: false,
        opposite_users: row.opposite_users,
        data: { transaction_id: '71', current_user_side: 'seller' },
        messages: sale.messages.map((data) => ({ conversation_id: id, data })),
      };
    if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
    return undefined;
  });
  const result = await readVintedAccountImport(page, async () => undefined);
  assert.ok(paths.includes(base + 'inbox?next_cursor=a%26b&next_cursor_temp=z%2Bx'));
  assert.equal(paths.filter((path) => path === base + 'conversations/' + id).length, 1);
  assert.equal(result.areas.conversations.status, 'complete');
  const partner = result.entries.find((entry) => entry.kind === 'conversation')?.body;
  assert.equal(partner?.['lastActiveAt'], '2026-10-04T08:00:00.000Z');
  assert.equal(partner?.['partnerFeedbackCount'], 14);
  assert.equal(partner?.['partnerFeedbackReputation'], 0.96);
  assert.equal(result.entries.find((entry) => entry.kind === 'conversation')?.externalId, '700');
  assert.equal(
    result.entries.find((entry) => entry.kind === 'conversation')?.body['messagingId'],
    id,
  );
  assert.ok(
    result.entries.some((entry) => entry.kind === 'message' && entry.parentExternalId === '700'),
  );
  assert.ok(result.entries.some((entry) => entry.kind === 'sale'));
  assert.deepEqual(
    result.inboxEvents?.events.map((event) => event.notificationKind),
    ['sale_sold'],
  );
});

test('verwirft fremde Chatdetails und bestätigt bei fehlender Zuordnung kein leeres Postfach', async () => {
  const id = '00000000-0000-4000-8000-000000000701';
  const page = importPage((path) =>
    path.endsWith('/inbox')
      ? {
          conversations: [{ id, is_unread_by_current_user: false }],
          pagination: { has_next: false },
        }
      : path.endsWith(id)
        ? {
            id: '00000000-0000-4000-8000-000000000702',
            core_id_deprecated: 700,
            is_unread_by_current_user: false,
            messages: [],
          }
        : undefined,
  );
  const result = await readVintedAccountImport(page, async () => undefined);
  assert.equal(result.areas.conversations.status, 'partial');
  assert.equal(result.areas.conversations.failure, 'invalid_response');
  assert.equal(result.inboxEvents?.complete, false);
  assert.equal(
    result.entries.some((entry) => entry.kind === 'conversation'),
    false,
  );
});

test('unverifiable nonempty inbox never establishes an empty baseline', async () => {
  for (const isEmpty of [false, true]) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
          return {
            conversations: isEmpty ? [] : [{ id: 700, unread: true, opposite_user: { id: 0 } }],
            pagination: { total_pages: 1 },
          };
        return undefined;
      }),
      async () => undefined,
    );
    assert.equal(snapshot.inboxEvents?.complete, isEmpty);
    assert.deepEqual(snapshot.inboxEvents?.coveredConversationIds, []);
    assert.equal(
      paths.some((path) => path.startsWith('conversation:')),
      false,
    );
  }
});

test('background snapshot reads identify incoming events while checking unread status without marking it', async () => {
  const requests: string[] = [];
  const page = importPage((path) => {
    requests.push(path);
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: [
          { id: 700, unread: true, opposite_user: { id: 91 }, updated_at: '2026-10-08T08:01:00Z' },
        ],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:700')
      return {
        conversation: {
          id: 700,
          opposite_user: { id: 91 },
          read_by_current_user: false,
          messages: [
            {
              entity_type: 'message',
              created_at_ts: '2026-10-08T10:01:00+02:00',
              entity: { id: 502, user_id: 91, body: 'Test' },
            },
          ],
        },
      };
    return undefined;
  });
  const snapshot = await readVintedAccountImport(page, async () => undefined);
  assert.equal(snapshot.inboxEvents?.events.length, 1);
  assert.deepEqual(snapshot.inboxEvents?.coveredConversationIds, ['700']);
  assert.equal(
    snapshot.entries.find((entry) => entry.kind === 'conversation')?.body['unread'],
    true,
  );
  assert.equal(
    requests.filter((path) => path.startsWith('https://api.vinted.de/messaging/main/inbox')).length,
    2,
  );
  assert.ok(requests.every((path) => !path.includes('mark_as_read')));
});

test('a later unread check cannot legitimize a future event in the detail response', async (t) => {
  const start = '2026-11-17T19:17:52.000Z';
  t.mock.timers.enable({ apis: ['Date'], now: new Date(start) });
  const sale = saleConversation(700);
  let inboxReads = 0;
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
      t.mock.timers.tick(++inboxReads === 1 ? 3_000 : 10_000);
      return {
        conversations: [{ id: sale.id, unread: true, opposite_user: sale.opposite_user }],
        pagination: { total_pages: 1 },
      };
    }
    if (path === 'conversation:700')
      return { conversation: { ...sale, read_by_current_user: false } };
    if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
    return undefined;
  });
  const snapshot = await readVintedAccountImport(page, async () => undefined);
  assert.equal(inboxReads, 2);
  assert.deepEqual(snapshot.inboxEvents?.events, []);
  assert.equal(snapshot.inboxEvents?.observedAt, start);
  assert.equal(snapshot.observedAt, start);
});

for (const issue of ['inbox_changed', 'detail_read', 'partner_changed']) {
  test(`Ein widersprüchlicher UUID-Chat bleibt beim Abgleich unangetastet: ${issue}`, async () => {
    const id = '00000000-0000-4000-8000-000000000701';
    let inboxReads = 0;
    const page = importPage((path) => {
      if (path.endsWith('/messaging/main/inbox')) {
        inboxReads++;
        return {
          conversations: [
            {
              id,
              is_unread_by_current_user: inboxReads === 1 || issue !== 'inbox_changed',
              opposite_users: [{ data: { id: 91 } }],
            },
            {
              id: id.replace(/1$/, '2'),
              is_unread_by_current_user: false,
              opposite_users: [{ data: { id: 93 } }],
            },
          ],
          pagination: { has_next: false },
        };
      }
      if (path.endsWith('/conversations/' + id))
        return {
          id,
          core_id_deprecated: 700,
          is_unread_by_current_user: issue !== 'detail_read',
          opposite_users: [{ data: { id: issue === 'partner_changed' ? 92 : 91 } }],
          messages: [
            {
              conversation_id: id,
              data: { entity_type: 'message', entity: { id: 1234, user_id: 91 } },
            },
          ],
        };
      if (path.endsWith('/conversations/' + id.replace(/1$/, '2')))
        return {
          id: id.replace(/1$/, '2'),
          core_id_deprecated: 702,
          is_unread_by_current_user: false,
          opposite_users: [{ data: { id: 93 } }],
          messages: [],
        };
      return undefined;
    });
    const snapshot = await readVintedAccountImport(page, async () => undefined);
    assert.equal(snapshot.areas.conversations.status, 'partial');
    assert.equal(snapshot.areas.messages.failure, 'invalid_response');
    assert.deepEqual(snapshot.sourceReadFailures, [{ area: 'messages', issue }]);
    assert.ok(snapshot.entries.some((entry) => entry.kind === 'profile'));
    assert.deepEqual(
      snapshot.entries
        .filter((entry) => entry.kind === 'conversation')
        .map((entry) => entry.externalId),
      ['702'],
    );
    assert.ok(!snapshot.entries.some((entry) => entry.kind === 'message'));
    assert.equal(snapshot.inboxEvents?.complete, false);
    assert.deepEqual(snapshot.inboxEvents?.events, []);
  });
}

test('unchanged unread timestamp still checks real message ids; oldest checked conversation gets its turn', async () => {
  const paths: string[] = [];
  const ids = [700, 701, 702, 703];
  const sourceUpdatedAt = '2026-10-08T08:01:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: ids.map((id) => ({
            id,
            unread: true,
            opposite_user: { id: 91 },
            updated_at: sourceUpdatedAt,
          })),
          pagination: { total_pages: 1 },
        };
      if (path.startsWith('conversation:'))
        return {
          conversation: {
            id: Number(path.split(':').at(-1)),
            opposite_user: { id: 91 },
            read_by_current_user: false,
            messages: [],
          },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    ids.map((id) => ({
      externalId: String(id),
      sourceUpdatedAt,
      detailCheckedAt: new Date(Date.now() - (id === 703 ? 120000 : 60000)).toISOString(),
      text: null,
      occurredAt: null,
    })),
  );
  assert.equal(paths.filter((path) => path.startsWith('conversation:')).length, 4);
  assert.equal(
    paths.find((path) => path.startsWith('conversation:')),
    'conversation:703',
  );
  assert.deepEqual(snapshot.inboxEvents?.coveredConversationIds, ['703', '700', '701', '702']);
});

test('a smaller complete inbox is a normal sync after a conversation was deleted', async () => {
  let ids = [700, 701];
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: ids.map((id) => ({ id, unread: false })),
        pagination: { total_pages: 1 },
      };
    if (path.startsWith('conversation:'))
      return { conversation: { id: Number(path.split(':').at(-1)), messages: [] } };
    return undefined;
  });
  const before = await readVintedAccountImport(page, async () => undefined);
  ids = [701];
  const after = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    cachedConversationVersions(before),
  );
  assert.deepEqual(
    after.entries.filter((entry) => entry.kind === 'conversation').map((entry) => entry.externalId),
    ['701'],
  );
  assert.deepEqual(after.areas.conversations, { status: 'complete' });
  assert.equal(after.areas.messages.failure, undefined);
  assert.equal(after.areas.sales.failure, undefined);
});

for (const status of [404, 410]) {
  for (const confirmation of [
    'removed',
    'present',
    'unavailable',
    'incomplete',
    'forbidden',
    'rate_limited',
  ] as const) {
    test(`conversation deletion race with HTTP ${status} and ${confirmation} confirmation does not lose unrelated data`, async () => {
      let inboxReads = 0;
      const snapshot = await readVintedAccountImport(
        importPage((path) => {
          if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
            inboxReads++;
            if (inboxReads > 1 && confirmation === 'unavailable')
              return { flipbaseRequestFailure: 'network' };
            if (inboxReads > 1 && (confirmation === 'forbidden' || confirmation === 'rate_limited'))
              return { flipbaseRequestFailure: confirmation };
            if (inboxReads > 1 && confirmation === 'incomplete')
              return { conversations: [{ id: 701 }, {}], pagination: { total_pages: 1 } };
            return {
              conversations: (inboxReads > 1 && confirmation === 'removed'
                ? [701]
                : [700, 701]
              ).map((id) => ({ id, unread: false })),
              pagination: { total_pages: 1 },
            };
          }
          if (path === 'conversation:700')
            return {
              flipbaseRequestFailure: 'invalid_response',
              sourceReadFailure: { area: 'messages', issue: 'http_status', status },
            };
          if (path === 'conversation:701')
            return {
              conversation: {
                id: 701,
                messages: [
                  {
                    id: 800,
                    entity_type: 'message',
                    created_at_ts: '2026-11-16T08:00:00Z',
                    entity: { user_id: 456, body: 'Fixture' },
                  },
                ],
              },
            };
          return undefined;
        }),
        async () => undefined,
        undefined,
        knownConversations([700, 701]),
      );
      assert.equal(inboxReads, 2);
      assert.equal(
        snapshot.entries.some(
          (entry) => entry.kind === 'conversation' && entry.externalId === '700',
        ),
        confirmation !== 'removed',
      );
      assert.equal(
        snapshot.entries.find(
          (entry) => entry.kind === 'conversation' && entry.externalId === '701',
        )?.body['detailCheckedAt'],
        snapshot.observedAt,
      );
      assert.equal(
        snapshot.entries.some(
          (entry) => entry.kind === 'message' && entry.parentExternalId === '701',
        ),
        true,
      );
      // Ein vollständig bestätigt weiter gelistetes, aber nicht mehr lesbares Gespräch
      // betrifft nur sich selbst und färbt Nachrichten und Verkäufe nicht rot.
      const expectedFailure =
        confirmation === 'removed' || confirmation === 'present' ? undefined : 'invalid_response';
      assert.equal(snapshot.areas.messages.failure, expectedFailure);
      assert.equal(snapshot.areas.sales.failure, expectedFailure);
      assert.deepEqual(
        snapshot.sourceReadFailures,
        confirmation === 'removed'
          ? undefined
          : [{ area: 'messages', issue: 'http_status', status }],
      );
      if (confirmation === 'forbidden' || confirmation === 'rate_limited')
        assert.equal(snapshot.areas.feedback.failure, confirmation);
    });
  }
}

for (const sourceReadFailure of [
  { area: 'messages', issue: 'http_status', status: 500 },
  { area: 'messages', issue: 'content_type', status: 200 },
] as const) {
  test(`a listed conversation with ${sourceReadFailure.issue} ${sourceReadFailure.status} still reports messages and sales as failed`, async () => {
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
          return {
            conversations: [700, 701].map((id) => ({ id, unread: false })),
            pagination: { total_pages: 1 },
          };
        if (path === 'conversation:700')
          return { flipbaseRequestFailure: 'invalid_response', sourceReadFailure };
        if (path === 'conversation:701') return { conversation: { id: 701, messages: [] } };
        return undefined;
      }),
      async () => undefined,
    );
    assert.equal(snapshot.areas.messages.failure, 'invalid_response');
    assert.equal(snapshot.areas.sales.failure, 'invalid_response');
    assert.deepEqual(snapshot.sourceReadFailures, [sourceReadFailure]);
  });
}

test('further list changes during removal confirmation never claim a mixed snapshot is complete', async () => {
  let inboxReads = 0;
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: (++inboxReads === 1 ? [700, 701] : [701, 702]).map((id) => ({
            id,
            unread: false,
          })),
          pagination: { total_pages: 1 },
        };
      if (path === 'conversation:700')
        return {
          flipbaseRequestFailure: 'invalid_response',
          sourceReadFailure: { area: 'messages', issue: 'http_status', status: 404 },
        };
      if (path === 'conversation:701') return { conversation: { id: 701, messages: [] } };
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([700, 701, 702]),
  );
  assert.deepEqual(snapshot.areas.conversations, { status: 'partial' });
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.equal(snapshot.areas.sales.failure, undefined);
  assert.equal(snapshot.inboxEvents?.complete, false);
});

test('an invalid successful response for a subsequently removed conversation is a normal deletion', async () => {
  let inboxReads = 0;
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: ++inboxReads === 1 ? [{ id: 700, unread: false }] : [],
          pagination: { total_pages: inboxReads === 1 ? 1 : 0 },
        };
      if (path === 'conversation:700') return { conversation: { id: 700 } };
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([700]),
  );
  assert.equal(inboxReads, 2);
  assert.deepEqual(snapshot.areas.conversations, { status: 'complete' });
  assert.equal(
    snapshot.entries.some((entry) => entry.kind === 'conversation'),
    false,
  );
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.equal(snapshot.areas.sales.failure, undefined);
  assert.equal(snapshot.sourceReadFailures, undefined);
});

test('a fully emptied inbox with zero pages remains a complete successful list', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) =>
      path.startsWith('https://api.vinted.de/messaging/main/inbox')
        ? { conversations: [], pagination: { total_pages: 0 } }
        : undefined,
    ),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.conversations, { status: 'complete' });
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.equal(snapshot.areas.sales.failure, undefined);
});

test('a shrinking inbox between pages keeps an error-free partial list instead of deleting unconfirmed chats', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        const first = !path.includes('?');
        return {
          conversations: first
            ? Array.from({ length: 20 }, (_, index) => ({ id: 700 + index, unread: true }))
            : [],
          pagination: { total_pages: first ? 2 : 1 },
        };
      }
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations(Array.from({ length: 20 }, (_, index) => 700 + index)),
  );
  assert.deepEqual(snapshot.areas.conversations, { status: 'partial' });
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 20);
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.equal(snapshot.areas.sales.failure, undefined);
});

test('background detail attempts rotate a ten-chat backlog and five regular slots without a failed chat starving the rest', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const ids = Array.from({ length: 11 }, (_, index) => 700 + index);
  const sourceUpdatedAt = '2026-10-08T08:01:00.000Z';
  let detailIds: number[] = [];
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: ids.map((id) => ({
          id,
          unread: true,
          opposite_user: { id: 91 },
          updated_at: sourceUpdatedAt,
        })),
        pagination: { total_pages: 1 },
      };
    if (path.startsWith('conversation:')) {
      const id = Number(path.split(':').at(-1));
      detailIds.push(id);
      if (id === 700) return { flipbaseRequestFailure: 'invalid_response' };
      return {
        conversation: { id, opposite_user: { id: 91 }, read_by_current_user: false, messages: [] },
      };
    }
    return undefined;
  });
  const first = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    knownConversations(ids),
  );
  assert.deepEqual(detailIds, ids.slice(0, 10));
  const failed = first.entries.find((entry) => entry.externalId === '700');
  assert.equal(failed?.body['detailCheckedAt'], null);
  assert.equal(failed?.body['detailAttemptedAt'], new Date(now).toISOString());
  assert.equal(
    first.entries.find((entry) => entry.externalId === '710')?.body['detailAttemptedAt'],
    undefined,
  );

  now += 15 * 60_000;
  detailIds = [];
  const second = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    cachedConversationVersions(first),
  );
  assert.equal(detailIds.length, 5);
  assert.equal(detailIds[0], 710);
  assert.equal(new Set([...ids.slice(0, 10), ...detailIds]).size, 11);
  assert.equal(
    second.entries.find((entry) => entry.externalId === '700')?.body['detailCheckedAt'],
    null,
  );
});

test('background detail start budget leaves later chats unattempted and preserves the next run', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const reads: number[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [700, 701, 702].map((id) => ({ id, unread: false })),
          pagination: { total_pages: 1 },
        };
      if (path.startsWith('conversation:')) {
        const id = Number(path.split(':').at(-1));
        reads.push(id);
        now += 23_000;
        return { conversation: { id, messages: [] } };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(reads, [700, 701]);
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '702')?.body['detailAttemptedAt'],
    undefined,
  );
  assert.equal(snapshot.areas.messages.failure, undefined);
});

test('failed chats without a provider version still rotate attempts instead of starving unseen chats', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let reads: number[] = [];
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: Array.from({ length: 11 }, (_, index) => ({
          id: 700 + index,
          unread: false,
        })),
        pagination: { total_pages: 1 },
      };
    if (path.startsWith('conversation:')) {
      reads.push(Number(path.split(':').at(-1)));
      return { flipbaseRequestFailure: 'invalid_response' };
    }
    return undefined;
  });
  const first = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    knownConversations(Array.from({ length: 11 }, (_, index) => 700 + index)),
  );
  assert.deepEqual(
    reads,
    Array.from({ length: 10 }, (_, index) => 700 + index),
  );
  now += 15 * 60_000;
  reads = [];
  const second = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    cachedConversationVersions(first),
  );
  assert.equal(reads.length, 10);
  assert.equal(reads[0], 710);
  assert.ok(
    second.entries.every(
      (entry) => entry.kind !== 'conversation' || entry.body['detailCheckedAt'] === null,
    ),
  );
});

for (const pendingCount of [0, 5, 6, 11]) {
  test(`background details use ${pendingCount > 5 ? 'ten backlog' : 'five regular'} slots with ${pendingCount} pending chats and fresh unread chats`, async (t) => {
    const now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const sourceUpdatedAt = '2026-10-08T08:01:00.000Z';
    const freshIds = Array.from({ length: 7 }, (_, index) => 800 + index);
    const pendingIds = Array.from({ length: pendingCount }, (_, index) => 700 + index);
    const rows = [...freshIds, ...pendingIds].map((id) => ({
      id,
      unread: true,
      opposite_user: { id: 91 },
      updated_at: sourceUpdatedAt,
    }));
    const reads: number[] = [];
    const previous: VintedConversationVersion[] = [...freshIds, ...pendingIds].flatMap((id) => {
      if (pendingIds.includes(id) && id % 4 === 0) return [];
      return [
        {
          externalId: String(id),
          sourceUpdatedAt:
            pendingIds.includes(id) && id % 4 === 1 ? '2026-10-08T08:00:00.000Z' : sourceUpdatedAt,
          detailCheckedAt: new Date(
            now - (pendingIds.includes(id) && id % 4 === 2 ? 25 * 60 * 60_000 : 60_000),
          ).toISOString(),
          saleTrackingVersion: pendingIds.includes(id) && id % 4 === 3 ? undefined : 2,
          text: null,
          occurredAt: null,
        },
      ];
    });
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
          return { conversations: rows, pagination: { total_pages: 1 } };
        if (path.startsWith('conversation:')) {
          const id = Number(path.split(':').at(-1));
          reads.push(id);
          return {
            conversation: {
              id,
              opposite_user: { id: 91 },
              read_by_current_user: false,
              messages: [],
            },
          };
        }
        return undefined;
      }),
      async () => undefined,
      undefined,
      previous,
    );
    assert.equal(reads.length, pendingCount > 5 ? 10 : 5);
    assert.ok(pendingIds.slice(0, 2).every((id) => reads.includes(id)));
    const firstFreshRead = reads.findIndex((id) => freshIds.includes(id));
    if (firstFreshRead !== -1)
      assert.ok(pendingIds.slice(0, 2).every((id) => reads.indexOf(id) < firstFreshRead));
    assert.equal(new Set(reads).size, reads.length);
    assert.equal(snapshot.inboxEvents?.coveredConversationIds.length, reads.length);
  });
}

test('duplicate and unread-unsafe chats do not create catch-up capacity', async () => {
  const sourceUpdatedAt = '2026-10-08T08:01:00.000Z';
  const freshIds = [800, 801, 802, 803, 804, 805];
  const pendingIds = [700, 701, 702, 703, 704];
  const reads: number[] = [];
  await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [
            ...freshIds.map((id) => ({
              id,
              unread: true,
              opposite_user: { id: 91 },
              updated_at: sourceUpdatedAt,
            })),
            ...pendingIds.flatMap((id) => [
              { id, unread: false },
              { id, unread: false },
            ]),
            ...[900, 901, 902, 903, 904, 905].map((id) => ({ id, unread: true })),
          ],
          pagination: { total_pages: 1 },
        };
      if (path.startsWith('conversation:')) {
        const id = Number(path.split(':').at(-1));
        reads.push(id);
        return { conversation: { id, opposite_user: { id: 91 }, messages: [] } };
      }
      return undefined;
    }),
    async () => undefined,
    undefined,
    freshIds.map((id) => ({
      externalId: String(id),
      sourceUpdatedAt,
      detailCheckedAt: new Date(Date.now() - 60_000).toISOString(),
      saleTrackingVersion: 2,
      text: null,
      occurredAt: null,
    })),
  );
  assert.deepEqual(reads, pendingIds);
});

test('an unread detail that consumes the budget still verifies unread status before accepting its data', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [700, 701].map((id) => ({ id, unread: true, opposite_user: { id: 91 } })),
          pagination: { total_pages: 1 },
        };
      if (path.startsWith('conversation:')) {
        const id = Number(path.split(':').at(-1));
        now += 46_000;
        return {
          conversation: {
            id,
            opposite_user: { id: 91 },
            read_by_current_user: false,
            messages: [],
          },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('conversation:')),
    ['conversation:700'],
  );
  assert.equal(
    paths.filter((path) => path.startsWith('https://api.vinted.de/messaging/main/inbox')).length,
    2,
  );
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailCheckedAt'],
    snapshot.observedAt,
  );
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '701')?.body['detailAttemptedAt'],
    undefined,
  );
});

test('cached detail attempt times follow the inbox source version without becoming success evidence', () => {
  const sourceUpdatedAt = '2026-10-08T08:01:00.000Z';
  const previous = {
    externalId: '700',
    sourceUpdatedAt,
    detailCheckedAt: null,
    detailAttemptedAt: '2026-10-08T08:02:00.000Z',
    text: null,
    occurredAt: null,
  };
  for (const updatedAt of [sourceUpdatedAt, '2026-10-08T08:03:00.000Z']) {
    const snapshot = parseVintedAccountImport(
      { id: '123', username: 'test' },
      { user: { id: 123 } },
      [],
      [{ id: 700, updated_at: updatedAt }],
      [],
      '2026-10-08T09:00:00.000Z',
      [previous],
    );
    const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
    assert.equal(
      conversation?.body['detailAttemptedAt'],
      updatedAt === sourceUpdatedAt ? previous.detailAttemptedAt : undefined,
    );
    assert.equal(conversation?.body['detailCheckedAt'], null);
  }
});

for (const failure of ['forbidden', 'rate_limited'] as const) {
  test(`a provider ${failure} stops later background details without marking skipped chats attempted`, async () => {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
          return {
            conversations: [700, 701].map((id) => ({ id, unread: false })),
            pagination: { total_pages: 1 },
          };
        if (path.startsWith('conversation:')) return { flipbaseRequestFailure: failure };
        return undefined;
      }),
      async () => undefined,
      undefined,
      knownConversations([700, 701]),
    );
    assert.deepEqual(
      paths.filter((path) => path.startsWith('conversation:')),
      ['conversation:700'],
    );
    assert.ok(
      snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailAttemptedAt'],
    );
    assert.equal(
      snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailCheckedAt'],
      null,
    );
    assert.equal(
      snapshot.entries.find((entry) => entry.externalId === '701')?.body['detailAttemptedAt'],
      undefined,
    );
    assert.equal(snapshot.areas.messages.failure, failure);
  });
}

test('an explicit conversation read keeps its authorization checks without a background time limit', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [{ id: 700, unread: false }],
          pagination: { total_pages: 1 },
        };
      if (path === 'conversation:700') return { conversation: { id: 700, messages: [] } };
      return undefined;
    }),
    async () => {
      now += 60_000;
    },
    undefined,
    [],
    { accountId: '123', externalId: '700' },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('conversation:')),
    ['conversation:700'],
  );
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailCheckedAt'],
    snapshot.observedAt,
  );
  assert.ok(
    snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailAttemptedAt'],
  );
});

test('explicitly opening a conversation reads unread details without opening other conversations', async () => {
  const paths: string[] = [];
  const page = importPage((path) => {
    paths.push(path);
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: [
          { id: 456, unread: true, updated_at: '2026-10-07T10:00:00Z' },
          { id: 789, unread: false },
        ],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:456')
      return {
        conversation: {
          id: 456,
          messages: [
            { id: 101, entity_type: 'message', entity: { body: 'New message', user_id: 999 } },
          ],
        },
      };
    return undefined;
  });
  const result = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [
      {
        externalId: '456',
        sourceUpdatedAt: '2026-10-07T10:00:00Z',
        detailCheckedAt: new Date().toISOString(),
        text: 'Old message',
        occurredAt: null,
      },
    ],
    {
      externalId: '456',
      accountId: '123',
    },
  );
  assert.equal(paths.filter((path) => path.startsWith('conversation:')).length, 1);
  const conversation = result.entries.find(
    (entry) => entry.kind === 'conversation' && entry.externalId === '456',
  );
  assert.equal(conversation?.body['detailCheckedAt'], result.observedAt);
  assert.equal(result.entries.filter((entry) => entry.kind === 'message').length, 1);
  assert.equal(
    result.entries.find((entry) => entry.kind === 'message')?.body['text'],
    'New message',
  );
});

test('an explicit conversation read rejects another logged-in account before inbox access', async () => {
  const paths: string[] = [];
  const page = importPage((path) => {
    paths.push(path);
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined, undefined, [], {
      externalId: '456',
      accountId: '999',
    }),
    VintedImportReadError,
  );
  assert.deepEqual(paths, ['/api/v2/users/current']);
});

test('imports conversation article metadata from the inbox and enriches it from the selected detail', async () => {
  const result = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [{ id: 456, unread: true, item_id: 81, item_title: 'Inbox article' }],
          pagination: { total_pages: 1 },
        };
      if (path === 'conversation:456')
        return {
          conversation: {
            id: 456,
            messages: [],
            item: {
              id: 81,
              title: 'Selected article',
              price: { amount: '30.00', currency_code: 'EUR' },
              photos: [{ url: 'https://images.example.test/article.jpg' }],
            },
            transaction: {
              id: 71,
              seller_id: 123,
              offer_price: { amount: '24.00', currency_code: 'EUR' },
              status_title: 'Offer received',
            },
          },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    { externalId: '456', accountId: '123' },
  );
  const conversation = result.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation?.body['itemId'], '81');
  assert.equal(conversation?.body['itemTitle'], 'Selected article');
  assert.equal(conversation?.body['itemImageUrl'], 'https://images.example.test/article.jpg');
  assert.equal(conversation?.body['itemPrice'], 30);
  assert.equal(conversation?.body['itemCurrency'], 'EUR');
});

test('ergänzt nur das bestätigte Profil beim gezielten Gesprächsabruf', async () => {
  for (const id of [91, 92]) {
    const paths: string[] = [];
    const result = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.endsWith('/inbox'))
          return {
            conversations: [
              { id: 456, is_unread_by_current_user: false, opposite_users: [{ data: { id: 91 } }] },
            ],
            pagination: { has_next: false },
          };
        if (path === 'conversation:456')
          return { conversation: { id: 456, opposite_user: { id: 91 }, messages: [] } };
        if (path === '/api/v2/users/91')
          return {
            user: { id, last_loged_on_ts: 1791100800, feedback_count: 7, feedback_reputation: 0.9 },
          };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      { externalId: '456', accountId: '123' },
    );
    assert.equal(paths.filter((path) => path === '/api/v2/users/91').length, 1);
    const body = result.entries.find((entry) => entry.kind === 'conversation')?.body;
    assert.equal(body?.['partnerFeedbackCount'], id === 91 ? 7 : undefined);
    assert.equal(
      body?.['lastActiveAt'],
      id === 91 ? new Date(1791100800000).toISOString() : undefined,
    );
  }
});

test('opening one conversation skips wardrobe, feedback and sales requests without claiming complete lists', async () => {
  const paths: string[] = [];
  const result = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return { conversations: [{ id: 456, unread: false }], pagination: { total_pages: 1 } };
      if (path === 'conversation:456')
        return { conversation: { id: 456, messages: [], transaction: { id: 71, seller_id: 123 } } };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    { externalId: '456', accountId: '123' },
  );
  assert.deepEqual(paths, [
    '/api/v2/users/current',
    'https://api.vinted.de/messaging/main/inbox',
    `https://api.vinted.de/messaging/main/conversations/${messagingIdFor(456)}`,
    'conversation:456',
  ]);
  assert.equal(result.sourceRequestCount, 3);
  assert.equal(result.areas.publications.status, 'partial');
  assert.equal(result.areas.feedback.status, 'partial');
  assert.equal(result.areas.sales.status, 'partial');
  assert.deepEqual(
    result.entries.filter((entry) => entry.kind === 'publication' || entry.kind === 'sale'),
    [],
  );
});

test('retains cached article metadata when the unchanged inbox omits it and details are reused', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 456, updated_at: '2026-10-08T08:00:00.000Z' }],
    [],
    '2026-10-08T09:00:00Z',
    [
      {
        externalId: '456',
        sourceUpdatedAt: '2026-10-08T08:00:00.000Z',
        detailCheckedAt: '2026-10-08T08:05:00Z',
        text: 'Saved message',
        occurredAt: null,
        itemId: '81',
        itemTitle: 'Cached article',
        itemImageUrl: 'https://images.example.test/article.jpg',
        itemPrice: 24,
        itemCurrency: 'EUR',
        transactionStatus: 'Offer received',
      },
    ],
  );
  const conversation = result.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation?.body['itemTitle'], 'Cached article');
  assert.equal(conversation?.body['itemImageUrl'], 'https://images.example.test/article.jpg');
  assert.equal(conversation?.body['itemPrice'], 24);
});

test('a rejected explicit detail read is not accepted as a successful account sync', async () => {
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: [{ id: 456, unread: true }],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:456') throw new VintedImportRequestError('forbidden');
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined, undefined, [], {
      externalId: '456',
      accountId: '123',
    }),
    VintedImportReadError,
  );
});

test('ein Gesprächsfehler verhindert nicht andere Gesprächsdetails', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/inbox'))
        return {
          conversations: [
            { id: 51, unread: false },
            { id: 52, unread: false },
          ],
          pagination: { total_pages: 1 },
        };
      if (path === 'conversation:51') return { flipbaseRequestFailure: 'invalid_response' };
      if (path === 'conversation:52')
        return { conversation: { id: 52, messages: [{ id: 62, entity: { body: 'Hallo' } }] } };
      return undefined;
    }),
    async () => undefined,
    undefined,
    knownConversations([51, 52]),
  );
  assert.deepEqual(snapshot.areas.messages, { status: 'partial', failure: 'invalid_response' });
  assert.equal(
    snapshot.entries.some((entry) => entry.kind === 'message' && entry.externalId === '62'),
    true,
  );
});

test('unbekannte Listenzeilen berechtigen nicht zum Löschen des bisherigen Bestands', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) =>
      path.includes('/wardrobe/')
        ? { items: [{ title: 'ID fehlt' }], pagination: { total_pages: 1 } }
        : undefined,
    ),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'invalid_response' });
});

test('unveränderte gelesene Gespräche bleiben aus dem Cache erhalten', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-28T10:00:00Z') });
  const requested: string[] = [];
  const page = importPage((path) => {
    requested.push(path);
    if (path.includes('/users/current')) return { user: { id: 123, login: 'testkonto' } };
    if (path.includes('/wardrobe/')) return { items: [], pagination: { total_pages: 1 } };
    if (path.includes('/inbox'))
      return {
        conversations: [
          { id: 51, unread: false, updated_at: '2026-09-28T09:00:00Z', description: 'Kurztext' },
        ],
        pagination: { total_pages: 1 },
      };
    if (path.includes('/feedbacks')) return { user_feedbacks: [], pagination: { total_pages: 1 } };
    throw new Error('Gespräch darf nicht erneut gelesen werden');
  });
  const result = await readVintedAccountImport(page, async () => undefined, undefined, [
    {
      externalId: '51',
      sourceUpdatedAt: '2026-09-28T09:00:00.000Z',
      detailCheckedAt: '2026-09-28T09:30:00Z',
      saleTrackingVersion: 2,
      text: 'Vollständige letzte Nachricht',
      occurredAt: '2026-09-28T09:20:00Z',
    },
  ]);
  assert.equal(requested.length, 5); // inklusive Geldbeutel
  assert.equal(
    result.entries.find((entry) => entry.kind === 'conversation')?.body['text'],
    'Vollständige letzte Nachricht',
  );
});

test('ältere Gesprächsdetails werden trotz unverändertem Zeitstempel erneut gelesen', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-28T10:00:00Z') });
  const requested: string[] = [];
  const page = importPage((path) => {
    requested.push(path);
    if (path.includes('/users/current')) return { user: { id: 123, login: 'testkonto' } };
    if (path.includes('/wardrobe/')) return { items: [], pagination: { total_pages: 1 } };
    if (path.includes('/inbox'))
      return {
        conversations: [
          { id: 51, unread: false, updated_at: '2026-09-28T09:00:00Z', description: 'Kurztext' },
        ],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:51')
      return {
        conversation: {
          id: 51,
          messages: [
            {
              id: 61,
              created_at_ts: '2026-09-28T09:20:00Z',
              entity: { body: 'Neuer Detailtext', user_id: 123 },
            },
          ],
        },
      };
    return undefined;
  });
  const result = await readVintedAccountImport(page, async () => undefined, undefined, [
    {
      externalId: '51',
      sourceUpdatedAt: '2026-09-28T09:00:00.000Z',
      detailCheckedAt: '2020-01-01T00:00:00Z',
      text: 'Alter Detailtext',
      occurredAt: '2026-09-28T09:00:00Z',
    },
  ]);
  assert.equal(
    requested.some((path) => path === 'conversation:51'),
    true,
  );
  assert.equal(
    result.entries.find((entry) => entry.kind === 'conversation')?.body['text'],
    'Neuer Detailtext',
  );
});

for (const conversationCount of [0, 20, 80]) {
  test(`leere Gesprächsseite beendet Vinteds wachsende Seitenangabe bei ${conversationCount} Gesprächen`, async () => {
    const inboxPages: number[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        if (!path.startsWith('https://api.vinted.de/messaging/main/inbox')) return undefined;
        const pageNumber = Number(
          new URL(path, 'https://www.vinted.de').searchParams.get('page') ?? 1,
        );
        inboxPages.push(pageNumber);
        return {
          conversations: Array.from(
            { length: pageNumber <= conversationCount / 20 ? 20 : 0 },
            (_, index) => ({ id: (pageNumber - 1) * 20 + index + 1, unread: true }),
          ),
          pagination: {
            page: pageNumber,
            current_page: pageNumber,
            per_page: 20,
            total_entries: (pageNumber + 1) * 20,
            total_pages: pageNumber + 1,
          },
        };
      }),
      async () => undefined,
      undefined,
      knownConversations(Array.from({ length: conversationCount }, (_, index) => index + 1)),
    );
    assert.deepEqual(snapshot.areas.conversations, { status: 'complete' });
    assert.equal(
      snapshot.entries.filter((entry) => entry.kind === 'conversation').length,
      conversationCount,
    );
    assert.deepEqual(
      inboxPages,
      Array.from({ length: conversationCount / 20 + 1 }, (_, index) => index + 1),
    );
    assert.equal(snapshot.areas.messages.failure, undefined);
    assert.equal(snapshot.areas.sales.failure, undefined);
  });
}

test('leere Gesprächsseite mit ungültiger Seitenangabe bleibt ein Fehler', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) =>
      path.startsWith('https://api.vinted.de/messaging/main/inbox')
        ? { conversations: [], pagination: { total_pages: 'unbekannt' } }
        : undefined,
    ),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.conversations, { status: 'failed', failure: 'invalid_response' });
});

test('Erst-Postfachabruf begrenzt große Postfächer auf fünf Seiten als sauberen Teilstand', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (!path.startsWith('https://api.vinted.de/messaging/main/inbox')) return undefined;
      const pageNumber = Number(
        new URL(path, 'https://www.vinted.de').searchParams.get('page') ?? 1,
      );
      return {
        conversations: Array.from({ length: 20 }, (_, index) => ({
          id: (pageNumber - 1) * 20 + index + 1,
          unread: true,
        })),
        pagination: { total_pages: pageNumber + 1 },
      };
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.conversations, { status: 'partial' });
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 0);
  assert.equal(snapshot.sourceRequestCount, 9); // inklusive Geldbeutel
});

test('repairs a recent cached unavailable preview from dated chat history without waiting a day', async () => {
  const updatedAt = '2026-10-04T09:45:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return {
          conversations: [
            {
              id: 51,
              unread: false,
              updated_at: updatedAt,
              description: 'Dieser Artikel ist nicht mehr verfügbar.',
            },
          ],
          pagination: { total_pages: 1 },
        };
      if (path === 'conversation:51')
        return {
          conversation: {
            id: 51,
            messages: [
              {
                id: 61,
                entity_type: 'message',
                created_at_ts: '2026-10-03T08:00:00.000Z',
                entity: { body: 'Passt, danke!', user_id: 456 },
              },
              {
                id: 62,
                entity_type: 'status_message',
                created_at_ts: updatedAt,
                entity: { title: 'Dieser Artikel ist nicht mehr verfügbar.' },
              },
            ],
          },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [
      {
        externalId: '51',
        sourceUpdatedAt: updatedAt,
        detailCheckedAt: new Date().toISOString(),
        text: 'Dieser Artikel ist nicht mehr verfügbar.',
        occurredAt: updatedAt,
      },
    ],
  );
  const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation?.body['text'], 'Passt, danke!');
  assert.equal(conversation?.body['occurredAt'], '2026-10-03T08:00:00.000Z');
  assert.equal(conversation?.sortAt, '2026-10-03T08:00:00.000Z');
});

test('reused conversation previews with unknown activity keep a valid provider pagination time', () => {
  const sourceUpdatedAt = '2026-10-04T09:45:00.000Z';
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 51, updated_at: sourceUpdatedAt }],
    [],
    '2026-10-04T10:00:00.000Z',
    [
      {
        externalId: '51',
        sourceUpdatedAt,
        detailCheckedAt: '2026-10-04T09:50:00.000Z',
        text: 'Bekannte Vorschau',
        occurredAt: null,
      },
    ],
  );
  const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation?.sortAt, sourceUpdatedAt);
  assert.equal(conversation?.body['occurredAt'], null);
  assert.equal(conversation?.body['text'], 'Bekannte Vorschau');
});

test('ungelesene Vinted-Systemnachricht (portal_message) ohne read_by_current_user: false bricht normalen Hintergrundabruf nicht ab, solange der Posteingang ungelesen bleibt', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        return {
          conversations: [
            {
              id: 710,
              updated_at: '2026-12-07T03:31:17Z',
              unread: true,
              opposite_user: { id: 11872585, login: 'Vinted' },
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path === 'conversation:710') {
        return {
          conversation: {
            id: 710,
            opposite_user: { id: 11872585, login: 'Vinted' },
            messages: [
              {
                entity_type: 'portal_message',
                created_at_ts: '2026-12-07T03:31:17Z',
                entity: { id: 999, body: 'Systemhinweis von Vinted' },
              },
            ],
          },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.ok(
    snapshot.entries.some((entry) => entry.kind === 'message' && entry.parentExternalId === '710'),
  );
});
