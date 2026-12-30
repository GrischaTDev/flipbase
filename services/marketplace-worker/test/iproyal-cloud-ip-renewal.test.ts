import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IpRoyalCloudIpRenewal } from '../src/iproyal-cloud-ip-renewal.ts';

interface Row {
  retired_after_ban_at?: string | null;
  order_reference: string;
  expires_at?: string;
  marketplace_cloud_setups: {
    state: string;
    cloud_subscription_id?: number;
    cloud_beta_subscriptions?: {
      paid_until: string;
      cancels_at: string | null;
      subscription_status: string;
    };
  }[];
}
function fixture(
  rows: Row[],
  orders: Record<string, unknown>,
  options: {
    pendingOrders?: string[];
    toggleStatus?: number;
    paymentMethodId?: number;
    unchanged?: boolean;
  } = {},
) {
  const toggles: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const renewal = new IpRoyalCloudIpRenewal({
    token: 'private-token',
    paymentMethodId: options.paymentMethodId ?? 42,
    url: 'https://example.test',
    serviceRoleKey: 'server',
    fetch: (async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      calls.push(`${init?.method ?? 'GET'}:${url.pathname}`);
      if (url.origin === 'https://example.test') {
        assert.equal(headers.get('authorization'), 'Bearer server');
        assert.equal(init?.method ?? 'GET', 'GET');
        if (url.pathname.endsWith('/marketplace_cloud_ips')) {
          assert.match(url.searchParams.get('select') ?? '', /retired_after_ban_at/);
          return Response.json(rows.map((row) => ({ retired_after_ban_at: null, ...row })));
        }
        if (url.pathname.endsWith('/marketplace_cloud_ip_purchases'))
          return Response.json(
            (options.pendingOrders ?? []).map((provider_order_id) => ({ provider_order_id })),
          );
        throw new Error('Unexpected database request');
      }
      assert.equal(url.origin, 'https://apid.iproyal.com');
      assert.equal(headers.get('x-access-token'), 'private-token');
      if (init?.method === 'POST') {
        assert.equal(url.pathname, '/v1/reseller/orders/toggle-auto-extend');
        const request = JSON.parse(String(init.body));
        toggles.push(request);
        if (!options.unchanged && !options.toggleStatus)
          orders[request.order_id] = order(request.order_id, request.is_enabled);
        return Response.json({}, { status: options.toggleStatus ?? 200 });
      }
      const current = orders[url.pathname.split('/').at(-1) ?? ''];
      return current ? Response.json(current) : Response.json({}, { status: 404 });
    }) as typeof fetch,
  });
  return { renewal, toggles, calls };
}
function order(id: number, isEnabled: boolean, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: 'confirmed',
    is_test: false,
    product_name: 'ISP Dedicated',
    expire_date: '2027-01-03 14:30:00',
    plan_name: '30 Days',
    quantity: 1,
    auto_extend_settings: { is_enabled: isEnabled, payment_type: 'card', card_id: 42 },
    ...overrides,
  };
}
const used = [{ state: 'completed' }];
const released = [{ state: 'cancelled' }];

test('a released IP stops renewing and a reused IP renews again', async () => {
  const { renewal, toggles } = fixture(
    [
      { order_reference: '101', marketplace_cloud_setups: released },
      { order_reference: '102', marketplace_cloud_setups: [...released, { state: 'login' }] },
      { order_reference: '103', marketplace_cloud_setups: used },
      { order_reference: '104', marketplace_cloud_setups: [] },
    ],
    {
      '101': order(101, true),
      '102': order(102, false),
      '103': order(103, true),
      '104': order(104, false),
    },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 1, disabled: 1, failed: 0 });
  assert.deepEqual(renewal.status('101'), {
    renewal: false,
    paidUntil: '2027-01-03',
    tariffCents: null,
  });
  assert.deepEqual(toggles, [
    { order_id: 101, is_enabled: false },
    { order_id: 102, is_enabled: true, payment_type: 'card', card_id: 42 },
  ]);
});

test('Ausmusterung hat Vorrang vor Bestellung und laufenden Verbindungen', async () => {
  const { renewal, toggles } = fixture(
    [
      {
        order_reference: '106',
        retired_after_ban_at: '2026-12-07',
        marketplace_cloud_setups: used,
      },
      {
        order_reference: '107',
        retired_after_ban_at: '2026-12-07',
        marketplace_cloud_setups: released,
      },
      { order_reference: '108', marketplace_cloud_setups: [...released, ...used] },
    ],
    { '106': order(106, true), '107': order(107, false), '108': order(108, true) },
    { pendingOrders: ['107'] },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 1, failed: 0 });
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 0, failed: 0 });
  assert.deepEqual(toggles, [{ order_id: 106, is_enabled: false }]);
});

test('eine erfolgreiche Antwort mit unverändertem Anbieterstand bleibt ein Fehler', async () => {
  const { renewal } = fixture(
    [{ order_reference: '109', marketplace_cloud_setups: released }],
    { '109': order(109, true) },
    { unchanged: true },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 0, failed: 1 });
});

test('pending cleanup stops renewal even without a subscription record', async () => {
  const { renewal, toggles } = fixture(
    [{ order_reference: '105', marketplace_cloud_setups: [{ state: 'cleanup_pending' }] }],
    { '105': order(105, true) },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 1, failed: 0 });
  assert.equal(toggles[0]?.['is_enabled'], false);
});

test('a bought IP that still waits for its account keeps renewing', async () => {
  const { renewal, toggles } = fixture(
    [{ order_reference: '201', marketplace_cloud_setups: [] }],
    { '201': order(201, true) },
    { pendingOrders: ['201'] },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 0, failed: 0 });
  assert.deepEqual(toggles, []);
});

