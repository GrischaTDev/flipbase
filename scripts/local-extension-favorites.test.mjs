import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
const require = createRequire(import.meta.url);
// Die Erweiterung lädt den gemeinsamen Postfachleser vor den Favoriten.
require('../tools/flipbase-extension/vinted-local-inbox-events.js');
const favorites = require('../tools/flipbase-extension/vinted-local-favorites.js');
const core = require('../tools/flipbase-extension/vinted-local-core.js');
const messages = require('../tools/flipbase-extension/vinted-local-messages.js');
const notification = {
  id: '38100000-0000-4000-8000-000000000041',
  entry_type: 20,
  subject_id: 42,
  link: '/items/42/want_it/new?offering_id=73',
  updated_at: '2026-10-05T17:07:58Z',
};
test('read favorites preserves unread notifications and normalizes the proven provider format', async () => {
  const calls = [];
  const entries = await favorites.read(
    async (path) => {
      calls.push(path);
      return path.endsWith('/current') ? { user: { id: 9 } } : { notifications: [notification] };
    },
    '9',
    Date.parse('2026-10-05T18:00:00Z'),
  );
  assert.deepEqual(entries, [
    {
      externalId: notification.id,
      actorId: '73',
      itemId: '42',
      eventAt: '2026-10-05T17:07:58.000Z',
    },
  ]);
  assert.ok(calls[1].endsWith('mark_as_read=false'));
});
test('read rejects changed identity, malformed dates and failed notification responses', async () => {
  await assert.rejects(
    favorites.read(async () => ({ user: { id: 8 } }), '9'),
    /gewechselt/,
  );
  for (const response of [{}, { notifications: [{ ...notification, updated_at: 'not a date' }] }])
    await assert.rejects(
      favorites.read(
        async (path) => (path.endsWith('/current') ? { user: { id: 9 } } : response),
        '9',
      ),
    );
});
test('read ignores unrelated notifications and deduplicates overlapping pages', async () => {
  const rows = Array.from({ length: 100 }, () => notification);
  const entries = await favorites.read(
    async (path) =>
      path.endsWith('/current')
        ? { user: { id: 9 } }
        : { notifications: rows, pagination: { total_pages: 2 } },
    '9',
    Date.parse('2026-10-06'),
  );
  assert.equal(entries.length, 1);
});
test('read rejects overlapping pages that disagree about the person on the same notification', async () => {
  await assert.rejects(
    favorites.read(
      async (path) => {
        if (path.endsWith('/current')) return { user: { id: 9 } };
        if (path.includes('page=1&'))
          return { notifications: Array.from({ length: 100 }, () => notification) };
        return {
          notifications: [{ ...notification, link: '/items/42/want_it/new?offering_id=74' }],
        };
      },
      '9',
      Date.parse('2026-10-06'),
    ),
    /widersprüchliche Favoritenereignisse/,
  );
});
const localMessaging = 'https://api.vinted.de/messaging/main';
const localThreadUuid = '00000000-0000-4000-8000-000000000015';
const localThreadUrl = `${localMessaging}/conversations/${localThreadUuid}`;
const localInquiryUrl = `${localMessaging}/inquiries`;
const localConfirmedMessage = {
  entity_type: 'message',
  entity: { id: 123, user_id: 9, body: 'Danke für Dein Interesse!' },
};
function setup({
  existing = false,
  history = false,
  fail = false,
  allowReply = true,
  omitIsDeleted = false,
  delayedConfirmReads = 0,
  replyReadToken = undefined,
} = {}) {
  const writes = [];
  const reads = [];
  const messages = { send: async () => ({ outcome: 'sent', externalMessageId: '123' }) };
  let replied = false;
  let confirmReadCount = 0;
  const adapter = {
    csrf: 'synthetic',
    read: async (path, options = undefined) => {
      reads.push({ path, options });
      if (path.endsWith('/current')) return { user: { id: 9 } };
      if (path.includes('wardrobe/'))
        return { items: [{ id: 42, is_closed: false }], pagination: { total_pages: 1 } };
      if (path.startsWith('inbox:'))
        return {
          conversations: existing ? [{ opposite_user: { id: 73 } }] : [],
          pagination: { total_pages: 1 },
        };
      if (path === localThreadUrl) {
        if (replied) confirmReadCount++;
        const delayed = replied && confirmReadCount <= delayedConfirmReads;
        const rawMessages = history
          ? [{ entity_type: 'message', entity: { id: 1, user_id: 73, body: 'Hi' } }]
          : replied && !delayed
            ? [localConfirmedMessage]
            : [];
        return {
          id: localThreadUuid,
          core_id_deprecated: 15,
          is_unread_by_current_user: false,
          conversation_type: 'inquiry',
          allow_reply: allowReply,
          opposite_users: [{ data: { id: 73 } }],
          data: {
            items: [{ inventory_item_id: 42, ...(omitIsDeleted ? {} : { is_deleted: false }) }],
            transaction_id: 22,
            current_user_side: 'seller',
          },
          messages: rawMessages.map((data) => ({
            id: '12345678-0000-4000-8000-000000000123',
            sender_id: 9,
            conversation_id: localThreadUuid,
            data,
          })),
        };
      }
      if (path === `${localMessaging}/inbox`)
        return {
          conversations: [
            {
              id: localThreadUuid,
              is_unread_by_current_user: false,
              opposite_users: [{ data: { id: 73 } }],
            },
          ],
          pagination: { has_next: false },
        };
      throw new Error('Unexpected read path: ' + path);
    },
    write: async (path, request) => {
      writes.push({ path, request });
      if (fail) throw new Error('lost response');
      if (path === localInquiryUrl)
        return {
          conversation_id: localThreadUuid,
          transaction_id: 22,
          read_after_write_token: 'fixture',
        };
      if (path === `${localThreadUrl}/replies`) {
        replied = true;
        return {
          id: '12345678-0000-4000-8000-000000000123',
          sender_id: 9,
          conversation_id: localThreadUuid,
          ...(replyReadToken ? { read_after_write_token: replyReadToken } : {}),
          data: { content: 'Danke für Dein Interesse!' },
        };
      }
      throw new Error('Unexpected write path: ' + path);
    },
  };
  return { adapter, messages, writes, reads };
}
const command = { actorId: '73', itemId: '42', text: 'Danke für Dein Interesse!' };
function offerFixture() {
  const fixture = setup();
  const originalRead = fixture.adapter.read;
  fixture.adapter.read = async (path) => {
    const result = await originalRead(path);
    if (path.includes('/wardrobe/'))
      result.items[0].price = { amount: '40.00', currency_code: 'EUR' };
    if (path === localThreadUrl)
      result.messages = [{ data: { id: 123, entity: { user_id: 9, body: command.text } } }];
    return result;
  };
  fixture.adapter.write = async (path, request) => {
    fixture.writes.push({ path, request });
    return { offer: { id: 99, price: '35.00', currency: 'EUR' } };
  };
  fixture.command = {
    ...command,
    conversationId: '15',
    transactionId: '22',
    externalMessageId: '123',
    offer: { type: 'amount', value: 5 },
  };
  return fixture;
}

