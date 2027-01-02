import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { MarketplaceBrowserHttpApi } from '../src/marketplace-browser-http-api.ts';

const workspaceId = '57200000-0000-4000-8000-000000000001',
  connectionId = '57200000-0000-4000-8000-000000000002',
  userId = '57200000-0000-4000-8000-000000000003',
  dialogId = '57200000-0000-4000-8000-000000000004';

async function openSession(body: Record<string, unknown>) {
  const opened: unknown[][] = [];
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    accountActions: {} as never,
    browserDialogs: {
      ownsAccountSession: () => false,
      connectPresence: async () => {
        throw new Error('must not connect');
      },
      requestOpen: async (...values: unknown[]) => {
        opened.push(values.slice(1));
        return { action: { id: dialogId, state: 'queued' } };
      },
    },
    broker: {
      open: async () => {
        throw new Error('must not open directly');
      },
      close: async () => undefined,
      run: async () => {
        throw new Error('must not run');
      },
    },
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/marketplace-browser/sessions`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId, connectionId, dialogId, requestId: dialogId, ...body }),
      },
    );
    return { status: response.status, opened };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('the account dialog accepts only fixed account page targets', async () => {
  assert.deepEqual(await openSession({}), { status: 202, opened: [[dialogId]] });
  assert.deepEqual(await openSession({ target: 'wallet_payout' }), {
    status: 202,
    opened: [[dialogId, 'wallet_payout']],
  });
  assert.deepEqual(await openSession({ target: 'username_change' }), {
    status: 202,
    opened: [[dialogId, 'username_change']],
  });
  for (const target of [
    'vinted_buy:123:456',
    'vinted_preview:123:456',
    'vinted_checkout:123:456',
    'vinted_offer:123:456',
    'vinted_offer:123:456:899:1200',
  ])
    assert.deepEqual(await openSession({ target }), { status: 202, opened: [[dialogId, target]] });
  for (const target of [
    'https://www.vinted.de/wallet/payouts/new',
    'wallet',
    null,
    1,
    'vinted_buy:123:456:899',
    'vinted_buy:0:456',
    'vinted_preview:0:456',
    'vinted_preview:123:456:899',
    'vinted_preview:123:456/payment',
    'vinted_checkout:123:456/payment',
    'vinted_checkout:0:456',
    'vinted_buy:123:456?url=https://example.com',
    'vinted_offer:123:456:0:1200',
    'vinted_offer:123:456:899',
    'vinted_offer:123:456:8.99:1200',
    'vinted_offer:123:456/checkout',
  ])
    assert.deepEqual(await openSession({ target }), { status: 400, opened: [] });
});
