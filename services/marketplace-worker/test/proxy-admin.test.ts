import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { proxyAdmin } from '../src/proxy-admin.ts';

const actor = randomUUID();
const buy = { action: 'buy', owner: randomUUID(), requestId: randomUUID(), price: 460 };
function fixture(outcome: 'success' | 'purchase_pending' | 'purchase_failed' = 'success') {
  const calls: string[] = [];
  const ip = '192.0.2.21';
  const options: Parameters<typeof proxyAdmin>[0] = {
    url: 'https://test.invalid',
    serviceRoleKey: 'private',
    networks: {
      resolve: () => ({
        kind: 'proxy',
        server: 'http://' + ip + ':9000',
        username: 'private',
        password: 'secret',
      }),
    },
    fetch: async (_, init) => {
      const { p_action, p_args, p_actor } = JSON.parse(String(init?.body));
      assert.equal(p_actor, actor);
      calls.push(p_action);
      if (p_action === 'ordered') assert.equal(p_args.orderId, '887');
      if (p_action === 'list')
        return Response.json({
          history: [],
          ips: [
            {
              id: 2,
              network_id: 'private',
              verified_at: '2026-01-01',
              exit_ip_fingerprint: createHash('sha256').update(ip).digest('hex'),
              order_reference: '887',
              password: 'secret',
              accounts: [],
            },
          ],
        });
      return Response.json({});
    },
    renewal: {
      status: () => ({ renewal: true, paidUntil: '2099-01-03', tariffCents: 400 }),
      reconcile: async () => ({ enabled: 0, disabled: 0, failed: 0 }),
      costSummary: () => ({
        activeContracts: 1,
        renewingContracts: 1,
        totalCents: 400,
        nextRenewalCents: 400,
        incomplete: false,
      }),
    },
    purchase: {
      quote: async () => ({
        priceCents: 460,
        selection: { productId: 3, planId: 1, locationId: 2 },
      }),
      submit: async (selection, renew) => {
        calls.push('submit');
        assert.equal(renew, false);
        assert.equal(selection.productId, 3);
        return outcome === 'success' ? { orderId: '887' } : outcome;
      },
    },
  };
  return { options, calls };
}
test('only a verified address and renewal state leave the worker', async () => {
  const { options } = fixture();
  const result = await proxyAdmin(options, actor, { action: 'list' });
  assert.doesNotMatch(JSON.stringify(result), /private|secret|887|fingerprint|network_id/);
  assert.match(JSON.stringify(result), /192\.0\.2\.21/);
  assert.deepEqual(result['costs'], {
    activeContracts: 1,
    renewingContracts: 1,
    totalCents: 400,
    nextRenewalCents: 400,
    incomplete: false,
  });
  const ips = result['ips'] as Record<string, unknown>[];
  assert.equal(ips[0]?.['tariffCents'], 400);
});
test('price change, missing confirmation and internal operations never submit orders', async () => {
  const { options, calls } = fixture();
  for (const input of [
    { ...buy, price: 420 },
    { ...buy, requestId: null },
    { ...buy, action: 'ordered' },
    { ...buy, action: 'replace', source: 1 },
  ]) {
    assert.ok((await proxyAdmin(options, actor, input))['error']);
  }
  assert.deepEqual(calls, []);
  options.fetch = async () => new Response('', { status: 409 });
  await assert.rejects(proxyAdmin(options, actor, buy));
  assert.deepEqual(calls, []);
});
test('payment follows a durable claim and an unknown response never releases it', async () => {
  for (const outcome of ['success', 'purchase_pending', 'purchase_failed'] as const) {
    const { options, calls } = fixture(outcome);
    await proxyAdmin(options, actor, buy);
    assert.deepEqual(calls, [
      'buy',
      'submit',
      ...(outcome === 'success' ? ['ordered'] : outcome === 'purchase_failed' ? ['failed'] : []),
    ]);
  }
});
