import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import type { Page } from 'playwright';
import {
  sendVintedFavoriteMessage,
  sendVintedFavoriteOffer,
  favoriteOfferPriceCents,
  readVintedFavoriteEvents,
} from '../src/vinted-browser-favorites.ts';
import { VintedImportRequestError } from '../src/vinted-account-import-errors.ts';
import { VintedDirectReader } from '../src/vinted-direct-reader.ts';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../src/isolated-browser-actions.ts';

for (const [status, reason] of [
  [401, 'unauthorized'],
  [403, 'forbidden'],
  [429, 'rate_limited'],
  [500, 'provider_unavailable'],
  [408, 'timeout'],
] as const) {
  test(`favorite GET retains ${status} and Retry-After directly and across isolation`, async () => {
    const { page } = browser({ notificationStatus: status });
    const isolated = isolatedBrowserActions({ request: (input) => newRuntime.request(input) });
    const newRuntime = new BrowserSessionCommands({
      version: () => 'fixture',
      readFavoriteEvents: (account, authorize) =>
        readVintedFavoriteEvents(page, account, authorize),
    });
    for (const read of [
      () => readVintedFavoriteEvents(page, '123', async () => undefined),
      () => isolated.readFavoriteEvents?.('123', async () => undefined) ?? Promise.reject(),
    ])
      await assert.rejects(
        read(),
        (error: unknown) =>
          error instanceof VintedImportRequestError &&
          error.reason === reason &&
          error.retryAfter === '900',
      );
  });
}

