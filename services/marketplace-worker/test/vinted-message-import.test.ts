import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseVintedAccountImport } from '../src/vinted-account-import.ts';
import { readVintedAccountImport, importPage } from './vinted-account-import-fixture.ts';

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
          if (path === 'conversation:456') return { conversation };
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
        if (path === 'conversation:456')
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