test('unknown, foreign or unclear orders are never changed', async () => {
  const { renewal, toggles, calls } = fixture(
    [
      { order_reference: 'order-manual', marketplace_cloud_setups: released },
      { order_reference: '301', marketplace_cloud_setups: released },
      { order_reference: '302', marketplace_cloud_setups: released },
      { order_reference: '303', marketplace_cloud_setups: released },
      { order_reference: '304', marketplace_cloud_setups: released },
      { order_reference: '305', marketplace_cloud_setups: released },
    ],
    {
      '301': order(301, true, { product_name: 'Residential' }),
      '302': order(302, true, { is_test: true }),
      '303': order(303, true, { auto_extend_settings: null }),
      '304': order(999, true),
      '305': order(305, true, { status: 'unpaid' }),
    },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 0, failed: 5 });
  assert.deepEqual(toggles, []);
  assert.ok(!calls.some((call) => call.includes('order-manual')));
});

test('a rejected change is reported and does not stop the remaining orders', async () => {
  const { renewal, toggles } = fixture(
    [
      { order_reference: '401', marketplace_cloud_setups: released },
      { order_reference: '402', marketplace_cloud_setups: released },
    ],
    { '401': order(401, true), '402': order(402, true) },
    { toggleStatus: 422 },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 0, disabled: 0, failed: 2 });
  assert.equal(toggles.length, 2);
});

test('an unreadable inventory changes nothing and exposes no provider details', async () => {
  const renewal = new IpRoyalCloudIpRenewal({
    token: 'private-token',
    paymentMethodId: 42,
    url: 'https://example.test',
    serviceRoleKey: 'server',
    fetch: (async () => Response.json({ secret: 'private' }, { status: 500 })) as typeof fetch,
  });
  await assert.rejects(renewal.reconcile(), (failure: unknown) => {
    assert.ok(failure instanceof Error && !failure.message.includes('private'));
    return true;
  });
});

test('bezahlte Cloud-Plätze verlängern nur zur Deckung der gebuchten Zeit', async () => {
  const expiry = new Date(Date.now() + 86400000).toISOString();
  const paid = new Date(Date.now() + 2 * 86400000).toISOString();
  const row = (id: string, end: string, cancel: string | null): Row => ({
    order_reference: id,
    expires_at: expiry,
    marketplace_cloud_setups: [
      {
        state: 'completed',
        cloud_subscription_id: 1,
        cloud_beta_subscriptions: {
          paid_until: end,
          cancels_at: cancel,
          subscription_status: 'active',
        },
      },
    ],
  });
  const { renewal, toggles } = fixture(
    [row('501', paid, null), row('502', paid, expiry), row('503', expiry, null)],
    { '501': order(501, false), '502': order(502, true), '503': order(503, true) },
  );
  assert.deepEqual(await renewal.reconcile(), { enabled: 1, disabled: 2, failed: 0 });
  assert.deepEqual(
    toggles.map((toggle) => toggle['order_id']),
    [501, 502, 503],
  );
});

test('costSummary fasst laufende 30-Tage-Tarife und nächste Verlängerungen in USD-Cent zusammen', async () => {
  const tariff = (id: number, renew: boolean, price: number, expire = '2099-01-03') =>
    order(id, renew, {
      expire_date: expire + ' 14:30:00',
      auto_extend_settings: {
        is_enabled: renew,
        product_plan: { name: '30 Days', price, discount_percent: 0 },
      },
    });
  const rows: Row[] = [101, 102, 103].map((id) => ({
    order_reference: String(id),
    expires_at: id === 103 ? '2000-01-01T00:00:00Z' : '2099-01-03T14:30:00Z',
    marketplace_cloud_setups: id === 101 ? used : released,
  }));
  const { renewal } = fixture(rows, {
    '101': tariff(101, true, 4),
    '102': tariff(102, false, 4.25),
    '103': tariff(103, false, 4, '2000-01-01'),
  });
  // Vor dem Abgleich sind laufende Verträge noch unvollständig.
  assert.deepEqual(renewal.costSummary(rows), {
    activeContracts: 0,
    renewingContracts: 0,
    totalCents: null,
    nextRenewalCents: null,
    incomplete: true,
  });
  await renewal.reconcile();
  assert.deepEqual(renewal.status('101'), {
    renewal: true,
    paidUntil: '2099-01-03',
    tariffCents: 400,
  });
  assert.deepEqual(renewal.costSummary(rows), {
    activeContracts: 2,
    renewingContracts: 1,
    totalCents: 825,
    nextRenewalCents: 400,
    incomplete: false,
  });
});

test('costSummary meldet unbekannte Gesamtsumme bei unklarem Tarif, behält aber bekannte Verlängerungen', async () => {
  const tariff = (id: number, renew: boolean, price: number) =>
    order(id, renew, {
      expire_date: '2099-01-03 14:30:00',
      auto_extend_settings: {
        is_enabled: renew,
        product_plan: { name: '30 Days', price, discount_percent: 0 },
      },
    });
  const rows: Row[] = [201, 202].map((id) => ({
    order_reference: String(id),
    expires_at: '2099-01-03T14:30:00Z',
    marketplace_cloud_setups: id === 201 ? used : released,
  }));
  const { renewal } = fixture(rows, {
    '201': tariff(201, true, 4),
    '202': tariff(202, false, 0.001),
  });
  await renewal.reconcile();
  assert.deepEqual(renewal.costSummary(rows), {
    activeContracts: 2,
    renewingContracts: 1,
    totalCents: null,
    nextRenewalCents: 400,
    incomplete: false,
  });
});
