import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import type { Page } from 'playwright';
import {
  isVintedAccountBanState,
  parseVintedAccountBan,
  parseVintedAccountImport,
  readVintedAccountImport,
  vintedFieldNames,
  VintedImportReadError,
  VintedImportRequestError,
  type VintedAccountImport,
  type VintedConversationVersion,
} from '../src/vinted-account-import.ts';

test('provider creation dates stay separate from publication time and never sort by import or edit time', () => {
  const values = [
    { created_at_ts: 1790850600 },
    { created_at: '2026-10-01T12:30:00+02:00' },
    { created_at_ts: '1790850600000' },
    { updated_at: '2026-10-14T09:00:00Z' },
    { created_at_ts: '2026-02-30T12:00:00Z' },
    { created_at_ts: 1e30 },
    { created_at_ts: '2027-10-01T10:30:00Z' },
  ];
  for (const observedAt of ['2026-10-15T10:00:00Z', '2026-10-16T10:00:00Z']) {
    const snapshot = parseVintedAccountImport(
      { id: '123', username: 'testkonto' },
      { user: { id: 123, login: 'testkonto' } },
      values.map((value, index) => ({ id: 41 + index, user_id: 123, title: 'Artikel', ...value })),
      [],
      [],
      observedAt,
    );
    assert.deepEqual(
      snapshot.entries
        .filter((entry) => entry.kind === 'publication')
        .map((entry) => entry.body['createdAt']),
      [
        '2026-10-01T10:30:00.000Z',
        '2026-10-01T10:30:00.000Z',
        '2026-10-01T10:30:00.000Z',
        null,
        null,
        null,
        null,
      ],
    );
    const publications = snapshot.entries.filter((entry) => entry.kind === 'publication');
    assert.ok(publications.every((entry) => entry.body['occurredAt'] === null));
    assert.deepEqual(
      publications.map((entry) => entry.sortAt),
      publications.map((entry) => entry.body['createdAt'] ?? '1970-01-01T00:00:00.000Z'),
    );
  }
});

test('known drafts remain cached without publication time, age enrichment or inherited active evidence', async () => {
  const paths: string[] = [];
  const createdAt = '2026-10-01T08:00:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [
            { id: 41, user_id: 123, is_draft: true, is_visible: true, created_at: createdAt },
          ],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: '2 Tagen' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          publicationState: 'active',
          createdAt,
          occurredAt: '2026-10-02T10:00:00.000Z',
          publicationAge: { value: 2, unit: 'day', observedAt: '2026-10-15T10:00:00Z' },
          checkedAt: '2026-10-15T10:00:00Z',
        },
      ],
    },
  );
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.ok(entry);
  assert.equal(entry.body['publicationState'], 'draft');
  assert.equal(entry.body['createdAt'], createdAt);
  assert.equal(entry.body['occurredAt'], null);
  assert.equal(entry.body['publicationAge'], null);
  assert.equal(entry.sortAt, createdAt);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    [],
  );
});

test('a draft becoming visible gets fresh age evidence without inheriting a publication timestamp', async () => {
  const paths: string[] = [];
  const createdAt = '2026-10-01T08:00:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, is_visible: true }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: 'vor 3 Stunden' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          publicationState: 'draft',
          createdAt,
          occurredAt: createdAt,
          publicationAge: { value: 20, unit: 'day', observedAt: '2026-10-15T10:00:00Z' },
          checkedAt: '2099-10-15T10:00:00Z',
        },
      ],
    },
  );
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body['publicationState'], 'active');
  assert.equal(entry.body['occurredAt'], null);
  assert.equal(entry.body['createdAt'], createdAt);
  assert.deepEqual(entry.body['publicationAge'], {
    value: 3,
    unit: 'hour',
    observedAt: snapshot.observedAt,
  });
  assert.equal(
    entry.sortAt,
    new Date(Date.parse(snapshot.observedAt) - 3 * 60 * 60 * 1000).toISOString(),
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/41'],
  );
});

test('hidden and unknown states do not inherit a confirmed publication timestamp', async () => {
  for (const flags of [{ is_hidden: true }, { is_visible: false }, {}]) {
    const snapshot = await readVintedAccountImport(
      importPage((path) =>
        path.startsWith('/api/v2/wardrobe/')
          ? { items: [{ id: 41, user_id: 123, ...flags }], pagination: { total_pages: 1 } }
          : undefined,
      ),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            publicationState: 'active',
            occurredAt: '2026-10-01T10:00:00.000Z',
            publicationAge: null,
            checkedAt: null,
          },
        ],
      },
    );
    const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
    assert.equal(entry.body['occurredAt'], null);
    assert.equal(entry.sortAt, '1970-01-01T00:00:00.000Z');
  }
});

test('delayed_publication is imported as processing before hidden and reads age once published', async () => {
  const paths: string[] = [];
  const underReview = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/')) {
        return {
          items: [
            {
              id: 51,
              user_id: 123,
              is_draft: false,
              is_closed: false,
              is_reserved: false,
              is_hidden: true,
              is_processing: false,
              item_alert_type: 'delayed_publication',
              title: 'Kurzarmbluse',
            },
            {
              id: 52,
              user_id: 123,
              is_draft: false,
              is_closed: true,
              is_hidden: true,
              item_alert_type: 'delayed_publication',
              title: 'Beendetes Inserat',
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  const reviewEntry = underReview.entries.find(
    (entry) => entry.kind === 'publication' && entry.externalId === '51',
  )!;
  assert.equal(reviewEntry.body['publicationState'], 'processing');
  assert.equal(reviewEntry.body['occurredAt'], null);
  assert.equal(reviewEntry.body['publicationAge'], null);
  assert.equal(
    underReview.entries.some((entry) => entry.kind === 'publication' && entry.externalId === '52'),
    false,
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    [],
  );

  const publishedPaths: string[] = [];
  const published = await readVintedAccountImport(
    importPage((path) => {
      publishedPaths.push(path);
      if (path.startsWith('/api/v2/wardrobe/')) {
        return {
          items: [
            {
              id: 51,
              user_id: 123,
              is_draft: false,
              is_closed: false,
              is_reserved: false,
              is_hidden: false,
              is_processing: false,
              item_alert_type: null,
              title: 'Kurzarmbluse',
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path === '/items/51') return { publicationAgeLabel: 'vor 5 Minuten' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '51',
          publicationState: 'processing',
          occurredAt: null,
          publicationAge: null,
          checkedAt: null,
        },
      ],
    },
  );
  const activeEntry = published.entries.find(
    (entry) => entry.kind === 'publication' && entry.externalId === '51',
  )!;
  assert.equal(activeEntry.body['publicationState'], 'active');
  assert.deepEqual(activeEntry.body['publicationAge'], {
    value: 5,
    unit: 'minute',
    observedAt: published.observedAt,
  });
  assert.deepEqual(
    publishedPaths.filter((path) => path.startsWith('/items/')),
    ['/items/51'],
  );
});

test('cached relative ages keep their original sort anchor across repeated wardrobe imports', async () => {
  const cached = { value: 2, unit: 'day' as const, observedAt: '2026-10-01T10:00:00Z' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = await readVintedAccountImport(
      importPage((path) =>
        path.startsWith('/api/v2/wardrobe/')
          ? { items: [{ id: 41, user_id: 123, is_visible: true }], pagination: { total_pages: 1 } }
          : undefined,
      ),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            publicationState: 'active',
            occurredAt: null,
            publicationAge: cached,
            createdAt: '2026-09-01T10:00:00Z',
            checkedAt: cached.observedAt,
          },
        ],
      },
    );
    const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
    assert.equal(entry.sortAt, '2026-09-29T10:00:00.000Z');
    assert.deepEqual(entry.body['publicationAge'], cached);
  }
});

test('verbindet die UUID im Postfach über die bestätigte Gesprächsnummer mit Nachrichten und Verkäufen', async () => {
  const id = '00000000-0000-4000-8000-000000000701';
  const sale = saleConversation(700);
  const base = 'https://api.vinted.de/messaging/main/';
  const paths: string[] = [];
  const row = {
    id,
    is_unread_by_current_user: false,
    opposite_users: [{ data: { id: '91', login_name: 'Konto' } }],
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
      paths.some((path) => path.startsWith('/api/v2/conversations/')),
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
    if (path === '/api/v2/conversations/700')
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
    if (path === '/api/v2/conversations/700') {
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
    if (path === '/api/v2/conversations/700')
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

test('an unexpected unread change aborts background import and never claims preserved status', async () => {
  let inboxReads = 0;
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: [{ id: 700, unread: ++inboxReads === 1, opposite_user: { id: 91 } }],
        pagination: { total_pages: 1 },
      };
    if (path === '/api/v2/conversations/700')
      return {
        conversation: {
          id: 700,
          opposite_user: { id: 91 },
          read_by_current_user: false,
          messages: [],
        },
      };
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    VintedImportReadError,
  );
});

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
      if (path.startsWith('/api/v2/conversations/'))
        return {
          conversation: {
            id: Number(path.split('/').at(-1)),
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
  assert.equal(paths.filter((path) => path.startsWith('/api/v2/conversations/')).length, 4);
  assert.equal(
    paths.find((path) => path.startsWith('/api/v2/conversations/')),
    '/api/v2/conversations/703',
  );
  assert.deepEqual(snapshot.inboxEvents?.coveredConversationIds, ['703', '700', '701', '702']);
});

function importPage(overrides: (path: string) => unknown): Page {
  return {
    url: () => 'https://www.vinted.de/',
    evaluate: async (_script: unknown, path: string) =>
      overrides(path) ??
      (path.includes('/users/current')
        ? { user: { id: 123, login: 'testkonto' } }
        : { items: [], conversations: [], user_feedbacks: [], pagination: { total_pages: 1 } }),
  } as unknown as Page;
}

function cachedConversationVersions(snapshot: VintedAccountImport): VintedConversationVersion[] {
  return snapshot.entries
    .filter((entry) => entry.kind === 'conversation')
    .map((entry) => ({
      ...entry.body,
      externalId: entry.externalId,
    })) as unknown as VintedConversationVersion[];
}

test('a smaller complete inbox is a normal sync after a conversation was deleted', async () => {
  let ids = [700, 701];
  const page = importPage((path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
      return {
        conversations: ids.map((id) => ({ id, unread: false })),
        pagination: { total_pages: 1 },
      };
    if (path.startsWith('/api/v2/conversations/'))
      return { conversation: { id: Number(path.split('/').at(-1)), messages: [] } };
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
          if (path === '/api/v2/conversations/700')
            return {
              flipbaseRequestFailure: 'invalid_response',
              sourceReadFailure: { area: 'messages', issue: 'http_status', status },
            };
          if (path === '/api/v2/conversations/701')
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
        if (path === '/api/v2/conversations/700')
          return { flipbaseRequestFailure: 'invalid_response', sourceReadFailure };
        if (path === '/api/v2/conversations/701')
          return { conversation: { id: 701, messages: [] } };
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
      if (path === '/api/v2/conversations/700')
        return {
          flipbaseRequestFailure: 'invalid_response',
          sourceReadFailure: { area: 'messages', issue: 'http_status', status: 404 },
        };
      if (path === '/api/v2/conversations/701') return { conversation: { id: 701, messages: [] } };
      return undefined;
    }),
    async () => undefined,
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
      if (path === '/api/v2/conversations/700') return { conversation: { id: 700 } };
      return undefined;
    }),
    async () => undefined,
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
  );
  assert.deepEqual(snapshot.areas.conversations, { status: 'partial' });
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 20);
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.equal(snapshot.areas.sales.failure, undefined);
});

test('a mismatched sale response records a safe transaction diagnosis without confirming the sale', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return { conversations: [{ id: 700, unread: false }], pagination: { total_pages: 1 } };
      if (path === '/api/v2/conversations/700')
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
    if (path.startsWith('/api/v2/conversations/')) {
      const id = Number(path.split('/').at(-1));
      detailIds.push(id);
      if (id === 700) return { flipbaseRequestFailure: 'invalid_response' };
      return {
        conversation: { id, opposite_user: { id: 91 }, read_by_current_user: false, messages: [] },
      };
    }
    return undefined;
  });
  const first = await readVintedAccountImport(page, async () => undefined);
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
    if (path.startsWith('/api/v2/conversations/')) {
      const id = Number(path.split('/').at(-1));
      paths.push(String(id));
      return id === 711
        ? { conversation: saleConversation(id) }
        : { conversation: { id, messages: [] } };
    }
    if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
    return undefined;
  });
  const snapshot = await readVintedAccountImport(page, async () => undefined, undefined, [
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
      if (path.startsWith('/api/v2/conversations/')) {
        const id = Number(path.split('/').at(-1));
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
    if (path.startsWith('/api/v2/conversations/')) {
      reads.push(Number(path.split('/').at(-1)));
      return { flipbaseRequestFailure: 'invalid_response' };
    }
    return undefined;
  });
  const first = await readVintedAccountImport(page, async () => undefined);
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
        if (path.startsWith('/api/v2/conversations/')) {
          const id = Number(path.split('/').at(-1));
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
      if (path.startsWith('/api/v2/conversations/')) {
        const id = Number(path.split('/').at(-1));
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
      if (path.startsWith('/api/v2/conversations/')) {
        const id = Number(path.split('/').at(-1));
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
    paths.filter((path) => path.startsWith('/api/v2/conversations/')),
    ['/api/v2/conversations/700'],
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
        if (path.startsWith('/api/v2/conversations/')) return { flipbaseRequestFailure: failure };
        return undefined;
      }),
      async () => undefined,
    );
    assert.deepEqual(
      paths.filter((path) => path.startsWith('/api/v2/conversations/')),
      ['/api/v2/conversations/700'],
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
      if (path === '/api/v2/conversations/700') return { conversation: { id: 700, messages: [] } };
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
    paths.filter((path) => path.startsWith('/api/v2/conversations/')),
    ['/api/v2/conversations/700'],
  );
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailCheckedAt'],
    snapshot.observedAt,
  );
  assert.ok(
    snapshot.entries.find((entry) => entry.externalId === '700')?.body['detailAttemptedAt'],
  );
});