const command = { recipientId: '456', itemId: '789', text: 'Danke fürs Merken!' };
test('reads concrete favorites without marking notifications read', async () => {
  const { page, requests } = browser({
    notifications: [
      {
        entry_type: 20,
        id: '38500000-0000-4000-8000-000000000041',
        subject_id: 789,
        link: '/want_it?offering_id=456',
        updated_at: '2026-10-08T10:00:00Z',
      },
    ],
  });
  assert.deepEqual(await readVintedFavoriteEvents(page, '123', async () => undefined), [
    {
      externalId: '38500000-0000-4000-8000-000000000041',
      actorId: '456',
      itemId: '789',
      eventAt: '2026-10-08T10:00:00.000Z',
    },
  ]);
  assert.ok(requests.every((request) => request.method === 'GET'));
  assert.ok(requests.some((request) => request.path.includes('mark_as_read=false')));
  assert.equal(requests.filter((request) => request.path === '/api/v2/users/current').length, 2);
});
test('enriches recent favorite events with direct user profile data without failing on 403/404', async () => {
  const recentAt = new Date(Date.now() - 60_000).toISOString();
  const seenPaths: string[] = [];
  const reader = new VintedDirectReader({
    read: async (path) => {
      seenPaths.push(path);
      if (path === '/api/v2/users/current') {
        return {
          status: 200,
          isJson: true,
          isChallenge: false,
          retryAfter: null,
          failure: null,
          body: JSON.stringify({ user: { id: 123 } }),
        };
      }
      if (path.startsWith('/web/api/notifications/notifications')) {
        return {
          status: 200,
          isJson: true,
          isChallenge: false,
          retryAfter: null,
          failure: null,
          body: JSON.stringify({
            notifications: [
              {
                entry_type: 20,
                id: '38500000-0000-4000-8000-000000000041',
                subject_id: 789,
                link: '/want_it?offering_id=456',
                updated_at: recentAt,
              },
              {
                entry_type: 20,
                id: '38500000-0000-4000-8000-000000000042',
                subject_id: 789,
                link: '/want_it?offering_id=457',
                updated_at: recentAt,
              },
              {
                entry_type: 20,
                id: '38500000-0000-4000-8000-000000000043',
                subject_id: 789,
                link: '/want_it?offering_id=458',
                updated_at: recentAt,
              },
            ],
            pagination: { total_pages: 1 },
          }),
        };
      }
      if (path === '/api/v2/users/456') {
        return {
          status: 200,
          isJson: true,
          isChallenge: false,
          retryAfter: null,
          failure: null,
          body: JSON.stringify({
            user: {
              id: 456,
              login: 'anna_vintage',
              photo: { url: 'https://images.vinted.net/anna.jpg' },
              last_loged_on_ts: '2026-12-21T13:15:00Z',
              feedback_count: 18,
              feedback_reputation: 0.99,
            },
          }),
        };
      }
      if (path === '/api/v2/users/457') {
        return {
          status: 403,
          isJson: false,
          isChallenge: false,
          retryAfter: null,
          failure: null,
          body: '',
        };
      }
      return {
        status: 404,
        isJson: false,
        isChallenge: false,
        retryAfter: null,
        failure: null,
        body: '',
      };
    },
  });
  const events = await readVintedFavoriteEvents(reader, '123', async () => undefined, {
    knownActorIds: ['458'],
  });
  assert.equal(reader.rejection, undefined);
  assert.equal(seenPaths.includes('/api/v2/users/458'), false);
  assert.deepEqual(events, [
    {
      externalId: '38500000-0000-4000-8000-000000000041',
      actorId: '456',
      itemId: '789',
      eventAt: recentAt,
      actorName: 'anna_vintage',
      actorAvatarUrl: 'https://images.vinted.net/anna.jpg',
      actorLastActiveAt: '2026-12-21T13:15:00.000Z',
      actorFeedbackCount: 18,
      actorFeedbackReputation: 0.99,
    },
    {
      externalId: '38500000-0000-4000-8000-000000000042',
      actorId: '457',
      itemId: '789',
      eventAt: recentAt,
    },
    {
      externalId: '38500000-0000-4000-8000-000000000043',
      actorId: '458',
      itemId: '789',
      eventAt: recentAt,
    },
  ]);
});
test('rejects malformed favorite events and revoked read access', async () => {
  const { page } = browser({
    notifications: [
      {
        entry_type: 20,
        id: 'bad',
        subject_id: 789,
        link: '/want_it?offering_id=456',
        updated_at: '2026-10-08T10:00:00Z',
      },
    ],
  });
  await assert.rejects(readVintedFavoriteEvents(page, '123', async () => undefined));
  await assert.rejects(
    readVintedFavoriteEvents(page, '123', async () => {
      throw new Error('revoked');
    }),
  );
});
function otherEntries<T>(page: number, entry: (id: number) => T): T[] {
  return Array.from({ length: 20 }, (_, index) => entry(10_000 + page * 20 + index));
}
const messaging = 'https://api.vinted.de/messaging/main';
const uuid = '00000000-0000-4000-8000-000000000777';
const thread = messaging + '/conversations/' + uuid;
const inquiry = messaging + '/inquiries';
function browser(
  options: {
    existing?: boolean;
    wrongRecipient?: boolean;
    wrongItem?: boolean;
    loseCreation?: boolean;
    wrongReceipt?: boolean;
    wrongMessageId?: boolean;
    deleted?: boolean;
    omitIsDeleted?: boolean;
    allowReply?: boolean;
    buyer?: boolean;
    loseReply?: boolean;
    missingReceipt?: boolean;
    wrongConversation?: boolean;
    conversationType?: string;
    replyReadTokenBody?: string;
    replyReadTokenHeader?: string;
    delayedConfirmReads?: number;
    crlfReplyText?: string;
    directReplyDataId?: string;
    replyConversationId?: string;
    replyMessageType?: string;
    forbiddenCode?: string;
    forbiddenNonJson?: boolean;
    wrongOriginPath?: string;
    offerThrows?: boolean;
    offerId?: number;
    price?: string;
    sentMessage?: boolean;
    inboxPages?: number;
    messaging?: (url: URL) => unknown;
    rejectedPath?: string;
    rejectedStatus?: number;
    existingOnPage?: number;
    wardrobePages?: number;
    notifications?: unknown[];
    notificationStatus?: number;
    conversationMessages?: unknown;
  } = {},
) {
  const requests: { path: string; method: string; body: unknown; readToken: string | null }[] = [];
  let replied = options.sentMessage ?? false;
  let confirmReadCount = 0;
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: (operation: (...parameters: unknown[]) => unknown, argument: unknown) =>
      runInNewContext(`(${operation.toString()})(argument)`, {
        argument,
        AbortSignal,
        Headers,
        URL,
        location: { origin: 'https://www.vinted.de' },
        document: { querySelector: () => ({ content: 'test-csrf' }), scripts: [] },
        fetch: async (path: string, settings: RequestInit) => {
          const method = settings.method ?? 'GET';
          const headers = new Headers(settings.headers);
          const expectedReadToken =
            path === thread && !replied
              ? 'fixture'
              : path === thread && replied
                ? (options.replyReadTokenBody ?? options.replyReadTokenHeader ?? null)
                : null;
          assert.equal(headers.get('Read-After-Write-Token'), expectedReadToken);
          if (method === 'POST') assert.equal(headers.get('X-CSRF-Token'), 'test-csrf');
          requests.push({
            path,
            method,
            body: settings.body ? JSON.parse(String(settings.body)) : null,
            readToken: headers.get('Read-After-Write-Token'),
          });
          let payload: unknown;
          let responseHeaders: Record<string, string> = { 'content-type': 'application/json' };
          const status =
            path === options.rejectedPath
              ? (options.rejectedStatus ?? 404)
              : path.includes('/notifications/')
                ? (options.notificationStatus ?? 200)
                : 200;
          if (options.notificationStatus && path.includes('/notifications/'))
            responseHeaders['retry-after'] = '900';
          if (path === options.rejectedPath && status === 403) {
            if (options.forbiddenNonJson) {
              responseHeaders = { 'content-type': 'text/html' };
              payload = '<html>challenge</html>';
            } else {
              payload = options.forbiddenCode
                ? { code: options.forbiddenCode }
                : { error: 'denied' };
            }
          } else if (path === '/api/v2/users/current') payload = { user: { id: 123 } };
          else if (path.includes('/notifications/'))
            payload = {
              notifications: options.notifications ?? [],
              pagination: { total_pages: 1 },
            };
          else if (path.includes('/wardrobe/')) {
            // Das gesuchte Inserat liegt auf der letzten Kleiderschrankseite.
            const number = Number(new URL(path, 'https://www.vinted.de').searchParams.get('page'));
            const total = options.wardrobePages ?? 1;
            payload = {
              items:
                number < total
                  ? otherEntries(number, (id) => ({ id, is_closed: false, is_reserved: false }))
                  : [
                      {
                        id: 789,
                        is_closed: false,
                        is_reserved: false,
                        price: { amount: options.price ?? '20.00', currency_code: 'EUR' },
                      },
                    ],
              pagination: { total_pages: total },
            };
          } else if (path === inquiry) {
            if (options.loseCreation) throw new Error('private provider response');
            payload = {
              conversation_id: uuid,
              transaction_id: '888',
              read_after_write_token: 'fixture',
            };
          } else if (path === thread) {
            if (replied) confirmReadCount++;
            const delayed =
              replied &&
              options.delayedConfirmReads !== undefined &&
              confirmReadCount <= options.delayedConfirmReads;
            const rawMessages =
              options.conversationMessages ??
              (replied && !options.missingReceipt && !delayed
                ? [
                    options.crlfReplyText
                      ? {
                          entity_type: 'message',
                          entity: { id: 11, user_id: 123, body: options.crlfReplyText },
                        }
                      : confirmedFavoriteMessage,
                  ]
                : []);
            payload = {
              id: options.wrongConversation ? 'invalid' : uuid,
              core_id_deprecated: 777,
              is_unread_by_current_user: false,
              conversation_type: options.conversationType ?? 'inquiry',
              allow_reply: options.allowReply ?? true,
              opposite_users: [{ data: { id: options.wrongRecipient ? 999 : 456 } }],
              data: {
                items: [
                  {
                    inventory_item_id: options.wrongItem ? 999 : 789,
                    ...(options.omitIsDeleted ? {} : { is_deleted: options.deleted ?? false }),
                  },
                ],
                transaction_id: '888',
                current_user_side: options.buyer ? 'buyer' : 'seller',
              },
              messages: (rawMessages as unknown[]).map((data) => ({
                id: options.wrongMessageId
                  ? '12345678-0000-4000-8000-000000000022'
                  : '12345678-0000-4000-8000-000000000011',
                sender_id: '123',
                conversation_id: uuid,
                data,
              })),
            };
          } else if (path === thread + '/replies') {
            if (options.loseReply) throw new Error('private provider response');
            replied = true;
            if (options.replyReadTokenHeader)
              responseHeaders['read-after-write-token'] = options.replyReadTokenHeader;
            payload = {
              id: '12345678-0000-4000-8000-000000000011',
              ...(options.replyConversationId !== undefined
                ? { conversation_id: options.replyConversationId }
                : {}),
              ...(options.replyMessageType !== undefined
                ? { message_type: options.replyMessageType }
                : {}),
              sender_id: options.wrongReceipt ? '999' : '123',
              ...(options.replyReadTokenBody
                ? { read_after_write_token: options.replyReadTokenBody }
                : {}),
              data: {
                content: options.crlfReplyText ?? command.text,
                ...(options.directReplyDataId !== undefined
                  ? { id: options.directReplyDataId }
                  : {}),
              },
            };
          } else if (
            options.messaging &&
            path.startsWith('https://api.vinted.de/messaging/main/')
          ) {
            payload = options.messaging(new URL(path));
          } else if (path.includes('/messaging/main/inbox')) {
            // Wie bei Vinted: Volle Seiten kündigen immer eine weitere Seite an.
            const number = Number(
              new URL(path, 'https://www.vinted.de').searchParams.get('page') ?? 1,
            );
            const total = options.inboxPages ?? 1;
            const conversations =
              number > total
                ? []
                : otherEntries(number, (id) => ({ id, opposite_user: { id: id + 100_000 } }));
            if (options.sentMessage)
              conversations[0] = { id: uuid as never, opposite_user: { id: 456 } };
            if (options.existing || options.existingOnPage === number)
              conversations[0] = { id: 10, opposite_user: { id: 456 } };
            payload = {
              conversations:
                total === 1 && !options.existing && !options.sentMessage ? [] : conversations,
              pagination: { total_pages: number + 1 },
            };
          } else if (path.endsWith('/offers')) {
            if (options.offerThrows) throw new Error('private provider response');
            payload = { code: 0, ...(options.offerId ? { offer: { id: options.offerId } } : {}) };
          } else throw new Error('Unexpected test path');
          const responseUrl =
            path === options.wrongOriginPath
              ? 'https://evil.example.test/api'
              : new URL(path, 'https://www.vinted.de').href;
          return {
            status,
            url: responseUrl,
            headers: {
              get: (name: string) => responseHeaders[name.toLowerCase()] ?? null,
            },
            json: async () => payload,
          };
        },
      }),
  } as unknown as Page;
  return { page, requests };
}
test('sends a favorite reply once and confirms the new own message', async () => {
  const { page, requests } = browser();
  const result = await sendVintedFavoriteMessage(page, '123', command, async () => undefined);
  assert.deepEqual(result, {
    outcome: 'sent',
    externalMessageId: '11',
    conversationId: '777',
    transactionId: '888',
  });
  assert.deepEqual(
    requests
      .filter((r) => r.method === 'POST')
      .map(({ path, method, body }) => ({ path, method, body })),
    [
      { path: inquiry, method: 'POST', body: { item_ids: ['789'], receiver_id: '456' } },
      {
        path: thread + '/replies',
        method: 'POST',
        body: {
          content: command.text,
          is_personal_data_sharing_check_skipped: false,
          photo_temp_uuids: [],
        },
      },
    ],
  );
});
test('nur sichere Lesefehler vor der Gesprächserstellung erlauben einen neuen Versuch', async () => {
  const { page, requests } = browser({ wrongOriginPath: '/api/v2/users/current' });
  assert.deepEqual(await sendVintedFavoriteMessage(page, '123', command, async () => undefined), {
    outcome: 'failed',
    errorCode: 'favorite_preflight_invalid_response',
  });
  assert.equal(
    requests.some((r) => r.path === inquiry),
    false,
  );
  assert.deepEqual(
    await sendVintedFavoriteOffer(
      page,
      '123',
      offerCommand,
      async () => undefined,
      async () => true,
    ),
    { outcome: 'failed', errorCode: 'favorite_preflight_invalid_response' },
  );
  assert.equal(
    requests.some((r) => r.path.endsWith('/offers')),
    false,
  );
});
test('eine laufende Verlängerung wird vor dem Versand abgewartet, Gastzugriff verlangt eine Anmeldung', async () => {
  const { page, requests } = browser({
    rejectedPath: '/api/v2/users/current',
    rejectedStatus: 403,
  });
  const renewing = Object.assign(page, { url: () => 'https://www.vinted.de/session-refresh' });
  assert.deepEqual(
    await sendVintedFavoriteMessage(renewing, '123', command, async () => undefined),
    { outcome: 'failed', errorCode: 'favorite_preflight_unavailable' },
  );
  assert.equal(requests.length, 0);
  Object.assign(page, {
    url: () => 'https://www.vinted.de/',
    context: () => ({ cookies: async () => [] }),
  });
  assert.deepEqual(await sendVintedFavoriteMessage(page, '123', command, async () => undefined), {
    outcome: 'failed',
    errorCode: 'login_required',
  });
  assert.equal(
    requests.some((r) => r.path === inquiry),
    false,
  );
});
for (const [rejectedPath, step] of [
  ['/api/v2/users/current', 'identity'],
  ['/api/v2/wardrobe/123/items?page=1&per_page=20', 'wardrobe'],
  ['https://api.vinted.de/messaging/main/inbox', 'inbox'],
  [inquiry, 'create'],
  [thread, 'conversation'],
  [thread + '/replies', 'reply'],
] as const) {
  test(`Eine Ablehnung bei ${step} bleibt ohne erneuten Versand zuordenbar`, async () => {
    const { page, requests } = browser({ rejectedPath });
    const result = await sendVintedFavoriteMessage(page, '123', command, async () => undefined);
    assert.deepEqual(result, { outcome: 'failed', errorCode: `favorite_${step}_rejected` });
    assert.equal(requests.filter((request) => request.path === rejectedPath).length, 1);
    assert.equal(
      requests.some((request) => request.path.endsWith('/replies')),
      step === 'reply',
    );
  });
}