for (const senderId of [73, 9]) {
  test(`favorite offer stops after another message from ${senderId}`, async () => {
    for (const newestFirst of [false, true]) {
      const fixture = offerFixture();
      const originalRead = fixture.adapter.read;
      fixture.adapter.read = async (path) => {
        const result = await originalRead(path);
        if (path === localThreadUrl) {
          const message = {
            data: { id: 124, entity: { user_id: senderId, body: 'Manual contact' } },
          };
          if (newestFirst) result.messages.unshift(message);
          else result.messages.push(message);
        }
        return result;
      };
      assert.deepEqual(
        await favorites.sendOffer(fixture.adapter, '9', {
          ...fixture.command,
          originalPriceCents: 4000,
          offerPriceCents: 3500,
        }),
        { outcome: 'skipped', errorCode: 'existing_conversation' },
      );
      assert.equal(fixture.writes.length, 0);
    }
  });
}

test('favorite offer requires the confirmed own message in a readable history', async () => {
  for (const history of [
    undefined,
    null,
    [],
    [{ id: 999, entity: { user_id: 9, body: command.text } }],
    [{ id: 123, entity: { user_id: 73, body: command.text } }],
    [{ id: 123, entity: { user_id: 9, body: 'Different message' } }],
  ]) {
    const fixture = offerFixture();
    const originalRead = fixture.adapter.read;
    fixture.adapter.read = async (path) => {
      const result = await originalRead(path);
      if (path === localThreadUrl) result.messages = history?.map((data) => ({ data })) ?? history;
      return result;
    };
    assert.deepEqual(
      await favorites.sendOffer(fixture.adapter, '9', {
        ...fixture.command,
        originalPriceCents: 4000,
        offerPriceCents: 3500,
      }),
      { outcome: 'skipped', errorCode: 'conversation_unconfirmed' },
    );
    assert.equal(fixture.writes.length, 0);
  }
});

