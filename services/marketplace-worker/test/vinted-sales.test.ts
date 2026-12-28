import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVintedAccountImport, readVintedAccountImport } from '../src/vinted-account-import.ts';
import type { Page } from 'playwright';
import { messagingIdFor, messagingResponses } from './messaging-conversation-fixture.ts';

const observedAt = '2026-10-23T10:00:00Z';
function system(group: string, type: string, title: string, at = '2026-10-22T10:00:00Z') {
  return {
    entity_type: 'status_message',
    event_group: group,
    event_type: type,
    created_at_ts: at,
    entity: { title },
  };
}
function snapshot(
  messages: unknown[],
  transaction: Record<string, unknown> = {},
  relation: Record<string, unknown> = {},
  previous: import('../src/vinted-account-import-contracts.ts').VintedConversationVersion[] = [],
  title = '6 Artikel',
) {
  return parseVintedAccountImport(
    { id: '123', username: 'konto' },
    { user: { id: 123 } },
    [],
    [{ id: 51 }],
    [
      {
        conversation: {
          id: 51,
          item_title: title,
          transaction: { id: 71, current_user_side: 'seller', ...relation },
          messages,
        },
        transaction: {
          transaction: {
            id: 71,
            seller_id: 123,
            order: { id: 81, item_ids: [41, 42, 43, 44, 45, 46] },
            ...transaction,
          },
        },
      },
    ],
    observedAt,
    previous,
  );
}

test('übernimmt einen bestätigten Paketverkauf bereits vor dem Versand mit sämtlichen Artikelkennungen', () => {
  const sale = snapshot([system('sale', 'success', 'Verkauft')], {
    offer: { price: { amount: '40.00', currency_code: 'EUR' } },
  }).entries.find((entry) => entry.kind === 'sale');
  assert.ok(sale);
  assert.equal(sale.body['saleState'], 'sold');
  assert.deepEqual(sale.body['itemIds'], ['41', '42', '43', '44', '45', '46']);
  assert.equal(sale.body['price'], 40);
  assert.equal(sale.body['externalConversationId'], '51');
});

test('setzt einen nachweislich verschickten Verkauf auf Versendet', () => {
  const sold = system('sale', 'success', 'Verkauft');
  const shipped = {
    ...system(
      'shipment',
      'shipped_tracked',
      'Sendung wurde an Käufer verschickt.',
      '2026-10-22T11:00:00Z',
    ),
    entity_type: 'action_message',
  };
  const tracked = snapshot([sold, shipped]).entries.find((entry) => entry.kind === 'sale');
  assert.equal(tracked?.body.saleState, 'shipped');
  assert.equal(tracked?.body.saleStateAt, '2026-10-22T11:00:00.000Z');
  assert.equal(tracked?.body.occurredAt, '2026-10-22T10:00:00.000Z');
  assert.equal(tracked?.body.status, 'Versendet');
  const detail = snapshot([sold], {
    shipment: { status_title: 'Sendung verschickt und auf dem Weg!' },
    status_updated_at: '2026-10-22T09:00:00Z',
  }).entries.find((entry) => entry.kind === 'sale');
  assert.equal(detail?.body.saleState, 'shipped');
  const chatText = snapshot([sold, { ...shipped, entity_type: 'text_message' }]).entries.find(
    (entry) => entry.kind === 'sale',
  );
  assert.equal(chatText?.body.saleState, 'sold');
});

test('behält den stornierten Paketverkauf und erkennt anschließend den Vinted-Wiedereinstellbeleg', () => {
  const messages = [
    system('sale', 'success', 'Verkauft'),
    system('cancelation', 'manually', 'Bestellung storniert', '2026-10-22T11:00:00Z'),
  ];
  const cancelled = snapshot(messages).entries.find((entry) => entry.kind === 'sale');
  assert.equal(cancelled?.body['saleState'], 'cancelled');
  assert.equal(cancelled?.body['occurredAt'], '2026-10-22T10:00:00.000Z');
  const relisted = snapshot([
    ...messages,
    system(
      'cancelation',
      'reuploaded',
      'Der Artikel wurde wieder eingestellt!',
      '2026-10-22T12:00:00Z',
    ),
  ]).entries.find((entry) => entry.kind === 'sale');
  assert.equal(relisted?.externalId, cancelled?.externalId);
  assert.equal(relisted?.body['saleState'], 'relisted');
  assert.deepEqual(relisted?.body['itemIds'], cancelled?.body['itemIds']);
});