for (const scenario of [
  'portal',
  'answered-support',
  'existing',
  'mixed',
  'foreign-message',
  'empty',
  'unread',
  'wrong-id',
  'transaction',
]) {
  test(`Favoritenprüfung mit partnerlosem Postfacheintrag: ${scenario}`, async () => {
    const id = '00000000-0000-4000-8000-000000000701';
    const { page, requests } = browser({
      messaging: (url) => {
        if (url.pathname.endsWith('/' + id)) {
          const messages =
            scenario === 'empty'
              ? []
              : scenario === 'answered-support'
                ? [
                    { entity_type: 'portal_message' },
                    { entity_type: 'message', entity: { user_id: 123 } },
                    { entity_type: 'status_message' },
                  ]
                : scenario === 'foreign-message'
                  ? [
                      { entity_type: 'portal_message' },
                      { entity_type: 'message', entity: { user_id: 456 } },
                    ]
                  : [
                      { entity_type: 'portal_message' },
                      { entity_type: scenario === 'mixed' ? 'message' : 'action_message' },
                    ];
          return {
            id: scenario === 'wrong-id' ? id.replace(/1$/, '2') : id,
            core_id_deprecated: 701,
            data: scenario === 'transaction' ? { transaction_id: 889 } : {},
            opposite_users: [],
            is_unread_by_current_user: false,
            messages: messages.map((data) => ({ conversation_id: id, data })),
          };
        }
        if (url.searchParams.get('next_cursor') === 'more')
          return {
            conversations: [
              {
                id: id.replace(/1$/, '2'),
                is_unread_by_current_user: false,
                opposite_users: [{ data: { id: scenario === 'existing' ? 456 : 888 } }],
              },
            ],
            pagination: { has_next: false },
          };
        return {
          conversations: [
            { id, is_unread_by_current_user: scenario === 'unread', opposite_users: [] },
          ],
          pagination: { has_next: true, next_cursor: 'more' },
        };
      },
    });
    const result = await sendVintedFavoriteMessage(page, '123', command, async () => undefined);
    const allowed = scenario === 'portal' || scenario === 'answered-support';
    if (allowed) assert.equal(result.outcome, 'sent');
    else if (scenario === 'existing')
      assert.deepEqual(result, { outcome: 'skipped', errorCode: 'existing_conversation' });
    else
      assert.deepEqual(result, {
        outcome: 'failed',
        errorCode: scenario === 'unread' ? 'unread_support_chat' : 'source_partial',
      });
    assert.equal(requests.filter((r) => r.method === 'POST').length, allowed ? 2 : 0);
    if (scenario === 'unread') assert.ok(!requests.some((r) => r.path.endsWith('/' + id)));
  });
}