test('a failed unread countercheck after the detail budget expires still rejects the import', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let inboxReads = 0;
  const paths: string[] = [];
  await assert.rejects(
    readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
          return {
            conversations: [{ id: 700, unread: ++inboxReads === 1, opposite_user: { id: 91 } }],
            pagination: { total_pages: 1 },
          };
        if (path === '/api/v2/conversations/700') {
          now += 46_000;
          return {
            conversation: {
              id: 700,
              opposite_user: { id: 91 },
              read_by_current_user: false,
              messages: [],
            },
          };
        }
        return undefined;
      }),
      async () => undefined,
    ),
    VintedImportReadError,
  );
  assert.equal(inboxReads, 2);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/api/v2/conversations/')),
    ['/api/v2/conversations/700'],
  );
});

test('scheduled wardrobe import fills descriptions without navigating and reuses unchanged stored text', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-03T10:00:00Z') });
  const paths: string[] = [];
  const item = { id: 41, user_id: 123, title: 'Artikel', updated_at: '2026-11-02T08:00:00Z' };
  const page = importPage((path) => {
    paths.push(path);
    if (path.startsWith('/api/v2/wardrobe/'))
      return { items: [item], pagination: { total_pages: 1 } };
    if (path === '/api/v2/item_upload/items/41')
      return {
        item: {
          ...item,
          updated_at: '2026-11-02T08:00:00.123Z',
          description: 'Originaltext\r\nZweite Zeile',
        },
      };
    return undefined;
  });
  const first = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          occurredAt: '2026-11-01T08:00:00Z',
          publicationAge: null,
          checkedAt: null,
        },
      ],
    },
  );
  const entry = first.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body.text, 'Originaltext\nZweite Zeile');
  assert.equal(entry.body.textState, 'loaded');
  assert.equal(entry.body.descriptionSourceUpdatedAt, '2026-11-02T08:00:00.000Z');
  assert.equal(entry.body.descriptionReadAt, first.observedAt);
  assert.deepEqual(
    paths.filter((path) => path.includes('/item_upload/')),
    ['/api/v2/item_upload/items/41'],
  );
  paths.length = 0;
  const next = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          occurredAt: '2026-11-01T08:00:00Z',
          publicationAge: null,
          checkedAt: null,
          description: entry.body.text as string,
          descriptionReadAt: first.observedAt,
          descriptionSourceUpdatedAt: entry.body.descriptionSourceUpdatedAt as string,
        },
      ],
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.includes('/item_upload/')),
    [],
  );
  assert.equal(
    next.entries.find((entry) => entry.kind === 'publication')?.body.text,
    entry.body.text,
  );
  // Fehlt updated_at im Kleiderschrank-Eintrag, übernimmt das Inserat die Version aus der Detailabfrage.
  const withoutListTimestamp = await readVintedAccountImport(
    importPage((path) => {
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, title: 'Artikel' }],
          pagination: { total_pages: 1 },
        };
      if (path === '/api/v2/item_upload/items/41')
        return {
          item: {
            id: 41,
            user_id: 123,
            updated_at: '2026-11-02T08:00:00.123Z',
            description: 'Originaltext',
          },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
  );
  assert.equal(
    withoutListTimestamp.entries.find((candidate) => candidate.kind === 'publication')?.body
      .listingSourceUpdatedAt,
    '2026-11-02T08:00:00.123Z',
  );
});

test('scheduled description retries make room for an unattempted listing without exceeding the budget', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-16T10:00:00Z') });
  const items = Array.from({ length: 31 }, (_, i) => ({
    id: 41 + i,
    user_id: 123,
    title: 'Artikel',
    updated_at: '2026-12-15T10:00:00Z',
  }));
  const detailIds: number[] = [];
  let wardrobeReads = 0;
  const page = importPage((path) => {
    if (path.startsWith('/api/v2/wardrobe/')) {
      wardrobeReads++;
      return { items, pagination: { total_pages: 1, total_entries: items.length } };
    }
    if (path.startsWith('/api/v2/item_upload/items/')) {
      const id = Number(path.split('/').at(-1));
      detailIds.push(id);
      return { item: { id, user_id: 123, ...(id === 71 ? { description: 'Erreichbar' } : {}) } };
    }
    return undefined;
  });
  const input = items.map(({ id }) => ({
    externalId: String(id),
    occurredAt: '2026-12-14T10:00:00Z',
    publicationAge: null,
    checkedAt: null,
    descriptionReadAt: null as string | null,
    descriptionSourceUpdatedAt: null as string | null,
    descriptionAttemptedAt: null as string | null,
  }));
  const read = (versions: typeof input) =>
    readVintedAccountImport(page, async () => undefined, undefined, [], undefined, {
      previousPublications: versions,
    });
  const toVersions = (snapshot: Awaited<ReturnType<typeof read>>) =>
    snapshot.entries
      .filter(({ kind }) => kind === 'publication')
      .map((entry) => ({
        externalId: entry.externalId,
        occurredAt: '2026-12-14T10:00:00Z',
        publicationAge: null,
        checkedAt: null,
        ...(typeof entry.body.text === 'string' ? { description: entry.body.text } : {}),
        descriptionReadAt: (entry.body.descriptionReadAt as string | null) ?? null,
        descriptionSourceUpdatedAt:
          (entry.body.descriptionSourceUpdatedAt as string | null) ?? null,
        descriptionAttemptedAt: (entry.body.descriptionAttemptedAt as string | null) ?? null,
      }));
  const first = await read(input);
  assert.deepEqual(
    detailIds,
    items.slice(0, 30).map(({ id }) => id),
  );
  detailIds.length = 0;
  t.mock.timers.tick(5 * 60 * 1000);
  const next = await read(toVersions(first));
  assert.deepEqual(detailIds, [71]);
  assert.equal(next.entries.find(({ externalId }) => externalId === '71')?.body.text, 'Erreichbar');
  detailIds.length = 0;
  t.mock.timers.tick(5 * 60 * 1000);
  await read(toVersions(next));
  assert.deepEqual(detailIds, []);
  assert.equal(wardrobeReads, 3);
});

test('background description refresh follows provider changes, keeps known text on failure, and rejects another item or owner', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-03T10:00:00Z') });
  for (const response of [
    { item: { id: 41, user_id: 123, description: 'Geänderter Text' } },
    { item: { id: 41, user_id: null, description: 'Geänderter Text' } },
    { item: { id: 42, user_id: 123, description: 'Fremder Artikel' } },
    { item: { id: 41, user_id: 456, description: 'Fremdes Konto' } },
    { flipbaseRequestFailure: 'network' },
  ]) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [{ id: 41, user_id: 123, updated_at: '2026-11-03T09:00:00Z' }],
            pagination: { total_pages: 1 },
          };
        if (path === '/api/v2/item_upload/items/41') return response;
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            occurredAt: '2026-11-01T08:00:00Z',
            publicationAge: null,
            checkedAt: null,
            description: 'Gespeicherter Text',
            descriptionReadAt: '2026-11-03T08:00:00Z',
            descriptionSourceUpdatedAt: '2026-11-02T08:00:00Z',
          },
        ],
      },
    );
    const fresh =
      'item' in response &&
      response.item?.id === 41 &&
      (response.item.user_id == null || response.item.user_id === 123);
    const body = snapshot.entries.find((entry) => entry.kind === 'publication')!.body;
    assert.equal(body.text, fresh ? 'Geänderter Text' : 'Gespeicherter Text');
    assert.equal(body.textState, 'loaded');
    assert.equal(
      body.descriptionSourceUpdatedAt,
      fresh ? '2026-11-03T09:00:00.000Z' : '2026-11-02T08:00:00.000Z',
    );
    assert.deepEqual(
      paths.filter((path) => path.includes('/item_upload/')),
      ['/api/v2/item_upload/items/41'],
    );
  }
});