test('erkennt die beobachtete Storniermeldung im Versandereignis und ignoriert private Chattexte', () => {
  const sold = system('sale', 'success', 'Verkauft');
  const cancelled = system(
    'shipment',
    'shipment_completed',
    'Der Käufer hat die Bestellung storniert.',
    '2026-10-22T11:00:00Z',
  );
  assert.equal(
    snapshot([cancelled, sold]).entries.find((entry) => entry.kind === 'sale')?.body['saleState'],
    'cancelled',
  );
  assert.equal(
    snapshot([sold, { ...cancelled, entity_type: 'text_message' }]).entries.find(
      (entry) => entry.kind === 'sale',
    )?.body['saleState'],
    'sold',
  );
});

test('erfasst weder Käuferkonto noch widersprüchliche Verkäuferkennung als eigenen Verkauf', () => {
  const messages = [system('sale', 'success', 'Verkauft')];
  for (const [transaction, relation] of [
    [{ seller_id: 999 }, {}],
    [{}, { current_user_side: 'buyer' }],
    [{ user_side: 'buyer' }, {}],
  ] as const)
    assert.equal(
      snapshot(messages, transaction, relation).entries.some((entry) => entry.kind === 'sale'),
      false,
    );
});

test('erfindet für ein unvollständig zugeordnetes Paket keine weiteren Artikel und keinen Verkaufspreis', () => {
  const sale = snapshot([system('sale', 'success', 'Verkauft')], {
    order: {},
    item_id: 41,
    items_count: 6,
  }).entries.find((entry) => entry.kind === 'sale');
  assert.ok(sale);
  assert.deepEqual(sale.body['itemIds'], []);
  assert.equal(sale.body['itemCount'], 6);
  assert.equal(sale.body['price'], null);
});

test('ein akzeptiertes Angebot ohne Kaufbeleg erzeugt keinen Verkauf', () => {
  assert.equal(
    snapshot([system('offer', 'accepted', 'Angebot angenommen')], { order: {} }).entries.some(
      (entry) => entry.kind === 'sale',
    ),
    false,
  );
});

test('eine bestätigte Zahlung beendet einen noch zu verschickenden Verkauf nicht', () => {
  const sold = system('sale', 'success', 'Verkauft (vor dem 24 Okt. 12:00 verschicken)');
  const payment = {
    status_title: 'Zahlung abgeschlossen!',
    status_updated_at: '2026-10-22T10:00:00Z',
  };
  const shipping = { available_actions: ['order_shipping_label'] };
  const sale = snapshot([sold], payment, shipping).entries.find((entry) => entry.kind === 'sale');
  assert.equal(sale?.body['saleState'], 'sold');
  assert.equal(sale?.body['shippingLabelAction'], 'order');

  const completed = snapshot(
    [
      sold,
      system(
        'completion',
        'completed',
        'Die Bestellung wurde abgeschlossen!',
        '2026-10-23T09:00:00Z',
      ),
    ],
    payment,
  ).entries.find((entry) => entry.kind === 'sale');
  assert.equal(completed?.body['saleState'], 'completed');
  assert.equal(completed?.body['shippingLabelAction'], null);
});