test('favorite offer rechecks activity after its final identity check', async () => {
  const fixture = offerFixture();
  const originalRead = fixture.adapter.read;
  let identityReads = 0;
  fixture.adapter.read = async (path) => {
    if (path.endsWith('/current')) identityReads++;
    const result = await originalRead(path);
    if (path === localThreadUrl && identityReads >= 2)
      result.messages.push({
        data: { id: 124, entity: { user_id: 73, body: 'Reply before posting' } },
      });
    return result;
  };
  assert.deepEqual(
    await favorites.sendOffer(fixture.adapter, '9', {
      ...fixture.command,
      originalPriceCents: 4000,
      offerPriceCents: 3500,
    }),
    { outcome: 'skipped', errorCode: 'existing_conversation' },
  );
  assert.equal(fixture.writes.length, 0);
});

test('favorite offer rechecks activity between preparation and sending', async () => {
  const fixture = offerFixture();
  const prepared = await favorites.prepareOffer(fixture.adapter, '9', fixture.command);
  const originalRead = fixture.adapter.read;
  fixture.adapter.read = async (path) => {
    const result = await originalRead(path);
    if (path === localThreadUrl)
      result.messages.push({ data: { id: 124, entity: { user_id: 9, body: 'Manual reply' } } });
    return result;
  };
  assert.deepEqual(
    await favorites.sendOffer(fixture.adapter, '9', { ...fixture.command, ...prepared }),
    { outcome: 'skipped', errorCode: 'existing_conversation' },
  );
  assert.equal(fixture.writes.length, 0);
});
test('real offer uses the proven transaction endpoint after checking live EUR price', async () => {
  const fixture = offerFixture();
  const prepared = await favorites.prepareOffer(fixture.adapter, '9', fixture.command);
  assert.deepEqual(prepared, { originalPriceCents: 4000, offerPriceCents: 3500 });
  const sent = await favorites.sendOffer(fixture.adapter, '9', { ...fixture.command, ...prepared });
  assert.deepEqual(sent, { outcome: 'sent', externalOfferId: '99' });
  assert.equal(fixture.writes[0].path, '/api/v2/transactions/22/offers');
  assert.deepEqual(JSON.parse(fixture.writes[0].request.body), {
    offer: { currency: 'EUR', price: '35.00' },
  });
});
test('changed live price and missing transaction stop before an offer write', async () => {
  for (const mutation of [
    (result) => {
      if (result.items) result.items[0].price.amount = '42.00';
    },
    (result) => {
      if (result.core_id_deprecated) result.data.transaction_id = null;
    },
    (result) => {
      if (result.items) result.items[0].price.currency_code = 'USD';
    },
  ]) {
    const fixture = offerFixture();
    const originalRead = fixture.adapter.read;
    fixture.adapter.read = async (path) => {
      const result = await originalRead(path);
      mutation(result);
      return result;
    };
    const sent = await favorites.sendOffer(fixture.adapter, '9', {
      ...fixture.command,
      originalPriceCents: 4000,
      offerPriceCents: 3500,
    });
    assert.equal(sent.outcome, 'skipped');
    assert.equal(fixture.writes.length, 0);
  }
});
test('unconfirmed offer receipt is unknown and never repeated', async () => {
  const fixture = offerFixture();
  fixture.adapter.write = async () => {
    fixture.writes.push({});
    throw new Error('lost response');
  };
  const sent = await favorites.sendOffer(fixture.adapter, '9', {
    ...fixture.command,
    originalPriceCents: 4000,
    offerPriceCents: 3500,
  });
  assert.equal(sent.outcome, 'outcome_unknown');
  assert.equal(fixture.writes.length, 1);
});
test('explicit Vinted validation response is a confirmed failure', async () => {
  const fixture = offerFixture();
  fixture.adapter.write = async () => ({
    code: 99,
    message_code: 'validation_error',
    errors: ['synthetic'],
  });
  const sent = await favorites.sendOffer(fixture.adapter, '9', {
    ...fixture.command,
    originalPriceCents: 4000,
    offerPriceCents: 3500,
  });
  assert.deepEqual(sent, { outcome: 'failed', errorCode: 'provider_rejected' });
});
test('confirmed provider rejection is failed while timeout and server errors remain unknown', async () => {
  for (const httpStatus of [400, 401, 403, 408, 422, 429, 500]) {
    const fixture = offerFixture();
    fixture.adapter.write = async () => {
      throw Object.assign(new Error('provider reply'), { httpStatus, code: 'provider_rejected' });
    };
    const sent = await favorites.sendOffer(fixture.adapter, '9', {
      ...fixture.command,
      originalPriceCents: 4000,
      offerPriceCents: 3500,
    });
    assert.equal(
      sent.outcome,
      httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408 ? 'failed' : 'outcome_unknown',
    );
  }
});
test('offer calculation preserves cents and refuses discounts over half the price', () => {
  assert.equal(favorites.offerPriceCents(4000, { type: 'percentage', value: 10 }), 3600);
  assert.equal(favorites.offerPriceCents(999, { type: 'percentage', value: 10 }), 899);
  assert.equal(favorites.offerPriceCents(600, { type: 'amount', value: 5 }), null);
  assert.equal(favorites.offerPriceCents(1, { type: 'percentage', value: 10 }), null);
});
test('favorite sends through Vinted messaging inquiries and confirms the numeric receipt', async () => {
  const fixture = setup({ omitIsDeleted: true });
  assert.deepEqual(await favorites.send(fixture.adapter, '9', command, fixture.messages), {
    outcome: 'sent',
    externalMessageId: '123',
  });
  assert.deepEqual(
    fixture.writes.map((write) => ({ path: write.path, body: JSON.parse(write.request.body) })),
    [
      { path: localInquiryUrl, body: { item_ids: ['42'], receiver_id: '73' } },
      {
        path: `${localThreadUrl}/replies`,
        body: {
          content: command.text,
          is_personal_data_sharing_check_skipped: false,
          photo_temp_uuids: [],
        },
      },
    ],
  );
  assert.deepEqual(fixture.reads.find((entry) => entry.path === localThreadUrl)?.options, {
    readAfterWriteToken: 'fixture',
  });
});
test('favorite retries reading delayed messaging replicas with Read-After-Write-Token without repeating POST', async () => {
  const waits = [];
  const fixture = setup({ delayedConfirmReads: 1, replyReadToken: 'reply-token' });
  const outcome = await favorites.send(
    fixture.adapter,
    '9',
    { ...command, offer: { type: 'amount', value: 5 } },
    fixture.messages,
    async (ms) => {
      waits.push(ms);
    },
  );
  assert.deepEqual(outcome, {
    outcome: 'sent',
    externalMessageId: '123',
    conversationId: '15',
    transactionId: '22',
  });
  assert.deepEqual(waits, [500]);
  assert.equal(fixture.writes.length, 2);
  const threadReads = fixture.reads.filter((entry) => entry.path === localThreadUrl);
  assert.equal(threadReads.length, 3);
  assert.deepEqual(threadReads[1].options, { readAfterWriteToken: 'reply-token' });
});
test('favorite refuses replies when allow_reply is false without posting a reply', async () => {
  const fixture = setup({ allowReply: false });
  assert.deepEqual(await favorites.send(fixture.adapter, '9', command, fixture.messages), {
    outcome: 'failed',
    errorCode: 'reply_not_allowed',
  });
  assert.equal(fixture.writes.length, 1);
});
test('existing conversation never receives a new automatic favorite message', async () => {
  for (const options of [{ existing: true }, { history: true }]) {
    const fixture = setup(options);
    assert.equal(
      (await favorites.send(fixture.adapter, '9', command, fixture.messages)).outcome,
      'skipped',
    );
  }
});

