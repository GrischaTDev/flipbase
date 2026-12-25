import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import type { Page } from 'playwright';
import { sendVintedMessage } from '../src/vinted-browser-messages.ts';

const accountId = '123';
const messagingUrl = 'https://api.vinted.de/messaging/main';
const replyId = '01a27dca-9044-79ad-ba33-fabf96b05a41';
const temporaryPhotoId = '10000000-0000-4000-8000-000000000001';
const photoAttachment = {
  name: 'test.png',
  mimeType: 'image/png' as const,
  base64: 'iVBORw0KGgo=',
};
const noWait = { wait: async () => undefined };
let lastConversationId = 1000;

function plainMessage(
  messagingId: string,
  id: string,
  uuid: string,
  text = 'Hallo',
  sender = accountId,
) {
  return {
    id: uuid,
    conversation_id: messagingId,
    sender_id: sender,
    message_type: 'reply_plain',
    data: { id, content: text },
  };
}

// Jeder Fall erhält ein eigenes Gespräch: Bestätigte Kennungen merkt sich der Prozess.
function messagingBrowser(
  options: {
    conversationId?: string;
    messagingId?: string;
    accountId?: number;
    origin?: string;
    csrf?: string | null;
    allowReply?: boolean;
    replyStatus?: number;
    replyThrows?: boolean;
    replyJson?: boolean;
    replyPayload?: unknown;
    afterMessages?: unknown[] | ((messagingId: string) => unknown[]);
  } = {},
) {
  const conversationId = options.conversationId ?? String(++lastConversationId);
  const messagingId = options.messagingId ?? `01a27931-53aa-7c31-89e1-a33a69f1${conversationId}`;
  const origin = options.origin ?? 'https://www.vinted.de';
  const requests: { path: string; method: string; body: unknown }[] = [];
  let replied = false;
  const page = {
    url: () => `${origin}/`,
    evaluate: async (operation: (...parameters: unknown[]) => unknown, argument: unknown) =>
      runInNewContext(`(${operation.toString()})(argument)`, {
        argument,
        AbortSignal,
        FormData,
        Blob,
        Uint8Array,
        URL,
        atob,
        location: { origin },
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
          if (path === '/api/v2/photos')
            return Response.json({ photo_temp_uuid: temporaryPhotoId });
          if (path === `${messagingUrl}/inbox`)
            return Response.json({
              conversations: [
                {
                  id: messagingId,
                  is_unread_by_current_user: false,
                  created_at: '2026-12-16T07:00:00Z',
                  opposite_users: [{ data: { id: 456, login_name: 'buyer' } }],
                },
              ],
              pagination: { has_next: false, next_cursor: null },
            });
          if (path === `${messagingUrl}/conversations/${messagingId}`) {
            const before = plainMessage(messagingId, '10', '01a27931-53aa-7c31-89e1-a33a69f1a71f');
            const after =
              typeof options.afterMessages === 'function'
                ? options.afterMessages(messagingId)
                : options.afterMessages;
            return Response.json({
              id: messagingId,
              core_id_deprecated: conversationId,
              allow_reply: options.allowReply ?? true,
              is_unread_by_current_user: false,
              messages: replied && after ? after : [before],
            });
          }
          if (path === `${messagingUrl}/conversations/${messagingId}/replies`) {
            assert.equal(method, 'POST');
            replied = true;
            if (options.replyThrows) throw new Error('private upstream error');
            const status = options.replyStatus ?? 200;
            return options.replyJson === false
              ? new Response('<html>challenge</html>', { status })
              : Response.json(
                  options.replyPayload ?? plainMessage(messagingId, '78258618251', replyId),
                  { status },
                );
          }
          if (path.startsWith(`${messagingUrl}/conversations/`))
            return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
          throw new Error(`Unexpected path: ${path}`);
        },
      }),
  } as unknown as Page;
  const requestsTo = (path: string) => requests.filter((request) => request.path === path);
  return {
    page,
    messagingId,
    requests,
    command: { externalConversationId: conversationId, text: 'Hallo', attachment: null },
    inboxReads: () => requestsTo(`${messagingUrl}/inbox`),
    photoUploads: () => requestsTo('/api/v2/photos'),
    messagingReplies: () => requestsTo(`${messagingUrl}/conversations/${messagingId}/replies`),
  };
}

test('sends one messaging reply and confirms it from the direct response', async () => {
  const fixture = messagingBrowser();
  let authorizations = 0;
  const result = await sendVintedMessage(fixture.page, accountId, fixture.command, async () => {
    authorizations += 1;
  });
  assert.deepEqual(result, { outcome: 'sent', externalMessageId: '78258618251' });
  assert.equal(fixture.messagingReplies().length, 1);
  assert.deepEqual(JSON.parse(String(fixture.messagingReplies()[0]?.body)), {
    content: 'Hallo',
    is_personal_data_sharing_check_skipped: false,
    photo_temp_uuids: [],
  });
  assert.ok(authorizations >= fixture.requests.length);
  assert.equal(
    fixture.requests.some(({ path }) => path.startsWith('/api/v2/conversations')),
    false,
  );
});

