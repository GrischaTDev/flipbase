import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import type { Page } from 'playwright';
import { sendVintedMessage } from '../src/vinted-browser-messages.ts';

const command = { externalConversationId: '777', text: 'Hallo', attachment: null };
const oldMessage = { id: 10, entity: { id: 10, user_id: 123, body: 'Hallo' } };
const newMessage = { id: 11, entity: { id: 11, user_id: 123, body: 'Hallo' } };

function browser(
  options: {
    accountId?: number;
    origin?: string;
    after?: unknown[];
    replyStatus?: number;
    replyThrows?: boolean;
    replyJson?: boolean;
    replyPayload?: unknown;
    csrf?: string | null;
  } = {},
) {
  const requests: { path: string; method: string; body: unknown }[] = [];
  let replied = false;
  const page = {
    url: () => `${options.origin ?? 'https://www.vinted.de'}/`,
    evaluate: async (operation: (...parameters: unknown[]) => unknown, argument: unknown) =>
      runInNewContext(`(${operation.toString()})(argument)`, {
        argument,
        AbortSignal,
        FormData,
        Blob,
        Uint8Array,
        atob,
        location: { origin: options.origin ?? 'https://www.vinted.de' },
        document: {
          querySelector: () => ({
            content: options.csrf === undefined ? 'test-csrf' : options.csrf,
          }),
          scripts: [],
        },
        fetch: async (path: string, init: RequestInit = {}) => {
          const method = init.method ?? 'GET';
          requests.push({ path, method, body: init.body });
          if (path === '/api/v2/users/current')
            return Response.json({ user: { id: options.accountId ?? 123 } });
          if (path === '/api/v2/conversations/777')
            return Response.json({
              conversation: {
                id: 777,
                messages: replied ? (options.after ?? [oldMessage, newMessage]) : [oldMessage],
              },
            });
          if (path === '/api/v2/photos')
            return Response.json({ photo_temp_uuid: '10000000-0000-4000-8000-000000000001' });
          assert.equal(path, '/api/v2/conversations/777/replies');
          assert.equal(method, 'POST');
          replied = true;
          if (options.replyThrows) throw new Error('private upstream error');
          return options.replyJson === false
            ? new Response('<html>challenge</html>', { status: options.replyStatus ?? 200 })
            : Response.json(options.replyPayload ?? { code: 0 }, {
                status: options.replyStatus ?? 200,
              });
        },
      }),
  } as unknown as Page;
  return {
    page,
    requests,
    replies: () => requests.filter((request) => request.path.endsWith('/replies')),
  };
}

test('confirms exactly one new own message, excluding old same-text messages', async () => {
  const fixture = browser();
  let authorizations = 0;
  const result = await sendVintedMessage(fixture.page, '123', command, async () => {
    authorizations += 1;
  });
  assert.deepEqual(result, { outcome: 'sent', externalMessageId: '11' });
  assert.equal(fixture.replies().length, 1);
  assert.deepEqual(JSON.parse(String(fixture.replies()[0]?.body)), {
    reply: { body: 'Hallo', photo_temp_uuids: null },
  });
  assert.ok(authorizations >= fixture.requests.length);
});

test('changed identity cannot emit a reply', async () => {
  const fixture = browser({ accountId: 456 });
  const result = await sendVintedMessage(fixture.page, '123', command, async () => undefined);
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'identity_changed' });
  assert.equal(fixture.replies().length, 0);
});

test('revocation immediately before the reply prevents the POST', async () => {
  const fixture = browser();
  const result = await sendVintedMessage(fixture.page, '123', command, async () => {
    if (fixture.requests.length === 3) throw new Error('authorization revoked');
  });
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'authorization_expired' });
  assert.equal(fixture.replies().length, 0);
});

test('lost reply response stays unknown and never repeats the POST', async () => {
  const fixture = browser({ replyThrows: true });
  const result = await sendVintedMessage(fixture.page, '123', command, async () => undefined);
  assert.deepEqual(result, { outcome: 'outcome_unknown', errorCode: 'provider_unavailable' });
  assert.equal(fixture.replies().length, 1);
});