test('ein später aktualisierter alter Versandstatus überschreibt keine belegte Stornierung', () => {
  const result = snapshot(
    [
      system('sale', 'success', 'Verkauft'),
      system('cancelation', 'manually', 'Bestellung storniert', '2026-10-22T11:00:00Z'),
    ],
    { status_title: 'Versendet', status_updated_at: '2026-10-22T12:00:00Z' },
  );
  assert.equal(
    result.entries.find((entry) => entry.kind === 'sale')?.body['saleState'],
    'cancelled',
  );
});

test('aktualisiert einen früher bestätigten Verkauf auch aus einem verkürzten Stornierverlauf', () => {
  const previous = {
    externalId: '51',
    sourceUpdatedAt: observedAt,
    detailCheckedAt: observedAt,
    occurredAt: observedAt,
    text: null,
    saleTransactionId: '71',
    saleSellerId: '123',
  };
  const messages = [system('cancelation', 'reuploaded', 'Der Artikel wurde wieder eingestellt!')];
  assert.equal(
    snapshot(messages, { order: {} }, {}, [previous]).entries.find((entry) => entry.kind === 'sale')
      ?.body['saleState'],
    'relisted',
  );
  assert.equal(
    snapshot(messages, { order: {} }, {}, [{ ...previous, saleTransactionId: '72' }]).entries.some(
      (entry) => entry.kind === 'sale',
    ),
    false,
  );
  assert.equal(
    snapshot(messages, { order: {} }, {}, [{ ...previous, saleSellerId: '999' }]).entries.some(
      (entry) => entry.kind === 'sale',
    ),
    false,
  );
});

test('erkennt Vinteds singulären item_count und behandelt unbekannte Pakete nicht als Einzelstück', () => {
  for (const relation of [{ item_count: 6, is_bundle: true }, { is_bundle: true }]) {
    const sale = snapshot(
      [system('sale', 'success', 'Verkauft')],
      { order: {}, item_id: 41 },
      relation,
      [],
      'Jacke',
    ).entries.find((entry) => entry.kind === 'sale');
    assert.ok(sale);
    assert.equal(sale.body['isBundle'], true);
    assert.equal(sale.body['itemCount'], 'item_count' in relation ? 6 : null);
    assert.deepEqual(sale.body['itemIds'], []);
  }
});

test('ergänzt ältere unveränderte Chats einmalig um den Verkaufsablauf und verwendet danach wieder den Cache', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(observedAt) });
  const calls: string[] = [];
  const updatedAt = '2026-10-23T09:00:00.000Z';
  const respond = messagingResponses('123', (path) => {
    calls.push(path);
    if (path.includes('/users/current')) return { user: { id: 123, login: 'konto' } };
    if (path.includes('/wardrobe/')) return { items: [], pagination: { total_pages: 1 } };
    if (path.includes('/inbox'))
      return {
        conversations: [{ id: 51, unread: false, updated_at: updatedAt }],
        pagination: { total_pages: 1 },
      };
    if (path === 'conversation:51')
      return {
        conversation: {
          id: 51,
          item_title: '6 Artikel',
          messages: [system('sale', 'success', 'Verkauft')],
          transaction: { id: 71, user_side: 'seller' },
        },
      };
    if (path.includes('/transactions/71'))
      return {
        transaction: {
          id: 71,
          seller_id: 123,
          order: { id: 81, item_ids: [41, 42, 43, 44, 45, 46] },
        },
      };
    if (path.includes('/feedbacks')) return { user_feedbacks: [], pagination: { total_pages: 1 } };
    return undefined;
  });
  const page = {
    url: () => 'https://www.vinted.de/',
    goto: async () => undefined,
    evaluate: async (_script: unknown, path: string) => respond(path),
  } as unknown as Page;
  const previous = {
    externalId: '51',
    messagingId: messagingIdFor(51),
    sourceUpdatedAt: updatedAt,
    detailCheckedAt: '2026-10-23T09:30:00.000Z',
    text: 'Verkauft',
    occurredAt: updatedAt,
  };
  const result = await readVintedAccountImport(page, async () => undefined, undefined, [previous]);
  assert.equal(result.entries.find((entry) => entry.kind === 'sale')?.body['saleState'], 'sold');
  assert.equal(
    result.entries.find((entry) => entry.kind === 'conversation')?.body['saleTrackingVersion'],
    3,
  );
  assert.ok(calls.includes('/api/v2/transactions/71'));
  calls.length = 0;
  await readVintedAccountImport(page, async () => undefined, undefined, [
    { ...previous, saleTrackingVersion: 3 },
  ]);
  assert.equal(
    calls.some((path) => path.includes('/conversations/') || path.includes('/transactions/')),
    false,
  );
});