test('a stored messaging id replaces the inbox search', async () => {
  const fixture = messagingBrowser();
  const result = await sendVintedMessage(
    fixture.page,
    accountId,
    { ...fixture.command, messagingId: fixture.messagingId },
    async () => undefined,
  );
  assert.equal(result.outcome, 'sent');
  assert.deepEqual(
    fixture.requests.map(({ path }) => path),
    [
      '/api/v2/users/current',
      `${messagingUrl}/conversations/${fixture.messagingId}`,
      `${messagingUrl}/conversations/${fixture.messagingId}/replies`,
    ],
  );
});

test('an outdated stored messaging id falls back to the inbox search', async () => {
  const fixture = messagingBrowser();
  const result = await sendVintedMessage(
    fixture.page,
    accountId,
    { ...fixture.command, messagingId: '01a27931-53aa-7c31-89e1-000000000000' },
    async () => undefined,
  );
  assert.equal(result.outcome, 'sent');
  assert.equal(fixture.inboxReads().length, 1);
  assert.equal(fixture.messagingReplies().length, 1);
});

test('the additional write check runs only immediately before writes', async () => {
  const fixture = messagingBrowser();
  const checkedAfter: (string | undefined)[] = [];
  await sendVintedMessage(
    fixture.page,
    accountId,
    { ...fixture.command, messagingId: fixture.messagingId },
    async () => undefined,
    {
      authorizeWrite: async () => {
        checkedAfter.push(fixture.requests.at(-1)?.path);
      },
    },
  );
  assert.deepEqual(checkedAfter, [`${messagingUrl}/conversations/${fixture.messagingId}`]);
});

test('changed identity cannot emit a reply', async () => {
  const fixture = messagingBrowser({ accountId: 456 });
  assert.deepEqual(
    await sendVintedMessage(fixture.page, accountId, fixture.command, async () => undefined),
    { outcome: 'failed', errorCode: 'identity_changed' },
  );
  assert.equal(fixture.messagingReplies().length, 0);
});

test('an unknown conversation cannot emit a reply', async () => {
  const fixture = messagingBrowser();
  assert.deepEqual(
    await sendVintedMessage(
      fixture.page,
      accountId,
      { ...fixture.command, externalConversationId: '999999' },
      async () => undefined,
    ),
    { outcome: 'failed', errorCode: 'conversation_unconfirmed' },
  );
  assert.equal(fixture.messagingReplies().length, 0);
});

test('revocation immediately before the reply prevents the POST', async () => {
  const fixture = messagingBrowser();
  const result = await sendVintedMessage(fixture.page, accountId, fixture.command, async () => {
    if (fixture.requests.length === 3) throw new Error('authorization revoked');
  });
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'authorization_expired' });
  assert.equal(fixture.messagingReplies().length, 0);
});

test('lost reply response stays unknown and never repeats the POST', async () => {
  const fixture = messagingBrowser({ replyThrows: true });
  assert.deepEqual(
    await sendVintedMessage(fixture.page, accountId, fixture.command, async () => undefined),
    { outcome: 'outcome_unknown', errorCode: 'provider_unavailable' },
  );
  assert.equal(fixture.messagingReplies().length, 1);
});