for (const [name, after] of [
  ['no new message', [oldMessage]],
  ['two new same-text messages', [oldMessage, newMessage, { ...newMessage, id: 12 }]],
  [
    'a new message from someone else',
    [oldMessage, { ...newMessage, entity: { ...newMessage.entity, user_id: 456 } }],
  ],
  [
    'a new message with different text',
    [oldMessage, { ...newMessage, entity: { ...newMessage.entity, body: 'Other' } }],
  ],
] as const) {
  test(`${name} is not confirmation of this reply`, async () => {
    const fixture = browser({ after: [...after] });
    assert.deepEqual(await sendVintedMessage(fixture.page, '123', command, async () => undefined), {
      outcome: 'outcome_unknown',
      errorCode: 'reply_unconfirmed',
    });
    assert.equal(fixture.replies().length, 1);
  });
}

test('revocation after an accepted reply preserves an unknown attempt', async () => {
  const fixture = browser();
  const result = await sendVintedMessage(fixture.page, '123', command, async () => {
    if (fixture.replies().length) throw new Error('authorization revoked');
  });
  assert.deepEqual(result, { outcome: 'outcome_unknown', errorCode: 'authorization_expired' });
  assert.equal(fixture.replies().length, 1);
});

test('an uploaded photo and matching text do not prove attachment delivery', async () => {
  const fixture = browser();
  const attachment = { name: 'test.png', mimeType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
  const result = await sendVintedMessage(
    fixture.page,
    '123',
    { ...command, attachment },
    async () => undefined,
  );
  assert.deepEqual(result, { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' });
  assert.equal(fixture.requests.filter((request) => request.path === '/api/v2/photos').length, 1);
  assert.equal(fixture.replies().length, 1);
  assert.deepEqual(JSON.parse(String(fixture.replies()[0]?.body)), {
    reply: {
      body: 'Hallo',
      photo_temp_uuids: ['10000000-0000-4000-8000-000000000001'],
      is_personal_data_sharing_check_skipped: false,
    },
  });
});

test('confirms an image from the reply even before it is visible in the conversation', async () => {
  const attachment = { name: 'test.png', mimeType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
  const entity = {
    id: 12,
    user_id: 123,
    body: '',
    photos: [{ id: 88, url: 'https://images.vinted.net/test.jpg', temp_uuid: null }],
  };
  for (const [code, replyEntity, externalMessageId] of [
    [0, entity, '12'],
    [0, { ...entity, photos: [] }, null],
    [0, { ...entity, user_id: 456 }, null],
    [0, { ...entity, id: 10 }, null],
    [1, entity, null],
  ] as const) {
    const fixture = browser({
      replyPayload: { code, data: { entity_type: 'message', entity: replyEntity } },
      after: [oldMessage],
    });
    const result = await sendVintedMessage(
      fixture.page,
      '123',
      { ...command, text: '', attachment },
      async () => undefined,
    );
    assert.deepEqual(
      result,
      externalMessageId
        ? { outcome: 'sent', externalMessageId }
        : { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' },
    );
    assert.equal(fixture.replies().length, 1);
    assert.equal(
      fixture.requests.filter(({ path }) => path === '/api/v2/conversations/777').length,
      1,
    );
  }
});

test('invalid image bytes are rejected before any browser request', async () => {
  const fixture = browser();
  const result = await sendVintedMessage(
    fixture.page,
    '123',
    {
      ...command,
      attachment: {
        name: 'test.png',
        mimeType: 'image/png',
        base64: 'c2VjcmV0',
      },
    },
    async () => undefined,
  );
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'invalid_command' });
  assert.equal(fixture.requests.length, 0);
});

test('a non-Vinted origin cannot receive account requests or secrets', async () => {
  const fixture = browser({ origin: 'https://example.test' });
  const result = await sendVintedMessage(fixture.page, '123', command, async () => undefined);
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'login_required' });
  assert.equal(fixture.requests.length, 0);
});

test('missing CSRF fails before any provider action', async () => {
  const fixture = browser({ csrf: null });
  const result = await sendVintedMessage(fixture.page, '123', command, async () => undefined);
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'login_required' });
  assert.equal(fixture.requests.length, 0);
});

