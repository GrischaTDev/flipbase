import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';
import { BrowserSessionCommands } from '../src/browser-session-commands.ts';
import { VintedCheckoutError } from '../../../supabase/functions/_shared/vinted-buyer.mts';
import {
  executeBrowserAction,
  isolatedBrowserActions,
  validateBrowserResult,
} from '../src/isolated-browser-actions.ts';
import { MarketplaceBrowserDialog } from '../src/marketplace-browser-dialog.ts';
import { MarketplaceBrowserHttpApi } from '../src/marketplace-browser-http-api.ts';
import { MarketplaceBrowserSessionBroker } from '../src/marketplace-browser-session-broker.ts';
import {
  parseAccountActionClaim,
  SupabaseMarketplaceAccountActionStore,
} from '../src/supabase-marketplace-account-action-store.ts';
import { beforeVintedWrite } from '../src/vinted-write-authorization.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
} from '../src/vinted-browser-reader.ts';

const workspaceId = '57200000-0000-4000-8000-000000000001';
const connectionId = '57200000-0000-4000-8000-000000000002';
const userId = '57200000-0000-4000-8000-000000000003';
const sessionId = '57200000-0000-4000-8000-000000000004';
const dialogId = '57200000-0000-4000-8000-000000000005';
const workerId = '57200000-0000-4000-8000-000000000006';
const runnerId = '57200000-0000-4000-8000-000000000007';

