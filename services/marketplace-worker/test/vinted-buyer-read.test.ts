import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { checkoutAmounts } from '../src/vinted-checkout.ts';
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

test('prüft die Kassenbeträge mit und ohne Guthaben und verwirft widersprüchliche Summen', () => {
  const prices = {
    item: '5,00 €',
    fee: '0,95 €',
    shipping: '5,19 €',
    subtotal: '11,14 €',
    wallet: null,
    total: '11,14 €',
  };
  assert.deepEqual(checkoutAmounts(prices), {
    itemCents: 500,
    feeCents: 95,
    shippingCents: 519,
    balanceCents: 0,
    totalCents: 1114,
  });
  const partial = { ...prices, wallet: '− 3,00 €', total: '8,14 €' };
  assert.equal(checkoutAmounts(partial).balanceCents, 300);
  assert.equal(checkoutAmounts({ ...prices, shipping: null, total: null }).shippingCents, null);
  for (const change of [
    { wallet: '3,00 €' },
    { subtotal: '11,13 €' },
    { total: '8,15 €' },
    { fee: null },
    { fee: '0,95 $' },
    { item: '5,00 € 2,00 €' },
  ]) {
    assert.throws(() => checkoutAmounts({ ...partial, ...change }));
  }
});

const eur = (amount: string) => ({ currency_code: 'EUR', amount });
const uuid = '00000000-0000-4000-8000-000000000022';
const chat = '00000000-0000-4000-8000-000000000033';
const script = (item: unknown) =>
  'self.__next_f.push(' + JSON.stringify([1, '0:' + JSON.stringify(item) + '\n']) + ')';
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
  assert.deepEqual(buyerListing([script(listing)], '88'), {
    images: [photo, photo + '3'],
    publishedAt: null,
    sellerId: '4',
    profile: undefined,
    canBuy: null,
    canOffer: false,
    priceCents: 1200,
    currency: 'EUR',
    description: 'Sehr gut',
    title: 'Jacke',
  });
  assert.throws(() => buyerListing([script(listing)], '89'));
  assert.throws(() => buyerListing([script([listing, { ...listing, seller_id: 5 }])], '88'));
  assert.throws(() => buyerListing([script([listing, { ...listing, price: eur('14') }])], '88'));
  const published = (fields: object) =>
    buyerListing([script({ ...listing, ...fields })], '88').publishedAt;
  assert.equal(
    published({ created_at: '2025-01-01T12:00:00Z', updated_at: '2025-02-01T11:00:00Z' }),
    null,
  );
  assert.equal(published({ published_at: '2025-02-30T12:00:00Z' }), null);
  assert.equal(published({ published_at: '2999-02-01T12:00:00Z' }), null);
  assert.equal(
    published({ published_at: '2025-01-02T13:00:00+01:00' }),
    '2025-01-02T12:00:00.000Z',
  );
  assert.equal(
    published({ published_at_ts: Date.parse('2025-01-02T12:00:00Z') / 1000 }),
    '2025-01-02T12:00:00.000Z',
  );
});

test('liest Zusatzbilder und das zum Artikel gehörende Verkäuferprofil aus dem aktuellen Seitendokument', () => {
  const picture = 'https://images1.vinted.net/1.jpeg';
  const data = {
    item_id: '88',
    seller_id: '4',
    name: 'profil',
    photo: { url: picture },
    feedback_reputation: 0.96,
    feedback_count: 81,
  };
  const item = {
    id: '88',
    catalog_id: '1453',
    seller_id: '4',
    title: 'Jacke',
    price: eur('12'),
    photos: [{ url: picture }, { url: picture + '2' }],
    plugins: [{ type: 'user_info_header', data }],
  };
  const read = () =>
    buyerListing(
      [
        'self.__next_f.push(' +
          JSON.stringify([1, '5:X\n33:X\n5:C\n33:300\n33:C\n160:' + JSON.stringify(item) + '\n']) +
          ')',
      ],
      '88',
    );
  assert.deepEqual(read().profile, {
    sellerName: 'profil',
    sellerAvatarUrl: picture,
    sellerRating: 4.8,
    sellerReviews: 81,
  });
  assert.deepEqual(read().images, [picture, picture + '2']);
  data.seller_id = '22';
  assert.equal(read().profile, undefined);
  data.seller_id = '4';
  data.item_id = '87';
  assert.equal(read().profile, undefined);
  item.catalog_id = '1.23';
  assert.throws(read);
});