test('a throttled reply is rejected without automatic retry', async () => {
  const fixture = browser({ replyStatus: 429 });
  const result = await sendVintedMessage(fixture.page, '123', command, async () => undefined);
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'rate_limited' });
  assert.equal(fixture.replies().length, 1);
});

test('successful HTTP with an HTML response cannot claim sent', async () => {
  const fixture = browser({ replyJson: false });
  const result = await sendVintedMessage(fixture.page, '123', command, async () => undefined);
  assert.deepEqual(result, { outcome: 'outcome_unknown', errorCode: 'challenge_required' });
  assert.equal(fixture.replies().length, 1);
});

function messagingBrowser(
  options: {
    legacyGetStatus?: number;
    legacyPostStatus?: number;
    conversationId?: string;
    messagingId?: string;
    allowReply?: boolean;
    replyStatus?: number;
    replyPayload?: unknown;
    afterMessages?: unknown[];
  } = {},
) {
  const conversationId = options.conversationId ?? '778';
  const messagingId = options.messagingId ?? '01a27931-53aa-7c31-89e1-a33a69f1a71e';
  const replyId = '01a27dca-9044-79ad-ba33-fabf96b05a41';
  const requests: { path: string; method: string; body: unknown }[] = [];
  let replied = false;
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: async (operation: (...parameters: unknown[]) => unknown, argument: unknown) =>
      runInNewContext(`(${operation.toString()})(argument)`, {
        argument,
        AbortSignal,
        FormData,
        Blob,
        Uint8Array,
        URL,
        atob,
        location: { origin: 'https://www.vinted.de' },
        document: {
          querySelector: () => ({ content: 'test-csrf' }),
          scripts: [],
        },
        fetch: async (path: string, init: RequestInit = {}) => {
          const method = init.method ?? 'GET';
          requests.push({ path, method, body: init.body });
          if (path === '/api/v2/users/current') return Response.json({ user: { id: 123 } });
          if (path === `/api/v2/conversations/${conversationId}`) {
            if (options.legacyGetStatus) {
              return Response.json(
                { code: 104, message: 'Not found' },
                { status: options.legacyGetStatus },
              );
            }
            return Response.json({
              conversation: { id: Number(conversationId), messages: [oldMessage] },
            });
          }
          if (path === `/api/v2/conversations/${conversationId}/replies`) {
            return Response.json(
              { code: 104, message: 'Not found' },
              { status: options.legacyPostStatus ?? 404 },
            );
          }
          if (path === '/api/v2/photos')
            return Response.json({ photo_temp_uuid: '10000000-0000-4000-8000-000000000001' });
          if (path === 'https://api.vinted.de/messaging/main/inbox') {
            return Response.json({
              conversations: [
                {
                  id: messagingId,
                  is_unread_by_current_user: false,
                  created_at: '2026-12-16T07:00:00Z',
                  opposite_users: [{ data: { id: 456, login_name: 'SinaMarie23' } }],
                },
              ],
              pagination: { has_next: false, next_cursor: null },
            });
          }
          if (path === `https://api.vinted.de/messaging/main/conversations/${messagingId}`) {
            const baseMessage = {
              id: '01a27931-53aa-7c31-89e1-a33a69f1a71f',
              conversation_id: messagingId,
              sender_id: '123',
              message_type: 'reply_plain',
              data: { id: '10', content: 'Hallo' },
            };
            return Response.json({
              id: messagingId,
              core_id_deprecated: conversationId,
              allow_reply: options.allowReply ?? true,
              is_unread_by_current_user: false,
              messages: replied ? (options.afterMessages ?? [baseMessage]) : [baseMessage],
            });
          }
          if (
            path === `https://api.vinted.de/messaging/main/conversations/${messagingId}/replies`
          ) {
            assert.equal(method, 'POST');
            replied = true;
            return Response.json(
              options.replyPayload ?? {
                id: replyId,
                conversation_id: messagingId,
                sender_id: '123',
                message_type: 'reply_plain',
                data: { id: '78258618251', content: 'Hallo' },
              },
              { status: options.replyStatus ?? 200 },
            );
          }
          throw new Error(`Unexpected path: ${path}`);
        },
      }),
  } as unknown as Page;
  return {
    page,
    requests,
    messagingReplies: () =>
      requests.filter(
        (request) =>
          request.path.startsWith('https://api.vinted.de/messaging/main/conversations/') &&
          request.path.endsWith('/replies'),
      ),
  };
}