test('gibt Käuferdaten nur mit bestätigter Kontositzung vor und nach dem Lesen frei', async () => {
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

const target = {
  itemId: '44',
  sellerId: '8',
  originalPriceCents: 1200,
  currency: 'EUR',
  conversationId: '55',
};
const offer = { ...target, kind: 'offer', priceCents: 910 };
const message = { ...target, kind: 'message', text: 'Ist die Jacke noch da?' };
const receipt = {
  outcome: 'sent' as const,
  transactionId: '73',
  conversationId: '55',
  messagingId: '01a27931-53aa-7c31-89e1-a33a69f1a71f',
  externalMessageId: '91',
};

async function buyerSession(
  t: TestContext,
  options: {
    readOnly?: boolean;
    manage?: boolean;
    owner?: boolean;
    allowed?: boolean;
    local?: boolean;
    changeVersion?: boolean;
    wrongChat?: boolean;
    fixedTarget?: boolean;
    disconnect?: boolean;
    checkout?: boolean;
    checkoutTarget?: boolean;
    deniedBuild?: boolean;
    checkoutFailure?: Error;
    expired?: boolean;
    stopFailed?: boolean;
  } = {},
) {
  const scope = { workspaceId, connectionId, userId, userAccessToken: 'fixture' };
  const writes: unknown[] = [];
  let version = 1;
  let opened = false;
  const store = new SupabaseMarketplaceAccountActionStore({
    url: 'https://db.example',
    serviceRoleKey: 'fixture',
    publishableKey: 'fixture',
    fetch: async () => {
      throw new Error('Unerwarteter externer Zugriff');
    },
  });
  store.rpc = async (name, body, token) => {
    if (name === 'marketplace_account_owner') {
      assert.equal(token, undefined);
      return options.owner === false ? workerId : userId;
    }
    assert.equal(token, scope.userAccessToken);
    if (name === 'marketplace_can_manage_cloud') return options.manage ?? true;
    assert.equal(body['p_workspace_id'], workspaceId);
    if (name === 'marketplace_can_manage') return options.manage ?? true;
    assert.equal(body['p_connection_id'], connectionId);
    if (name === 'marketplace_browser_dialog_presence') return { connected: body['p_connected'] };
    assert.equal(name, 'marketplace_read_message_permission');
    return {
      executionMode: options.local ? 'local' : 'cloud',
      allowed: options.allowed ?? true,
      authorizationVersion: version,
    };
  };
  store.finish = async () => undefined;
  store.enqueue = async () => ({ action: { id: dialogId, state: 'queued' } });
  let active = true;
  let releases = 0;
  const checkoutBroker = options.checkout
    ? new MarketplaceBrowserSessionBroker({
        leases: {
          acquire: async (scope) => ({
            scope,
            id: sessionId,
            active: true,
            expiresAt: Date.now() + 90_000,
          }),
          assertActive: async () => active,
          release: async () => {
            releases++;
          },
        },
        profiles: { resolve: async () => 'fixture' },
        recovery: { recover: async () => undefined },
        browsers: {
          open: async (_profile, start) => {
            assert.equal(start, options.checkoutTarget ? 'checkout' : undefined);
            return {
              run: async (operation) =>
                operation(
                  options.deniedBuild
                    ? { ...browser, version: () => 'checkout-browser-build' }
                    : browser,
                ),
              close: async () => {
                if (options.stopFailed) throw new Error('Nicht bestätigter Browserstopp');
              },
            };
          },
          stop: async () => undefined,
        },
      })
    : undefined;
  const dialogs = new MarketplaceBrowserDialog({
    actions: store,
    profiles: { prepare: async () => undefined },
    wake: () => undefined,
    broker: checkoutBroker ?? {
      open: async () => sessionId,
      close: async () => undefined,
      discardUnstartedAction: async () => undefined,
      handoffAccountSession: async () => undefined,
      run: async (_scope, _id, operation) => operation({ version: () => 'fixture' }),
    },
  });
  const connect = async () => {
    const stream = Object.assign(new EventEmitter(), {
      writeHead: () => undefined,
      write: () => true,
      end: () => stream.emit('close'),
    });
    await dialogs.connectPresence(scope, dialogId, stream as unknown as ServerResponse);
    return stream;
  };
  let stream = await connect();
  t.after(() => {
    stream.end();
  });
  await dialogs.requestOpen(
    scope,
    dialogId,
    options.checkoutTarget
      ? 'vinted_checkout:42:7'
      : options.fixedTarget
        ? 'wallet_payout'
        : undefined,
  );
  await dialogs.run(
    parseAccountActionClaim(
      {
        actionId: dialogId,
        claimToken: sessionId,
        workspaceId,
        connectionId,
        userId,
        workerId,
        workerEpoch: 1,
        runnerId,
        sessionId,
        expiresAt: new Date(Date.now() + 90_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
        actionKind: 'cloud_session_open',
        payload: { dialogId },
        target: { accountId: '42', externalId: null, entryId: null, entryKind: null, body: null },
      },
      workerId,
      1,
      runnerId,
    ),
  );
  assert.ok(dialogs.ownsAccountSession(scope, sessionId, '42'));
  if (options.expired) active = false;

  // Der echte isolierte Transport reicht die Freigabe vom HTTP-Auftrag bis zum Schreibzeitpunkt durch.
  const browser = isolatedBrowserActions(
    new BrowserSessionCommands({
      version: () => 'fixture',
      checkout: async (accountId, command, authorize) => {
        assert.equal(accountId, '42');
        await beforeVintedWrite(authorize);
        if (options.checkoutFailure) throw options.checkoutFailure;
        writes.push(command);
        return {
          phase: 'review',
          quote: dialogId,
          delivery: 'home',
          homeLabel: 'Hauslieferung',
          pickupLabel: null,
          itemCents: 1200,
          feeCents: 130,
          shippingCents: 320,
          balanceCents: 0,
          totalCents: 1650,
          shipping: 'DHL',
          address: 'Testadresse',
          payment: 'Karte',
          choices: [],
          canPay: true,
        };
      },
      sendBuyer: async (accountId, command, authorize) => {
        assert.equal(accountId, '42');
        await beforeVintedWrite(authorize);
        opened = true;
        if (options.changeVersion) version++;
        await beforeVintedWrite(authorize);
        writes.push(command);
        if (options.disconnect) stream.end();
        return options.wrongChat ? { ...receipt, conversationId: '56' } : receipt;
      },
    }),
  );
  const server = new MarketplaceBrowserHttpApi({
    users: { userId: async () => userId },
    readOnly: options.readOnly,
    browserDialogs: dialogs,
    accountActions: store,
    broker: checkoutBroker ?? {
      open: async () => {
        throw new Error('Unerwartete Sitzung');
      },
      close: async () => undefined,
      run: async (_scope, _id, operation) => operation(browser),
    },
  }).createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base =
    'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/marketplace-browser/sessions/';
  return {
    writes,
    releases: () => releases,
    opened: () => opened,
    reconnect: async () => {
      stream = await connect();
      assert.ok(dialogs.ownsAccountSession(scope, sessionId, '42'));
    },
    checkout: (command: unknown, accountId = '42') =>
      fetch(base + sessionId + '/buyer-checkout', {
        method: 'POST',
        headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId, connectionId, accountId, command }),
      }),
    send: (extra = {}, session = sessionId) =>
      fetch(base + session + '/buyer-send', {
        method: 'POST',
        headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          connectionId,
          accountId: '42',
          command: offer,
          ...extra,
        }),
      }),
  };
}