test('favorite message finds existing contact on later inbox pages', async () => {
  const fixture = setup();
  const originalRead = fixture.adapter.read;
  const pagesRead = [];
  fixture.adapter.read = async (path) => {
    if (!path.startsWith('inbox:')) return originalRead(path);
    pagesRead.push(path);
    return {
      conversations:
        path === 'inbox:2'
          ? [{ id: 28, opposite_user: { id: 73 } }]
          : Array.from({ length: 20 }, (_, index) => ({
              id: index + 100,
              opposite_user: { id: index + 200 },
            })),
      pagination: { total_pages: 2 },
    };
  };
  fixture.messages.send = async () => {
    assert.fail('Existing contact must not receive a favorite message');
  };
  assert.deepEqual(await favorites.send(fixture.adapter, '9', command, fixture.messages), {
    outcome: 'skipped',
    errorCode: 'existing_conversation',
  });
  assert.equal(pagesRead.length, 2);
  assert.equal(fixture.writes.length, 0);
});

test('favorite message refuses incomplete or invalid inbox pagination', async () => {
  for (const response of [
    { conversations: [], pagination: { total_pages: 26 } },
    { conversations: [] },
    { conversations: [], pagination: { total_pages: 0 } },
  ]) {
    const fixture = setup();
    const originalRead = fixture.adapter.read;
    fixture.adapter.read = (path) =>
      path.startsWith('inbox:') ? Promise.resolve(response) : originalRead(path);
    fixture.messages.send = async () => {
      assert.fail('Unconfirmed inbox must not authorize a favorite message');
    };
    const result = await favorites.send(fixture.adapter, '9', command, fixture.messages);
    assert.equal(result.outcome, 'failed');
    assert.equal(
      result.errorCode,
      response.pagination?.total_pages === 26 ? 'source_partial' : 'invalid_response',
    );
    assert.equal(fixture.writes.length, 0);
  }
});
for (const [name, answer, unread, expected] of [
  ['beantwortet', { entity_type: 'message', entity: { user_id: 9 } }, false, 'sent'],
  [
    'fremder Absender',
    { entity_type: 'message', entity: { user_id: 73 } },
    false,
    'source_partial',
  ],
  ['ohne Absender', { entity_type: 'message' }, false, 'source_partial'],
  ['ungelesen', { entity_type: 'status_message' }, true, 'unread_support_chat'],
]) {
  test(`Favoritenprüfung mit Supportchat: ${name}`, async () => {
    const id = '00000000-0000-4000-8000-000000000701';
    const fixture = setup();
    const originalRead = fixture.adapter.read;
    const pagesRead = [];
    fixture.adapter.read = async (path, options) => {
      pagesRead.push(path);
      if (path.startsWith('inbox:'))
        return { conversations: [{ id, unread }], pagination: { total_pages: 1 } };
      if (path === `${localMessaging}/conversations/${id}`)
        return {
          id,
          core_id_deprecated: 701,
          data: {},
          opposite_users: [],
          is_unread_by_current_user: false,
          messages: [
            { entity_type: 'portal_message' },
            answer,
            { entity_type: 'status_message' },
          ].map((data) => ({ conversation_id: id, data })),
        };
      return originalRead(path, options);
    };
    const result = await favorites.send(fixture.adapter, '9', command, fixture.messages);
    assert.equal(result.errorCode ?? result.outcome, expected);
    if (expected !== 'sent') assert.equal(fixture.writes.length, 0);
    if (unread) assert.ok(!pagesRead.some((path) => path.endsWith(id)));
  });
}
test('lost conversation creation response is unknown and never retried', async () => {
  const fixture = setup({ fail: true });
  assert.equal(
    (await favorites.send(fixture.adapter, '9', command, fixture.messages)).outcome,
    'outcome_unknown',
  );
  assert.equal(fixture.writes.length, 1);
});