test('Keine Antwort bei gesperrtem oder inzwischen gefülltem Gespräch', async () => {
  for (const options of [
    { allowReply: false },
    { conversationMessages: [confirmedFavoriteMessage] },
    { conversationMessages: [confirmedFavoriteMessage], conversationType: 'direct' },
  ]) {
    const { page, requests } = browser(options);
    const result = await sendVintedFavoriteMessage(page, '123', command, async () => undefined);
    assert.equal(
      result.errorCode,
      options.allowReply === false ? 'reply_not_allowed' : 'existing_conversation',
    );
    assert.equal(requests.filter((r) => r.path.endsWith('/replies')).length, 0);
  }
});
test('does not interrupt an existing conversation', async () => {
  const { page, requests } = browser({ existing: true });
  assert.deepEqual(await sendVintedFavoriteMessage(page, '123', command, async () => undefined), {
    outcome: 'skipped',
    errorCode: 'existing_conversation',
  });
  assert.equal(
    requests.some((request) => request.method === 'POST'),
    false,
  );
});
test('never repeats a lost conversation creation or sends to an unconfirmed recipient', async () => {
  for (const options of [
    { loseCreation: true },
    { wrongRecipient: true },
    { wrongItem: true },
    { wrongConversation: true },
    { deleted: true },
    { buyer: true },
  ]) {
    const { page, requests } = browser(options);
    assert.equal(
      (await sendVintedFavoriteMessage(page, '123', command, async () => undefined)).outcome,
      'outcome_unknown',
    );
    assert.equal(requests.filter((request) => request.path === inquiry).length, 1);
    assert.equal(
      requests.some((request) => request.path.endsWith('/replies')),
      false,
    );
  }
});
test('Fehlende oder widersprüchliche Versandbestätigung löst keinen zweiten Versuch aus', async () => {
  const waits: number[] = [];
  for (const options of [
    { wrongReceipt: true },
    { wrongMessageId: true },
    { loseReply: true },
    { missingReceipt: true },
  ]) {
    const { page, requests } = browser(options);
    const result = await sendVintedFavoriteMessage(
      page,
      '123',
      command,
      async () => undefined,
      async (ms) => {
        waits.push(ms);
      },
    );
    assert.equal(result.outcome, 'outcome_unknown');
    assert.equal(requests.filter((r) => r.path === thread + '/replies').length, 1);
    assert.equal(
      requests.filter((r) => r.path === thread && r.method === 'GET').length,
      options.missingReceipt || options.wrongMessageId ? 5 : 1,
    );
  }
  assert.deepEqual(waits, [500, 1200, 2500, 500, 1200, 2500]);
});
test('Bestätigt verzögerte Lesekopien über Read-After-Write-Token ohne zweiten POST', async () => {
  for (const tokenOption of [
    { replyReadTokenBody: 'reply-body-token' },
    { replyReadTokenHeader: 'reply-header-token' },
  ]) {
    const waits: number[] = [];
    const { page, requests } = browser({
      ...tokenOption,
      delayedConfirmReads: 1,
    });
    const result = await sendVintedFavoriteMessage(
      page,
      '123',
      command,
      async () => undefined,
      async (ms) => {
        waits.push(ms);
      },
    );
    assert.deepEqual(result, {
      outcome: 'sent',
      externalMessageId: '11',
      conversationId: '777',
      transactionId: '888',
    });
    assert.deepEqual(waits, [500]);
    assert.equal(requests.filter((r) => r.path === thread + '/replies').length, 1);
    assert.equal(requests.filter((r) => r.path === thread && r.method === 'GET').length, 3);
  }
});
test('Akzeptiert fehlendes is_deleted und normalisierte Zeilenumbrüche', async () => {
  const multiline = { ...command, text: 'Zeile 1\r\nZeile 2' };
  const { page } = browser({
    omitIsDeleted: true,
    crlfReplyText: 'Zeile 1\nZeile 2',
  });
  const result = await sendVintedFavoriteMessage(page, '123', multiline, async () => undefined);
  assert.equal(result.outcome, 'sent');
});
test('Unterscheidet fachliches 403 FORBIDDEN im Messaging von einer Sicherheitsprüfung und fremder Origin', async () => {
  for (const [path, step] of [
    [inquiry, 'create'],
    [thread + '/replies', 'reply'],
  ] as const) {
    const { page } = browser({
      rejectedPath: path,
      rejectedStatus: 403,
      forbiddenCode: 'FORBIDDEN',
    });
    assert.deepEqual(await sendVintedFavoriteMessage(page, '123', command, async () => undefined), {
      outcome: 'failed',
      errorCode: `favorite_${step}_rejected`,
    });
  }
  const challenge = browser({
    rejectedPath: inquiry,
    rejectedStatus: 403,
    forbiddenNonJson: true,
  });
  assert.deepEqual(
    await sendVintedFavoriteMessage(challenge.page, '123', command, async () => undefined),
    {
      outcome: 'failed',
      errorCode: 'challenge_required',
    },
  );
  const wrongOrigin = browser({ wrongOriginPath: inquiry });
  assert.deepEqual(
    await sendVintedFavoriteMessage(wrongOrigin.page, '123', command, async () => undefined),
    {
      outcome: 'outcome_unknown',
      errorCode: 'invalid_response',
    },
  );
});
test('does not create a conversation when older pages already contain the recipient', async () => {
  const { page, requests } = browser({ inboxPages: 40, existingOnPage: 40 });
  assert.equal(
    (await sendVintedFavoriteMessage(page, '123', command, async () => undefined)).outcome,
    'skipped',
  );
  assert.equal(
    requests.filter((request) => request.path.includes('/messaging/main/inbox')).length,
    40,
  );
  assert.equal(
    requests.some((request) => request.method === 'POST'),
    false,
  );
});
test('scans large wardrobes and inboxes to their confirmed end', async () => {
  const { page, requests } = browser({ wardrobePages: 60, inboxPages: 60 });
  assert.equal(
    (await sendVintedFavoriteMessage(page, '123', command, async () => undefined)).outcome,
    'sent',
  );
  assert.equal(requests.filter((request) => request.path.includes('/wardrobe/')).length, 60);
  // 60 volle Seiten und die leere Folgeseite als bestätigtes Listenende.
  assert.equal(
    requests.filter((request) => request.path.includes('/messaging/main/inbox')).length,
    61,
  );
});
test('a truncated inbox cannot authorize a new automatic conversation', async () => {
  const { page, requests } = browser({ inboxPages: 151 });
  assert.deepEqual(await sendVintedFavoriteMessage(page, '123', command, async () => undefined), {
    outcome: 'failed',
    errorCode: 'source_partial',
  });
  assert.equal(
    requests.filter((request) => request.path.includes('/messaging/main/inbox')).length,
    150,
  );
  assert.equal(
    requests.some((request) => request.method === 'POST'),
    false,
  );
});
const offerCommand = {
  ...command,
  conversationId: '777',
  transactionId: '888',
  externalMessageId: '11',
  offer: { type: 'percentage' as const, value: 10 },
};
const confirmedFavoriteMessage = {
  entity_type: 'message',
  entity: { id: 11, user_id: 123, body: command.text },
};
for (const senderId of [456, 123]) {
  test(`skips the favorite offer after another message from ${senderId}`, async () => {
    for (const conversationMessages of [
      [confirmedFavoriteMessage, { id: 12, entity: { user_id: senderId, body: 'Manual contact' } }],
      [{ id: 12, entity: { user_id: senderId, body: 'Manual contact' } }, confirmedFavoriteMessage],
    ]) {
      const { page, requests } = browser({
        sentMessage: true,
        conversationMessages,
        offerId: 222,
      });
      let priceConfirmed = false;
      assert.deepEqual(
        await sendVintedFavoriteOffer(
          page,
          '123',
          offerCommand,
          async () => undefined,
          async () => {
            priceConfirmed = true;
            return true;
          },
        ),
        { outcome: 'skipped', errorCode: 'existing_conversation' },
      );
      assert.equal(priceConfirmed, false);
      assert.equal(
        requests.some((request) => request.method === 'POST'),
        false,
      );
    }
  });
}
test('rechecks the favorite conversation after server price confirmation', async () => {
  const options = {
    sentMessage: true,
    conversationMessages: [confirmedFavoriteMessage],
    offerId: 222,
  };
  const { page, requests } = browser(options);
  let priceConfirmed = false;
  const result = await sendVintedFavoriteOffer(
    page,
    '123',
    offerCommand,
    async () => undefined,
    async () => {
      priceConfirmed = true;
      options.conversationMessages.push({
        entity_type: 'message',
        entity: { id: 12, user_id: 456, body: 'Reply during server confirmation' },
      });
      return true;
    },
  );
  assert.equal(priceConfirmed, true);
  assert.deepEqual(result, { outcome: 'skipped', errorCode: 'existing_conversation' });
  assert.equal(
    requests.some((request) => request.method === 'POST'),
    false,
  );
});
test('requires server confirmation of the current offer price before posting', async () => {
  const { page, requests } = browser({ sentMessage: true });
  let checked = false;
  const result = await sendVintedFavoriteOffer(
    page,
    '123',
    offerCommand,
    async () => undefined,
    async (original, offered) => {
      checked = true;
      assert.equal(original, 2000);
      assert.equal(offered, 1800);
      return false;
    },
  );
  assert.equal(checked, true);
  assert.equal(result.outcome, 'skipped');
  assert.equal(
    requests.some((request) => request.path.endsWith('/offers')),
    false,
  );
});
test('keeps lost offer replies unknown and requires a concrete offer id', async () => {
  for (const options of [{ offerThrows: true }, {}]) {
    const { page, requests } = browser({ ...options, sentMessage: true });
    const result = await sendVintedFavoriteOffer(
      page,
      '123',
      offerCommand,
      async () => undefined,
      async () => true,
    );
    assert.equal(result.outcome, 'outcome_unknown');
    assert.equal(requests.filter((request) => request.path.endsWith('/offers')).length, 1);
  }
});
test('confirms amount and percentage offers using their concrete provider receipt', async () => {
  for (const offer of [
    { type: 'percentage' as const, value: 10 },
    { type: 'amount' as const, value: 2 },
  ]) {
    const { page, requests } = browser({ offerId: 222, sentMessage: true });
    assert.deepEqual(
      await sendVintedFavoriteOffer(
        page,
        '123',
        { ...offerCommand, offer },
        async () => undefined,
        async () => true,
      ),
      { outcome: 'sent', externalOfferId: '222' },
    );
    assert.deepEqual(requests.find((request) => request.path.endsWith('/offers'))?.body, {
      offer: { currency: 'EUR', price: '18.00' },
    });
  }
  assert.equal(favoriteOfferPriceCents(1999, { type: 'percentage', value: 10 }), 1799);
  assert.equal(favoriteOfferPriceCents(1000, { type: 'amount', value: 5.01 }), null);
});
test('requires the confirmed own favorite message before preparing an offer', async () => {
  const { page, requests } = browser();
  let checked = false;
  const result = await sendVintedFavoriteOffer(
    page,
    '123',
    offerCommand,
    async () => undefined,
    async () => {
      checked = true;
      return true;
    },
  );
  assert.equal(result.outcome, 'skipped');
  assert.equal(checked, false);
  assert.equal(
    requests.some((request) => request.path.endsWith('/offers')),
    false,
  );
});
test('stops revoked favorite actions before external reads or writes', async () => {
  const { page, requests } = browser();
  const result = await sendVintedFavoriteMessage(page, '123', command, async () => {
    throw new Error('private revoked token');
  });
  assert.deepEqual(result, { outcome: 'failed', errorCode: 'authorization_expired' });
  assert.equal(requests.length, 0);
});
test('confirms favorite reply directly from POST replies data.id without read-replica retry', async () => {
  const { page, requests } = browser({
    directReplyDataId: '78258618251',
    replyConversationId: uuid,
    replyMessageType: 'reply_plain',
    missingReceipt: true,
  });
  const result = await sendVintedFavoriteMessage(
    page,
    '123',
    command,
    async () => undefined,
    async () => {
      throw new Error('wait should not be needed when POST replies returns numeric data.id');
    },
  );
  assert.deepEqual(result, {
    outcome: 'sent',
    externalMessageId: '78258618251',
    conversationId: '777',
    transactionId: '888',
  });
  assert.equal(requests.filter((request) => request.path === thread).length, 1);
});
test('rejects unexpected message_type or mismatched conversation_id on POST replies', async () => {
  for (const options of [
    {
      directReplyDataId: '78258618251',
      replyConversationId: uuid,
      replyMessageType: 'system_notice',
    },
    {
      directReplyDataId: '78258618251',
      replyConversationId: '00000000-0000-4000-8000-000000000999',
      replyMessageType: 'reply_plain',
    },
  ]) {
    const { page } = browser(options);
    assert.deepEqual(await sendVintedFavoriteMessage(page, '123', command, async () => undefined), {
      outcome: 'outcome_unknown',
      errorCode: 'reply_unconfirmed',
    });
  }
});
test('normalizes line endings when verifying the favorite message before sending an offer', async () => {
  const multilineCommand = { ...offerCommand, text: 'Guten Morgen\r\nbesteht noch Interesse?' };
  const { page } = browser({
    offerId: 333,
    sentMessage: true,
    conversationMessages: [
      {
        entity_type: 'message',
        entity: { id: 11, user_id: 123, body: 'Guten Morgen\nbesteht noch Interesse?' },
      },
    ],
  });
  assert.deepEqual(
    await sendVintedFavoriteOffer(
      page,
      '123',
      multilineCommand,
      async () => undefined,
      async () => true,
    ),
    { outcome: 'sent', externalOfferId: '333' },
  );
});
test('reads the offer conversation from the messaging inbox and its plain replies', async () => {
  const { page, requests } = browser({
    offerId: 444,
    sentMessage: true,
    messaging: (url) => {
      if (url.pathname.endsWith('/inbox')) {
        return {
          conversations: [
            {
              id: uuid,
              is_unread_by_current_user: false,
              opposite_users: [{ data: { id: 456 } }],
            },
          ],
          pagination: { has_next: false },
        };
      }
      return {
        id: uuid,
        core_id_deprecated: 777,
        opposite_users: [{ data: { id: 456 } }],
        data: {
          items: [{ inventory_item_id: 789 }],
          transaction_id: '888',
        },
        messages: [
          {
            id: '01a27dca-9044-79ad-ba33-fabf96b05a41',
            sender_id: '123',
            message_type: 'reply_plain',
            data: { id: '11', content: offerCommand.text },
          },
        ],
      };
    },
  });
  assert.deepEqual(
    await sendVintedFavoriteOffer(
      page,
      '123',
      offerCommand,
      async () => undefined,
      async () => true,
    ),
    { outcome: 'sent', externalOfferId: '444' },
  );
  assert.ok(requests.some((request) => request.path === thread));
  assert.equal(requests.filter((request) => request.path.endsWith('/offers')).length, 1);
});