test('description fallback refreshes once a day without provider versions and accepts a direct complete list description', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-03T10:00:00Z') });
  for (const scenario of ['recent', 'stale', 'listed'] as const) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [
              {
                id: 41,
                user_id: 123,
                ...(scenario === 'listed' ? { description: 'Text aus der Liste' } : {}),
              },
            ],
            pagination: { total_pages: 1 },
          };
        if (path === '/api/v2/item_upload/items/41')
          return { item: { id: 41, user_id: 123, description: 'Aktueller Text' } };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            occurredAt: '2026-11-01T08:00:00Z',
            publicationAge: null,
            checkedAt: null,
            description: 'Gespeicherter Text',
            descriptionReadAt:
              scenario === 'stale' ? '2026-11-02T08:00:00Z' : '2026-11-03T08:00:00Z',
          },
        ],
      },
    );
    assert.equal(
      snapshot.entries.find((entry) => entry.kind === 'publication')?.body.text,
      scenario === 'listed'
        ? 'Text aus der Liste'
        : scenario === 'stale'
          ? 'Aktueller Text'
          : 'Gespeicherter Text',
    );
    assert.equal(
      paths.filter((path) => path.includes('/item_upload/')).length,
      scenario === 'stale' ? 1 : 0,
    );
  }
});

test('background description filling stops on provider blocking and never turns a failed first read into an empty description', async () => {
  for (const reason of [
    'forbidden',
    'rate_limited',
    'network',
    'timeout',
    'provider_unavailable',
  ]) {
    const paths: string[] = [];
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [41, 42].map((id) => ({ id, user_id: 123 })),
            pagination: { total_pages: 1 },
          };
        if (path.includes('/item_upload/')) return { flipbaseRequestFailure: reason };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [41, 42].map((id) => ({
          externalId: String(id),
          occurredAt: '2026-11-01T08:00:00Z',
          publicationAge: null,
          checkedAt: null,
        })),
      },
    );
    assert.deepEqual(
      paths.filter((path) => path.includes('/item_upload/')),
      ['/api/v2/item_upload/items/41'],
    );
    assert.ok(
      snapshot.entries
        .filter((entry) => entry.kind === 'publication')
        .every((entry) => entry.body.text === null && entry.body.textState === 'not_loaded'),
    );
  }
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
    if (path === '/api/v2/conversations/456')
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
  assert.equal(paths.filter((path) => path.startsWith('/api/v2/conversations/')).length, 1);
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

const saleTransaction = {
  id: 71,
  seller_id: 123,
  debit_processed_at: '2026-11-17T19:18:00.000Z',
  status_title: 'Zahlung abgeschlossen!',
  status_updated_at: '2026-11-17T19:18:00.000Z',
  offer: { price: { amount: '40.00', currency_code: 'EUR' } },
  order: { id: 72, item_ids: [81] },
};

function saleConversation(id: number) {
  return {
    id,
    item_id: 81,
    opposite_user: { id: 91 },
    transaction: {
      id: 71,
      current_user_side: 'seller',
      shipment_id: 73,
      available_actions: ['order_shipping_label'],
    },
    messages: [
      {
        id: 101,
        entity_type: 'action_message',
        event_group: 'sale',
        event_type: 'success_preparing_shipment',
        created_at_ts: '2026-11-17T19:18:00.000Z',
        entity: { title: 'Verkauft (vor dem 24 Nov. 20:18 verschicken)' },
      },
    ],
  };
}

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
    if (path === '/api/v2/conversations/456') return { conversation: saleConversation(456) };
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
  assert.ok(!paths.includes('/api/v2/conversations/456'));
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
      if (path === '/api/v2/conversations/456') return { conversation: saleConversation(456) };
      if (path === '/api/v2/transactions/71') return { transaction: saleTransaction };
      if (path === '/api/v2/shipments/73/label_options')
        return { label_options: { carrier: { name: 'DHL' } } };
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
    '/api/v2/conversations/456',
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
      if (path === '/api/v2/conversations/456')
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
  assert.equal(conversation?.body['transactionStatus'], 'Offer received');
});

test('imports both offer prices without requiring a preformatted price label', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 456 }],
    [
      {
        conversation: {
          id: 456,
          transaction: { offer_price: { amount: '15.30', currency_code: 'EUR' } },
          messages: [
            {
              id: 9001,
              entity_type: 'offer_message',
              created_at_ts: '2026-10-10T19:00:00Z',
              entity: {
                user_id: 123,
                price: { amount: '15.30', currency_code: 'EUR' },
                original_price: { amount: '17.00', currency_code: 'EUR' },
              },
            },
          ],
        },
      },
    ],
    '2026-10-10T20:00:00Z',
  );
  assert.equal(
    result.entries.find((entry) => entry.kind === 'message')?.body['priceLabel'],
    '15,30\u00a0€ statt 17,00\u00a0€',
  );
  const conversation = result.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation?.body['itemPrice'], null);
  assert.equal(conversation?.body['itemCurrency'], null);
});

test('local and cloud imports separate article prices from offers and agree on price labels', async () => {
  const core = createRequire(import.meta.url)(
    '../../../tools/flipbase-extension/vinted-local-core.js',
  );
  const observedAt = '2026-10-10T20:00:00Z';
  const profile = { user: { id: 123, login: 'testkonto' } };
  const cases: [Record<string, unknown>, string][] = [
    [
      { price: { amount: '15.30', currency_code: 'EUR' }, original_price: '17.00' },
      '15,30 € statt 17,00 €',
    ],
    [
      { price: '15.30', original_price: { amount: '17.00', currency_code: 'EUR' } },
      '15,30 € statt 17,00 €',
    ],
    [{ price: { amount: '15.30', currency_code: 'EUR' } }, '15,30 €'],
    [{ price_label: '15,30 € statt 17,00 €' }, '15,30 € statt 17,00 €'],
    [
      {
        price: { amount: '15.30', currency_code: 'EUR' },
        original_price: { amount: '17.00', currency_code: 'USD' },
      },
      '15,30 €',
    ],
    [{ price: { amount: '15.30', currency_code: 'EUR' }, original_price: '15.30' }, '15,30 €'],
  ];
  for (const [entity, expected] of cases) {
    for (const itemPrice of [17, null]) {
      const conversation = {
        id: 456,
        unread: false,
        updated_at: observedAt,
        item: itemPrice === null ? undefined : { price: { amount: '17.00', currency_code: 'EUR' } },
        transaction: { offer_price: { amount: '15.30', currency_code: 'EUR' } },
        messages: [
          {
            id: 9001,
            created_at_ts: observedAt,
            entity_type: 'offer_message',
            entity: { ...entity, user_id: 123 },
          },
        ],
      };
      const local = (await core.readInboxDetail(
        async (path: string) => {
          if (path === '/api/v2/users/current') return profile;
          if (path === '/api/v2/conversations/456') return { conversation };
          throw new Error(`Unexpected request: ${path}`);
        },
        '123',
        { externalConversationId: '456', nextPage: 1, versions: [] },
        () => observedAt,
      )) as { entries: { kind: string; body: Record<string, unknown> }[] };
      const cloud = parseVintedAccountImport(
        { id: '123', username: 'testkonto' },
        profile,
        [],
        [conversation],
        [{ conversation }],
        observedAt,
      );
      for (const result of [local, cloud]) {
        assert.equal(
          String(
            result.entries.find((entry) => entry.kind === 'message')?.body['priceLabel'],
          ).replaceAll('\u00a0', ' '),
          expected,
        );
        const article = result.entries.find((entry) => entry.kind === 'conversation')?.body;
        assert.equal(article?.['itemPrice'], itemPrice);
        assert.equal(article?.['itemCurrency'], itemPrice === null ? null : 'EUR');
      }
    }
  }
});