test('falls back to messaging/main when legacy conversation GET returns 404 and confirms directly via data.id', async () => {
  const fixture = messagingBrowser({
    legacyGetStatus: 404,
    conversationId: '778',
    messagingId: '01a27931-53aa-7c31-89e1-a33a69f1a71e',
  });
  const result = await sendVintedMessage(
    fixture.page,
    '123',
    { externalConversationId: '778', text: 'Hallo', attachment: null },
    async () => undefined,
    async () => undefined,
  );
  assert.deepEqual(result, { outcome: 'sent', externalMessageId: '78258618251' });
  assert.equal(fixture.messagingReplies().length, 1);
  assert.deepEqual(JSON.parse(String(fixture.messagingReplies()[0]?.body)), {
    content: 'Hallo',
    is_personal_data_sharing_check_skipped: false,
    photo_temp_uuids: [],
  });
});

test('falls back to messaging/main when legacy reply POST returns 404 without re-uploading attachment', async () => {
  const attachment = { name: 'test.png', mimeType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
  const messagingId = '01a27931-53aa-7c31-89e1-a33a69f1a72a';
  const fixture = messagingBrowser({
    legacyPostStatus: 404,
    conversationId: '779',
    messagingId,
    replyPayload: {
      id: '01a27dca-9044-79ad-ba33-fabf96b05a42',
      conversation_id: messagingId,
      sender_id: '123',
      message_type: 'reply_plain',
      data: {
        id: '78258618252',
        content: 'Hallo',
        photos: [{ id: 99, url: 'https://images.vinted.net/photo.jpg', is_hidden: false }],
      },
    },
  });
  const result = await sendVintedMessage(
    fixture.page,
    '123',
    { externalConversationId: '779', text: 'Hallo', attachment },
    async () => undefined,
    async () => undefined,
  );
  assert.deepEqual(result, { outcome: 'sent', externalMessageId: '78258618252' });
  assert.equal(fixture.requests.filter((r) => r.path === '/api/v2/photos').length, 1);
  assert.equal(fixture.messagingReplies().length, 1);
  assert.deepEqual(JSON.parse(String(fixture.messagingReplies()[0]?.body)), {
    content: 'Hallo',
    is_personal_data_sharing_check_skipped: false,
    photo_temp_uuids: ['10000000-0000-4000-8000-000000000001'],
  });
});

// Nachrichtenaufbau im Verlauf wie beim Kontoabgleich gelesen: `entity_type: message` mit Fotos.
function photoMessage(messagingId: string, id: string, uuid: string, body = '', sender = '123') {
  return {
    id: uuid,
    conversation_id: messagingId,
    sender_id: sender,
    message_type: 'message',
    data: {
      entity_type: 'message',
      entity: {
        id,
        user_id: Number(sender),
        body,
        photos: [{ url: `https://images1.vinted.net/${id}.jpeg` }],
      },
    },
  };
}
const photoAttachment = {
  name: 'test.png',
  mimeType: 'image/png' as const,
  base64: 'iVBORw0KGgo=',
};
const sendPhoto = (fixture: ReturnType<typeof messagingBrowser>, conversationId: string) =>
  sendVintedMessage(
    fixture.page,
    '123',
    { externalConversationId: conversationId, text: '', attachment: photoAttachment },
    async () => undefined,
    async () => undefined,
  );

test('confirms a sent photo from the conversation when the direct reply lacks the proof', async () => {
  const replyId = '01a27dca-9044-79ad-ba33-fabf96b05a81';
  for (const [conversationId, replyPayload] of [
    ['801', { id: replyId, sender_id: '123', message_type: 'reply_plain', data: { content: '' } }],
    ['802', { status: 'ok' }],
  ] as const) {
    const messagingId = `01a27931-53aa-7c31-89e1-a33a69f1a${conversationId}`;
    const fixture = messagingBrowser({
      legacyGetStatus: 404,
      conversationId,
      messagingId,
      replyPayload,
      afterMessages: [
        photoMessage(messagingId, '78409007293', replyId),
        photoMessage(messagingId, '555', '01a27dca-9044-79ad-ba33-fabf96b05a82', '', '456'),
      ],
    });
    assert.deepEqual(await sendPhoto(fixture, conversationId), {
      outcome: 'sent',
      externalMessageId: '78409007293',
    });
    assert.equal(fixture.messagingReplies().length, 1);
  }
});

test('keeps a photo unconfirmed when the conversation does not prove it unambiguously', async () => {
  const uuid = (end: string) => `01a27dca-9044-79ad-ba33-fabf96b05a${end}`;
  const cases: ((messagingId: string) => unknown[])[] = [
    () => [],
    (id) => [photoMessage(id, '555', uuid('91'), '', '456')],
    (id) => [photoMessage(id, '556', uuid('92'), 'Anderer Text')],
    (id) => [photoMessage(id, '10', uuid('93'))],
    (id) => [photoMessage(id, '557', uuid('94')), photoMessage(id, '558', uuid('95'))],
  ];
  for (const [index, afterMessages] of cases.entries()) {
    const conversationId = String(810 + index);
    const messagingId = `01a27931-53aa-7c31-89e1-a33a69f1a${conversationId}`;
    const fixture = messagingBrowser({
      legacyGetStatus: 404,
      conversationId,
      messagingId,
      replyPayload: { status: 'ok' },
      afterMessages: afterMessages(messagingId),
    });
    assert.deepEqual(await sendPhoto(fixture, conversationId), {
      outcome: 'outcome_unknown',
      errorCode: 'reply_unconfirmed',
    });
    assert.equal(fixture.messagingReplies().length, 1);
  }
});

test('rejects messaging/main fallback when allow_reply is false or POST returns JSON 403 FORBIDDEN', async () => {
  const disallowed = messagingBrowser({
    legacyGetStatus: 404,
    conversationId: '780',
    messagingId: '01a27931-53aa-7c31-89e1-a33a69f1a72b',
    allowReply: false,
  });
  assert.deepEqual(
    await sendVintedMessage(
      disallowed.page,
      '123',
      { externalConversationId: '780', text: 'Hallo', attachment: null },
      async () => undefined,
      async () => undefined,
    ),
    { outcome: 'failed', errorCode: 'provider_rejected' },
  );
  assert.equal(disallowed.messagingReplies().length, 0);

  const forbidden = messagingBrowser({
    legacyGetStatus: 404,
    conversationId: '781',
    messagingId: '01a27931-53aa-7c31-89e1-a33a69f1a72c',
    replyStatus: 403,
    replyPayload: { code: 'FORBIDDEN' },
  });
  assert.deepEqual(
    await sendVintedMessage(
      forbidden.page,
      '123',
      { externalConversationId: '781', text: 'Hallo', attachment: null },
      async () => undefined,
      async () => undefined,
    ),
    { outcome: 'failed', errorCode: 'provider_rejected' },
  );
  assert.equal(forbidden.messagingReplies().length, 1);
});

test('messaging/main reply with mismatched sender_id is not confirmed as sent', async () => {
  const messagingId = '01a27931-53aa-7c31-89e1-a33a69f1a72d';
  const fixture = messagingBrowser({
    legacyGetStatus: 404,
    conversationId: '782',
    messagingId,
    replyPayload: {
      id: '01a27dca-9044-79ad-ba33-fabf96b05a43',
      conversation_id: messagingId,
      sender_id: '456',
      message_type: 'reply_plain',
      data: { id: '78258618253', content: 'Hallo' },
    },
  });
  assert.deepEqual(
    await sendVintedMessage(
      fixture.page,
      '123',
      { externalConversationId: '782', text: 'Hallo', attachment: null },
      async () => undefined,
      async () => undefined,
    ),
    { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' },
  );
});
