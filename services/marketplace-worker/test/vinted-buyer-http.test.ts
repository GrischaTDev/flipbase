import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { MarketplaceBrowserHttpApi } from '../src/marketplace-browser-http-api.ts';

test('gibt Käuferdaten nur mit bestätigter Kontositzung vor und nach dem Lesen frei', async () => {
  const workspaceId = '57200000-0000-4000-8000-000000000001';
  const connectionId = '57200000-0000-4000-8000-000000000002';
  const userId = '57200000-0000-4000-8000-000000000003';
  const sessionId = '57200000-0000-4000-8000-000000000004';
  let present = true,
    disconnect = false,
    reads = 0;
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    browserDialogs: {
      async connectPresence() {
        throw new Error('unexpected');
      },
      async requestOpen() {
        throw new Error('unexpected');
      },
      ownsAccountSession(scope, session, accountId) {
        return (
          present &&
          scope.userId === userId &&
          scope.workspaceId === workspaceId &&
          scope.connectionId === connectionId &&
          session === sessionId &&
          accountId === '42'
        );
      },
    },
    broker: {
      async open() {
        throw new Error('unexpected');
      },
      async close() {
        throw new Error('unexpected');
      },
      async run(_scope, _session, operation) {
        return operation({
          version: () => 'test',
          async readBuyer(accountId, query) {
            reads++;
            assert.equal(accountId, '42');
            assert.deepEqual(query, { kind: 'orders', page: 1 });
            if (disconnect) present = false;
            return { kind: 'orders', hasMore: false, orders: [] };
          },
        });
      },
    },
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/marketplace-browser/sessions/' +
    sessionId +
    '/buyer';
  const read = (extra = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId,
        connectionId,
        accountId: '42',
        query: { kind: 'orders', page: 1 },
        ...extra,
      }),
    });
  try {
    assert.equal((await read({ accountId: '23' })).status, 403);
    assert.equal((await read({ workspaceId: userId })).status, 403);
    assert.equal(
      (await read({ query: { kind: 'item', itemId: '7', url: 'https://example.test' } })).status,
      400,
    );
    assert.equal((await read({ path: '/items/7' })).status, 400);
    assert.equal(reads, 0);
    const response = await read();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { kind: 'orders', hasMore: false, orders: [] });
    disconnect = true;
    assert.equal((await read()).status, 403);
    assert.equal((await read()).status, 403);
    assert.equal(reads, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