test('liest Vinteds eindeutige Altersangabe ohne Zeitstempel und stoppt bei 429 vor dem Profil', async () => {
  const calls: string[] = [];
  let limited = false;
  let age = ['11 Min.'];
  let avatar = { url: 'https://images1.vinted.net/avatar', is_hidden: false };
  const item = {
    id: 88,
    catalog_id: 2,
    seller_id: 4,
    title: 'Jacke',
    price: eur('12'),
    photos: [],
    plugins: [],
  };
  const page = {
    url: () => 'https://www.vinted.de/items/88-jacke',
    goto: async () => ({ status: () => 200, ok: () => true }),
    locator: (selector: string) => ({
      waitFor: async () => undefined,
      allTextContents: async () =>
        selector === 'script:not([src])'
          ? [script(item)]
          : selector === '[data-testid="item-attributes-upload_date"] [itemprop="upload_date"]'
            ? age
            : [],
    }),
    getByRole: () => ({ isEnabled: async () => true }),
    getByText: () => ({ first: () => ({ textContent: async () => null }) }),
    waitForResponse: async () =>
      limited ? { ok: () => false, status: () => 429, headerValue: async () => null } : null,
    evaluate: async (_fn: unknown, arg: unknown) => {
      if (typeof arg !== 'string') return false;
      calls.push(arg);
      return arg === 'identify'
        ? { user: { id: 1, login: 'anna' } }
        : { user: { id: 4, login: 'seller', photo: avatar } };
    },
  } as unknown as Page;
  const read = () => readVintedBuyer(page, '1', { kind: 'item', itemId: '88' });
  const current = await read();
  assert.equal(current.kind, 'item');
  assert.equal(current.item.publicationAgeLabel, '11 Min.');
  assert.equal(current.item.publishedAt, null);
  assert.equal(current.item.sellerId, '4');
  assert.equal(current.item.sellerAvatarUrl, avatar.url);
  assert.deepEqual(calls, ['identify', '/api/v2/users/4', 'identify']);
  avatar = { ...avatar, is_hidden: true };
  for (age of [[], ['1 h', '2 Tagen'], ['Andere Angabe']]) {
    const result = await read();
    assert.equal(result.kind, 'item');
    assert.equal(result.item.publicationAgeLabel, null);
    assert.equal(result.item.sellerAvatarUrl, null);
    avatar = { url: 'https://images.vinted.net.invalid/avatar', is_hidden: false };
  }
  calls.length = 0;
  limited = true;
  assert.deepEqual(await read(), { kind: 'rate_limited', retryAt: null });
  assert.deepEqual(calls, ['identify']);
});

test('prüft Käufer, Gespräch und Bestellung und begrenzt die Rückgabe auf Einkaufsdaten', () => {
  const read = (changes = {}) => buyerOrder({ escrow_order: { ...order, ...changes } }, '2', '1');
  const response = read();
  assert.equal(response.kind, 'order');
  assert.deepEqual(response.order, {
    buyerId: '1',
    transactionId: null,
    paidAt: null,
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

test('bestätigt eine Abbuchung nur für die zugehörige Käufertransaktion', () => {
  const debit = '2025-03-10T12:30:45Z';
  const transaction = {
    id: 11,
    buyer_id: 1,
    seller_id: 4,
    user_side: 'buyer',
    escrow_order_id: 2,
    debit_processed_at: debit,
  };
  const read = (changes: object) => {
    const response = buyerOrder(
      { escrow_order: { ...order, completed_at: null, transaction_id: 11, ...changes } },
      '2',
      '1',
    );
    assert.equal(response.kind, 'order');
    return response.order;
  };
  const result = read({ transaction });
  assert.equal(result.transactionId, '11');
  assert.equal(result.paidAt, '2025-03-10T12:30:45.000Z');
  assert.equal(read({ debit_processed_at: debit }).paidAt, result.paidAt);
  assert.equal(read({}).paidAt, null);
  assert.equal(read({ debit_processed_at: debit, transaction_id: null }).paidAt, null);
  assert.equal(read({ transaction, is_suspended: true }).paidAt, null);
  assert.equal(read({ transaction, canceled_at: debit }).paidAt, null);
  assert.equal(read({ debit_processed_at: '2999-01-01T00:00:00Z' }).paidAt, null);
  assert.equal(read({ transaction, debit_processed_at: '2025-03-10T12:31:45Z' }).paidAt, null);
  for (const mismatch of [
    { id: 12 },
    { buyer_id: 2 },
    { seller_id: 1 },
    { buyer: { id: 5 } },
    { seller: { id: 3 } },
    { user_side: 'seller' },
    { escrow_order_id: 1 },
  ]) {
    assert.throws(() => read({ transaction: { ...transaction, ...mismatch } }));
  }
  assert.throws(() =>
    parseBuyerResponse({ kind: 'order', order: { ...result, transactionId: null } }),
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