test('imports the current offer state from the offer message and updates it on a later read', async () => {
  const read = (status: unknown, statusTitle?: string) =>
    readVintedAccountImport(
      importPage((path) => {
        if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
          return { conversations: [{ id: 456, unread: false }], pagination: { total_pages: 1 } };
        if (path === '/api/v2/conversations/456')
          return {
            conversation: {
              id: 456,
              messages: [
                {
                  // Angebotsnachrichten tragen bei Vinted eine eigene Kennung.
                  id: 9001,
                  entity_type: 'offer_request_message',
                  created_at_ts: '2026-10-10T19:00:00Z',
                  entity: {
                    offer_request_id: 9001,
                    user_id: 123,
                    price_label: '27,00 €',
                    status,
                    ...(statusTitle ? { status_title: statusTitle } : {}),
                  },
                },
                {
                  entity_type: 'message',
                  created_at_ts: '2026-10-10T19:01:00Z',
                  entity: { id: 9002, user_id: 999, body: 'Hallo', status: 30 },
                },
              ],
              transaction: { id: 71, seller_id: 123 },
            },
          };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      { externalId: '456', accountId: '123' },
    );
  const offer = async (status: unknown, statusTitle?: string) =>
    (await read(status, statusTitle)).entries.find(
      (entry) => entry.kind === 'message' && entry.body['messageType'] === 'offer_request_message',
    );
  const pending = await offer(10);
  const rejected = await offer(30);
  assert.equal(pending?.body['offerStatus'], 'pending');
  assert.equal(rejected?.body['offerStatus'], 'rejected');
  // Dieselbe Nachricht wird beim späteren Abruf überschrieben, nicht doppelt angelegt.
  assert.equal(rejected?.externalId, pending?.externalId);
  assert.equal((await offer(20))?.body['offerStatus'], 'accepted');
  assert.equal((await offer(40))?.body['offerStatus'], 'cancelled');
  assert.equal((await offer(55, 'Abgelaufen'))?.body['offerStatus'], 'Abgelaufen');
  assert.equal((await offer(undefined))?.body['offerStatus'], undefined);
  const plain = (await read(30)).entries.find((entry) => entry.body['messageType'] === 'message');
  assert.equal(plain?.body['text'], 'Hallo');
  assert.equal('offerStatus' in (plain?.body ?? {}), false);
});

test('reports only field names of a provider listing, never its values', () => {
  const names = vintedFieldNames({
    id: 81,
    title: 'Privater Titel',
    catalog_id: 1223,
    brand_dto: { id: 254956, title: 'Jako' },
    photos: [{ url: 'https://images.example.test/private.jpg', is_main: true }],
    'Unsafe Key': 1,
    color1_id: 3,
  });
  assert.deepEqual(names, [
    'brand_dto',
    'brand_dto.id',
    'brand_dto.title',
    'catalog_id',
    'color1_id',
    'id',
    'photos',
    'photos.is_main',
    'photos.url',
    'title',
  ]);
  assert.doesNotMatch(JSON.stringify(names), /Privater|Jako|private\.jpg|1223/);
  assert.deepEqual(vintedFieldNames(null), []);
});

test('opening one conversation skips wardrobe, feedback and sales requests without claiming complete lists', async () => {
  const paths: string[] = [];
  const result = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox'))
        return { conversations: [{ id: 456, unread: false }], pagination: { total_pages: 1 } };
      if (path === '/api/v2/conversations/456')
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
    '/api/v2/conversations/456',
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
    if (path === '/api/v2/conversations/456') throw new VintedImportRequestError('forbidden');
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

test('retries a read once after navigation destroys its execution context', async () => {
  let interrupted = false;
  let loadWaits = 0;
  let authorizations = 0;
  const page = importPage((path) => {
    if (path.includes('/users/current') && !interrupted) {
      interrupted = true;
      throw new Error(
        'page.evaluate: Execution context was destroyed, most likely because of a navigation.',
      );
    }
    return undefined;
  });
  page.isClosed = () => false;
  page.waitForFunction = async () => {
    loadWaits++;
    return { dispose: async () => undefined } as Awaited<ReturnType<Page['waitForFunction']>>;
  };
  const snapshot = await readVintedAccountImport(page, async () => {
    authorizations++;
  });
  assert.equal(snapshot.identity.id, '123');
  assert.equal(snapshot.sourceRequestCount, 6); // inklusive Geldbeutel
  assert.equal(loadWaits, 1);
  assert.ok(authorizations >= 6);
});

test('a revoked authorization prevents the navigation retry', async () => {
  let reads = 0;
  let authorizations = 0;
  const page = importPage(() => {
    reads++;
    throw new Error('Execution context was destroyed, most likely because of a navigation.');
  });
  page.isClosed = () => false;
  await assert.rejects(
    readVintedAccountImport(page, async () => {
      if (++authorizations > 1) throw new Error('access revoked');
    }),
    VintedImportReadError,
  );
  assert.equal(reads, 1);
  assert.equal(authorizations, 2);
});

test('a repeated context loss ends after one retry and keeps only a fixed diagnosis', async () => {
  let reads = 0;
  const page = importPage(() => {
    reads++;
    throw new Error('Execution context was destroyed: private provider details');
  });
  page.isClosed = () => false;
  page.waitForFunction = async () =>
    ({ dispose: async () => undefined }) as Awaited<ReturnType<Page['waitForFunction']>>;
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    (error: unknown) =>
      error instanceof VintedImportReadError &&
      error.cause instanceof VintedImportRequestError &&
      error.cause.browserReadFailure === 'navigation' &&
      error.cause.cause === undefined,
  );
  assert.equal(reads, 2);
});

test('navigation to a login challenge prevents another account request', async () => {
  let reads = 0;
  let address = 'https://www.vinted.de/';
  const page = importPage(() => {
    reads++;
    address = 'https://www.vinted.de/member/login/2fa';
    throw new Error('Execution context was destroyed');
  });
  page.url = () => address;
  page.isClosed = () => false;
  page.waitForFunction = async () =>
    ({ dispose: async () => undefined }) as Awaited<ReturnType<Page['waitForFunction']>>;
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    VintedImportReadError,
  );
  assert.equal(reads, 1);
});

test('closed pages and script failures are not retried or exposed', async () => {
  for (const [message, diagnosis] of [
    ['Target page, context or browser has been closed', 'closed'],
    ['ReferenceError: private script error', 'script'],
    ['private script error', 'unknown'],
  ] as const) {
    let reads = 0;
    const page = importPage(() => {
      reads++;
      throw new Error(message);
    });
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      (error: unknown) =>
        error instanceof VintedImportReadError &&
        error.cause instanceof VintedImportRequestError &&
        error.cause.reason === 'browser_context' &&
        error.cause.browserReadFailure === diagnosis &&
        !error.message.includes(message),
    );
    assert.equal(reads, 1);
  }
});

test('erneuert eine vorhandene Sitzung nach initialer 401 ohne erneute Zugangsdaten', async () => {
  let restored = false;
  let profileReads = 0;
  let authorizations = 0;
  const page = importPage((path) => {
    if (path.includes('/users/current')) {
      profileReads++;
      if (!restored) return { flipbaseRequestFailure: 'unauthorized' };
    }
    return undefined;
  });
  page.goto = async (url) => {
    assert.equal(url, 'https://www.vinted.de/');
    assert.ok(authorizations >= 2);
    restored = true;
    return null;
  };
  const snapshot = await readVintedAccountImport(page, async () => {
    authorizations++;
  });
  assert.equal(snapshot.identity.id, '123');
  assert.equal(profileReads, 2);
  assert.equal(snapshot.sourceRequestCount, 6); // inklusive Geldbeutel
});

test('failed session reloads preserve only a fixed browser diagnosis without another read', async () => {
  for (const [message, diagnosis] of [
    ['Navigation is interrupted by another navigation: private URL', 'navigation_interrupted'],
    ['page.goto: net::ERR_ABORTED at https://private.example', 'navigation_aborted'],
    ['page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://private.example', 'network'],
    ['page.goto: Timeout 20000ms exceeded: private URL', 'timeout'],
    ['Target page, context or browser has been closed: private details', 'closed'],
    ['private browser error', 'unknown'],
  ] as const) {
    let profileReads = 0;
    let navigations = 0;
    const page = importPage(() => {
      profileReads++;
      return { flipbaseRequestFailure: 'unauthorized' };
    });
    page.goto = async () => {
      navigations++;
      throw new Error(message);
    };
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      (error: unknown) =>
        error instanceof VintedImportReadError &&
        error.stage === 'profile' &&
        error.cause instanceof VintedImportRequestError &&
        error.cause.reason === 'browser_context' &&
        error.cause.browserReadFailure === diagnosis &&
        error.cause.cause === undefined &&
        !error.cause.message.includes('private'),
    );
    assert.equal(profileReads, 1);
    assert.equal(navigations, 1);
  }
});

test('entzogener Zugriff verhindert bereits das Neuladen zur Sitzungswiederherstellung', async () => {
  let authorizations = 0;
  let navigations = 0;
  const page = importPage(() => ({ flipbaseRequestFailure: 'unauthorized' }));
  page.goto = async () => {
    navigations++;
    return null;
  };
  await assert.rejects(
    readVintedAccountImport(page, async () => {
      if (++authorizations > 1) throw new Error('access revoked');
    }),
    VintedImportReadError,
  );
  assert.equal(navigations, 0);
  assert.equal(authorizations, 2);
});

test('403 und 429 starten keine Wiederherstellung und keine weitere Quellanfrage', async () => {
  for (const failure of ['forbidden', 'rate_limited']) {
    let reads = 0;
    let navigations = 0;
    const page = importPage(() => {
      reads++;
      return { flipbaseRequestFailure: failure };
    });
    page.goto = async () => {
      navigations++;
      return null;
    };
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      VintedImportReadError,
    );
    assert.equal(reads, 1);
    assert.equal(navigations, 0);
  }
});

test('a provider rate limit stops subsequent source requests and retains its normalized waiting time', async () => {
  const calls: string[] = [];
  const retryAfter = new Date(Date.now() + 3_600_000).toISOString();
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      calls.push(path);
      return path.includes('/wardrobe/')
        ? { flipbaseRequestFailure: 'rate_limited', retryAfter }
        : undefined;
    }),
    async () => undefined,
  );
  assert.equal(calls.length, 2);
  assert.equal(snapshot.areas.publications.retryAfter, retryAfter);
  assert.equal(snapshot.areas.conversations.failure, 'rate_limited');
  assert.equal(snapshot.sourceRequestCount, 2);
});

test('normalizes Retry-After seconds from a real response without exposing the provider body', async () => {
  const before = Date.now();
  const replacement = mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('private provider body', { status: 429, headers: { 'Retry-After': '1800' } }),
  );
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: async (callback: (path: string) => Promise<unknown>, path: string) => callback(path),
  } as unknown as Page;
  try {
    await assert.rejects(
      readVintedAccountImport(page, async () => undefined),
      (error: unknown) => {
        if (
          !(error instanceof VintedImportReadError) ||
          !(error.cause instanceof VintedImportRequestError)
        )
          return false;
        const retry = Date.parse(error.cause.retryAfter ?? '');
        return (
          retry >= before + 1_800_000 &&
          retry <= Date.now() + 1_800_000 &&
          !error.message.includes('private provider')
        );
      },
    );
  } finally {
    replacement.mock.restore();
  }
});

test('fehlende Sterne und Herkunft werden nicht erfunden', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [],
    [],
    '2026-09-30T09:00:00Z',
    [],
    [
      { id: 901 },
      { id: 902, rating: 8, feedback: 'automatisch klingt gut', author: { login: 'Anna' } },
    ],
  );
  const feedbacks = snapshot.entries[0]?.body['feedbacks'] as Record<string, unknown>[];
  assert.equal(feedbacks[0]?.['rating'], null);
  assert.equal(feedbacks[0]?.['isAutomatic'], null);
  assert.equal(feedbacks[0]?.['authorName'], null);
  assert.equal(feedbacks[0]?.['text'], '');
  assert.equal(feedbacks[1]?.['rating'], null);
  assert.equal(feedbacks[1]?.['isAutomatic'], null);
});

test('fehlgeschlagene Bewertungen bleiben von einer erfolgreichen leeren Liste unterscheidbar', async () => {
  const failed = await readVintedAccountImport(
    importPage((path) =>
      path.includes('/feedbacks') ? { flipbaseRequestFailure: 'provider_unavailable' } : undefined,
    ),
    async () => undefined,
  );
  assert.deepEqual(failed.areas.feedback, { status: 'failed', failure: 'provider_unavailable' });
  assert.equal(Object.hasOwn(failed.entries[0]?.body ?? {}, 'feedbacks'), false);
  const empty = await readVintedAccountImport(
    importPage(() => undefined),
    async () => undefined,
  );
  assert.deepEqual(empty.areas.feedback, { status: 'complete' });
  assert.deepEqual(empty.entries[0]?.body['feedbacks'], []);
});

test('ein Inseratfehler verwirft keine erfolgreichen Gespräche', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/wardrobe/')) return { flipbaseRequestFailure: 'network' };
      if (path.includes('/inbox'))
        return { conversations: [{ id: 51, unread: true }], pagination: { total_pages: 1 } };
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'failed', failure: 'network' });
  assert.equal(snapshot.areas.conversations.status, 'complete');
  assert.equal(snapshot.areas.messages.status, 'partial');
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 1);
});

test('fehlerhafte Folgeseite behält gelesene Inserate ohne Vollständigkeitsbehauptung', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/wardrobe/') && path.includes('page=1&'))
        return { items: [{ id: 41, user_id: 123 }], pagination: { total_pages: 2 } };
      if (path.includes('/wardrobe/')) return { flipbaseRequestFailure: 'rate_limited' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'rate_limited' });
  assert.equal(
    snapshot.entries.some((entry) => entry.externalId === '41'),
    true,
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
      if (path.endsWith('/conversations/51')) return { flipbaseRequestFailure: 'invalid_response' };
      if (path.endsWith('/conversations/52'))
        return { conversation: { id: 52, messages: [{ id: 62, entity: { body: 'Hallo' } }] } };
      return undefined;
    }),
    async () => undefined,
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