test('inactive or unknown items do not create a conversation', async () => {
  for (const item of [
    null,
    { id: 42, is_closed: true },
    { id: 42, is_closed: false, is_reserved: true },
  ]) {
    const fixture = setup();
    const read = fixture.adapter.read;
    fixture.adapter.read = (path) =>
      path.includes('wardrobe/')
        ? Promise.resolve({ items: item ? [item] : [], pagination: { total_pages: 1 } })
        : read(path);
    assert.equal(
      (await favorites.send(fixture.adapter, '9', command, fixture.messages)).outcome,
      'skipped',
    );
    assert.equal(fixture.writes.length, 0);
  }
});

test('identity changes or a challenge stop before creating a conversation', async () => {
  const fixture = setup();
  const read = fixture.adapter.read;
  let identities = 0;
  fixture.adapter.read = (path) =>
    path.endsWith('/current')
      ? Promise.resolve({ user: { id: ++identities === 1 ? 9 : 8 } })
      : read(path);
  const outcome = await favorites.send(fixture.adapter, '9', command, fixture.messages);
  assert.equal(outcome.errorCode, 'identity_changed');
  assert.equal(fixture.writes.length, 0);
});

test('missing browser authorization fails before the first favorite write', async () => {
  const fixture = setup();
  fixture.adapter.csrf = null;
  const result = await favorites.send(fixture.adapter, '9', command, fixture.messages);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.errorCode, 'login_required');
  assert.equal(fixture.writes.length, 0);
});