const open = { kind: 'open', sellerId: '11', itemId: '7', priceCents: 1200 };
test('die Kasse ohne Umweg über die Startseite lässt nur den gewählten Artikel zu', async (t) => {
  const f = await buyerSession(t, { checkout: true, checkoutTarget: true });
  const response = await f.checkout(open);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('server-timing') ?? '', /^checkout-browser;dur=\d+$/);
  assert.equal((await f.checkout({ ...open, itemId: '8' })).status, 403);
  assert.deepEqual(f.writes, [open]);
});

test('nur das Öffnen meldet einen abgelehnten Direktaufbau ohne Kontodaten', async (t) => {
  const f = await buyerSession(t, { checkout: true, checkoutTarget: true, deniedBuild: true });
  const initial = await f.checkout(open);
  assert.match(
    initial.headers.get('server-timing') ?? '',
    /^checkout-browser;dur=\d+, checkout-build-denied$/,
  );
  const next = await f.checkout({ kind: 'shipping' });
  assert.match(next.headers.get('server-timing') ?? '', /^checkout-browser;dur=\d+$/);
});

test('eine nicht bestätigte Auswahl meldet keinen Sitzungsablauf', async (t) => {
  const f = await buyerSession(t, { checkout: true, checkoutFailure: new Error('Vertraulich') });
  const result = await f.checkout({ kind: 'choose', choice: 'Google Pay' });
  assert.equal(result.status, 422);
  assert.equal((await result.json()).code, 'checkout_selection');
  assert.equal(f.releases(), 1);
});
test('meldet definierte Kassenfehler nach echter Broker-Bereinigung ohne Seiteninhalte', async (t) => {
  for (const code of [
    'checkout_navigation',
    'checkout_account',
    'checkout_item',
    'checkout_summary',
  ] as const) {
    const checkoutFailure = new VintedCheckoutError(code);
    checkoutFailure.message = 'Vertrauliche Seiteninhalte';
    const f = await buyerSession(t, { checkout: true, checkoutFailure });
    const result = await f.checkout(open);
    assert.equal(result.status, 422);
    assert.deepEqual(await result.json(), { code, error: new VintedCheckoutError(code).message });
    assert.deepEqual(f.writes, []);
    assert.equal(f.releases(), 1);
  }
});

test('unterscheidet unerwartete Kassenfehler von abgelaufenen Browsersitzungen', async (t) => {
  const checkoutFailure = new Error('Vertrauliche Seiteninhalte');
  for (const expired of [false, true]) {
    const f = await buyerSession(t, { checkout: true, checkoutFailure, expired });
    const result = await f.checkout(open);
    assert.equal(result.status, expired ? 410 : 502);
    assert.doesNotMatch(await result.text(), /Vertrauliche/);
    assert.equal(f.releases(), 1);
    assert.deepEqual(f.writes, []);
  }
});

test('gibt eine Anmeldeprüfung erst nach dem bestätigten Stopp an die Kasse zurück', async (t) => {
  for (const [checkoutFailure, code] of [
    [new VintedInteractionRequiredError(), 'vinted_interaction_required'],
    [new VintedLoginPendingError(), 'checkout_account'],
  ] as const) {
    const f = await buyerSession(t, { checkout: true, checkoutFailure });
    const result = await f.checkout(open);
    assert.equal(result.status, 422);
    assert.equal((await result.json()).code, code);
    assert.equal(f.releases(), 1);
  }
  const f = await buyerSession(t, {
    checkout: true,
    checkoutFailure: new VintedCheckoutError('checkout_navigation'),
    stopFailed: true,
  });
  const result = await f.checkout(open);
  assert.equal(result.status, 409);
  assert.doesNotMatch(await result.text(), /checkout_navigation/);
  assert.equal(f.releases(), 0);
});

test('gibt einen Fehler beim Zahlungsschritt nicht als wiederholbare Öffnung aus', async (t) => {
  const f = await buyerSession(t, {
    checkout: true,
    checkoutFailure: new VintedCheckoutError('checkout_navigation'),
  });
  const result = await f.checkout({ kind: 'pay', quote: dialogId });
  assert.equal(result.status, 410);
  assert.doesNotMatch(await result.text(), /checkout_navigation/);
  assert.deepEqual(f.writes, []);
  assert.equal(f.releases(), 1);
});