test('fehlende oder fremde Inseratzuordnung gilt nicht als vollständige leere Liste', async () => {
  for (const item of [{ id: 41 }, { id: 41, user_id: 999 }]) {
    const snapshot = await readVintedAccountImport(
      importPage((path) =>
        path.includes('/wardrobe/') ? { items: [item], pagination: { total_pages: 1 } } : undefined,
      ),
      async () => undefined,
    );
    assert.deepEqual(snapshot.areas.publications, {
      status: 'partial',
      failure: 'invalid_response',
    });
    assert.equal(snapshot.entries.filter((entry) => entry.kind === 'publication').length, 0);
  }
});

test('Seitengrenze liefert Teilstand und beendet den Abruf nach genau hundert Seiten', async () => {
  let pagesRead = 0;
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (!path.includes('/wardrobe/')) return undefined;
      pagesRead++;
      return { items: [{ id: pagesRead, user_id: 123 }], pagination: { total_pages: 101 } };
    }),
    async () => undefined,
  );
  assert.equal(pagesRead, 100);
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'publication').length, 100);
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'invalid_response' });
});

test('entzogener Zugriff und Anmeldeverlust werden auch bei Bewertungen nicht verschluckt', async () => {
  let requestedFeedback = false;
  const page = importPage((path) => {
    if (path.includes('/feedbacks')) {
      requestedFeedback = true;
      return { flipbaseRequestFailure: 'unauthorized' };
    }
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    VintedImportReadError,
  );
  assert.equal(requestedFeedback, true);
  let revoked = false;
  const revokedPage = importPage((path) => {
    if (path.includes('/wardrobe/')) revoked = true;
    return undefined;
  });
  await assert.rejects(
    readVintedAccountImport(revokedPage, async () => {
      if (revoked) throw new Error('Kontozugriff abgelaufen');
    }),
    /Kontozugriff abgelaufen|Vinted-Datenabruf fehlgeschlagen/,
  );
});

test('ordnet HTTP-Ablehnungen nur festen Diagnosekategorien zu', async () => {
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => null,
    evaluate: async (callback: (path: string) => Promise<unknown>, path: string) => callback(path),
  } as unknown as Page;
  const originalFetch = globalThis.fetch;
  try {
    for (const [status, reason] of [
      [401, 'unauthorized'],
      [403, 'forbidden'],
      [429, 'rate_limited'],
      [503, 'provider_unavailable'],
    ] as const) {
      globalThis.fetch = async () => new Response(null, { status });
      await assert.rejects(
        readVintedAccountImport(page, async () => undefined),
        (error: unknown) => {
          assert.ok(error instanceof VintedImportReadError);
          assert.equal(error.stage, 'profile');
          assert.ok(error.cause instanceof VintedImportRequestError);
          assert.equal(error.cause.reason, reason);
          assert.equal(error.message.includes(String(status)), false);
          return true;
        },
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ordnet einen geheimen Anbieterfehler nur dem fehlgeschlagenen Profilschritt zu', async () => {
  let requests = 0;
  const page = {
    goto: async () => undefined,
    url: () => 'https://www.vinted.de/',
    evaluate: async () => {
      requests += 1;
      throw new Error('private-provider-response');
    },
  } as unknown as Page;
  await assert.rejects(
    readVintedAccountImport(page, async () => undefined),
    (error: unknown) => {
      assert.ok(error instanceof VintedImportReadError);
      assert.equal(error.stage, 'profile');
      assert.equal(error.message.includes('private-provider-response'), false);
      return true;
    },
  );
  assert.equal(requests, 1);
});

test('nutzt eine bereits geöffnete Vinted-Seite und liest das Profil nur einmal', async () => {
  let navigations = 0;
  let requests = 0;
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => {
      navigations += 1;
    },
    evaluate: async () => {
      requests += 1;
      if (requests === 1) return { user: { id: 123, login: 'testkonto' } };
      if (requests === 2) return { items: [], pagination: { total_pages: 1 } };
      if (requests === 3) return { conversations: [], pagination: { total_pages: 1 } };
      return { user_feedbacks: [], pagination: { total_pages: 1 } };
    },
  } as unknown as Page;
  const result = await readVintedAccountImport(page, async () => undefined);
  assert.equal(result.identity.id, '123');
  assert.equal(navigations, 0);
  assert.equal(requests, 5); // inklusive Geldbeutel
});

test('unveränderte gelesene Gespräche bleiben aus dem Cache erhalten', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-28T10:00:00Z') });
  const requested: string[] = [];
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => undefined,
    evaluate: async (_script: unknown, path: string) => {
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
      if (path.includes('/feedbacks'))
        return { user_feedbacks: [], pagination: { total_pages: 1 } };
      throw new Error('Gespräch darf nicht erneut gelesen werden');
    },
  } as unknown as Page;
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
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => undefined,
    evaluate: async (_script: unknown, path: string) => {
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
      if (path.includes('/conversations/51'))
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
      throw new Error('Unerwartete Anfrage');
    },
  } as unknown as Page;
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
    requested.some((path) => path.includes('/conversations/51')),
    true,
  );
  assert.equal(
    result.entries.find((entry) => entry.kind === 'conversation')?.body['text'],
    'Neuer Detailtext',
  );
});

test('ordnet Profil, eigene Inserate, Gespräche, Nachrichten und belegte Verkäufe zu', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    {
      user: {
        id: 123,
        login: 'testkonto',
        name: 'Test',
        city: 'Berlin',
        feedback_count: 8,
        feedback_reputation: 4.8,
        positive_feedback_count: 7,
        photo: { url: 'https://images.vinted.net/user.jpg' },
      },
    },
    [
      {
        id: 41,
        user_id: 123,
        title: 'Jacke',
        price: { amount: '19.00', currency_code: 'EUR' },
        status: 'active',
        view_count: 12,
        favourite_count: 3,
        promoted: true,
        photos: [{ url: 'https://images.vinted.net/item.jpg' }],
      },
    ],
    [
      {
        id: 51,
        description: 'Frage zur Jacke',
        updated_at: '2026-09-28T09:00:00Z',
        unread: false,
        opposite_user: { login: 'Käuferin' },
      },
    ],
    [
      {
        conversation: {
          id: 51,
          messages: [
            {
              id: 61,
              entity_type: 'text_message',
              created_at_ts: '2026-09-28T09:00:00Z',
              entity: { body: 'Ist die Jacke noch da?' },
            },
          ],
          transaction: {
            id: 71,
            seller_id: 123,
            current_user_side: 'seller',
            purchase_id: 'purchase-1',
          },
        },
        transaction: {
          transaction: {
            id: 71,
            seller_id: 123,
            status_title: 'Versendet',
            order: { id: 81 },
            item_title: 'Jacke',
            offer: { price: { amount: '19.00', currency_code: 'EUR' } },
          },
        },
      },
    ],
    '2026-09-28T10:00:00Z',
  );
  assert.equal(result.entries.filter((entry) => entry.kind === 'profile').length, 1);
  assert.equal(result.entries.find((entry) => entry.kind === 'profile')?.body['feedbackCount'], 8);
  assert.equal(
    result.entries.find((entry) => entry.kind === 'publication')?.body['promoted'],
    true,
  );
  assert.equal(result.entries.find((entry) => entry.kind === 'publication')?.body['price'], 19);
  assert.equal(
    result.entries.find((entry) => entry.kind === 'publication')?.body['textState'],
    'not_loaded',
  );
  assert.equal(result.entries.find((entry) => entry.kind === 'message')?.parentExternalId, '51');
  assert.equal(
    result.entries.find((entry) => entry.kind === 'message')?.body['text'],
    'Ist die Jacke noch da?',
  );
  assert.equal(result.entries.find((entry) => entry.kind === 'sale')?.body['status'], 'Versendet');
});

test('übernimmt eine vorhandene Inseratbeschreibung einschließlich leerem Text', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [
      { id: 41, user_id: 123, description: '' },
      { id: 42, user_id: 123, description: 'Gelesener Text' },
    ],
    [],
    [],
    '2026-09-28T10:00:00Z',
  );
  const publications = result.entries.filter((entry) => entry.kind === 'publication');
  assert.deepEqual(
    publications.map((entry) => entry.body['textState']),
    ['loaded', 'loaded'],
  );
  assert.deepEqual(
    publications.map((entry) => entry.body['text']),
    ['', 'Gelesener Text'],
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

test('imports observed message photos with captions and image-only replies', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 51, unread: false }],
    [
      {
        conversation: {
          id: 51,
          messages: ['Cloud-Bildtest: Flipbase-Logo.', ''].map((body, index) => ({
            entity_type: 'message',
            created_at_ts: '2026-10-08T21:52:51Z',
            entity: {
              id: 62 + index,
              user_id: index === 0 ? 123 : 456,
              body,
              is_hidden: false,
              photos: [
                {
                  id: 81 + index,
                  url: `https://images.vinted.net/test-${index}.jpeg`,
                  is_hidden: false,
                  hidden_at: null,
                  temp_uuid: null,
                },
              ],
            },
          })),
        },
      },
    ],
    '2026-10-08T21:53:43Z',
  );
  const messages = snapshot.entries.filter((entry) => entry.kind === 'message');
  assert.deepEqual(
    messages.map((entry) => entry.body['imageUrls']),
    [['https://images.vinted.net/test-0.jpeg'], ['https://images.vinted.net/test-1.jpeg']],
  );
  assert.deepEqual(
    messages.map((entry) => entry.body['text']),
    ['Cloud-Bildtest: Flipbase-Logo.', null],
  );
  assert.deepEqual(
    messages.map((entry) => entry.body['direction']),
    ['outbound', 'inbound'],
  );
  assert.ok(messages.every((entry) => entry.parentExternalId === '51'));
});

test('message photos exclude hidden and unsafe URLs and do not duplicate attachments', () => {
  const url = 'https://images.vinted.net/visible.jpeg';
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 51 }],
    [
      {
        conversation: {
          id: 51,
          messages: [false, true].map((isHidden, index) => ({
            entity_type: 'message',
            entity: {
              id: 62 + index,
              user_id: 123,
              body: 'Test',
              is_hidden: isHidden,
              photos: [
                { url, is_hidden: false, hidden_at: null },
                { url, is_hidden: false, hidden_at: null },
                { url: 'https://images.vinted.net/hidden.jpeg', is_hidden: true },
                {
                  url: 'https://images.vinted.net/removed.jpeg',
                  hidden_at: '2026-10-08T21:00:00Z',
                },
                { url: 'http://images.vinted.net/plain.jpeg' },
                { url: 'https://user:password@images.vinted.net/private.jpeg' },
                { url: 'javascript:alert(1)' },
                null,
              ],
            },
          })),
        },
      },
    ],
    '2026-10-08T21:53:43Z',
  );
  const messages = snapshot.entries.filter((entry) => entry.kind === 'message');
  assert.deepEqual(messages[0]?.body['imageUrls'], [url]);
  assert.equal(messages[1]?.body['imageUrls'], undefined);
});