// Ohne Gesprächsnummer in der Antwort muss der Verlauf genau diese Antwort belegen.
const indirectReply = {
  id: replyId,
  sender_id: accountId,
  message_type: 'reply_plain',
  data: { content: 'Hallo' },
};
for (const [name, after, isSent] of [
  ['the reply in the conversation', (id: string) => [plainMessage(id, '11', replyId)], true],
  ['no new message', () => [], false],
  [
    'a new message from someone else',
    (id: string) => [plainMessage(id, '11', replyId, 'Hallo', '456')],
    false,
  ],
  [
    'a new message with different text',
    (id: string) => [plainMessage(id, '11', replyId, 'Other')],
    false,
  ],
  ['an already known message', (id: string) => [plainMessage(id, '10', replyId)], false],
] as const)
  test(`${name} ${isSent ? 'confirms' : 'does not confirm'} an incomplete reply response`, async () => {
    const fixture = messagingBrowser({
      replyPayload: indirectReply,
      afterMessages: (id) => [...after(id)],
    });
    assert.deepEqual(
      await sendVintedMessage(
        fixture.page,
        accountId,
        fixture.command,
        async () => undefined,
        noWait,
      ),
      isSent
        ? { outcome: 'sent', externalMessageId: '11' }
        : { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' },
    );
    assert.equal(fixture.messagingReplies().length, 1);
  });

test('revocation after an accepted reply preserves an unknown attempt', async () => {
  const fixture = messagingBrowser({ replyPayload: indirectReply });
  const result = await sendVintedMessage(fixture.page, accountId, fixture.command, async () => {
    if (fixture.messagingReplies().length) throw new Error('authorization revoked');
  });
  assert.deepEqual(result, { outcome: 'outcome_unknown', errorCode: 'authorization_expired' });
  assert.equal(fixture.messagingReplies().length, 1);
});

test('uploads a photo once and confirms it from the direct response', async () => {
  const fixture = messagingBrowser({
    conversationId: '779',
    messagingId: '01a27931-53aa-7c31-89e1-a33a69f1a72a',
    replyPayload: {
      ...plainMessage('01a27931-53aa-7c31-89e1-a33a69f1a72a', '78258618252', replyId),
      data: {
        id: '78258618252',
        content: 'Hallo',
        photos: [{ id: 99, url: 'https://images.vinted.net/photo.jpg', is_hidden: false }],
      },
    },
  });
  assert.deepEqual(
    await sendVintedMessage(
      fixture.page,
      accountId,
      { ...fixture.command, attachment: photoAttachment },
      async () => undefined,
    ),
    { outcome: 'sent', externalMessageId: '78258618252' },
  );
  assert.equal(fixture.photoUploads().length, 1);
  assert.equal(fixture.messagingReplies().length, 1);
  assert.deepEqual(JSON.parse(String(fixture.messagingReplies()[0]?.body)), {
    content: 'Hallo',
    is_personal_data_sharing_check_skipped: false,
    photo_temp_uuids: [temporaryPhotoId],
  });
});

test('invalid image bytes are rejected before any browser request', async () => {
  const fixture = messagingBrowser();
  assert.deepEqual(
    await sendVintedMessage(
      fixture.page,
      accountId,
      { ...fixture.command, attachment: { ...photoAttachment, base64: 'c2VjcmV0' } },
      async () => undefined,
    ),
    { outcome: 'failed', errorCode: 'invalid_command' },
  );
  assert.equal(fixture.requests.length, 0);
});

for (const [name, options] of [
  ['a non-Vinted origin', { origin: 'https://example.test' }],
  ['missing CSRF', { csrf: null }],
] as const)
  test(`${name} fails before any provider request`, async () => {
    const fixture = messagingBrowser(options);
    assert.deepEqual(
      await sendVintedMessage(fixture.page, accountId, fixture.command, async () => undefined),
      { outcome: 'failed', errorCode: 'login_required' },
    );
    assert.equal(fixture.requests.length, 0);
  });

for (const [name, options, expected] of [
  [
    'a throttled reply is rejected without automatic retry',
    { replyStatus: 429 },
    { outcome: 'failed', errorCode: 'rate_limited' },
  ],
  [
    'successful HTTP with an HTML response cannot claim sent',
    { replyJson: false },
    { outcome: 'outcome_unknown', errorCode: 'challenge_required' },
  ],
  [
    'a JSON 403 FORBIDDEN is a confirmed rejection',
    { replyStatus: 403, replyPayload: { code: 'FORBIDDEN' } },
    { outcome: 'failed', errorCode: 'provider_rejected' },
  ],
  [
    'a mismatched sender is not confirmed as sent',
    { replyPayload: { ...indirectReply, sender_id: '456' } },
    { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' },
  ],
] as const)
  test(name, async () => {
    const fixture = messagingBrowser(options);
    assert.deepEqual(
      await sendVintedMessage(fixture.page, accountId, fixture.command, async () => undefined),
      expected,
    );
    assert.equal(fixture.messagingReplies().length, 1);
  });

test('a conversation without reply permission never receives a POST', async () => {
  const fixture = messagingBrowser({ allowReply: false });
  assert.deepEqual(
    await sendVintedMessage(fixture.page, accountId, fixture.command, async () => undefined),
    { outcome: 'failed', errorCode: 'provider_rejected' },
  );
  assert.equal(fixture.messagingReplies().length, 0);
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
const sendPhoto = (fixture: ReturnType<typeof messagingBrowser>, conversationId: string) =>
  sendVintedMessage(
    fixture.page,
    '123',
    { externalConversationId: conversationId, text: '', attachment: photoAttachment },
    async () => undefined,
    noWait,
  );

test('confirms a sent photo from the conversation when the direct reply lacks the proof', async () => {
  const replyId = '01a27dca-9044-79ad-ba33-fabf96b05a81';
  for (const [conversationId, replyPayload] of [
    ['801', { id: replyId, sender_id: '123', message_type: 'reply_plain', data: { content: '' } }],
    ['802', { status: 'ok' }],
  ] as const) {
    const messagingId = `01a27931-53aa-7c31-89e1-a33a69f1a${conversationId}`;
    const fixture = messagingBrowser({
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