async function checkInstalledFavoriteReply(inboxPages, { forbiddenCreate = false } = {}) {
  const dom = new JSDOM(
    '<!doctype html><head><meta name="csrf-token" content="synthetic-csrf"></head><body><main>Garderobe</main></body>',
    { url: 'https://www.vinted.de/' },
  );
  dom.window.Range.prototype.getClientRects = () => [];
  let listener;
  const chrome = {
    runtime: {
      id: 'extension',
      getURL: (path) => `chrome-extension://extension/${path}`,
      onMessage: {
        addListener: (callback) => {
          listener = callback;
        },
      },
    },
  };
  const writes = [];
  const inboxReads = [];
  const readTokens = [];
  let sent = false;
  const fetch = async (path, options) => {
    assert.equal(options.credentials, 'include');
    let payload;
    let status = 200;
    const responseHeaders = { 'Content-Type': 'application/json' };
    if (options.method === 'POST') {
      assert.equal(options.headers['X-Csrf-Token'], 'synthetic-csrf');
      writes.push({ path, body: JSON.parse(options.body) });
      if (forbiddenCreate && path === localInquiryUrl) {
        status = 403;
        payload = { code: 'FORBIDDEN', message: 'Access denied.' };
      } else if (path === localInquiryUrl) {
        payload = {
          conversation_id: localThreadUuid,
          transaction_id: 22,
          read_after_write_token: 'fixture',
        };
      } else if (path === `${localThreadUrl}/replies`) {
        sent = true;
        responseHeaders['read-after-write-token'] = 'header-reply-token';
        payload = {
          id: '12345678-0000-4000-8000-000000000123',
          sender_id: 9,
          conversation_id: localThreadUuid,
          data: { content: command.text },
        };
      } else if (path.endsWith('/offers')) {
        payload = { offer: { id: 99, price: '35.00', currency: 'EUR' } };
      } else throw new Error('Unexpected POST path: ' + path);
    } else if (path.endsWith('/current')) payload = { user: { id: 9 } };
    else if (path.includes('/notifications/')) {
      assert.ok(path.endsWith('mark_as_read=false'));
      payload = {
        notifications: [{ ...notification, updated_at: new Date(Date.now() - 1000).toISOString() }],
      };
    } else if (path.includes('/wardrobe/'))
      payload = {
        items: [{ id: 42, is_closed: false, price: { amount: '40.00', currency_code: 'EUR' } }],
        pagination: { total_pages: 1 },
      };
    else if (sent && path === `${localMessaging}/inbox`)
      payload = {
        conversations: [
          {
            id: localThreadUuid,
            is_unread_by_current_user: false,
            opposite_users: [{ data: { id: 73 } }],
          },
        ],
        pagination: { has_next: false },
      };
    else if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
      inboxReads.push(path);
      const page = inboxReads.length;
      assert.equal(new URL(path).searchParams.get('next_cursor'), page === 1 ? null : String(page));
      payload = {
        conversations: [
          {
            id: '00000000-0000-4000-8000-' + String(page).padStart(12, '0'),
            is_unread_by_current_user: false,
            opposite_users: [{ data: { id: '86' } }],
          },
        ],
        pagination: { has_next: page < inboxPages, next_cursor: String(page + 1) },
      };
    } else if (path === localThreadUrl) {
      readTokens.push(options.headers['Read-After-Write-Token'] ?? null);
      payload = {
        id: localThreadUuid,
        core_id_deprecated: 15,
        is_unread_by_current_user: false,
        conversation_type: 'inquiry',
        allow_reply: true,
        opposite_users: [{ data: { id: 73 } }],
        data: {
          items: [{ inventory_item_id: 42, is_deleted: false }],
          transaction_id: 22,
          current_user_side: 'seller',
        },
        messages: sent
          ? [
              {
                id: '12345678-0000-4000-8000-000000000123',
                sender_id: 9,
                conversation_id: localThreadUuid,
                data: localConfirmedMessage,
              },
            ]
          : [],
      };
    } else throw new Error('Unexpected GET path: ' + path);
    return {
      status,
      ok: status >= 200 && status < 300,
      url: new URL(path, 'https://www.vinted.de').href,
      headers: new Headers(responseHeaders),
      json: async () => payload,
    };
  };
  dom.window.FlipbaseVintedLocal = core;
  dom.window.FlipbaseVintedInboxEvents = require('../tools/flipbase-extension/vinted-local-inbox-events.js');
  dom.window.FlipbaseVintedFavorites = favorites;
  dom.window.FlipbaseVintedMessages = messages;
  const context = vm.createContext({
    globalThis: dom.window,
    window: dom.window,
    location: dom.window.location,
    document: dom.window.document,
    chrome,
    URL,
    AbortSignal,
    fetch,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    Date,
    Error,
    Number,
  });
  try {
    vm.runInContext(
      readFileSync(
        new URL('../tools/flipbase-extension/vinted-local-content.js', import.meta.url),
        'utf8',
      ),
      context,
    );
    const scan = await new Promise((resolve) =>
      listener(
        { type: 'VINTED_LOCAL_FAVORITES', externalAccountId: '9', timeoutMs: 1000 },
        { id: 'extension' },
        resolve,
      ),
    );
    assert.equal(scan.success, true);
    assert.equal(scan.result.events.length, 1);
    assert.equal(writes.length, 0);
    const reply = await new Promise((resolve) =>
      listener(
        { type: 'VINTED_LOCAL_FAVORITE_SEND', externalAccountId: '9', command, timeoutMs: 1000 },
        { id: 'extension' },
        resolve,
      ),
    );
    assert.equal(reply.success, true);
    if (forbiddenCreate) {
      assert.deepEqual(JSON.parse(JSON.stringify(reply.result.outcome)), {
        outcome: 'failed',
        errorCode: 'favorite_create_rejected',
      });
      return;
    }
    assert.equal(reply.result.outcome.outcome, 'sent');
    assert.equal(reply.result.outcome.externalMessageId, '123');
    assert.equal(inboxReads.length, inboxPages);
    assert.deepEqual(readTokens, ['fixture', 'header-reply-token']);
    assert.deepEqual(
      writes.map((write) => write.path),
      [localInquiryUrl, `${localThreadUrl}/replies`],
    );
    assert.deepEqual(writes[0].body, { item_ids: ['42'], receiver_id: '73' });
    assert.equal(writes[1].body.content, command.text);
    const offerCommand = {
      ...command,
      conversationId: '15',
      transactionId: '22',
      externalMessageId: '123',
      offer: { type: 'amount', value: 5 },
    };
    const prepared = await new Promise((resolve) =>
      listener(
        {
          type: 'VINTED_LOCAL_FAVORITE_OFFER_PREPARE',
          externalAccountId: '9',
          command: offerCommand,
          timeoutMs: 1000,
        },
        { id: 'extension' },
        resolve,
      ),
    );
    assert.equal(prepared.success, true);
    assert.deepEqual(JSON.parse(JSON.stringify(prepared.result.outcome)), {
      originalPriceCents: 4000,
      offerPriceCents: 3500,
    });
    assert.equal(writes.length, 2);
    const offerSent = await new Promise((resolve) =>
      listener(
        {
          type: 'VINTED_LOCAL_FAVORITE_OFFER_SEND',
          externalAccountId: '9',
          command: { ...offerCommand, ...prepared.result.outcome },
          timeoutMs: 1000,
        },
        { id: 'extension' },
        resolve,
      ),
    );
    assert.equal(offerSent.success, true);
    assert.equal(offerSent.result.outcome.externalOfferId, '99');
    assert.equal(writes[2].path, '/api/v2/transactions/22/offers');
    assert.deepEqual(writes[2].body, { offer: { currency: 'EUR', price: '35.00' } });
  } finally {
    dom.window.close();
  }
}