test('übernimmt echte Chatnachrichten mit Entity-ID und Systemereignisse ohne ID', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [],
    [{ id: 51, unread: false }],
    [
      {
        conversation: {
          id: 51,
          messages: [
            {
              entity_type: 'message',
              created_at_ts: 1790589600,
              entity: { id: 62, user_id: 123, body: 'Danke für Deinen Einkauf' },
            },
            {
              entity_type: 'message',
              created_at_ts: 1790589601,
              entity: { id: 63, user_id: 456, body: 'Gerne' },
            },
            {
              entity_type: 'status_message',
              created_at_ts: 1790589602,
              event_type: 'success',
              entity: { title: 'Angebot angenommen', template: { style: 'notice' } },
            },
          ],
        },
      },
    ],
    '2026-09-28T10:00:00Z',
  );
  const messages = result.entries.filter((entry) => entry.kind === 'message');
  assert.equal(messages.length, 3);
  assert.deepEqual(
    messages.map((entry) => entry.body['direction']),
    ['outbound', 'inbound', 'unknown'],
  );
  const systemMessage = messages[2];
  assert.ok(systemMessage);
  assert.equal(systemMessage.body['text'], 'Angebot angenommen');
  assert.match(systemMessage.externalId, /^event:[0-9a-f]{64}$/);
  const conversation = result.entries.find((entry) => entry.kind === 'conversation');
  assert.ok(conversation);
  assert.equal(conversation.body['text'], 'Angebot angenommen');
  assert.equal(conversation.body['occurredAt'], systemMessage.sortAt);
});

test('system event IDs ignore hidden templates, property order and equivalent time formats', () => {
  const read = (entity: Record<string, unknown>, createdAt: unknown = 1791722924) =>
    parseVintedAccountImport(
      { id: '123', username: 'testkonto' },
      { user: { id: 123 } },
      [],
      [{ id: 51, unread: false }],
      [
        {
          conversation: {
            id: 51,
            messages: [{ entity_type: 'action_message', created_at_ts: createdAt, entity }],
          },
        },
      ],
      '2026-10-14T08:00:00Z',
    ).entries.find((entry) => entry.kind === 'message');
  const first = read({
    title: 'Die Bestellung wurde abgeschlossen!',
    template: { action: 'leave_feedback' },
  });
  assert.equal(
    first?.externalId,
    read({ template: { action: 'view_feedback' }, title: 'Die Bestellung wurde abgeschlossen!' })
      ?.externalId,
  );
  assert.equal(
    first?.externalId,
    read({ title: 'Die Bestellung wurde abgeschlossen!' }, '2026-10-11T14:48:44+02:00')?.externalId,
  );
  assert.notEqual(
    first?.externalId,
    read({ title: 'Die Bestellung wurde abgeschlossen!' }, 1791722925)?.externalId,
  );
  assert.notEqual(first?.externalId, read({ title: 'Rückerstattung abgeschlossen' })?.externalId);
});

test('imports simultaneous delivery notices once without merging real messages', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 51, unread: false }],
    [
      {
        conversation: {
          id: 51,
          messages: [
            {
              entity_type: 'action_message',
              created_at_ts: 1791652544,
              entity: { title: 'Sendung zugestellt' },
            },
            {
              entity_type: 'status_message',
              created_at_ts: 1791652544,
              entity: { title: 'Geliefert' },
            },
            {
              entity_type: 'message',
              created_at_ts: 1791652544,
              entity: { id: 61, body: 'Geliefert', user_id: 456 },
            },
            {
              entity_type: 'message',
              created_at_ts: 1791652544,
              entity: { id: 62, body: 'Geliefert', user_id: 456 },
            },
          ],
        },
      },
    ],
    '2026-10-14T08:00:00Z',
  );
  const entries = result.entries.filter((entry) => entry.kind === 'message');
  assert.equal(entries.length, 3);
  assert.equal(entries[0]?.body['messageType'], 'status_message');
  assert.equal(entries[0]?.body['text'], 'Geliefert');
  assert.deepEqual(
    entries.slice(1).map((entry) => entry.externalId),
    ['61', '62'],
  );
});

test('system event identities preserve different prices, sender directions and photos', () => {
  const entities = [
    {
      title: 'Zahlung',
      price_label: '10 €',
      user_id: 123,
      photos: [{ url: 'https://images.vinted.net/first.jpg' }],
    },
    {
      title: 'Zahlung',
      price_label: '20 €',
      user_id: 123,
      photos: [{ url: 'https://images.vinted.net/first.jpg' }],
    },
    {
      title: 'Zahlung',
      price_label: '10 €',
      user_id: 456,
      photos: [{ url: 'https://images.vinted.net/first.jpg' }],
    },
    {
      title: 'Zahlung',
      price_label: '10 €',
      user_id: 123,
      photos: [{ url: 'https://images.vinted.net/second.jpg' }],
    },
  ];
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 51, unread: false }],
    [
      {
        conversation: {
          id: 51,
          messages: entities.map((entity) => ({
            entity_type: 'payment_message',
            created_at_ts: 1791722924,
            entity,
          })),
        },
      },
    ],
    '2026-10-14T08:00:00Z',
  );
  assert.equal(result.entries.filter((entry) => entry.kind === 'message').length, 4);
});

test('ordnet aktuelle Vinted-Bewertungen nach system_feedback und ISO-Zeitstempel zu', () => {
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [],
    [],
    '2026-10-07T09:00:00Z',
    [],
    [
      {
        id: 901,
        feedback: 'Alles super!',
        rating: 5,
        system_feedback: false,
        is_system_comment: null,
        external_type: null,
        created_at: '29.09. 11:45 Uhr',
        created_at_ts: '2026-09-29T11:45:54+02:00',
        user: { login: 'member_1' },
      },
      {
        id: 902,
        feedback: 'Die Transaktion wurde erfolgreich abgeschlossen.',
        rating: 5,
        system_feedback: true,
        created_at: '23.09. 16:40 Uhr',
        created_at_ts: '2026-09-23T16:40:35+02:00',
        user: { login: 'member_2' },
      },
      { id: 903, system_feedback: 'false', is_system_comment: false },
    ],
  );
  const feedbacks = snapshot.entries[0]?.body['feedbacks'] as Record<string, unknown>[];
  assert.equal(feedbacks[0]?.['isAutomatic'], false);
  assert.equal(feedbacks[0]?.['occurredAt'], '2026-09-29T09:45:54.000Z');
  assert.equal(feedbacks[1]?.['isAutomatic'], true);
  assert.equal(feedbacks[1]?.['occurredAt'], '2026-09-23T14:40:35.000Z');
  assert.equal(feedbacks[2]?.['isAutomatic'], null);
});

test('ordnet Feedbacks mit Kennzeichnung für automatische Bewertungen dem Profil zu', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto', feedback_count: 2, feedback_reputation: 5 } },
    [],
    [],
    [],
    '2026-09-28T10:00:00Z',
    [],
    [
      {
        id: 901,
        feedback: 'Super lieber Kontakt!',
        rating: 5,
        created_at: '2026-09-25T12:00:00Z',
        is_automatic: false,
        author: { login: 'kaeufer_1', photo: { url: 'https://example.com/p1.jpg' } },
        item: { title: 'Sommerkleid' },
      },
      {
        id: 902,
        feedback: 'Automatische Bewertung: Die Transaktion wurde erfolgreich abgeschlossen.',
        rating: 5,
        created_at: '2026-09-24T10:00:00Z',
        is_automatic: true,
      },
    ],
  );
  const profile = result.entries.find((entry) => entry.kind === 'profile');
  assert.ok(profile);
  const feedbacks = profile.body['feedbacks'] as Record<string, unknown>[];
  assert.equal(feedbacks.length, 2);
  const first = feedbacks[0];
  const second = feedbacks[1];
  assert.ok(first);
  assert.ok(second);
  assert.equal(first['authorName'], 'kaeufer_1');
  assert.equal(first['isAutomatic'], false);
  assert.equal(first['itemTitle'], 'Sommerkleid');
  assert.equal(second['isAutomatic'], true);
  assert.equal(second['authorName'], 'Vinted System');
});

test('distinguishes verified feedback provider times from the display fallback without inventing a source date', () => {
  const observedAt = '2026-10-07T09:00:00.000Z';
  const snapshot = parseVintedAccountImport(
    { id: '123', username: 'fixture' },
    { user: { id: 123 } },
    [],
    [],
    [],
    observedAt,
    [],
    [
      { id: 901, created_at_ts: '2026-10-06T10:00:00+02:00' },
      { id: 902, created_at: '2026-10-06T08:00:00Z' },
      { id: 903, updated_at: '2026-10-06T08:00:00Z' },
      { id: 904 },
      { id: 905, created_at_ts: 'invalid', created_at: 'Gestern' },
      { id: 906, created_at_ts: '2026-02-30T08:00:00Z' },
      {
        id: 907,
        created_at_ts: 'invalid',
        created_at: 'Gestern',
        updated_at: '2026-10-06T08:00:00Z',
      },
      { id: 908, created_at_ts: '2027-01-01T08:00:00Z' },
    ],
  );
  const feedbacks = snapshot.entries[0]?.body['feedbacks'] as Record<string, unknown>[];
  assert.deepEqual(
    feedbacks.map((feedback) => feedback['occurredAtVerified']),
    [true, true, true, false, false, false, true, false],
  );
  assert.deepEqual(
    feedbacks.map((feedback) => feedback['occurredAt']),
    [
      '2026-10-06T08:00:00.000Z',
      '2026-10-06T08:00:00.000Z',
      '2026-10-06T08:00:00.000Z',
      observedAt,
      observedAt,
      observedAt,
      '2026-10-06T08:00:00.000Z',
      observedAt,
    ],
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

test('leere Inseratseite vor dem angegebenen Listenende beendet keinen Abruf', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path.includes('/wardrobe/') && path.includes('page=1&'))
        return { items: [], pagination: { total_pages: 2 } };
      if (path.includes('/wardrobe/')) return { flipbaseRequestFailure: 'network' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.areas.publications, { status: 'partial', failure: 'network' });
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
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'conversation').length, 100);
  assert.equal(snapshot.sourceRequestCount, 9); // inklusive Geldbeutel
});

test('wardrobe import enriches missing creation dates from the matching item page', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, title: 'Artikel' }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: '2 Tagen' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.ok(paths.includes('/items/41'));
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body['occurredAt'], null);
  assert.deepEqual(entry.body['publicationAge'], {
    value: 2,
    unit: 'day',
    observedAt: snapshot.observedAt,
  });
});