test('liest den gebundenen Kaufbetrag aus der Gesprächstransaktion auch ohne spätere Detailantwort', () => {
  const sale = snapshot(
    [system('sale', 'success', 'Verkauft')],
    {},
    {
      offer_price: { amount: '18.00', currency_code: 'EUR' },
    },
  ).entries.find((entry) => entry.kind === 'sale');
  assert.equal(sale?.body['price'], 18);
  assert.equal(sale?.body['currencyConfirmed'], true);
});

test('unterscheidet die EUR-Vorbelegung von einer bestätigten Währung', () => {
  const sale = snapshot([system('sale', 'success', 'Verkauft')], {
    offer: { price: { amount: '18.00' } },
  }).entries.find((entry) => entry.kind === 'sale');
  assert.equal(sale?.body['price'], 18);
  assert.equal(sale?.body['currency'], 'EUR');
  assert.equal(sale?.body['currencyConfirmed'], false);
});

test('kennzeichnet den Anzeigetitel ohne Artikelbeleg', () => {
  const sale = snapshot([system('sale', 'success', 'Verkauft')], {}, {}, [], '').entries.find(
    (entry) => entry.kind === 'sale',
  );
  assert.equal(sale?.body['title'], 'Verkauf');
  assert.equal(sale?.body['titleConfirmed'], false);
});

test('verwendet einen Gesprächspreis ohne Kaufbeleg niemals als Verkauf', () => {
  assert.equal(
    snapshot(
      [],
      { order: {} },
      { offer_price: { amount: '18.00', currency_code: 'EUR' } },
    ).entries.some((entry) => entry.kind === 'sale'),
    false,
  );
});

test('erhaelt die Artikelzuordnung der gebundenen Inbox bei verkuerztem Detail', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'konto' },
    { user: { id: 123 } },
    [],
    [{ id: 51, item_id: 41, item_title: 'Bekannter Inbox-Titel' }],
    [
      {
        conversation: {
          id: 51,
          transaction: { id: 71, user_side: 'seller' },
          messages: [system('sale', 'success', 'Verkauft')],
        },
        transaction: { transaction: { id: 71, seller_id: 123, order: { id: 81 } } },
      },
    ],
    observedAt,
  );
  const sale = result.entries.find((entry) => entry.kind === 'sale');
  assert.equal(sale?.body['title'], 'Bekannter Inbox-Titel');
  assert.deepEqual(sale?.body['itemIds'], ['41']);
});

test('ordnet die Marke eines einzelnen Paketteils keinem unvollstaendigen Gesamtpaket zu', () => {
  const result = parseVintedAccountImport(
    { id: '123', username: 'konto' },
    { user: { id: 123 } },
    [{ id: 41, title: 'Teil', brand_title: 'Nike', size_title: 'M' }],
    [{ id: 51 }],
    [
      {
        conversation: {
          id: 51,
          item_title: '6 Artikel',
          transaction: { id: 71, user_side: 'seller', is_bundle: true },
          messages: [system('sale', 'success', 'Verkauft')],
        },
        transaction: {
          transaction: { id: 71, seller_id: 123, item_count: 6, order: { id: 81, item_ids: [41] } },
        },
      },
    ],
    observedAt,
  );
  const sale = result.entries.find((entry) => entry.kind === 'sale');
  assert.equal(sale?.body['brand'], null);
  assert.equal(sale?.body['size'], null);
});