for (const inboxPages of [1, 25]) {
  test(`installed content script confirms a favorite reply after checking ${inboxPages} inbox pages`, () =>
    checkInstalledFavoriteReply(inboxPages));
}
test('installed content script maps 403 FORBIDDEN on messaging inquiries to favorite_create_rejected without pausing', () =>
  checkInstalledFavoriteReply(1, { forbiddenCreate: true }));

test('local favorite send confirms directly from POST replies data.id without follow-up conversation read', async () => {
  const fixture = setup({ delayedConfirmReads: 10 });
  const originalWrite = fixture.adapter.write;
  fixture.adapter.write = async (path, request) => {
    if (path === `${localThreadUrl}/replies`) {
      fixture.writes.push({ path, request });
      return {
        conversation_id: localThreadUuid,
        created_at: '2026-12-16T07:39:17.154528487Z',
        data: { content: 'Guten Morgen\nbesteht noch Interesse?', id: '78258618251' },
        id: '01a27dca-9044-79ad-ba33-fabf96b05a41',
        message_type: 'reply_plain',
        sender_id: '9',
      };
    }
    return originalWrite(path, request);
  };
  const result = await favorites.send(
    fixture.adapter,
    '9',
    {
      ...command,
      text: 'Guten Morgen\r\nbesteht noch Interesse?',
      offer: { type: 'amount', value: 5 },
    },
    fixture.messages,
    async () => {
      throw new Error('wait should not run when POST replies returns numeric data.id');
    },
  );
  assert.deepEqual(result, {
    outcome: 'sent',
    externalMessageId: '78258618251',
    conversationId: '15',
    transactionId: '22',
  });
  assert.equal(fixture.reads.filter((entry) => entry.path === localThreadUrl).length, 1);
});