test('publication age is read even when the wardrobe already supplies a creation date', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, created_at: '2026-10-01T10:00:00Z', is_visible: true }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: 'vor einer Minute' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.ok(paths.includes('/items/41'));
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.equal(entry.body['createdAt'], '2026-10-01T10:00:00.000Z');
  assert.equal(entry.body['occurredAt'], null);
  assert.deepEqual(entry.body['publicationAge'], {
    value: 1,
    unit: 'minute',
    observedAt: snapshot.observedAt,
  });
});

test('missing scarf age is retried on the same day after an unsuccessful morning read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-26T22:00:00Z') });
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, is_visible: true }],
          pagination: { total_pages: 1 },
        };
      if (path === '/items/41') return { publicationAgeLabel: '16 h' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          publicationState: 'active',
          occurredAt: null,
          publicationAge: null,
          checkedAt: '2026-10-26T06:03:25.411Z',
        },
      ],
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/41'],
  );
  const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
  assert.deepEqual(entry.body['publicationAge'], {
    value: 16,
    unit: 'hour',
    observedAt: snapshot.observedAt,
  });
  assert.equal(entry.body['publicationAgeCheckedAt'], snapshot.observedAt);
  assert.equal(entry.body['occurredAt'], null);
});

test('missing ages retry at the hourly boundary without reading on every sync', async (t) => {
  const now = Date.parse('2026-10-26T22:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const elapsed of [10 * 60_000, 3_599_999, 3_600_000]) {
    const paths: string[] = [];
    const checkedAt = new Date(now - elapsed).toISOString();
    const snapshot = await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: [{ id: 41, user_id: 123, is_visible: true }],
            pagination: { total_pages: 1 },
          };
        if (path === '/items/41') return { publicationAgeLabel: null };
        return undefined;
      }),
      async () => undefined,
      undefined,
      [],
      undefined,
      {
        previousPublications: [
          {
            externalId: '41',
            publicationState: 'active',
            occurredAt: null,
            publicationAge: null,
            checkedAt,
          },
        ],
      },
    );
    const retried = elapsed >= 3_600_000;
    assert.deepEqual(
      paths.filter((path) => path.startsWith('/items/')),
      retried ? ['/items/41'] : [],
    );
    const entry = snapshot.entries.find((entry) => entry.kind === 'publication')!;
    assert.equal(entry.body['publicationAge'], null);
    assert.equal(entry.body['publicationAgeCheckedAt'], retried ? snapshot.observedAt : checkedAt);
  }
});

test('publication enrichment keeps old cached ages and enriches every missing item', async () => {
  const paths: string[] = [];
  const observedAt = '2026-01-01T10:00:00Z';
  const publications = Array.from({ length: 8 }, (_, index) => ({ id: 41 + index, user_id: 123 }));
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return { items: publications, pagination: { total_pages: 1 } };
      if (path.startsWith('/items/')) return { publicationAgeLabel: 'vor 3 Stunden' };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        {
          externalId: '41',
          occurredAt: null,
          publicationAge: { value: 2, unit: 'day', observedAt },
          checkedAt: observedAt,
        },
      ],
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    publications.slice(1).map((item) => `/items/${item.id}`),
  );
  assert.deepEqual(
    snapshot.entries.find((entry) => entry.externalId === '41')?.body['publicationAge'],
    { value: 2, unit: 'day', observedAt },
  );
});

test('first wardrobe import reads every missing publication age across all pages', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/')) {
        const pageNumber = Number(new URL(path, 'https://www.vinted.de').searchParams.get('page'));
        return {
          items: Array.from({ length: pageNumber === 1 ? 20 : 5 }, (_, index) => ({
            id: 41 + (pageNumber - 1) * 20 + index,
            user_id: 123,
          })),
          pagination: { total_pages: 2 },
        };
      }
      if (path.startsWith('/items/')) return { publicationAgeLabel: '2 Tagen' };
      return undefined;
    }),
    async () => undefined,
  );
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'publication').length, 25);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    Array.from({ length: 25 }, (_, index) => `/items/${41 + index}`),
  );
  assert.ok(
    snapshot.entries
      .filter((entry) => entry.kind === 'publication')
      .every((entry) => (entry.body['publicationAge'] as { value: number }).value === 2),
  );
});

test('later wardrobe imports fetch ages only for newly added items and preserve cached observation times', async () => {
  const paths: string[] = [];
  let itemCount = 8;
  const page = importPage((path) => {
    paths.push(path);
    if (path.startsWith('/api/v2/wardrobe/'))
      return {
        items: Array.from({ length: itemCount }, (_, index) => ({ id: 41 + index, user_id: 123 })),
        pagination: { total_pages: 1 },
      };
    if (path.startsWith('/items/')) return { publicationAgeLabel: '2 Tagen' };
    return undefined;
  });
  const first = await readVintedAccountImport(page, async () => undefined);
  assert.equal(paths.filter((path) => path.startsWith('/items/')).length, 8);
  paths.length = 0;
  itemCount = 9;
  const next = await readVintedAccountImport(
    page,
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: first.entries
        .filter((entry) => entry.kind === 'publication')
        .map((entry) => ({
          externalId: entry.externalId,
          occurredAt: null,
          publicationAge: { value: 2, unit: 'day', observedAt: first.observedAt },
          checkedAt: first.observedAt,
        })),
    },
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/49'],
  );
  assert.deepEqual(
    next.entries.find((entry) => entry.externalId === '41')?.body['publicationAge'],
    first.entries.find((entry) => entry.externalId === '41')?.body['publicationAge'],
  );
});

test('full age enrichment stops immediately on provider blocking or rate limiting', async () => {
  for (const reason of ['forbidden', 'rate_limited']) {
    const paths: string[] = [];
    await readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: Array.from({ length: 8 }, (_, index) => ({ id: 41 + index, user_id: 123 })),
            pagination: { total_pages: 1 },
          };
        if (path.startsWith('/items/')) return { flipbaseRequestFailure: reason };
        return undefined;
      }),
      async () => undefined,
    );
    assert.deepEqual(
      paths.filter((path) => path.startsWith('/items/')),
      ['/items/41'],
    );
    assert.equal(paths.at(-1), '/items/41');
  }
});

test('full age enrichment respects revoked access before reading the next item', async () => {
  const paths: string[] = [];
  await assert.rejects(
    readVintedAccountImport(
      importPage((path) => {
        paths.push(path);
        if (path.startsWith('/api/v2/wardrobe/'))
          return {
            items: Array.from({ length: 8 }, (_, index) => ({ id: 41 + index, user_id: 123 })),
            pagination: { total_pages: 1 },
          };
        if (path.startsWith('/items/')) return { publicationAgeLabel: '2 Tagen' };
        return undefined;
      }),
      async () => {
        if (paths.filter((path) => path.startsWith('/items/')).length >= 2)
          throw new Error('access revoked');
      },
    ),
    VintedImportReadError,
  );
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    ['/items/41', '/items/42'],
  );
});

test('confirmed Flipbase publication time takes priority over provider dates without an age request', async () => {
  const paths: string[] = [];
  const publishedAt = '2026-10-01T10:00:00.000Z';
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path.startsWith('/api/v2/wardrobe/'))
        return {
          items: [{ id: 41, user_id: 123, is_visible: true, created_at: '2026-10-02T10:00:00Z' }],
          pagination: { total_pages: 1 },
        };
      return undefined;
    }),
    async () => undefined,
    undefined,
    [],
    undefined,
    {
      previousPublications: [
        { externalId: '41', occurredAt: publishedAt, publicationAge: null, checkedAt: null },
      ],
    },
  );
  assert.equal(
    snapshot.entries.find((entry) => entry.externalId === '41')?.body['occurredAt'],
    publishedAt,
  );
  assert.equal(snapshot.entries.find((entry) => entry.externalId === '41')?.sortAt, publishedAt);
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/items/')),
    [],
  );
});