test('bindet die Kasse an Inhaber, Cloud-Berechtigung, Konto und festgelegte Schritte', async (t) => {
  const command = { kind: 'open', sellerId: '11', itemId: '7', priceCents: 1200 };
  for (const options of [{ owner: false }, { manage: false }, { readOnly: true }]) {
    const fixture = await buyerSession(t, { checkout: true, ...options });
    assert.equal((await fixture.checkout(command)).status, 403);
    assert.deepEqual(fixture.writes, []);
  }
  const fixture = await buyerSession(t, { checkout: true });
  assert.equal((await fixture.checkout(command, '43')).status, 403);
  assert.equal((await fixture.checkout({ ...command, sellerId: '42' })).status, 403);
  assert.equal((await fixture.checkout({ ...command, url: 'https://example.test/' })).status, 400);
  assert.equal((await fixture.checkout({ kind: 'pay' })).status, 400);
  assert.deepEqual(fixture.writes, []);
  const result = await fixture.checkout(command);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).totalCents, 1650);
  assert.deepEqual(fixture.writes, [command]);
});
test('erlaubt den Käuferauftrag nur für das verbundene Konto und die bestätigte Sitzung', async (t) => {
  const f = await buyerSession(t);
  for (const other of [
    { accountId: '43' },
    { workspaceId: userId },
    { connectionId: userId },
    { command: { ...offer, sellerId: '42' } },
  ]) {
    assert.equal((await f.send(other)).status, 403);
  }
  assert.equal((await f.send({}, userId)).status, 403);
  for (const invalid of [
    { command: { ...offer, kind: 'buy' } },
    { command: { ...offer, itemId: '../payout' } },
    { command: { ...message, url: 'https://example.test/' } },
    { path: '/checkout' },
  ])
    assert.equal((await f.send(invalid)).status, 400);
  assert.equal(f.opened(), false);
  assert.deepEqual(f.writes, []);
  const response = await f.send();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), receipt);
  assert.equal((await f.send({ command: message })).status, 403);
  await f.reconnect();
  assert.equal((await f.send()).status, 403);
  assert.deepEqual(f.writes, [offer]);
});

test('Leserecht allein, lokale Ausführung und ein anderer Dialogzweck erlauben keinen Versand', async (t) => {
  for (const options of [
    { readOnly: true },
    { manage: false },
    { allowed: false },
    { local: true },
    { fixedTarget: true },
  ]) {
    const f = await buyerSession(t, options);
    assert.equal((await f.send({ command: message })).status, 403);
    assert.equal(f.opened(), false);
    assert.deepEqual(f.writes, []);
  }
});

test('Versionswechsel zwischen Eröffnung und Versand sperrt den isolierten Schreibzugriff', async (t) => {
  const f = await buyerSession(t, { changeVersion: true });
  assert.equal((await f.send({ command: message })).status, 403);
  assert.equal(f.opened(), true);
  assert.deepEqual(f.writes, []);
  assert.equal((await f.send({ command: message })).status, 403);
});

test('liefert nur Belege des erwarteten Gesprächs bei weiterhin verbundener Sitzung', async (t) => {
  const valid = await buyerSession(t);
  const response = await valid.send({ command: message });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), receipt);
  assert.deepEqual(valid.writes, [message]);
  const wrong = await buyerSession(t, { wrongChat: true });
  assert.equal((await wrong.send()).status, 502);
  const closed = await buyerSession(t, { disconnect: true });
  assert.equal((await closed.send()).status, 403);
});

test('isolierter Käufertransport verwirft Kauffunktionen, Fremdziele und unvollständige Belege', async () => {
  let writes = 0;
  for (const args of [
    ['42', { ...offer, kind: 'checkout' }],
    ['42', { ...offer, path: '/pay' }],
    ['42/other', message],
    ['42', message, 'https://example.test/'],
  ]) {
    await assert.rejects(
      executeBrowserAction(
        {
          version: () => 'fixture',
          sendBuyer: async () => {
            writes++;
            return receipt;
          },
        },
        { name: 'sendBuyer', arguments: args },
        async () => undefined,
        async () => undefined,
      ),
    );
  }
  assert.equal(writes, 0);
  assert.deepEqual(
    validateBrowserResult('sendBuyer', { ...receipt, privateNote: 'privat' }),
    receipt,
  );
  for (const invalid of [
    { ...receipt, conversationId: '../1' },
    { ...receipt, messagingId: 'keine-uuid' },
    { ...receipt, transactionId: null },
    { ...receipt, externalMessageId: undefined },
    { outcome: 'paid' },
  ])
    assert.throws(() => validateBrowserResult('sendBuyer', invalid));
});