test('local favorite offer reads the conversation from the messaging inbox', async () => {
  const fixture = offerFixture();
  const originalRead = fixture.adapter.read;
  fixture.adapter.read = async (path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
      return {
        conversations: [
          {
            id: localThreadUuid,
            is_unread_by_current_user: false,
            opposite_users: [{ data: { id: 73 } }],
          },
        ],
        pagination: { has_next: false },
      };
    }
    if (path === localThreadUrl) {
      return {
        id: localThreadUuid,
        core_id_deprecated: 15,
        opposite_users: [{ data: { id: 73 } }],
        data: {
          items: [{ inventory_item_id: 42 }],
          transaction_id: '22',
        },
        messages: [
          {
            id: '01a27dca-9044-79ad-ba33-fabf96b05a41',
            sender_id: '9',
            message_type: 'reply_plain',
            data: { id: '123', content: fixture.command.text },
          },
        ],
      };
    }
    return originalRead(path);
  };
  const prepared = await favorites.prepareOffer(fixture.adapter, '9', fixture.command);
  assert.deepEqual(prepared, { originalPriceCents: 4000, offerPriceCents: 3500 });
  const sent = await favorites.sendOffer(fixture.adapter, '9', { ...fixture.command, ...prepared });
  assert.deepEqual(sent, { outcome: 'sent', externalOfferId: '99' });
});

test('local favorite offer follows the messaging/main inbox cursor to later pages', async () => {
  const fixture = offerFixture();
  const originalRead = fixture.adapter.read;
  const inboxReads = [];
  fixture.adapter.read = async (path) => {
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
      inboxReads.push(new URL(path).searchParams.get('next_cursor'));
      const firstPage = inboxReads.length === 1;
      return {
        conversations: [
          {
            id: firstPage ? '00000000-0000-4000-8000-000000000001' : localThreadUuid,
            is_unread_by_current_user: false,
            opposite_users: [{ data: { id: firstPage ? 86 : 73 } }],
          },
        ],
        pagination: firstPage ? { has_next: true, next_cursor: 'page-2' } : { has_next: false },
      };
    }
    if (path === localThreadUrl) {
      return {
        id: localThreadUuid,
        core_id_deprecated: 15,
        opposite_users: [{ data: { id: 73 } }],
        data: { items: [{ inventory_item_id: 42 }], transaction_id: '22' },
        messages: [
          {
            id: '01a27dca-9044-79ad-ba33-fabf96b05a41',
            sender_id: '9',
            message_type: 'reply_plain',
            data: { id: '123', content: fixture.command.text },
          },
        ],
      };
    }
    return originalRead(path);
  };
  const prepared = await favorites.prepareOffer(fixture.adapter, '9', fixture.command);
  assert.deepEqual(prepared, { originalPriceCents: 4000, offerPriceCents: 3500 });
  assert.deepEqual(inboxReads, [null, 'page-2']);
});