test('cloud publication enrichment reads the measured HTML attribute and rejects foreign canonical pages', async () => {
  const { readVintedAccountImport } = await import('../src/vinted-account-import.ts');
  const { vintedPublicationAgeLabel, parseVintedPublicationAge } =
    await import('../src/vinted-publication-age.ts');
  const observation = '2026-10-15T10:00:00Z';
  for (const [label, unit, value] of [
    ['2 Tagen', 'day', 2],
    ['vor einer Stunde', 'hour', 1],
    ['1 h', 'hour', 1],
    ['11 Min.', 'minute', 11],
    ['vor 1 Min.', 'minute', 1],
    ['3 weeks ago', 'week', 3],
    ['1 Monat', 'month', 1],
  ]) {
    assert.deepEqual(vintedPublicationAgeLabel(label, observation), {
      value,
      unit,
      observedAt: observation,
    });
  }
  for (const label of ['unbekannt', '-2 Tage', '10001 Tage', '2 Tage<script>', '2026-10-01'])
    assert.equal(vintedPublicationAgeLabel(label, observation), null);
  const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new () => { window: { DOMParser: typeof DOMParser; close(): void } };
  };
  const dom = new JSDOM();
  const originalParser = globalThis.DOMParser;
  const originalFetch = globalThis.fetch;
  try {
    globalThis.DOMParser = dom.window.DOMParser;
    for (const scenario of ['valid', 'minute', 'hour', 'foreign', 'rate_limited']) {
      const paths: string[] = [];
      globalThis.fetch = async (input, init = {}) => {
        const path = String(input);
        paths.push(path);
        assert.equal(init.method, 'GET');
        let response;
        if (path === '/items/41') {
          response =
            scenario === 'rate_limited'
              ? new Response('', { status: 429, headers: { 'Retry-After': '60' } })
              : new Response(
                  `<link rel="canonical" href="https://www.vinted.de/items/${scenario === 'foreign' ? '42' : '41'}-artikel"><script type="application/json">{"user":{"id":123,"created_at":"2020-01-01T00:00:00Z"}}</script><div data-testid="item-attributes-upload_date"><div>Hochgeladen</div><div itemprop="upload_date"><span>${scenario === 'hour' ? '1 h' : scenario === 'minute' ? '11 Min.' : '2 Tagen'}</span></div></div>`,
                  { headers: { 'Content-Type': 'text/html' } },
                );
        } else if (path === '/api/v2/item_upload/items/41') {
          response = Response.json({
            item: { id: 41, user_id: 123, description: 'Anbieterbeschreibung\r\nZweite Zeile' },
          });
        } else {
          const body =
            path === '/api/v2/users/current'
              ? { user: { id: 123, login: 'testkonto' } }
              : path.startsWith('/api/v2/wardrobe/')
                ? {
                    items: [{ id: 41, user_id: 123, title: 'Artikel', is_visible: true }],
                    pagination: { total_pages: 1 },
                  }
                : {
                    items: [],
                    conversations: [],
                    user_feedbacks: [],
                    pagination: { total_pages: 1 },
                  };
          response = Response.json(body);
        }
        Object.defineProperty(response, 'url', { value: 'https://www.vinted.de' + path });
        return response;
      };
      const snapshot = await readVintedAccountImport(
        {
          url: () => 'https://www.vinted.de/',
          evaluate: async (callback: (path: string) => unknown, path: string) => callback(path),
        } as unknown as Page,
        async () => undefined,
      );
      const publication = snapshot.entries.find((entry) => entry.kind === 'publication')!;
      assert.equal(
        publication.body.text,
        scenario === 'rate_limited' ? null : 'Anbieterbeschreibung\nZweite Zeile',
      );
      assert.equal(
        publication.body.textState,
        scenario === 'rate_limited' ? 'not_loaded' : 'loaded',
      );
      assert.equal(publication.body.occurredAt, null);
      assert.equal(publication.body.createdAt, null);
      assert.equal(
        parseVintedPublicationAge(publication.body.publicationAge)?.unit ?? null,
        scenario === 'valid'
          ? 'day'
          : scenario === 'hour'
            ? 'hour'
            : scenario === 'minute'
              ? 'minute'
              : null,
      );
      assert.equal(
        parseVintedPublicationAge(publication.body.publicationAge)?.value ?? null,
        scenario === 'valid' ? 2 : scenario === 'hour' ? 1 : scenario === 'minute' ? 11 : null,
      );
      assert.equal(
        publication.sortAt,
        scenario === 'valid' || scenario === 'hour' || scenario === 'minute'
          ? new Date(
              Date.parse(snapshot.observedAt) -
                (scenario === 'valid' ? 2 * 24 * 60 : scenario === 'hour' ? 60 : 11) * 60 * 1000,
            ).toISOString()
          : '1970-01-01T00:00:00.000Z',
      );
      if (scenario === 'rate_limited') assert.equal(paths.at(-1), '/items/41');
    }
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.DOMParser = originalParser;
    dom.window.close();
  }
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
      if (path === '/api/v2/conversations/51')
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

test('parseVintedAccountBan und isVintedAccountBanState erkennen Sperren und Entwarnungen sicher', () => {
  assert.deepEqual(
    parseVintedAccountBan({ user: { id: 123, is_account_banned: true, account_ban_date: null } }),
    {
      banned: true,
      banDate: null,
      signal: {
        source: 'profile',
        is_account_banned: true,
        account_ban_date: null,
        account_status: null,
        soft_restricted_by_terms: null,
      },
    },
  );
  assert.deepEqual(
    parseVintedAccountBan({
      user: { id: 123, is_account_banned: true, account_ban_date: '2026-12-20T12:00:00Z' },
    }),
    {
      banned: true,
      banDate: '2026-12-20T12:00:00.000Z',
      signal: {
        source: 'profile',
        is_account_banned: true,
        account_ban_date: '2026-12-20T12:00:00Z',
        account_status: null,
        soft_restricted_by_terms: null,
      },
    },
  );
  assert.deepEqual(
    parseVintedAccountBan({
      user: { id: 123, is_account_banned: false, account_ban_date: '2026-12-20T12:00:00Z' },
    }),
    { banned: false, banDate: null },
  );
  assert.equal(parseVintedAccountBan({ user: { id: 123 } }), null);
  assert.equal(isVintedAccountBanState({ banned: true, banDate: null }), true);
  assert.equal(
    isVintedAccountBanState({ banned: true, banDate: '2026-12-20T12:00:00.000Z' }),
    true,
  );
  assert.equal(
    isVintedAccountBanState({ banned: false, banDate: '2026-12-20T12:00:00.000Z' }),
    false,
  );
  assert.equal(isVintedAccountBanState({ banned: true, banDate: null, extra: 1 }), false);
});

test('parseVintedAccountBan liest befristete Einschränkungen mit Ablaufdatum', () => {
  const profile = (actionRestriction: unknown) => ({
    user: {
      id: 123,
      is_account_banned: false,
      account_ban_date: null,
      account_status: 0,
      soft_restricted_by_terms: false,
      action_restriction: actionRestriction,
    },
  });
  // Gemessen am 17.12.2026 bei einer 5-Tage-Sperre.
  const temporary = parseVintedAccountBan(profile({ action: 6, expiration_date: '2026-12-22' }));
  assert.deepEqual(temporary, {
    banned: true,
    banDate: '2026-12-22T00:00:00.000Z',
    signal: {
      source: 'profile',
      is_account_banned: false,
      account_ban_date: null,
      account_status: 0,
      soft_restricted_by_terms: false,
      'action_restriction.action': 6,
      'action_restriction.expiration_date': '2026-12-22',
    },
  });
  assert.equal(isVintedAccountBanState(temporary), true);
  // Ohne lesbares Ende keine Sperre (würde sonst wie eine dauerhafte die Automatik anhalten),
  // aber ein Eintrag für die Codeliste.
  const withoutEnd = parseVintedAccountBan(profile({ action: 9 }));
  assert.equal(withoutEnd?.banned, false);
  assert.equal(withoutEnd?.banDate, null);
  assert.equal(withoutEnd?.signal?.['action_restriction.action'], 9);
  // Unauffällige Konten liefern kein Rohsignal.
  assert.deepEqual(parseVintedAccountBan(profile(null)), { banned: false, banDate: null });
  assert.equal(
    isVintedAccountBanState({ banned: true, banDate: null, signal: { source: 'other' } }),
    false,
  );
  assert.equal(
    isVintedAccountBanState({
      banned: true,
      banDate: null,
      signal: { source: 'profile', nested: { value: 1 } },
    }),
    false,
  );
  assert.equal(
    isVintedAccountBanState({
      banned: true,
      banDate: null,
      signal: { source: 'profile', note: 'x'.repeat(201) },
    }),
    false,
  );
});

test('gesperrtes Vinted-Konto überspringt Kleiderschrank und Bewertungen, liest aber Postfach und Geldbeutel weiter', async () => {
  const paths: string[] = [];
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      paths.push(path);
      if (path === '/api/v2/users/current') {
        return {
          user: {
            id: 123,
            login: 'wiehenvintage',
            is_account_banned: true,
            account_ban_date: null,
            item_count: 0,
          },
        };
      }
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        return {
          conversations: [{ id: 51, updated_at: '2026-12-06T12:00:00Z', unread: true }],
          pagination: { total_pages: 1 },
        };
      }
      if (path === '/api/v2/wallet/invoices/current') {
        return {
          balance: { amount: '12.50', currency_code: 'EUR' },
          pending_balance: { amount: '40.00', currency_code: 'EUR' },
          has_bank_account: true,
        };
      }
      if (path.includes('/wardrobe/') || path.includes('/feedbacks')) {
        return { flipbaseRequestFailure: 'forbidden' };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.accountBan, {
    banned: true,
    banDate: null,
    signal: {
      source: 'profile',
      is_account_banned: true,
      account_ban_date: null,
      account_status: null,
      soft_restricted_by_terms: null,
    },
  });
  assert.ok(!paths.some((path) => path.includes('/wardrobe/')));
  assert.ok(!paths.some((path) => path.includes('/feedbacks')));
  assert.ok(paths.some((path) => path.startsWith('https://api.vinted.de/messaging/main/inbox')));
  assert.ok(paths.includes('/api/v2/wallet/invoices/current'));
  assert.deepEqual(snapshot.areas.publications, { status: 'partial' });
  assert.deepEqual(snapshot.areas.feedback, { status: 'partial' });
  assert.deepEqual(snapshot.areas.conversations, { status: 'complete' });
  assert.equal(snapshot.wallet?.availableCents, 1250);
  assert.equal(snapshot.wallet?.pendingCents, 4000);
});

test('entsperrtes Vinted-Konto meldet banned: false für die automatische Freigabe', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path === '/api/v2/users/current') {
        return {
          user: { id: 123, login: 'wiehenvintage', is_account_banned: false },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.accountBan, { banned: false, banDate: null });
});

test('gesperrtes Konto mit ungelesener Vinted-Sperrnachricht (portal_message ohne read_by_current_user: false) speichert Sperre und Nachricht bereits beim ersten Abruf', async () => {
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path === '/api/v2/users/current') {
        return {
          user: {
            id: 123,
            login: 'maikevintage',
            is_account_banned: true,
            account_ban_date: null,
          },
        };
      }
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        return {
          conversations: [
            {
              id: 501966373417,
              updated_at: '2026-12-07T03:31:17Z',
              unread: true,
              opposite_user: { id: 11872585, login: 'Vinted' },
              description: 'Wir haben deinen Account dauerhaft von Vinted gesperrt.',
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path === '/api/v2/conversations/501966373417') {
        return {
          conversation: {
            id: 501966373417,
            opposite_user: { id: 11872585, login: 'Vinted' },
            read_by_current_user: true,
            messages: [
              {
                entity_type: 'portal_message',
                created_at_ts: '2026-12-07T03:31:17Z',
                entity: {
                  id: 77361716389,
                  body: 'Wir haben deinen Account dauerhaft von Vinted gesperrt.',
                },
              },
            ],
          },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.accountBan, {
    banned: true,
    banDate: null,
    signal: {
      source: 'profile',
      is_account_banned: true,
      account_ban_date: null,
      account_status: null,
      soft_restricted_by_terms: null,
    },
  });
  assert.equal(snapshot.areas.messages.failure, undefined);
  assert.ok(
    snapshot.entries.some(
      (entry) => entry.kind === 'message' && entry.parentExternalId === '501966373417',
    ),
  );
});

test('gesperrtes Konto verwirft die Kontosperre auch dann nicht, wenn die Unread-Gegenprüfung umschlägt, und fasst weitere ungelesene Chats nicht an', async () => {
  const detailPaths: string[] = [];
  let inboxReads = 0;
  const snapshot = await readVintedAccountImport(
    importPage((path) => {
      if (path === '/api/v2/users/current') {
        return {
          user: {
            id: 123,
            login: 'maikevintage',
            is_account_banned: true,
            account_ban_date: null,
          },
        };
      }
      if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
        inboxReads++;
        return {
          conversations: [
            {
              id: 501,
              updated_at: '2026-12-07T03:31:17Z',
              unread: inboxReads === 1,
              opposite_user: { id: 11872585, login: 'Vinted' },
            },
            {
              id: 502,
              updated_at: '2026-12-07T03:30:00Z',
              unread: true,
              opposite_user: { id: 99, login: 'buyer' },
            },
          ],
          pagination: { total_pages: 1 },
        };
      }
      if (path.startsWith('/api/v2/conversations/')) {
        detailPaths.push(path);
        const id = Number(path.split('/').at(-1));
        return {
          conversation: {
            id,
            opposite_user: { id: id === 501 ? 11872585 : 99 },
            read_by_current_user: false,
            messages: [],
          },
        };
      }
      return undefined;
    }),
    async () => undefined,
  );
  assert.deepEqual(snapshot.accountBan, {
    banned: true,
    banDate: null,
    signal: {
      source: 'profile',
      is_account_banned: true,
      account_ban_date: null,
      account_status: null,
      soft_restricted_by_terms: null,
    },
  });
  assert.equal(snapshot.areas.messages.failure, 'invalid_response');
  assert.deepEqual(detailPaths, ['/api/v2/conversations/501']);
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
      if (path === '/api/v2/conversations/710') {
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