test('liest Versandschein-Schritt, Versandnummer und Frist aus dem gemessenen Vinted-Ablauf', () => {
  const requestable = {
    entity_type: 'action_message',
    event_group: 'sale',
    event_type: 'success',
    created_at_ts: '2026-10-22T10:00:00Z',
    entity: {
      title: 'Verkauft (vor dem 16 Nov. 10:00 verschicken)',
      actions: [{ action: 'get_shipping_label', title: 'Versandschein anfordern', primary: true }],
    },
  };
  const fromTransaction = snapshot([requestable], { shipment: { id: 51458635363 } }).entries.find(
    (entry) => entry.kind === 'sale',
  );
  assert.equal(fromTransaction?.body['shipmentId'], '51458635363');
  const before = snapshot(
    [requestable],
    {},
    {
      shipment_id: 51458635363,
      available_actions: ['order_shipping_label', 'use_payments'],
    },
  ).entries.find((entry) => entry.kind === 'sale');
  assert.equal(before?.body['saleState'], 'sold');
  assert.equal(before?.body['shipmentId'], '51458635363');
  assert.equal(before?.body['shippingLabelAction'], 'order');
  assert.equal(before?.body['shippingDeadline'], '16 Nov. 10:00');

  const after = snapshot(
    [
      system('sale', 'success', 'Verkauft'),
      {
        entity_type: 'action_message',
        event_group: 'shipment',
        event_type: 'label_success',
        created_at_ts: '2026-10-22T11:00:00Z',
        entity: {
          title: 'Verpacken und verschicken (vor dem 16 Nov. 10:00)',
          actions: [
            { action: 'print_label', title: 'Versandschein drucken' },
            { action: 'view_delivery_instructions', title: 'Versandanleitung' },
          ],
        },
      },
    ],
    {},
    { shipment_id: 51458635363, available_actions: ['send_shipping_label', 'use_payments'] },
  ).entries.find((entry) => entry.kind === 'sale');
  assert.equal(after?.body['shippingLabelAction'], 'available');
  assert.equal(after?.body['shippingDeadline'], '16 Nov. 10:00');
});

test('bietet für stornierte Verkäufe und unbekannte Aktionen keinen Versandschein an', () => {
  const cancelled = snapshot(
    [
      system('sale', 'success', 'Verkauft'),
      system('cancelation', 'manually', 'Bestellung storniert', '2026-10-22T11:00:00Z'),
    ],
    {},
    { available_actions: ['order_shipping_label'] },
  ).entries.find((entry) => entry.kind === 'sale');
  assert.equal(cancelled?.body['shippingLabelAction'], null);
  const unknown = snapshot(
    [system('sale', 'success', 'Verkauft')],
    {},
    {
      available_actions: ['use_payments'],
    },
  ).entries.find((entry) => entry.kind === 'sale');
  assert.equal(unknown?.body['shippingLabelAction'], null);
  assert.equal(unknown?.body['shipmentId'], null);
});

test('unterscheidet Abholstation, Zustellung und Transaktionsabschluss', () => {
  const sold = system('sale', 'success', 'Verkauft');
  const held = system('shipment', 'held_at_post_office', 'Abholbereit', '2026-10-22T11:00:00Z');
  const delivered = system('delivery', 'delivered', 'Sendung zugestellt', '2026-10-22T12:00:00Z');
  const sale = (messages: unknown[]) =>
    snapshot(messages).entries.find((entry) => entry.kind === 'sale')?.body;
  assert.equal(sale([sold, held])?.shipmentStatus, 'Abholbereit');
  assert.equal(sale([sold, delivered, held])?.shipmentStatus, 'Zugestellt');
  assert.equal(sale([sold, delivered])?.saleState, 'shipped');
  assert.equal(
    sale([
      sold,
      delivered,
      system('completion', 'completed', 'Abgeschlossen', '2026-10-22T13:00:00Z'),
    ])?.saleState,
    'completed',
  );
});
