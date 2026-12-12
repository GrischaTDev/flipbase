import assert from 'node:assert/strict';
import { createClient } from 'npm:@supabase/supabase-js@2.119.0';
import {
  cancellationReceipt,
  parseCancellation,
  parseWithdrawal,
  receiveContractRequest,
  withdrawalReceipt,
} from './public-contract-requests.ts';

const minimal = {
  requestId: '4bf9eeb2-3d74-4d58-a55c-95efef5ad13e',
  email: 'kunde@example.test',
  kind: 'ordinary',
  contractDetails: '',
  reason: '',
  requestedEnd: '',
};

Deno.test('Öffentliche Kündigung benötigt neben der E-Mail keine Vertragsnummer', () => {
  const declaration = parseCancellation(minimal)!;
  assert.equal(declaration.email, minimal.email);
  assert.equal(declaration.requested_end, null);
  const receipt = cancellationReceipt({
    ...declaration,
    received_at: '2026-12-08T19:51:00Z',
    receipt_sent_at: null,
    operator_notified_at: null,
  });
  assert.match(receipt, /Jetzt kündigen/u);
  assert.match(receipt, /20:51:00/u);
  assert.match(receipt, /Zum frühestmöglichen Zeitpunkt/u);
});

Deno.test('Außerordentliche Kündigung enthält den gewünschten Termin und Kündigungsgrund', () => {
  const declaration = parseCancellation({
    ...minimal,
    kind: 'extraordinary',
    fullName: '  Anna Beispiel ',
    requestedEnd: '2026-12-15',
    reason: 'Wichtiger Grund',
  })!;
  const receipt = cancellationReceipt({
    ...declaration,
    received_at: '2026-12-08T19:51:00Z',
    receipt_sent_at: null,
    operator_notified_at: null,
  });
  assert.match(receipt, /15\.12\.2026/u);
  assert.match(receipt, /Wichtiger Grund/u);
  assert.match(receipt, /Name: Anna Beispiel/u);
  assert.equal(parseCancellation({ ...minimal, fullName: 'Anna\nBeispiel' }), null);
  assert.equal(parseCancellation({ ...minimal, requestedEnd: '2026-02-31' }), null);
  assert.equal(parseCancellation({ ...minimal, email: 'a@a.test,b@b.test' }), null);
});

Deno.test('Die Eingangsbestätigung folgt erst auf den gespeicherten Eingang', async () => {
  const saved = {
    ...parseCancellation(minimal)!,
    received_at: '2026-12-08T19:51:00Z',
    receipt_sent_at: null,
    operator_notified_at: null,
  };
  let fail = true;
  const methods: string[] = [];
  const db = createClient('http://db.example.test', 'test-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        assert.match(String(input), /subscription_cancellations/u);
        methods.push(init?.method ?? 'GET');
        if (init?.method === 'POST') {
          assert.equal(JSON.parse(String(init.body)).request_id, minimal.requestId);
          return fail
            ? Response.json({ message: 'unavailable' }, { status: 503 })
            : new Response(null, { status: 201 });
        }
        if (init?.method === 'PATCH') {
          return Response.json([], { status: 200 });
        }
        return Response.json(saved);
      },
    },
  });
  const request = (body: unknown) =>
    new Request('https://api.example.test/cloud-billing/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  assert.equal((await receiveContractRequest(request({}), db, 'cancel')).status, 400);
  assert.deepEqual(methods, []);
  await assert.rejects(() => receiveContractRequest(request(minimal), db, 'cancel'));
  assert.deepEqual(methods, ['POST']);
  fail = false;
  const accepted = await receiveContractRequest(request(minimal), db, 'cancel');
  assert.equal(accepted.status, 202);
  assert.match(accepted.body.receipt ?? '', /Eingang/u);
  assert.deepEqual(methods, ['POST', 'POST', 'GET', 'PATCH']);
  assert.equal(
    (
      await receiveContractRequest(
        request({ ...minimal, email: 'other@example.test' }),
        db,
        'cancel',
      )
    ).status,
    409,
  );
});

Deno.test(
  'Widerruf benötigt einen Namen und bestätigt genau die gespeicherte Erklärung',
  async () => {
    const declaration = {
      requestId: minimal.requestId,
      email: minimal.email,
      fullName: '  Anna Beispiel  ',
      contractDetails: 'Credit-Paket vom 8. Dezember',
    };
    const parsed = parseWithdrawal(declaration)!;
    assert.equal(parseWithdrawal({ ...declaration, fullName: '   ' }), null);
    assert.equal(parseWithdrawal({ ...declaration, fullName: 'Anna\nBeispiel' }), null);
    assert.equal(parsed.full_name, 'Anna Beispiel');
    const saved = {
      ...parsed,
      received_at: '2026-12-08T19:51:00Z',
      receipt_sent_at: null,
      operator_notified_at: null,
    };
    const db = createClient('http://db.example.test', 'test-key', {
      auth: { persistSession: false },
      global: {
        fetch: async (input, init) => {
          assert.match(String(input), /subscription_withdrawals/u);
          if (init?.method === 'POST') {
            assert.deepEqual(JSON.parse(String(init.body)), parsed);
            return new Response(null, { status: 201 });
          }
          return Response.json(init?.method === 'PATCH' ? [] : saved);
        },
      },
    });
    const request = () =>
      new Request('https://api.example.test/cloud-billing/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(declaration),
      });
    const first = await receiveContractRequest(request(), db, 'withdraw');
    assert.equal(first.status, 202);
    assert.equal(first.body.receipt, withdrawalReceipt(saved));
    assert.match(first.body.receipt ?? '', /Widerruf bestätigen/u);
    assert.match(first.body.receipt ?? '', /Anna Beispiel/u);
    assert.match(first.body.receipt ?? '', /Credit-Paket vom 8. Dezember/u);
    assert.doesNotMatch(first.body.receipt ?? '', /Flipbase-Abonnement/u);
    assert.match(first.body.receipt ?? '', /20:51:00/u);
    assert.deepEqual(await receiveContractRequest(request(), db, 'withdraw'), first);
  },
);
