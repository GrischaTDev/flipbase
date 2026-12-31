import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import {
  buyerOfferOptions,
  buyerOrders,
  buyerOrder,
  buyerListing,
  offerRetryAt,
  readVintedBuyer,
} from '../src/vinted-buyer-read.ts';
import {
  parseBuyerRequest,
  parseBuyerResponse,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';

const eur = (amount: string) => ({ currency_code: 'EUR', amount });
const uuid = '00000000-0000-4000-8000-000000000022';
const chat = '00000000-0000-4000-8000-000000000033';
const order = {
  id: 2,
  uuid,
  conversation_id: chat,
  buyer_id: 1,
  current_user_side: 'buyer',
  seller_id: 4,
  seller: { id: 4, login: 'anna' },
  is_suspended: false,
  completed_at: '2026-03-10T12:30:45Z',
  items: [{ item_id: 88, title: 'Jacke', price: eur('12.10') }],
  payment_data: {
    items_price: eur('12.10'),
    service_fee_price: eur('1.31'),
    shipment_price: eur('4.19'),
    total_price: eur('17.60'),
    card: 'private',
  },
  shipping_address: 'private',
};

test('übernimmt bestätigte Preise und Tageskontingent einschließlich null, ohne Rabatte zu errechnen', () => {
  const request_options = {
    min_price: eur('39'),
    max_price: eur('365.00'),
    max_offer_count: 25,
    remaining_offer_count: 0,
    offer_suggestions: [
      { label: '5 % weniger', price: eur('61.8') },
      { label: '10 % weniger', price: eur('58.50') },
    ],
  };
  assert.deepEqual(buyerOfferOptions({ request_options }, 'EUR'), {
    minCents: 3900,
    maxCents: 36500,
    remaining: 0,
    limit: 25,
    suggestions: [
      { label: '5 % weniger', priceCents: 6180 },
      { label: '10 % weniger', priceCents: 5850 },
    ],
  });
  assert.equal(buyerOfferOptions({ request_options }, 'PLN'), null);
  for (const bad of [
    { remaining_offer_count: 26 },
    { min_price: eur('1.111') },
    { max_price: eur('38.99') },
  ]) {
    assert.equal(
      buyerOfferOptions({ request_options: { ...request_options, ...bad } }, 'EUR'),
      null,
    );
  }
  assert.equal(offerRetryAt('120', 0), '1970-01-01T00:02:00.000Z');
  assert.equal(
    offerRetryAt('Wed, 21 Oct 2015 07:28:00 GMT', Date.UTC(2015, 9, 21)),
    '2015-10-21T07:28:00.000Z',
  );
  assert.equal(offerRetryAt(null), null);
  assert.equal(offerRetryAt('unbekannt'), null);
});

test('zeigt ausschließlich sichtbare Artikelfotos und die zugehörige Beschreibung', () => {
  const photo = 'https://images1.vinted.net/1.jpeg';
  const listing = {
    id: 88,
    catalog_id: 2,
    seller_id: 4,
    price: eur('12'),
    title: 'Jacke',
    photos: [
      { url: photo },
      { url: 'https://example.test/1' },
      { url: photo },
      { url: photo + '2', is_hidden: true },
      { full_size_url: photo + '3' },
    ],
    plugins: [
      { type: 'description', data: { item_id: 88, description: 'Sehr gut' } },
      { name: 'description', data: { item_id: 9, description: 'Fremd' } },
    ],
  };
  const script = (item: unknown) =>
    'self.__next_f.push(' + JSON.stringify([1, '0:' + JSON.stringify(item) + '\n']) + ')';
  assert.deepEqual(buyerListing([script(listing)], '88'), {
    images: [photo, photo + '3'],
    sellerId: '4',
    priceCents: 1200,
    currency: 'EUR',
    description: 'Sehr gut',
    title: 'Jacke',
  });
  assert.throws(() => buyerListing([script(listing)], '89'));
  assert.throws(() => buyerListing([script([listing, { ...listing, seller_id: 5 }])], '88'));
});

test('prüft Käufer, Gespräch und Bestellung und begrenzt die Rückgabe auf Einkaufsdaten', () => {
  const read = (changes = {}) => buyerOrder({ escrow_order: { ...order, ...changes } }, '2', '1');
  const response = read();
  assert.equal(response.kind, 'order');
  assert.deepEqual(response.order, {
    buyerId: '1',
    orderId: '2',
    orderUuid: uuid,
    conversationUuid: chat,
    sellerName: 'anna',
    sellerId: '4',
    currency: 'EUR',
    items: [{ itemId: '88', title: 'Jacke', priceCents: 1210 }],
    itemsCents: 1210,
    shippingCents: 419,
    feeCents: 131,
    totalCents: 1760,
    completedAt: '2026-03-10T12:30:45.000Z',
    canceledAt: null,
    suspended: false,
  });
  for (const bad of [
    { id: 1 },
    { buyer_id: 5 },
    { current_user_side: 'seller' },
    { seller_id: 1 },
    { seller_id: 2 },
    { conversation_id: 'wrong' },
    { canceled_at: 'invalid' },
  ]) {
    assert.throws(() => read(bad));
  }
  const missing = read({ payment_data: { total_price: eur('12') } });
  assert.equal(missing.kind, 'order');
  assert.equal(missing.order.feeCents, null);
  assert.throws(() =>
    parseBuyerResponse({ ...response, order: { ...response.order, itemsCents: 1.123 } }),
  );
});

test('behält den Anbieterstatus und die Seitenfolge und lehnt zusätzliche Aufträge ab', () => {
  const row = {
    escrow_order_id: 2,
    escrow_order_uuid: uuid,
    conversation_id: chat,
    transaction_id: 11,
    title: 'Jacke',
    status: 'Rückerstattet',
    transaction_user_status: 'failed',
    price: eur('12.1'),
  };
  const page = { my_orders: [row], pagination: { current_page: 1, total_pages: 2 } };
  const result = buyerOrders(page, 1);
  assert.equal(result.kind, 'orders');
  assert.equal(result.hasMore, true);
  assert.equal(result.orders[0]?.statusLabel, 'Rückerstattet');
  assert.equal(result.orders[0]?.priceCents, 1210);
  assert.throws(() => buyerOrders(page, 2));
  for (const bad of [
    { kind: 'orders', page: 0 },
    { kind: 'order', orderId: '../1' },
    { kind: 'orders', page: 1, method: 'POST' },
    { kind: 'send', itemId: '88' },
  ]) {
    assert.throws(() => parseBuyerRequest(bad));
  }
});

test('prüft das tatsächliche Konto vor und nach dem Lesen und stoppt bei einer Anfragesperre', async () => {
  const calls: string[] = [];
  let identity = 1;
  let limited = false;
  const page = {
    url: () => 'https://www.vinted.de/',
    evaluate: async (_fn: unknown, arg: unknown) => {
      if (arg === 'identify') {
        calls.push('identity');
        return { user: { id: identity, login: 'test' } };
      }
      if (typeof arg === 'string' && arg.startsWith('https://api.vinted.de/escrow-orders/')) {
        calls.push(arg);
        identity++;
        return limited ? { flipbaseRequestFailure: 'rate_limited' } : { escrow_order: order };
      }
      return false;
    },
  } as unknown as Page;
  const query = { kind: 'order', orderId: '2' } as const;
  await assert.rejects(readVintedBuyer(page, '3', query));
  assert.deepEqual(calls, ['identity']);
  calls.length = 0;
  await assert.rejects(readVintedBuyer(page, '1', query));
  const url = 'https://api.vinted.de/escrow-orders/api/v2/escrow-orders/2';
  assert.deepEqual(calls, ['identity', url, 'identity']);
  calls.length = 0;
  limited = true;
  assert.deepEqual(await readVintedBuyer(page, '2', query), {
    kind: 'rate_limited',
    retryAt: null,
  });
  assert.deepEqual(calls, ['identity', url]);
});
