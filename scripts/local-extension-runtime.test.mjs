import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { parseLocalExtensionRequest } from '../supabase/functions/_shared/marketplace-local-extension-contracts.ts';

const require = createRequire(import.meta.url);
require('../tools/flipbase-extension/vinted-local-inbox-events.js');
const core = require('../tools/flipbase-extension/vinted-local-core.js');
const vintedListing = require('../tools/flipbase-extension/vinted-listing-runtime.js');

test('publication creation dates agree in local and cloud import without guessing from photo or edit times', async () => {
  const { parseVintedAccountImport } =
    await import('../services/marketplace-worker/src/vinted-account-import.ts');
  const identity = { id: '123', username: 'testkonto' };
  const profile = { user: { id: 123, login: 'testkonto' } };
  const observedAt = '2026-10-15T10:00:00Z';
  const values = [
    { created_at_ts: 1790850600 },
    { created_at: '2026-10-01T12:30:00+02:00' },
    { created_at_ts: '1790850600000' },
    { updated_at: '2026-10-14T10:00:00Z' },
    { created_at: '2026-02-30T12:00:00Z' },
    { created_at_ts: 1e30 },
    { created_at_ts: '2027-10-01T10:00:00Z' },
  ].map((value, index) => ({ id: 41 + index, user_id: 123, title: 'Artikel', ...value }));
  const local = core.parseSnapshot(identity, profile, values, observedAt, true);
  const cloud = parseVintedAccountImport(identity, profile, values, [], [], observedAt);
  const dates = (snapshot) =>
    snapshot.entries
      .filter((entry) => entry.kind === 'publication')
      .map((entry) => entry.body.createdAt);
  const expected = [
    '2026-10-01T10:30:00.000Z',
    '2026-10-01T10:30:00.000Z',
    '2026-10-01T10:30:00.000Z',
    null,
    null,
    null,
    null,
  ];
  assert.deepEqual(dates(local), expected);
  assert.deepEqual(dates(cloud), expected);
  for (const snapshot of [local, cloud]) {
    const publications = snapshot.entries.filter((entry) => entry.kind === 'publication');
    assert.ok(publications.every((entry) => entry.body.occurredAt === null));
    assert.deepEqual(
      publications.map((entry) => entry.sortAt),
      expected.map((date) => date ?? '1970-01-01T00:00:00.000Z'),
    );
  }
});

test('local and cloud wardrobe states require explicit provider evidence and preserve drafts', async () => {
  const { parseVintedAccountImport } =
    await import('../services/marketplace-worker/src/vinted-account-import.ts');
  const identity = { id: '123', username: 'testkonto' };
  const profile = { user: { id: 123, login: 'testkonto' } };
  const observedAt = '2026-10-15T10:00:00Z';
  const cases = [
    [{ is_draft: true }, 'draft'],
    [
      { is_draft: true, is_hidden: true, is_closed: true, is_visible: true, is_reserved: true },
      'draft',
    ],
    [{ is_hidden: true, is_visible: true, is_reserved: true }, 'hidden'],
    [{ is_reserved: true, is_visible: true }, 'reserved'],
    [{ is_reserved: true, is_visible: false }, 'reserved'],
    [{ is_visible: true }, 'active'],
    [{ is_draft: false, is_hidden: false, is_visible: true, is_reserved: false }, 'active'],
    [{ is_visible: false }, 'unknown'],
    [
      {
        is_draft: false,
        is_hidden: false,
        is_reserved: false,
        is_closed: false,
        is_processing: false,
      },
      'active',
    ],
    [
      {
        is_draft: false,
        is_hidden: false,
        is_reserved: false,
        is_closed: false,
        is_processing: true,
      },
      'processing',
    ],
    [
      {
        is_draft: false,
        is_hidden: true,
        is_reserved: false,
        is_closed: false,
        is_processing: false,
        item_alert_type: 'delayed_publication',
      },
      'processing',
    ],
    [
      {
        is_draft: false,
        is_hidden: false,
        is_reserved: false,
        is_closed: false,
        is_processing: false,
        is_visible: false,
      },
      'unknown',
    ],
    [{ is_draft: false, is_hidden: false, is_reserved: false, is_closed: false }, 'unknown'],
    [{ is_draft: 'true', is_visible: true }, 'unknown'],
    [{ is_visible: 'true' }, 'unknown'],
    [{ status: 'active' }, 'unknown'],
    [{}, 'unknown'],
  ];
  const values = cases.map(([flags], index) => ({
    id: 41 + index,
    user_id: 123,
    title: 'Artikel',
    ...flags,
  }));
  const local = core.parseSnapshot(identity, profile, values, observedAt, true);
  const cloud = parseVintedAccountImport(identity, profile, values, [], [], observedAt);
  for (const snapshot of [local, cloud]) {
    const publications = snapshot.entries.filter((entry) => entry.kind === 'publication');
    assert.equal(publications.length, cases.length);
    assert.deepEqual(
      publications.map((entry) => entry.body.publicationState),
      cases.map(([, state]) => state),
    );
    assert.ok(publications.every((entry) => entry.body.occurredAt === null));
    assert.ok(publications.every((entry) => entry.sortAt === '1970-01-01T00:00:00.000Z'));
  }
});

test('local import contracts accept only known publication states and nullable valid creation dates', () => {
  const scope = {
    workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    connectionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  };
  const snapshot = core.parseSnapshot(
    { id: '123', username: 'testkonto' },
    { user: { id: 123, login: 'testkonto' } },
    [{ id: 41, user_id: 123, title: 'Artikel' }],
    '2026-10-15T10:00:00Z',
    true,
  );
  const payload = (values) => ({
    action: 'import',
    ...scope,
    snapshot: {
      ...snapshot,
      entries: snapshot.entries.map((entry) =>
        entry.kind === 'publication' ? { ...entry, body: { ...entry.body, ...values } } : entry,
      ),
    },
  });
  for (const publicationState of ['active', 'reserved', 'draft', 'hidden', 'ended', 'unknown'])
    for (const createdAt of [null, '2026-10-01T10:30:00.000Z'])
      assert.ok(parseLocalExtensionRequest(payload({ publicationState, createdAt })));
  for (const publicationState of [null, 'published', 'ACTIVE', '', true, {}, 1])
    assert.equal(parseLocalExtensionRequest(payload({ publicationState })), null);
  for (const createdAt of ['', 'yesterday', '2026-02-30T10:00:00Z', 1790850600, true, {}, []])
    assert.equal(parseLocalExtensionRequest(payload({ createdAt })), null);
});
const messages = require('../tools/flipbase-extension/vinted-local-messages.js');
const scheduler = require('../tools/flipbase-extension/vinted-local-scheduler.js');

test('Trusted pairing window names the exact scope, renders plain text and requires an explicit decision', async () => {
  const html = readFileSync(
    new URL('../tools/flipbase-extension/pairing.html', import.meta.url),
    'utf8',
  );
  const script = readFileSync(
    new URL('../tools/flipbase-extension/pairing.js', import.meta.url),
    'utf8',
  );
  const dom = new JSDOM(html, {
    url: 'https://extension.test/pairing.html#nonce',
    runScripts: 'outside-only',
  });
  const closeFixture = dom.window.close.bind(dom.window);
  const calls = [];
  const scope = {
    username: '<script>hostile()</script>',
    externalAccountId: '123',
    appOrigin: 'https://app.flipbase.de',
    workspaceId: 'workspace-123',
    connectionId: 'connection-456',
  };
  dom.window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        calls.push({ ...message });
        return message.type === 'VINTED_PAIRING_READ' ? scope : true;
      },
    },
  };
  dom.window.close = () => {};
  try {
    dom.window.eval(script);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const details = dom.window.document.getElementById('details');
    assert.ok(details.textContent.includes(scope.username));
    assert.equal(details.querySelector('script'), null);
    assert.ok(details.textContent.includes(scope.workspaceId));
    assert.ok(details.textContent.includes(scope.connectionId));
    assert.deepEqual(calls, [{ type: 'VINTED_PAIRING_READ', nonce: 'nonce' }]);
    dom.window.eval(require('axe-core').source);
    const accessibility = await dom.window.axe.run(dom.window.document, {
      rules: { 'color-contrast': { enabled: false } },
    });
    assert.equal(accessibility.violations.length, 0);
    dom.window.document.getElementById('approve').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls[1], { type: 'VINTED_PAIRING_CONFIRM', nonce: 'nonce', approved: true });
  } finally {
    closeFixture();
  }
});

function accountBubbleFixture({
  status,
  identityResponse = profile,
  identityStatus = 200,
  includeWorkTab = false,
} = {}) {
  const dom = new JSDOM(
    '<!doctype html><body><main><button>Vinted verwenden</button></main></body>',
    {
      url: 'https://www.vinted.de/member/999-unrelated-profile',
      runScripts: 'outside-only',
    },
  );
  const calls = [];
  const requests = [];
  let listener;
  dom.window.Range.prototype.getClientRects = () => [];
  dom.window.FlipbaseVintedLocal = core;
  dom.window.chrome = {
    runtime: {
      id: 'extension',
      getURL: (path) => `chrome-extension://extension/${path}`,
      onMessage: { addListener: (callback) => (listener = callback) },
      sendMessage: async (message) => {
        calls.push(message);
        const storedStatus = status ?? { reserved: false, binding: null };
        const storedBinding = storedStatus.binding
          ? { ...storedStatus.binding, workspaceId }
          : null;
        if (message.type === 'VINTED_LOCAL_ACCOUNT_READINESS') {
          const state = storedBinding
            ? String(identityResponse.user.id) !== storedBinding.externalAccountId
              ? 'identity_mismatch'
              : storedBinding.state === 'linked'
                ? 'ready'
                : storedBinding.state
            : 'unbound';
          return {
            success: true,
            result: {
              state,
              workspaceId: storedBinding?.workspaceId ?? null,
              connectionId: storedBinding?.connectionId ?? null,
              externalAccountId: storedBinding?.externalAccountId ?? null,
              checkedAt: '2026-10-06T10:00:00.000Z',
              version: '1.7.0',
            },
          };
        }
        return { success: true, result: { ...storedStatus, binding: storedBinding } };
      },
    },
  };
  if (includeWorkTab)
    dom.window.eval(
      readFileSync(
        new URL('../tools/flipbase-extension/vinted-local-content.js', import.meta.url),
        'utf8',
      ),
    );
  dom.window.AbortSignal = AbortSignal;
  dom.window.fetch = async (path, options) => {
    requests.push({ path, options });
    return {
      ok: identityStatus === 200,
      status: identityStatus,
      url: 'https://www.vinted.de/api/v2/users/current',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => identityResponse,
    };
  };
  dom.window.eval(
    readFileSync(
      new URL('../tools/flipbase-extension/vinted-local-account.js', import.meta.url),
      'utf8',
    ),
  );
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    dom,
    document: dom.window.document,
    calls,
    requests,
    flush,
    readIdentity: () =>
      new Promise((resolve) =>
        listener({ type: 'VINTED_LOCAL_IDENTITY' }, { id: 'extension' }, resolve),
      ),
  };
}

test('Ordinary Vinted pages offer an accessible Flipbase bubble and authenticated account linking', async () => {
  const fixture = accountBubbleFixture();
  try {
    await fixture.flush();
    const { document, requests } = fixture;
    const toggle = document.querySelector('#flipbase-vinted-account-toggle');
    assert.ok(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(requests.length, 0, 'Loading an ordinary page must not read Vinted identity');
    toggle.click();
    await fixture.flush();
    const panel = document.querySelector('#flipbase-vinted-account-panel');
    assert.equal(panel.hidden, false);
    assert.match(panel.textContent, /maike/);
    assert.match(panel.textContent, /Noch nicht mit Flipbase verknüpft/);
    const link = panel.querySelector('[data-account-link]');
    assert.equal(link.textContent, 'Vinted-Konto verknüpfen');
    assert.equal(link.href, 'https://app.flipbase.de/marketplaces/vinted/accounts?add=local');
    assert.deepEqual(
      requests.map(({ path }) => path),
      ['/api/v2/users/current'],
    );
    assert.equal(requests[0].options.method, 'GET');
    assert.equal(requests[0].options.credentials, 'include');
    assert.equal(document.querySelector('main').hasAttribute('inert'), true);
    panel.dispatchEvent(
      new fixture.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(panel.hidden, true);
    assert.equal(document.activeElement, toggle);
  } finally {
    fixture.dom.window.close();
  }
});

test('Account bubble reports bound, expired, paused and changed identities without rebinding', async () => {
  for (const scenario of [
    { state: 'linked', current: profile, label: /Lokal verknüpft/ },
    { state: 'expired', current: profile, label: /Freigabe erneuern/ },
    { state: 'paused', current: profile, label: /Pausiert/ },
    { state: 'revoked', current: profile, label: /Nicht mehr freigegeben/ },
    {
      state: 'linked',
      current: { user: { id: 456, login: 'anderes-konto' } },
      label: /Anderes Vinted-Konto/,
    },
  ]) {
    const fixture = accountBubbleFixture({
      status: {
        reserved: false,
        binding: {
          externalAccountId: '123',
          username: 'maike',
          state: scenario.state,
          appOrigin,
          connectionId,
        },
      },
      identityResponse: scenario.current,
    });
    try {
      await fixture.flush();
      fixture.document.querySelector('#flipbase-vinted-account-toggle').click();
      await fixture.flush();
      const panel = fixture.document.querySelector('#flipbase-vinted-account-panel');
      assert.match(panel.textContent, scenario.label);
      const accountLink = panel.querySelector('[data-account-link]');
      if (scenario.current.user.id === 456) {
        assert.match(panel.textContent, /separates Browserprofil/);
        assert.match(panel.textContent, /maike/);
      }
      assert.equal(
        accountLink.href,
        `${appOrigin}/marketplaces/vinted/accounts?connectionId=${connectionId}&workspaceId=${workspaceId}`,
      );
      assert.ok(
        fixture.calls.every((message) =>
          ['VINTED_LOCAL_ACCOUNT_STATUS', 'VINTED_LOCAL_ACCOUNT_READINESS'].includes(message.type),
        ),
      );
    } finally {
      fixture.dom.window.close();
    }
  }
});

test('Missing Vinted identity never claims linkage or links a profile from the page URL', async () => {
  for (const identityStatus of [401, 403, 429, 500]) {
    const fixture = accountBubbleFixture({ identityStatus });
    try {
      await fixture.flush();
      fixture.document.querySelector('#flipbase-vinted-account-toggle').click();
      await fixture.flush();
      const panel = fixture.document.querySelector('#flipbase-vinted-account-panel');
      assert.doesNotMatch(panel.textContent, /Lokal verknüpft|999/);
      assert.equal(panel.querySelector('[data-account-link]'), null);
    } finally {
      fixture.dom.window.close();
    }
  }
});

test('Reserved Vinted work tabs never offer the ordinary account bubble', async () => {
  const fixture = accountBubbleFixture({ status: { reserved: true }, includeWorkTab: true });
  try {
    await fixture.flush();
    assert.equal(fixture.document.querySelector('#flipbase-vinted-account'), null);
    assert.equal(fixture.requests.length, 0);
    assert.equal(
      fixture.document.querySelector('#flipbase-vinted-work-tab').dataset.protected,
      'true',
    );
    assert.equal(fixture.document.querySelector('main').hasAttribute('inert'), true);
  } finally {
    fixture.dom.window.close();
  }
});

test('Starting a reserved operation removes an open bubble and preserves the blocking work overlay', async () => {
  const fixture = accountBubbleFixture({ includeWorkTab: true });
  try {
    await fixture.flush();
    fixture.document.querySelector('#flipbase-vinted-account-toggle').click();
    await fixture.flush();
    const outcome = await fixture.readIdentity();
    assert.equal(outcome.success, true);
    assert.equal(fixture.document.querySelector('#flipbase-vinted-account'), null);
    assert.equal(
      fixture.document.querySelector('#flipbase-vinted-work-tab').dataset.protected,
      'true',
    );
    assert.equal(fixture.document.querySelector('main').hasAttribute('inert'), true);
  } finally {
    fixture.dom.window.close();
  }
});

test('Account bubble has accessible controls and dialog labelling', async () => {
  const fixture = accountBubbleFixture();
  try {
    await fixture.flush();
    fixture.document.querySelector('#flipbase-vinted-account-toggle').click();
    await fixture.flush();
    fixture.dom.window.eval(require('axe-core').source);
    const result = await fixture.dom.window.axe.run(
      fixture.document.querySelector('#flipbase-vinted-account'),
      { rules: { 'color-contrast': { enabled: false } } },
    );
    assert.equal(
      result.violations.length,
      0,
      JSON.stringify(
        result.violations.map((violation) => ({
          id: violation.id,
          nodes: violation.nodes.map((node) => node.html),
        })),
      ),
    );
  } finally {
    fixture.dom.window.close();
  }
});

test('Background account status exposes only local account metadata to a trusted ordinary Vinted frame', async () => {
  const fixture = createChromeBackgroundFixture();
  const background = fixture.startBackground();
  const sender = {
    id: 'extension',
    frameId: 0,
    origin: 'https://www.vinted.de',
    url: 'https://www.vinted.de/',
    tab: { id: 90, incognito: false },
  };
  const status = { type: 'VINTED_LOCAL_ACCOUNT_STATUS' };
  for (const untrusted of [
    { ...sender, id: 'foreign' },
    { ...sender, frameId: 1 },
    { ...sender, origin: 'https://evil.test' },
    { ...sender, url: 'https://evil.test/' },
    { ...sender, tab: { id: 90, incognito: true } },
  ])
    assert.equal(
      background.listener(status, untrusted, () => assert.fail('Untrusted status response')),
      false,
    );
  const unbound = await background.call(status, sender);
  assert.equal(unbound.success, true);
  assert.equal(unbound.result.binding, null);
  assert.equal(fixture.createdTabs.length, 0);
  assert.equal((await background.call(status)).result.localAccount, null);
  await background.call({ type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'bubble-prepare' });
  await background.call({
    type: 'FLIPBASE_VINTED_LOCAL_BIND',
    requestId: 'bubble-bind',
    payload: {
      ...scope,
      tokenHash: fixture.stored[core.storageKey].tokenHash,
      externalAccountId: '123',
      expiresAt: fixture.validExpires,
      apiUrl: 'https://api.flipbase.de/functions/v1/marketplace-local-extension',
    },
  });
  const snapshot = structuredClone(fixture.stored);
  const edgeCalls = fixture.edgeCalls.length;
  const bound = await background.call(status, sender);
  assert.equal(bound.result.binding.externalAccountId, '123');
  assert.equal(bound.result.binding.username, 'maike');
  assert.equal(bound.result.binding.state, 'linked');
  assert.ok(!JSON.stringify(bound).includes(snapshot[core.storageKey].secret));
  assert.ok(!JSON.stringify(bound).includes(snapshot[core.storageKey].tokenHash));
  assert.deepEqual(fixture.stored, snapshot);
  assert.equal(fixture.edgeCalls.length, edgeCalls);
  const appStatus = await background.call(status);
  assert.deepEqual(Object.keys(appStatus.result), ['localAccount', 'readiness']);
  assert.equal(appStatus.result.readiness.state, 'unavailable');
  assert.deepEqual(Object.keys(appStatus.result.localAccount).sort(), [
    'boundConnectionId',
    'boundUsername',
    'expiresAt',
    'state',
  ]);
  assert.equal(appStatus.result.localAccount.boundConnectionId, connectionId);
  assert.equal(appStatus.result.localAccount.boundUsername, 'maike');
  assert.equal(appStatus.result.localAccount.expiresAt, fixture.validExpires);
  fixture.stored[core.storageKey].schedule = { pauseReason: 'interaction_required' };
  assert.equal((await background.call(status)).result.localAccount.state, 'paused');
  fixture.stored[core.storageKey].schedule = { pauseReason: 'local_binding_invalid' };
  assert.equal((await background.call(status)).result.localAccount.state, 'unavailable');
  fixture.stored[core.storageKey].schedule = { pauseReason: 'local_binding_revoked' };
  assert.equal((await background.call(status)).result.localAccount.state, 'revoked');
  fixture.stored[core.storageKey].schedule = {};
  fixture.stored[core.storageKey].binding.expiresAt = '2000-01-01T00:00:00Z';
  assert.equal((await background.call(status)).result.localAccount.state, 'expired');
  const reserved = await background.call(status, {
    ...sender,
    tab: { id: snapshot[core.storageKey].tabId },
  });
  assert.equal(reserved.result.reserved, true);
});
test('Scheduler persists distinct deadlines and never catches up missed periods in a loop', async () => {
  let stored = { binding: { expiresAt: '2099-01-01T00:00:00Z' } };
  const calls = [];
  const run = scheduler.createScheduler({
    load: async () => structuredClone(stored),
    save: async (next) => {
      stored = structuredClone(next);
    },
    now: () => 1_000_000,
    run: async (action) => {
      calls.push(action);
      return { nextPage: 2 };
    },
  });
  await run.tick();
  await run.tick();
  assert.deepEqual(calls, [
    'INBOX_SYNC',
    'MESSAGES_SEND',
    'NEGOTIATIONS_SEND',
    'FAVORITES_SYNC',
    'FAVORITES_SEND',
  ]);
  assert.equal(stored.schedule.latestAt, 1_300_000);
  assert.equal(stored.schedule.commandsAt, 1_090_000);
  assert.equal(stored.schedule.negotiationCommandsAt, 1_090_000);
  assert.equal(stored.schedule.favoritesAt, 1_300_000);
  assert.equal(stored.schedule.favoriteCommandsAt, 1_090_000);
  assert.equal(stored.schedule.backfillAt, 1_060_000);
});
test('Scheduler preserves computed backfill deadlines across cloned storage reloads', async () => {
  for (const [previousBackfillAt, nextPage, expectedBackfillAt] of [
    [null, 2, 1_060_000],
    [123, 1, null],
  ]) {
    let stored = {
      binding: { expiresAt: '2099-01-01T00:00:00Z' },
      schedule: {
        backfillAt: previousBackfillAt,
        commandsAt: 2_000_000,
        negotiationCommandsAt: 2_000_000,
        favoritesAt: 2_000_000,
        favoriteCommandsAt: 2_000_000,
      },
    };
    const calls = [];
    await scheduler
      .createScheduler({
        load: async () => structuredClone(stored),
        save: async (next) => {
          stored = structuredClone(next);
        },
        now: () => 1_000_000,
        run: async (action) => {
          calls.push(action);
          return { nextPage };
        },
      })
      .tick();
    assert.deepEqual(calls, ['INBOX_SYNC']);
    assert.equal(stored.schedule.backfillAt, expectedBackfillAt);
  }
});

test('Scheduler preserves a persisted challenge pause across recreation', async () => {
  const stored = {
    binding: { expiresAt: '2099-01-01T00:00:00Z' },
    schedule: { pauseReason: 'interaction_required' },
  };
  let calls = 0;
  await scheduler
    .createScheduler({
      load: async () => stored,
      save: async () => {},
      now: () => 10,
      run: async () => {
        calls++;
      },
    })
    .tick();
  assert.equal(calls, 0);
});
test('Message send verifies account and CSRF before any provider write', async () => {
  let writes = 0;
  assert.deepEqual(
    await messages.send(
      {
        read: async () => ({ user: { id: 999 } }),
        write: async () => {
          writes++;
        },
        csrf: 'real-token',
      },
      '123',
      { externalConversationId: '51', text: 'Hallo', attachment: null },
    ),
    { outcome: 'failed', errorCode: 'identity_changed' },
  );
  assert.equal(writes, 0);
});
test('Message send reports missing CSRF and failed initial reads as unsent', async () => {
  for (const csrf of [undefined, 'synthetic-token']) {
    let writes = 0;
    const outcome = await messages.send(
      {
        csrf,
        read: async () => {
          throw new Error('offline');
        },
        write: async () => {
          writes++;
        },
      },
      '123',
      { externalConversationId: '51', text: 'Hallo', attachment: null },
    );
    assert.equal(outcome.outcome, 'failed');
    assert.equal(writes, 0);
  }
});
test('Browser CSRF reads current Next.js frames and legacy metadata without executing scripts', () => {
  const token = 'synthetic-token';
  const frame = JSON.stringify([1, '0:{"config":{"CSRF_TOKEN":' + JSON.stringify(token) + '}}\n']);
  const dom = new JSDOM('<script>self.__next_f.push(' + frame + ')</script>');
  assert.equal(messages.readCsrfToken(dom.window.document), token);
  dom.window.document.head.insertAdjacentHTML(
    'beforeend',
    '<meta name="csrf-token" content="legacy-token">',
  );
  assert.equal(messages.readCsrfToken(dom.window.document), 'legacy-token');
  for (const source of [
    'self.__next_f.push(notJson)',
    'self.__next_f.push([1,"CSRF_TOKEN"])',
    'otherFunction(' + frame + ')',
    'self.__next_f.push(' + JSON.stringify([1, '{"CSRF_TOKEN":""}']) + ')',
  ]) {
    const invalid = new JSDOM('<script>' + source + '</script>');
    assert.equal(messages.readCsrfToken(invalid.window.document), null);
  }
});
const chatId = '01a27931-53aa-7c31-89e1-a33a69f10051';
const chatUrl = `https://api.vinted.de/messaging/main/conversations/${chatId}`;
const chatReplyId = '01a27dca-9044-79ad-ba33-fabf96b05a41';
const chatReply = (id, data, uuid = chatReplyId) => ({
  id: uuid,
  conversation_id: chatId,
  sender_id: '123',
  message_type: 'reply_plain',
  data: { id, ...data },
});
function readChat(path, chatMessages = []) {
  if (path.endsWith('/current')) return profile;
  if (path === 'https://api.vinted.de/messaging/main/inbox')
    return {
      conversations: [{ id: chatId, is_unread_by_current_user: false, opposite_users: [] }],
      pagination: { has_next: false },
    };
  assert.equal(path, chatUrl);
  return { id: chatId, core_id_deprecated: 51, allow_reply: true, messages: chatMessages };
}
test('Message send performs exactly one reply POST and confirms a new own message by readback', async () => {
  const writes = [];
  const outcome = await messages.send(
    {
      csrf: 'real-token',
      read: async (path) =>
        readChat(path, writes.length ? [chatReply('62', { content: 'Hallo' })] : []),
      write: async (path, request) => {
        writes.push({ path, request });
        return { id: chatReplyId, sender_id: '123', data: { content: 'Hallo' } };
      },
    },
    '123',
    { externalConversationId: '51', text: 'Hallo', attachment: null },
  );
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, `${chatUrl}/replies`);
  assert.equal(outcome.outcome, 'sent');
  assert.equal(outcome.externalMessageId, '62');
});
test('Ambiguous provider timeout is never retried', async () => {
  let writes = 0;
  const outcome = await messages.send(
    {
      csrf: 'real-token',
      read: async (path) => readChat(path),
      write: async () => {
        writes++;
        throw new Error('timeout');
      },
    },
    '123',
    { externalConversationId: '51', text: 'Hallo', attachment: null },
  );
  assert.equal(writes, 1);
  assert.equal(outcome.outcome, 'outcome_unknown');
});
test('A rejected readback after an accepted reply does not claim the message was unsent', async () => {
  let writes = 0;
  const outcome = await messages.send(
    {
      csrf: 'synthetic-token',
      read: async (path) => {
        if (writes) {
          const error = new Error('login expired');
          error.httpStatus = 401;
          error.code = 'login_required';
          throw error;
        }
        return readChat(path);
      },
      write: async () => {
        writes++;
        return { id: chatReplyId, sender_id: '123', data: { content: 'Hallo' } };
      },
    },
    '123',
    { externalConversationId: '51', text: 'Hallo', attachment: null },
  );
  assert.equal(writes, 1);
  assert.equal(outcome.outcome, 'outcome_unknown');
});
const appOrigin = 'https://app.flipbase.de';
const workspaceId = '11111111-1111-4111-8111-111111111111';
const connectionId = '22222222-2222-4222-8222-222222222222';
const anotherId = '33333333-3333-4333-8333-333333333333';
const tokenHash = 'b'.repeat(64);
const secret = 'a'.repeat(64);
const identity = { id: '123', username: 'maike' };
const observedAt = '2026-10-04T10:00:00.000Z';
const expiresAt = '2026-10-05T10:00:00.000Z';
const profile = {
  user: { id: 123, login: 'maike', city: 'Berlin', about: 'Beschreibung', item_count: 1 },
};
const item = {
  id: 456,
  user_id: 123,
  title: 'Jacke',
  price: { amount: '12.00', currency_code: 'EUR' },
  view_count: 4,
  favourite_count: 2,
};
const scope = { workspaceId, connectionId };
test('Inbox reader output satisfies the real Edge import contract', async () => {
  const reader = inboxReader([inboxConversation], {
    'conversation:51': { conversation: { id: 51, messages: [inboxMessage] } },
  });
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  assert.ok(parseLocalExtensionRequest({ ...scope, action: 'inbox_import', batch }));
  assert.deepEqual(batch.identity, { id: '123' });
});
test('Inbox limits UTF-8 batches without claiming truncated details are current', async () => {
  const messages = Array.from({ length: 200 }, (_, index) => ({
    ...inboxMessage,
    id: 1000 + index,
    entity: { body: 'ä'.repeat(8000), user_id: 456 },
  }));
  const reader = inboxReader([inboxConversation], {
    'conversation:51': { conversation: { id: 51, messages } },
  });
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  assert.ok(
    Buffer.byteLength(JSON.stringify({ ...scope, action: 'inbox_import', batch })) < 512 * 1024,
  );
  assert.equal(batch.entries[0].body.detailCheckedAt, null);
  assert.ok(batch.entries.filter((entry) => entry.kind === 'message').length < 200);
  assert.ok(parseLocalExtensionRequest({ ...scope, action: 'inbox_import', batch }));
});
const inboxConversation = {
  id: 51,
  unread: false,
  updated_at: '2026-10-04T09:00:00Z',
  description: 'Frage zur Jacke',
  opposite_user: { login: 'Interessentin' },
};
const inboxMessage = {
  id: 61,
  entity_type: 'text_message',
  created_at_ts: '2026-10-04T09:00:00Z',
  entity: { body: 'Ist die Jacke noch da?', user_id: 456 },
};
function inboxReader(conversations, details, pages = 1) {
  const calls = [];
  return {
    calls,
    read: async (path) => {
      calls.push(path);
      if (path === '/api/v2/users/current') return profile;
      if (path.startsWith('inbox:')) return { conversations, pagination: { total_pages: pages } };
      const detail = details[path];
      if (detail instanceof Error) throw detail;
      if (!detail) throw new Error(`Unexpected request: ${path}`);
      return detail;
    },
  };
}

test('Opening a detail without updated_at uses the dated messages and imports its article and activity', async () => {
  const reader = inboxReader([], {
    '/api/v2/users/456': { user: { id: 456, feedback_count: 14, feedback_reputation: 0.96 } },
    'conversation:51': {
      conversation: {
        id: 51,
        opposite_user: { id: 456, login: 'Anna', last_logged_in_at: '2026-10-04T08:00:00Z' },
        transaction: {
          item_id: 456,
          item_title: 'Jacke',
          offer_price: { amount: '14.00', currency_code: 'EUR' },
        },
        messages: [
          {
            id: 61,
            entity_type: 'message',
            entity: { body: 'Hallo', user_id: 456, created_at_ts: 1791104400 },
          },
          {
            id: 62,
            entity_type: 'message',
            created_at: '2026-10-04T10:00:00Z',
            entity: { body: 'Danke', user_id: 123 },
          },
        ],
      },
    },
  });
  const batch = await core.readInboxDetail(
    reader.read,
    '123',
    { externalConversationId: '51', nextPage: 1, versions: [] },
    () => observedAt,
  );
  const conversation = batch.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation.body.itemTitle, 'Jacke');
  assert.equal(conversation.body.lastActiveAt, '2026-10-04T08:00:00.000Z');
  assert.equal(conversation.body.partnerFeedbackCount, 14);
  assert.equal(conversation.body.partnerFeedbackReputation, 0.96);
  assert.equal(
    parseLocalExtensionRequest({
      ...scope,
      action: 'inbox_detail_import',
      conversationId: anotherId,
      batch: {
        ...batch,
        entries: [{ ...conversation, body: { ...conversation.body, partnerFeedbackCount: -1 } }],
      },
    }),
    null,
  );
  assert.equal(batch.entries.filter((entry) => entry.kind === 'message').length, 2);
  assert.ok(
    parseLocalExtensionRequest({
      ...scope,
      action: 'inbox_detail_import',
      conversationId: anotherId,
      batch,
    }),
  );
});

test('Offer import preserves both prices and a textual decision in the existing message contract', async () => {
  const reader = inboxReader([inboxConversation], {
    'conversation:51': {
      conversation: {
        id: 51,
        messages: [
          {
            ...inboxMessage,
            entity_type: 'offer_request_message',
            entity: {
              user_id: 456,
              price: { amount: '11.00', currency_code: 'EUR' },
              original_price: { amount: '14.00', currency_code: 'EUR' },
              status_title: 'Abgelehnt',
            },
          },
        ],
      },
    },
  });
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  const offer = batch.entries.find((entry) => entry.kind === 'message');
  assert.match(offer.body.priceLabel, /11,00.*14,00/u);
  assert.equal(offer.body.offerStatus, 'Abgelehnt');
});

test('Inbox reads preserve unread state and normalize only permitted message fields', async () => {
  const reader = inboxReader([inboxConversation, { ...inboxConversation, id: 52, unread: true }], {
    'conversation:51': { conversation: { id: 51, messages: [inboxMessage] } },
  });
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  assert.equal(batch.entries.length, 3);
  const importedMessage = batch.entries.find((entry) => entry.kind === 'message');
  assert.equal(importedMessage.parentExternalId, '51');
  assert.deepEqual(importedMessage.body, {
    title: 'text_message',
    text: 'Ist die Jacke noch da?',
    occurredAt: '2026-10-04T09:00:00.000Z',
    direction: 'inbound',
    messageType: 'text_message',
    priceLabel: null,
    imageUrls: [],
    eventType: null,
    eventGroup: null,
    offerStatus: null,
  });
  assert.equal(batch.conversationsComplete, true);
  assert.equal(batch.nextPage, 1);
  assert.ok(!reader.calls.includes('conversation:52'));
  assert.ok(!reader.calls.some((path) => path.includes('wardrobe')));
});

test('Inbox skips unchanged recent details and retains their longer preview', async () => {
  const reader = inboxReader([inboxConversation], {});
  const batch = await core.readInbox(
    reader.read,
    '123',
    {
      nextPage: 1,
      versions: [
        {
          externalId: '51',
          sourceUpdatedAt: '2026-10-04T09:00:00.000Z',
          detailCheckedAt: '2026-10-04T09:30:00.000Z',
          text: 'Längere gespeicherte Nachricht',
          occurredAt: '2026-10-04T09:00:00.000Z',
        },
      ],
    },
    () => observedAt,
  );
  assert.equal(batch.entries[0].body.text, 'Längere gespeicherte Nachricht');
  assert.equal(reader.calls.filter((path) => path.startsWith('conversation:')).length, 0);
});

test('Inbox resumes pages and bounds detail reads without claiming historical message completeness', async () => {
  const conversations = Array.from({ length: 5 }, (_, index) => ({
    ...inboxConversation,
    id: 51 + index,
  }));
  const details = Object.fromEntries(
    conversations.map((entry) => [
      `conversation:${entry.id}`,
      {
        conversation: { id: entry.id, messages: [{ ...inboxMessage, id: entry.id + 100 }] },
      },
    ]),
  );
  const reader = inboxReader(conversations, details, 3);
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 2, versions: [] },
    () => observedAt,
  );
  assert.ok(reader.calls.includes('inbox:2'));
  assert.equal(reader.calls.filter((path) => path.startsWith('conversation:')).length, 3);
  assert.equal(batch.nextPage, 3);
  assert.equal(batch.conversationsComplete, false);
  assert.equal(batch.entries.find((entry) => entry.externalId === '54').body.detailCheckedAt, null);
});

test('Inbox rejects changed account, wrong detail identity, ambiguous rows and provider failures', async () => {
  for (const detail of [
    { conversation: { id: 52, messages: [] } },
    new Error('Vinted begrenzt gerade die Abrufe.'),
  ]) {
    const reader = inboxReader([inboxConversation], { 'conversation:51': detail });
    await assert.rejects(
      core.readInbox(reader.read, '123', { nextPage: 1, versions: [] }, () => observedAt),
    );
  }
  const duplicates = inboxReader([inboxConversation, inboxConversation], {});
  await assert.rejects(
    core.readInbox(duplicates.read, '123', { nextPage: 1, versions: [] }, () => observedAt),
  );
  const changed = inboxReader([{ ...inboxConversation, unread: true }], {});
  let identities = 0;
  await assert.rejects(
    core.readInbox(
      (path) =>
        path === '/api/v2/users/current' && ++identities > 1
          ? Promise.resolve({ user: { id: 999, login: 'anderes-konto' } })
          : changed.read(path),
      '123',
      { nextPage: 1, versions: [] },
      () => observedAt,
    ),
    /gewechselt/,
  );
});

test('Inbox truncation does not certify details and system events have stable IDs', async () => {
  const event = {
    entity_type: 'status_message',
    created_at_ts: 1791104400,
    entity: { title: 'Status', event: 'shipping' },
  };
  const messages = Array.from({ length: 202 }, (_, index) => ({
    ...inboxMessage,
    id: index + 1000,
  }));
  const reader = inboxReader([inboxConversation], {
    'conversation:51': {
      conversation: { id: 51, messages: [event, ...messages] },
    },
  });
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  assert.equal(batch.entries.filter((entry) => entry.kind === 'message').length, 200);
  assert.equal(batch.entries[0].body.detailCheckedAt, null);
  const eventReader = inboxReader([inboxConversation], {
    'conversation:51': {
      conversation: { id: 51, messages: [event] },
    },
  });
  const first = await core.readInbox(
    eventReader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  const second = await core.readInbox(
    eventReader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  assert.match(first.entries[1].externalId, /^event:[0-9a-f]{64}$/);
  assert.equal(first.entries[1].externalId, second.entries[1].externalId);
  event.created_at_ts = '2026-10-04T11:00:00+02:00';
  event.entity = { template: { action: 'changed' }, title: 'Status', event: 'shipping' };
  const changed = await core.readInbox(
    eventReader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  assert.equal(first.entries[1].externalId, changed.entries[1].externalId);
});

test('Local inbox combines simultaneous delivery notices and keeps real duplicate texts', async () => {
  const reader = inboxReader([inboxConversation], {
    'conversation:51': {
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
            ...inboxMessage,
            id: 61,
            entity_type: 'message',
            entity: { id: 61, body: 'Geliefert', user_id: 456 },
          },
          {
            ...inboxMessage,
            id: 62,
            entity_type: 'message',
            entity: { id: 62, body: 'Geliefert', user_id: 456 },
          },
        ],
      },
    },
  });
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  const entries = batch.entries.filter((entry) => entry.kind === 'message');
  assert.equal(entries.length, 3);
  const delivery = entries.find((entry) => entry.body.messageType === 'status_message');
  assert.equal(delivery?.body.text, 'Geliefert');
  assert.deepEqual(
    entries
      .filter((entry) => entry.body.messageType === 'message')
      .map((entry) => entry.externalId),
    ['61', '62'],
  );
});

test('Local and cloud imports use the same system event identities', async () => {
  const { parseVintedAccountImport } =
    await import('../services/marketplace-worker/src/vinted-account-import.ts');
  const sourceMessages = [
    ...[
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
    ].map((entity) => ({ entity_type: 'payment_message', created_at_ts: 1791722924, entity })),
    {
      entity_type: 'action_message',
      created_at_ts: 1791722924,
      event_type: 'success',
      entity: { title: 'Abgeschlossen', template: { action: 'feedback' } },
    },
    {
      entity_type: 'status_message',
      created_at_ts: '2026-10-10T19:15:44+02:00',
      entity: { title: 'Geliefert' },
    },
    {
      entity_type: 'action_message',
      created_at_ts: 1791652544,
      entity: { title: 'Sendung zugestellt' },
    },
  ];
  const reader = inboxReader([inboxConversation], {
    'conversation:51': { conversation: { id: 51, messages: sourceMessages } },
  });
  const localBatch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: [] },
    () => observedAt,
  );
  const cloudBatch = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    { user: { id: 123 } },
    [],
    [{ id: 51, unread: false }],
    [{ conversation: { id: 51, messages: sourceMessages } }],
    observedAt,
  );
  const identity = (entry) => [entry.externalId, entry.body.messageType, entry.body.text];
  assert.equal(localBatch.entries.filter((entry) => entry.kind === 'message').length, 6);
  assert.deepEqual(
    localBatch.entries
      .filter((entry) => entry.kind === 'message')
      .map(identity)
      .sort(),
    cloudBatch.entries
      .filter((entry) => entry.kind === 'message')
      .map(identity)
      .sort(),
  );
});

test('Inbox runtime requires explicit server permission before any Vinted read', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  setup.adapter.readInbox = async () => {
    throw new Error('Inbox reader must not run');
  };
  await assert.rejects(
    setup.runtime.run(request('INBOX_SYNC', scope), appOrigin),
    /Nachrichtenfreigabe/,
  );
  assert.ok(!setup.edgeCalls.some((entry) => entry.action === 'inbox_import'));
});

test('Inbox runtime imports a separate batch and resumes its server checkpoint after restart', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  const receivedPages = [];
  setup.adapter.edge = async (_binding, authorization, body) => {
    assert.equal(authorization, secret);
    setup.edgeCalls.push(body);
    if (body.action === 'inbox_import')
      return {
        ok: true,
        observedAt,
        counts: { conversation: 1, message: 1 },
        nextPage: 3,
        conversationsComplete: false,
      };
    return {
      ok: true,
      externalAccountId: '123',
      expiresAt,
      messagesRead: true,
      ...(body.action === 'inbox_state' ? { nextPage: 2, versions: [] } : {}),
    };
  };
  setup.adapter.readInbox = async (_tabId, expectedId, state) => {
    assert.equal(expectedId, '123');
    receivedPages.push(state.nextPage);
    return {
      tabId: 12,
      batch: {
        identity,
        observedAt,
        page: 2,
        nextPage: 3,
        conversationsComplete: false,
        entries: [],
      },
    };
  };
  const result = await core
    .createRuntime(setup.adapter)
    .run(request('INBOX_SYNC', scope), appOrigin);
  assert.deepEqual(receivedPages, [2]);
  assert.equal(result.nextPage, 3);
  assert.equal(result.counts.message, 1);
  assert.ok(!setup.edgeCalls.some((entry) => entry.action === 'import'));
});

test('Inbox runtime rechecks message permission after the provider read and denies revoked access', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  let messagePermission = true;
  setup.adapter.edge = async (_binding, _authorization, body) => {
    setup.edgeCalls.push(body);
    return {
      ok: true,
      externalAccountId: '123',
      expiresAt,
      messagesRead: messagePermission,
      ...(body.action === 'inbox_state' ? { nextPage: 1, versions: [] } : {}),
    };
  };
  setup.adapter.readInbox = async () => {
    messagePermission = false;
    return {
      tabId: 12,
      batch: {
        identity,
        observedAt,
        page: 1,
        nextPage: 1,
        conversationsComplete: true,
        entries: [],
      },
    };
  };
  await assert.rejects(
    setup.runtime.run(request('INBOX_SYNC', scope), appOrigin),
    /Nachrichtenfreigabe/,
  );
  assert.ok(!setup.edgeCalls.some((entry) => entry.action === 'inbox_import'));
});
const payload = {
  ...scope,
  externalAccountId: '123',
  apiUrl: 'https://api.flipbase.de/functions/v1/marketplace-local-extension',
  expiresAt,
  tokenHash,
};
const request = (action, body) => ({
  action,
  requestId: `request_${action}`,
  ...(body ? { payload: body } : {}),
});

function harness() {
  let saved;
  let currentIdentity = identity;
  let currentTime = Date.parse(observedAt);
  let revoked = false;
  const edgeCalls = [];
  const adapter = {
    now: () => currentTime,
    load: async () => structuredClone(saved),
    save: async (installation) => {
      saved = structuredClone(installation);
    },
    remove: async () => {
      saved = undefined;
    },
    randomSecret: () => secret,
    hash: async () => tokenHash,
    confirmBinding: async () => true,
    readIdentity: async () => ({ identity: currentIdentity, tabId: 12 }),
    readSnapshot: async () => ({
      tabId: 12,
      snapshot: core.parseSnapshot(currentIdentity, profile, [item], observedAt, true),
    }),
    edge: async (binding, auth, body) => {
      assert.equal(auth, secret);
      edgeCalls.push(body);
      if (revoked) throw new Error('widerrufen');
      return body.action === 'heartbeat'
        ? { ok: true, externalAccountId: '123', expiresAt }
        : { ok: true, counts: { profile: 1, publication: 1 }, observedAt };
    },
  };
  return {
    adapter,
    edgeCalls,
    runtime: core.createRuntime(adapter),
    get saved() {
      return saved;
    },
    setIdentity: (account) => {
      currentIdentity = account;
    },
    setTime: (time) => {
      currentTime = time;
    },
    revoke: () => {
      revoked = true;
    },
  };
}

test('Bridge schema accepts correlated requests and denies arbitrary hosts, URLs and payloads', () => {
  const valid = { type: 'FLIPBASE_VINTED_LOCAL_BIND', requestId: 'valid-request', payload };
  assert.equal(core.parseRequest(valid, appOrigin).action, 'BIND');
  for (const origin of [
    'https://evil.flipbase.de',
    'https://app.flipbase.de.evil.test',
    'http://app.flipbase.de',
    'null',
  ]) {
    assert.equal(core.parseRequest(valid, origin), null);
  }
  for (const apiUrl of [
    'https://evil.test/functions/v1/marketplace-local-extension',
    'https://api.flipbase.de/other',
    'https://api.flipbase.de/functions/v1/marketplace-local-extension?token=x',
    'http://127.0.0.1:54351/functions/v1/marketplace-local-extension',
  ]) {
    assert.equal(core.parseRequest({ ...valid, payload: { ...payload, apiUrl } }, appOrigin), null);
  }
  assert.equal(core.parseRequest({ ...valid, requestId: '<spoof>' }, appOrigin), null);
  assert.equal(core.parseRequest({ ...valid, payload: { ...payload, secret } }, appOrigin), null);
  assert.ok(
    core.parseRequest(
      {
        ...valid,
        payload: {
          ...payload,
          apiUrl: 'http://127.0.0.1:54351/functions/v1/marketplace-local-extension',
        },
      },
      'http://localhost:4200',
    ),
  );
});

test('Profile parser exports only selected data and rejects foreign or ambiguous publications', () => {
  const snapshot = core.parseSnapshot(
    identity,
    { user: { ...profile.user, access_token: 'private', email: 'private@example.com' } },
    [item],
    observedAt,
    true,
  );
  assert.equal(snapshot.entries[0].body.username, 'maike');
  assert.equal(snapshot.entries[1].body.price, 12);
  assert.equal(snapshot.entries[1].body.metrics.views, 4);
  assert.ok(!JSON.stringify(snapshot).includes('private'));
  assert.throws(
    () => core.parseSnapshot(identity, profile, [item, item], observedAt, true),
    /unvollständige/,
  );
  assert.throws(
    () => core.parseSnapshot(identity, profile, [{ ...item, user_id: 999 }], observedAt, true),
    /fremde/,
  );
  assert.throws(() => core.parseIdentity({ user: { id: 123, login: 'bad\nname' } }), /Anmeldung/);
});

test('Runtime snapshot conforms to the real backend parser for public profile and listing fields', async () => {
  const { parseLocalExtensionRequest } =
    await import('../supabase/functions/_shared/marketplace-local-extension-contracts.ts');
  const snapshot = core.parseSnapshot(
    identity,
    profile,
    [{ ...item, is_closed: false, is_reserved: true }],
    observedAt,
    true,
  );
  const parsed = parseLocalExtensionRequest({ action: 'import', ...scope, snapshot });
  assert.ok(parsed);
  assert.equal(parsed.snapshot.entries[0].body.observedAt, observedAt);
  assert.equal(parsed.snapshot.entries[1].body.isClosed, false);
  assert.equal(parsed.snapshot.entries[1].body.isReserved, true);
});

test('Read pipeline uses only current identity and wardrobe paths, with complete empty pagination', async () => {
  const calls = [];
  const snapshot = await core.readSnapshot(
    async (path) => {
      calls.push(path);
      return path === '/api/v2/users/current'
        ? profile
        : { items: [], pagination: { total_pages: 0 } };
    },
    '123',
    () => observedAt,
  );
  assert.equal(snapshot.publicationsComplete, true);
  assert.equal(snapshot.entries.length, 1);
  assert.deepEqual(calls, [
    '/api/v2/users/current',
    '/api/v2/users/current',
    '/api/v2/wardrobe/123/items?page=1&per_page=20',
    '/api/v2/users/current',
  ]);
});

test('Read pipeline stops on malformed page, changed owner or changed identity', async () => {
  await assert.rejects(
    () =>
      core.readSnapshot(
        async (path) => (path.includes('current') ? profile : { items: [], pagination: {} }),
        '123',
      ),
    /Seitenfolge/,
  );
  let identities = 0;
  await assert.rejects(
    () =>
      core.readSnapshot(
        async (path) =>
          path.includes('current')
            ? ++identities === 3
              ? { user: { id: 999, login: 'other' } }
              : profile
            : { items: [item], pagination: { total_pages: 1 } },
        '123',
      ),
    /gewechselt/,
  );
  await assert.rejects(
    () =>
      core.readSnapshot(
        async (path) =>
          path.includes('current')
            ? profile
            : { items: [{ ...item, user_id: 999 }], pagination: { total_pages: 1 } },
        '123',
      ),
    /fremde/,
  );
});

test('Read pipeline caps pagination and marks an explicitly partial result instead of deleting unseen data', async () => {
  const snapshot = await core.readSnapshot(
    async (path) => {
      if (path.includes('current')) return profile;
      const page = Number(new URL(`https://www.vinted.de${path}`).searchParams.get('page'));
      return { items: [{ ...item, id: 1000 + page }], pagination: { total_pages: 26 } };
    },
    '123',
    () => observedAt,
  );
  assert.equal(snapshot.publicationsComplete, false);
  assert.equal(snapshot.entries.length, 26);
});

test('Background recreation recovers its binding and never returns the secret to the website', async () => {
  const setup = harness();
  const prepared = await setup.runtime.run(request('PREPARE'), appOrigin);
  assert.deepEqual(prepared, { tokenHash, identity });
  const bound = await setup.runtime.run(request('BIND', payload), appOrigin);
  assert.deepEqual(bound, { ...scope, externalAccountId: '123', expiresAt });
  const restartedRuntime = core.createRuntime(setup.adapter);
  const synced = await restartedRuntime.run(request('SYNC', scope), appOrigin);
  assert.equal(synced.counts.publication, 1);
  assert.equal(synced.publicationsComplete, true);
  assert.ok(!JSON.stringify([prepared, bound, synced]).includes(secret));
  assert.equal(setup.saved.secret, secret);
  assert.equal(setup.saved.tabId, 12);
  assert.equal(setup.saved.leaseUntil, undefined);
  assert.deepEqual(
    setup.edgeCalls.map((call) => call.action),
    ['heartbeat', 'heartbeat', 'heartbeat', 'import'],
  );
});

test('Wrong workspace, expired binding and revoked heartbeat prevent import', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  await assert.rejects(
    () => setup.runtime.run(request('SYNC', { workspaceId: anotherId, connectionId }), appOrigin),
    /Arbeitsplatz/,
  );
  setup.setTime(Date.parse(expiresAt) + 1);
  await assert.rejects(() => setup.runtime.run(request('SYNC', scope), appOrigin), /abgelaufen/);
  setup.setTime(Date.parse(observedAt));
  setup.revoke();
  await assert.rejects(() => setup.runtime.run(request('SYNC', scope), appOrigin), /widerrufen/);
  assert.ok(!setup.edgeCalls.some((call) => call.action === 'import'));
});

test('Active binding is preserved during prepare, rejects other accounts and disconnect deletes credentials', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  await assert.rejects(
    () => setup.runtime.run(request('BIND', { ...payload, connectionId: anotherId }), appOrigin),
    /bereits/,
  );
  await setup.runtime.run(request('PREPARE'), appOrigin);
  assert.equal(setup.saved.binding.connectionId, connectionId);
  setup.setIdentity({ id: '999', username: 'other' });
  await assert.rejects(() => setup.runtime.run(request('PREPARE'), appOrigin), /anderes/);
  await assert.rejects(() => setup.runtime.run(request('SYNC', scope), appOrigin), /gewechselt/);
  await assert.rejects(
    () =>
      setup.runtime.run(request('DISCONNECT', { workspaceId: anotherId, connectionId }), appOrigin),
    /Browserprofil/,
  );
  assert.deepEqual(await setup.runtime.run(request('DISCONNECT', scope), appOrigin), {
    disconnected: true,
  });
  assert.equal(setup.saved, undefined);
});

test('Concurrent requests and persisted lease after a terminated background do not overlap reads', async () => {
  const setup = harness();
  await setup.adapter.save({ leaseUntil: Date.parse(observedAt) + 30_000 });
  await assert.rejects(
    () => setup.runtime.run(request('PREPARE'), appOrigin),
    (error) => /noch ausgeführt/.test(error.message) && error.code === 'local_busy',
  );
  assert.equal(setup.saved.leaseUntil, Date.parse(observedAt) + 30_000);
  setup.setTime(Date.parse(observedAt) + 31_000);
  let finish;
  setup.adapter.readIdentity = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const pending = setup.runtime.run(request('PREPARE'), appOrigin);
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(
    () => setup.runtime.run(request('PREPARE'), appOrigin),
    (error) => /läuft bereits/.test(error.message) && error.code === 'local_busy',
  );
  finish({ identity, tabId: 12 });
  await pending;
});

test('A failed bind preserves a retryable pending scope and disconnect removes its secret', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  setup.adapter.edge = async () => {
    throw new Error('Netzwerkfehler');
  };
  await assert.rejects(
    () => setup.runtime.run(request('BIND', payload), appOrigin),
    /Netzwerkfehler/,
  );
  assert.equal(setup.saved.binding, undefined);
  assert.equal(setup.saved.pendingScope.connectionId, connectionId);
  await assert.rejects(
    () => setup.runtime.run(request('BIND', { ...payload, connectionId: anotherId }), appOrigin),
    /bereits/,
  );
  await assert.rejects(
    () => setup.runtime.run(request('DISCONNECT', scope), 'http://localhost:4200'),
    /Browserprofil/,
  );
  assert.deepEqual(await setup.runtime.run(request('DISCONNECT', scope), appOrigin), {
    disconnected: true,
  });
  assert.equal(setup.saved, undefined);
});

test('A definitively deleted or revoked binding can prepare a fresh installation for a new connection', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  setup.adapter.edge = async () => {
    throw new core.LocalBindingInvalidError();
  };
  const freshSecret = 'c'.repeat(64);
  const freshHash = 'd'.repeat(64);
  setup.adapter.randomSecret = () => freshSecret;
  setup.adapter.hash = async () => freshHash;
  const prepared = await setup.runtime.run(request('PREPARE'), appOrigin);
  assert.equal(prepared.tokenHash, freshHash);
  assert.equal(setup.saved.secret, freshSecret);
  assert.equal(setup.saved.binding, undefined);
  assert.equal(setup.saved.pendingScope, undefined);
  setup.adapter.edge = async (binding, authorization) => {
    assert.equal(authorization, freshSecret);
    return { ok: true, externalAccountId: '123', expiresAt };
  };
  const newPayload = { ...payload, connectionId: anotherId, tokenHash: freshHash };
  const bound = await setup.runtime.run(request('BIND', newPayload), appOrigin);
  assert.equal(bound.connectionId, anotherId);
  assert.ok(!JSON.stringify([prepared, bound]).includes(freshSecret));
});

test('Prepare preserves the existing secret and binding after transient or ambiguous server failure', async () => {
  for (const failure of ['network', 'timeout', '503', 'malformed']) {
    const setup = harness();
    await setup.runtime.run(request('PREPARE'), appOrigin);
    await setup.runtime.run(request('BIND', payload), appOrigin);
    setup.adapter.edge = async () => {
      if (failure === 'malformed') return { ok: true, externalAccountId: '999', expiresAt };
      throw new Error(failure);
    };
    await assert.rejects(() => setup.runtime.run(request('PREPARE'), appOrigin));
    assert.equal(setup.saved.secret, secret);
    assert.equal(setup.saved.tokenHash, tokenHash);
    assert.equal(setup.saved.binding.connectionId, connectionId);
  }
});

test('Definitive invalidation erases the stale secret even when the next manual login is pending', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  setup.adapter.edge = async () => {
    throw new core.LocalBindingInvalidError();
  };
  setup.adapter.readIdentity = async () => {
    throw new Error('Anmeldung erforderlich');
  };
  await assert.rejects(
    () => setup.runtime.run(request('PREPARE'), appOrigin),
    /Anmeldung erforderlich/,
  );
  assert.equal(setup.saved.secret, undefined);
  assert.equal(setup.saved.tokenHash, undefined);
  assert.equal(setup.saved.binding, undefined);
  assert.equal(setup.saved.identity, undefined);
});

test('CAPTCHA, SMS, login and block states are distinct and never ready', () => {
  const states = [
    [{ text: 'Deine Sitzung wurde blockiert' }, 'session_blocked'],
    [{ hasChallenge: true }, 'interaction_required'],
    [{ pathname: '/member/login/2fa' }, 'verification_required'],
    [{ hasPassword: true }, 'login_required'],
  ];
  for (const [page, state] of states) {
    assert.equal(core.detectPageState(page), state);
    assert.throws(() => core.assertPageReady(state));
  }
  assert.equal(core.detectPageState({ text: 'Meine Garderobe' }), 'ready');
});

test('Website bridge checks source and origin, preserves request correlation and ignores replay', () => {
  const listeners = new Map();
  const sent = [];
  const replies = [];
  const fakeWindow = {
    location: { origin: appOrigin },
    postMessage: (reply, origin) => replies.push({ reply, origin }),
    dispatchEvent() {},
    addEventListener: (type, listener) => listeners.set(type, listener),
  };
  fakeWindow.top = fakeWindow;
  const context = vm.createContext({
    window: fakeWindow,
    globalThis: { FlipbaseVintedLocal: core },
    document: { documentElement: { dataset: {} }, readyState: 'complete' },
    CustomEvent: class {},
    setInterval() {},
    chrome: {
      runtime: {
        sendMessage: (message, callback) => {
          if (message.type === 'VINTED_LOCAL_ACCOUNT_STATUS') {
            callback({
              success: true,
              result: {
                localAccount: {
                  boundUsername: 'maike',
                  boundConnectionId: connectionId,
                  expiresAt,
                  state: 'linked',
                },
              },
            });
            return;
          }
          sent.push(message);
          callback({ success: true, result: { tokenHash, identity } });
        },
      },
    },
  });
  vm.runInContext(
    readFileSync(
      new URL('../tools/flipbase-extension/flipbase-bridge.js', import.meta.url),
      'utf8',
    ),
    context,
  );
  const message = { type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'prepare-1' };
  const dispatch = listeners.get('message');
  dispatch({ source: {}, origin: appOrigin, data: message });
  dispatch({ source: fakeWindow, origin: 'https://evil.test', data: message });
  assert.equal(sent.length, 0);
  dispatch({ source: fakeWindow, origin: appOrigin, data: message });
  dispatch({ source: fakeWindow, origin: appOrigin, data: message });
  assert.equal(sent.length, 1);
  assert.equal(replies.at(-1).reply.requestId, 'prepare-1');
  assert.equal(replies.at(-1).origin, appOrigin);
  assert.ok(!JSON.stringify(replies).includes(secret));
  const announcement = replies.findLast(({ reply }) => reply.type === 'FLIPBASE_EXTENSION_STATUS');
  assert.equal(announcement.reply.version, '1.14.28');
  assert.equal(announcement.reply.localAccount.boundUsername, 'maike');
  assert.equal(announcement.reply.localAccount.boundConnectionId, connectionId);
});

test('Website bridge announces reachability only after background confirmation and recovers after failure', () => {
  const announcements = [];
  const readyEvents = [];
  const callbacks = [];
  const calls = [];
  const document = { documentElement: { dataset: {} }, readyState: 'complete' };
  let tick;
  const runtime = {
    lastError: undefined,
    sendMessage: (message, callback) => {
      calls.push(message);
      callbacks.push(callback);
    },
  };
  const window = {
    location: { origin: appOrigin },
    postMessage: (reply) => announcements.push(reply),
    dispatchEvent: (event) => readyEvents.push(event.detail),
    addEventListener() {},
  };
  window.top = window;
  vm.runInNewContext(
    readFileSync(
      new URL('../tools/flipbase-extension/flipbase-bridge.js', import.meta.url),
      'utf8',
    ),
    {
      window,
      document,
      globalThis: { FlipbaseVintedLocal: core },
      chrome: { runtime },
      CustomEvent: class {
        constructor(_type, options) {
          this.detail = options.detail;
        }
      },
      setInterval: (callback) => {
        tick = callback;
      },
    },
  );
  assert.equal(announcements.at(-1).installed, false);
  assert.equal(announcements.at(-1).vintedLocal, false);
  assert.equal(announcements.at(-1).backgroundReachable, false);
  assert.equal(document.documentElement.dataset.flipbaseExtensionInstalled, 'false');
  assert.equal(readyEvents.length, 0);
  callbacks.shift()({ success: true, result: { localAccount: null } });
  assert.equal(announcements.at(-1).installed, true);
  assert.equal(announcements.at(-1).vintedLocal, true);
  assert.equal(announcements.at(-1).backgroundReachable, true);
  assert.equal(announcements.at(-1).vintedSellerOffers, false);
  assert.equal(readyEvents.at(-1).ready, true);
  tick();
  runtime.lastError = { message: 'Receiving end does not exist' };
  callbacks.shift()({ success: true, result: { localAccount: { state: 'linked' } } });
  assert.equal(announcements.at(-1).installed, false);
  assert.equal(announcements.at(-1).vintedLocal, false);
  assert.equal(announcements.at(-1).backgroundReachable, false);
  assert.equal(announcements.at(-1).localAccount, undefined);
  assert.equal(readyEvents.length, 1);
  assert.equal(document.documentElement.dataset.flipbaseExtensionInstalled, 'false');
  runtime.lastError = undefined;
  tick();
  callbacks.shift()({ success: false });
  assert.equal(announcements.at(-1).installed, false);
  tick();
  callbacks.shift()({
    success: true,
    capabilities: { sellerOffers: true },
    result: { localAccount: null },
  });
  assert.equal(announcements.at(-1).installed, true);
  assert.equal(announcements.at(-1).vintedSellerOffers, true);
  tick();
  callbacks.shift()({ success: true, result: { localAccount: null } });
  assert.equal(announcements.at(-1).vintedSellerOffers, false);
  assert.ok(calls.every((message) => message.type === 'VINTED_LOCAL_ACCOUNT_STATUS'));
});

test('Website bridge keeps an invalidated runtime unavailable without crashing its periodic status check', () => {
  const announcements = [];
  let tick;
  const window = {
    location: { origin: appOrigin },
    postMessage: (reply) => announcements.push(reply),
    dispatchEvent() {},
    addEventListener() {},
  };
  window.top = window;
  const runtime = {
    sendMessage: () => {
      throw new Error('Extension context invalidated');
    },
  };
  assert.doesNotThrow(() =>
    vm.runInNewContext(
      readFileSync(
        new URL('../tools/flipbase-extension/flipbase-bridge.js', import.meta.url),
        'utf8',
      ),
      {
        window,
        document: { documentElement: { dataset: {} }, readyState: 'complete' },
        globalThis: { FlipbaseVintedLocal: core },
        chrome: { runtime },
        CustomEvent: class {},
        setInterval: (callback) => {
          tick = callback;
        },
      },
    ),
  );
  assert.doesNotThrow(() => tick());
  assert.equal(announcements.at(-1).installed, false);
  assert.equal(announcements.at(-1).vintedLocal, false);
});

test('Content script renders a reserved tab and only GETs identity with no cookies exported', async () => {
  const dom = new JSDOM('<!doctype html><body><main>Garderobe</main></body>', {
    url: 'https://www.vinted.de/',
  });
  dom.window.Range.prototype.getClientRects = () => [];
  let listener;
  const calls = [];
  const chrome = {
    runtime: {
      id: 'extension',
      getURL: (path) => `chrome-extension://extension/${path}`,
      onMessage: {
        addListener: (callback) => {
          listener = callback;
        },
      },
      sendMessage: (message) => calls.push(message),
    },
  };
  dom.window.FlipbaseVintedLocal = core;
  dom.window.chrome = chrome;
  dom.window.AbortSignal = AbortSignal;
  dom.window.fetch = async (path, options) => {
    calls.push({ path, options });
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'include');
    return {
      status: 200,
      ok: true,
      url: 'https://www.vinted.de/api/v2/users/current',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => profile,
    };
  };
  dom.window.eval = undefined;
  const context = vm.createContext({
    globalThis: dom.window,
    window: dom.window,
    location: dom.window.location,
    document: dom.window.document,
    chrome,
    URL,
    AbortSignal,
    fetch: dom.window.fetch,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    Date,
    Error,
    Number,
  });
  vm.runInContext(
    readFileSync(
      new URL('../tools/flipbase-extension/vinted-local-content.js', import.meta.url),
      'utf8',
    ),
    context,
  );
  assert.equal(
    listener({ type: 'VINTED_LOCAL_READY' }, { id: 'another-extension' }, () => {
      assert.fail('A foreign extension must not receive readiness.');
    }),
    false,
  );
  const readiness = await new Promise((resolve) =>
    listener({ type: 'VINTED_LOCAL_READY' }, { id: 'extension' }, resolve),
  );
  assert.equal(readiness.ready, true);
  assert.equal(readiness.capabilities.sellerOffers, false);
  dom.window.FlipbaseVintedNegotiation = { supportsSellerOffers: true };
  const updatedReadiness = await new Promise((resolve) =>
    listener({ type: 'VINTED_LOCAL_READY' }, { id: 'extension' }, resolve),
  );
  assert.equal(updatedReadiness.capabilities.sellerOffers, true);
  assert.equal(calls.length, 0);
  assert.equal(dom.window.document.querySelector('#flipbase-vinted-work-tab'), null);
  const response = await new Promise((resolve) =>
    listener({ type: 'VINTED_LOCAL_IDENTITY', timeoutMs: 1000 }, { id: 'extension' }, resolve),
  );
  assert.equal(response.success, true);
  assert.equal(response.result.identity.id, '123');
  assert.equal(
    dom.window.document.querySelector('#flipbase-vinted-work-tab').dataset.busy,
    'false',
  );
  const logo = dom.window.document.querySelector('.flipbase-vinted-work-logo');
  assert.equal(logo.src, 'chrome-extension://extension/images/flipbase-mark.png');
  assert.equal(logo.alt, 'Flipbase');
  dom.window.document.querySelector('button').click();
  assert.equal(calls.at(-1).type, 'VINTED_LOCAL_OPEN_USER_TAB');
  dom.window.close();
});

test('Manifest narrows application and provider access and keeps Kleinanzeigen autofill registered', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../tools/flipbase-extension/manifest.json', import.meta.url), 'utf8'),
  );
  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  assert.ok(!manifest.content_scripts.some((script) => script.matches.includes('<all_urls>')));
  const vintedContent = manifest.content_scripts.find((script) =>
    script.matches.includes('https://www.vinted.de/*'),
  );
  assert.equal(vintedContent.js.at(-1), 'vinted-local-account.js');
  assert.equal(manifest.version, '1.14.28');
  assert.ok(
    manifest.content_scripts.some(
      (script) =>
        script.matches.includes('https://www.kleinanzeigen.de/m-einstellungen.html*') &&
        script.js.includes('kleinanzeigen-provider-reader.js') &&
        script.js.includes('kleinanzeigen-local-content.js'),
    ),
  );
  assert.ok(
    vintedContent.js.indexOf('vinted-local-negotiation.js') <
      vintedContent.js.indexOf('vinted-local-core.js'),
  );
  assert.ok(
    manifest.content_scripts.some(
      (script) =>
        script.js.includes('kleinanzeigen-autofill.js') && script.js.includes('autofill-core.js'),
    ),
  );
  assert.deepEqual(manifest.permissions, ['storage', 'alarms', 'tabGroups']);
  assert.deepEqual(manifest.web_accessible_resources, [
    { resources: ['images/flipbase-mark.png'], matches: ['https://www.vinted.de/*'] },
  ]);
  assert.deepEqual(
    readFileSync(new URL('../tools/flipbase-extension/images/flipbase-mark.png', import.meta.url)),
    readFileSync(new URL('../public/images/logo-mark.png', import.meta.url)),
  );
});

function createReservedTabFixture(
  markup = '<main><input><button>Vinted-Aktion</button></main>',
  responseFor = () => profile,
) {
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, {
    url: 'https://www.vinted.de/',
  });
  const rectangle = { left: 20, top: 20, right: 220, bottom: 120, width: 200, height: 100 };
  dom.window.HTMLElement.prototype.getBoundingClientRect = () => rectangle;
  dom.window.Range.prototype.getClientRects = () => [rectangle];
  let listener;
  let status = 200;
  let pendingResponse;
  let reads = 0;
  const sentMessages = [];
  const chrome = {
    runtime: {
      id: 'extension',
      getURL: (path) => `chrome-extension://extension/${path}`,
      onMessage: { addListener: (callback) => (listener = callback) },
      sendMessage: (message) => sentMessages.push(message),
    },
  };
  const context = vm.createContext({
    globalThis: {
      FlipbaseVintedLocal: core,
      FlipbaseVintedMessages: messages,
      FlipbaseVintedInboxEvents: require('../tools/flipbase-extension/vinted-local-inbox-events.js'),
    },
    window: dom.window,
    location: dom.window.location,
    document: dom.window.document,
    chrome,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    Date,
    Number,
    Error,
    URL,
    AbortSignal,
    fetch: async (path, options) => {
      reads++;
      if (pendingResponse) await pendingResponse;
      return {
        status,
        ok: status === 200,
        url: new URL(path, 'https://www.vinted.de').href,
        headers: new Headers({ 'Content-Type': 'application/json' }),
        json: async () => responseFor(path, options),
      };
    },
  });
  vm.runInContext(
    readFileSync(
      new URL('../tools/flipbase-extension/vinted-local-content.js', import.meta.url),
      'utf8',
    ),
    context,
  );
  return {
    dom,
    sentMessages,
    get reads() {
      return reads;
    },
    setStatus: (nextStatus) => (status = nextStatus),
    holdResponse: (response) => (pendingResponse = response),
    readIdentity: () =>
      new Promise((resolve) =>
        listener({ type: 'VINTED_LOCAL_IDENTITY' }, { id: 'extension' }, resolve),
      ),
    sendMessage: (command) =>
      new Promise((resolve) =>
        listener(
          { type: 'VINTED_LOCAL_SEND', externalAccountId: '123', command },
          { id: 'extension' },
          resolve,
        ),
      ),
    readInbox: () =>
      new Promise((resolve) =>
        listener(
          {
            type: 'VINTED_LOCAL_INBOX',
            externalAccountId: '123',
            state: { nextPage: 1, versions: [] },
          },
          { id: 'extension' },
          resolve,
        ),
      ),
    mutationsSettled: () => new Promise((resolve) => setImmediate(resolve)),
  };
}

test('Content inbox reader uses the exact GET whitelist and keeps the reserved tab protected', async () => {
  const calls = [];
  const base = 'https://api.vinted.de/messaging/main/';
  const id = '00000000-0000-4000-8000-000000000051';
  const fixture = createReservedTabFixture(undefined, (path, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    calls.push(path);
    if (path === '/api/v2/users/current') return profile;
    if (path === base + 'inbox')
      return {
        conversations: [
          { id, is_unread_by_current_user: false, created_at: inboxConversation.updated_at },
        ],
        pagination: { has_next: false },
      };
    if (path === base + 'conversations/' + id)
      return {
        id,
        core_id_deprecated: 51,
        is_unread_by_current_user: false,
        messages: [{ conversation_id: id, data: inboxMessage }],
      };
    throw new Error('Unexpected provider path');
  });
  try {
    const response = await fixture.readInbox();
    assert.equal(response.success, true);
    assert.equal(
      response.result.batch.entries.filter((entry) => entry.kind === 'message').length,
      1,
    );
    assert.ok(calls.includes(base + 'inbox'));
    assert.equal(calls.filter((path) => path === base + 'conversations/' + id).length, 1);
    assert.equal(
      fixture.dom.window.document.querySelector('#flipbase-vinted-work-tab').dataset.protected,
      'true',
    );
  } finally {
    fixture.dom.window.close();
  }
});

test('Content inbox limits detail lookups and resumes unmapped conversations on the next read', async () => {
  const base = 'https://api.vinted.de/messaging/main/';
  const rows = [1, 2, 3, 4].map((number) => ({
    id: '00000000-0000-4000-8000-00000000000' + number,
    is_unread_by_current_user: false,
    created_at: inboxConversation.updated_at,
  }));
  const reads = [];
  const fixture = createReservedTabFixture(undefined, (path) => {
    if (path === '/api/v2/users/current') return profile;
    if (path === base + 'inbox') return { conversations: rows, pagination: { has_next: false } };
    const row = rows.find((item) => path === base + 'conversations/' + item.id);
    assert.ok(row);
    reads.push(row.id);
    return {
      id: row.id,
      core_id_deprecated: Number(row.id.at(-1)),
      is_unread_by_current_user: false,
      messages: [],
    };
  });
  try {
    const first = await fixture.readInbox();
    assert.equal(first.success, true);
    assert.equal(first.result.batch.conversationsComplete, false);
    assert.equal(first.result.batch.nextPage, 1);
    assert.deepEqual(
      reads,
      rows.slice(0, 3).map((row) => row.id),
    );
    const second = await fixture.readInbox();
    assert.equal(second.success, true);
    assert.equal(second.result.batch.conversationsComplete, true);
    assert.equal(second.result.batch.entries.length, 4);
    assert.equal(reads[3], rows[3].id);
    assert.ok(reads.length <= 6);
  } finally {
    fixture.dom.window.close();
  }
});

test('Reserved tab stays modal after import and blocks background clicks, typing and focus', async () => {
  const fixture = createReservedTabFixture();
  const { document } = fixture.dom.window;
  try {
    assert.equal((await fixture.readIdentity()).success, true);
    const overlay = document.querySelector('#flipbase-vinted-work-tab');
    assert.equal(overlay.dataset.busy, 'false');
    assert.equal(overlay.dataset.protected, 'true');
    assert.equal(overlay.getAttribute('role'), 'dialog');
    assert.equal(overlay.getAttribute('aria-modal'), 'true');
    assert.ok(document.querySelector('main').hasAttribute('inert'));
    let backgroundClicks = 0;
    const backgroundButton = document.querySelector('main button');
    backgroundButton.addEventListener('click', () => backgroundClicks++);
    const click = new fixture.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    assert.equal(backgroundButton.dispatchEvent(click), false);
    assert.equal(backgroundClicks, 0);
    const input = document.querySelector('input');
    const typing = new fixture.dom.window.KeyboardEvent('keydown', {
      key: 'a',
      bubbles: true,
      cancelable: true,
    });
    assert.equal(input.dispatchEvent(typing), false);
    input.focus();
    assert.equal(document.activeElement, overlay);
    overlay.querySelector('button').click();
    assert.equal(fixture.sentMessages.at(-1).type, 'VINTED_LOCAL_OPEN_USER_TAB');
    const nextSection = document.createElement('section');
    document.body.append(nextSection);
    await fixture.mutationsSettled();
    assert.ok(nextSection.hasAttribute('inert'));
  } finally {
    fixture.dom.window.close();
  }
});

test('A newly shown manual challenge releases the page and restores its original inert state', async () => {
  const fixture = createReservedTabFixture(
    '<main><input></main><aside inert="original">Hinweis</aside>',
  );
  const { document } = fixture.dom.window;
  try {
    assert.equal((await fixture.readIdentity()).success, true);
    const overlay = document.querySelector('#flipbase-vinted-work-tab');
    const challenge = document.createElement('iframe');
    challenge.src = 'https://captcha-delivery.com/captcha/';
    document.querySelector('main').append(challenge);
    await fixture.mutationsSettled();
    assert.equal(overlay.dataset.protected, 'false');
    assert.equal(overlay.getAttribute('aria-modal'), null);
    assert.ok(!document.querySelector('main').hasAttribute('inert'));
    assert.equal(document.querySelector('aside').getAttribute('inert'), 'original');
    const input = document.querySelector('input');
    assert.equal(
      input.dispatchEvent(
        new fixture.dom.window.KeyboardEvent('keydown', {
          key: 'a',
          bubbles: true,
          cancelable: true,
        }),
      ),
      true,
    );
    input.focus();
    assert.equal(document.activeElement, input);
    assert.equal((await fixture.readIdentity()).success, false);
    assert.equal(fixture.reads, 1);
    challenge.remove();
    await fixture.mutationsSettled();
    assert.equal(overlay.dataset.protected, 'true');
    assert.equal(fixture.reads, 1);
  } finally {
    fixture.dom.window.close();
  }
});

test('Visible login and SMS checks are usable without starting any API read', async () => {
  for (const markup of [
    '<main><input type="password"></main>',
    '<main>Bestätigungscode<input></main>',
  ]) {
    const fixture = createReservedTabFixture(markup);
    try {
      assert.equal((await fixture.readIdentity()).success, false);
      assert.equal(fixture.reads, 0);
      assert.equal(
        fixture.dom.window.document.querySelector('#flipbase-vinted-work-tab').dataset.protected,
        'false',
      );
      assert.ok(!fixture.dom.window.document.querySelector('main').hasAttribute('inert'));
    } finally {
      fixture.dom.window.close();
    }
  }
});

test('A blocked reserved session stays stopped even when the block text disappears', async () => {
  const fixture = createReservedTabFixture();
  const { document } = fixture.dom.window;
  try {
    await fixture.readIdentity();
    const main = document.querySelector('main');
    main.textContent = 'Deine Sitzung wurde blockiert';
    await fixture.mutationsSettled();
    main.textContent = 'Garderobe';
    await fixture.mutationsSettled();
    const response = await fixture.readIdentity();
    assert.equal(response.success, false);
    assert.match(response.error, /Sitzung blockiert/);
    assert.equal(fixture.reads, 1);
    assert.equal(document.querySelector('#flipbase-vinted-work-tab').dataset.protected, 'true');
  } finally {
    fixture.dom.window.close();
  }
});

test('An expired API login releases the reserved page for signing in', async () => {
  const fixture = createReservedTabFixture();
  const { document } = fixture.dom.window;
  try {
    fixture.setStatus(401);
    assert.equal((await fixture.readIdentity()).success, false);
    assert.equal(
      fixture.dom.window.document.querySelector('#flipbase-vinted-work-tab').dataset.protected,
      'false',
    );
    assert.ok(!fixture.dom.window.document.querySelector('main').hasAttribute('inert'));
    document.querySelector('main').className = 'updated-wardrobe';
    await fixture.mutationsSettled();
    const overlay = document.querySelector('#flipbase-vinted-work-tab');
    assert.equal(overlay.dataset.protected, 'false');
    assert.ok(!document.querySelector('main').hasAttribute('inert'));
    assert.match(overlay.querySelector('p').textContent, /Melde Dich zuerst/);
    assert.equal(fixture.reads, 1);
    fixture.setStatus(200);
    assert.equal((await fixture.readIdentity()).success, true);
    assert.equal(overlay.dataset.protected, 'true');
    assert.equal(fixture.reads, 2);
  } finally {
    fixture.dom.window.close();
  }
});

test('A manual check during an API read stops that read even if the check disappears before the response', async () => {
  const fixture = createReservedTabFixture();
  const { document } = fixture.dom.window;
  try {
    let finishResponse;
    fixture.holdResponse(new Promise((resolve) => (finishResponse = resolve)));
    const read = fixture.readIdentity();
    const challenge = document.createElement('iframe');
    challenge.src = 'https://captcha-delivery.com/captcha/';
    document.querySelector('main').append(challenge);
    await fixture.mutationsSettled();
    challenge.remove();
    await fixture.mutationsSettled();
    finishResponse();
    const response = await read;
    assert.equal(response.success, false);
    assert.match(response.error, /manuelle Prüfung/);
    assert.equal(fixture.reads, 1);
  } finally {
    fixture.dom.window.close();
  }
});

test('Content script ignores transparent and off-screen CAPTCHA frames and pauses for a visible challenge', async () => {
  const cases = [
    {
      markup: '<iframe style="opacity:0" src="https://captcha-delivery.com/captcha/"></iframe>',
      rectangle: { left: 20, top: 20, right: 220, bottom: 120, width: 200, height: 100 },
      expectedReady: true,
    },
    {
      markup:
        '<div style="opacity:0"><iframe src="https://captcha-delivery.com/captcha/"></iframe></div>',
      rectangle: { left: 20, top: 20, right: 220, bottom: 120, width: 200, height: 100 },
      expectedReady: true,
    },
    {
      markup: '<iframe src="https://captcha-delivery.com/captcha/"></iframe>',
      rectangle: { left: -400, top: 20, right: -200, bottom: 120, width: 200, height: 100 },
      expectedReady: true,
    },
    {
      markup: '<iframe src="https://captcha-delivery.com/captcha/"></iframe>',
      rectangle: { left: 20, top: 20, right: 220, bottom: 120, width: 200, height: 100 },
      expectedReady: false,
    },
  ];
  for (const fixture of cases) {
    const dom = new JSDOM(`<!doctype html><body>${fixture.markup}</body>`, {
      url: 'https://www.vinted.de/',
    });
    dom.window.Range.prototype.getClientRects = () => [];
    dom.window.document.querySelector('iframe').getBoundingClientRect = () => fixture.rectangle;
    let listener;
    let reads = 0;
    const chrome = {
      runtime: {
        id: 'extension',
        getURL: (path) => `chrome-extension://extension/${path}`,
        onMessage: {
          addListener: (callback) => {
            listener = callback;
          },
        },
      },
    };
    const context = vm.createContext({
      globalThis: { FlipbaseVintedLocal: core },
      window: dom.window,
      location: dom.window.location,
      document: dom.window.document,
      chrome,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      Date,
      Number,
      Error,
      URL,
      AbortSignal,
      fetch: async () => {
        reads++;
        return {
          status: 200,
          ok: true,
          url: 'https://www.vinted.de/api/v2/users/current',
          headers: new Headers({ 'Content-Type': 'application/json' }),
          json: async () => profile,
        };
      },
    });
    vm.runInContext(
      readFileSync(
        new URL('../tools/flipbase-extension/vinted-local-content.js', import.meta.url),
        'utf8',
      ),
      context,
    );
    const response = await new Promise((resolve) =>
      listener({ type: 'VINTED_LOCAL_IDENTITY' }, { id: 'extension' }, resolve),
    );
    assert.equal(response.success, fixture.expectedReady);
    assert.equal(reads, fixture.expectedReady ? 1 : 0);
    assert.equal(
      dom.window.document.querySelector('#flipbase-vinted-work-tab').dataset.busy,
      'false',
    );
    if (!fixture.expectedReady) assert.match(response.error, /manuelle Prüfung/);
    dom.window.close();
  }
});

test('Content script reads rendered messages without script translations, hidden text or its own overlay', async () => {
  const rectangle = { left: 20, top: 20, right: 220, bottom: 120, width: 200, height: 100 };
  const cases = [
    {
      markup:
        '<main>Vinted</main><script>{"sms":"Bestätigungscode","blocked":"Deine Sitzung wurde blockiert"}</script><style>/* Bestätigungscode */</style><noscript>Bestätigungscode</noscript><template><p>Bestätigungscode</p></template>',
      expectedReady: true,
    },
    {
      markup: '<main>Vinted<div style="display:none"><p>Bestätigungscode</p></div></main>',
      expectedReady: true,
    },
    {
      markup: '<main>Vinted<div style="opacity:0"><p>Bestätigungscode</p></div></main>',
      expectedReady: true,
    },
    { markup: '<main><p>Gib Deinen Bestätigungscode ein</p></main>', expectedReady: false },
  ];
  for (const fixture of cases) {
    const dom = new JSDOM(`<!doctype html><body>${fixture.markup}</body>`, {
      url: 'https://www.vinted.de/',
    });
    // Chromiums innerText-Verhalten bei Skripten und sichtbare Textgeometrie nachbilden.
    for (const script of dom.window.document.querySelectorAll('script')) {
      Object.defineProperty(script, 'innerText', { value: script.textContent });
    }
    for (const element of dom.window.document.querySelectorAll('*')) {
      element.getBoundingClientRect = () => rectangle;
    }
    dom.window.Range.prototype.getClientRects = () => [rectangle];
    let listener;
    let reads = 0;
    const chrome = {
      runtime: {
        id: 'extension',
        getURL: (path) => `chrome-extension://extension/${path}`,
        onMessage: { addListener: (callback) => (listener = callback) },
      },
    };
    const context = vm.createContext({
      globalThis: { FlipbaseVintedLocal: core },
      window: dom.window,
      location: dom.window.location,
      document: dom.window.document,
      chrome,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      Date,
      Number,
      Error,
      URL,
      AbortSignal,
      fetch: async () => {
        reads++;
        return {
          status: 200,
          ok: true,
          url: 'https://www.vinted.de/api/v2/users/current',
          headers: new Headers({ 'Content-Type': 'application/json' }),
          json: async () => profile,
        };
      },
    });
    vm.runInContext(
      readFileSync(
        new URL('../tools/flipbase-extension/vinted-local-content.js', import.meta.url),
        'utf8',
      ),
      context,
    );
    const readIdentity = () =>
      new Promise((resolve) =>
        listener({ type: 'VINTED_LOCAL_IDENTITY' }, { id: 'extension' }, resolve),
      );
    const response = await readIdentity();
    assert.equal(response.success, fixture.expectedReady);
    assert.equal(reads, fixture.expectedReady ? 1 : 0);
    if (!fixture.expectedReady) assert.match(response.error, /Bestätigungscode/);
    if (fixture.expectedReady) {
      dom.window.document.querySelector('#flipbase-vinted-work-tab p').textContent =
        'Bestätigungscode';
      assert.equal((await readIdentity()).success, true);
      assert.equal(reads, 2);
    }
    dom.window.close();
  }
});

function createChromeBackgroundFixture({
  receive,
  existingTab,
  edgeResponse,
  permissionGranted = true,
  enableLifecycle = false,
  accelerateTimers = false,
  consent = true,
  negotiationRuntime = require('../tools/flipbase-extension/vinted-local-negotiation.js'),
} = {}) {
  let stored = existingTab ? { [core.storageKey]: { tabId: existingTab.id } } : {};
  let nextTabId = 10;
  let edgeStatus = 200;
  const tabs = new Map();
  if (existingTab) tabs.set(existingTab.id, existingTab);
  const messages = [];
  const edgeCalls = [];
  const createdTabs = [];
  const updatedTabs = [];
  const consentWindows = [];
  let currentTime = Date.now();
  class FixtureDate extends Date {
    static now() {
      return accelerateTimers ? currentTime : Date.now();
    }
  }
  const sender = {
    id: 'extension',
    frameId: 0,
    url: `${appOrigin}/marketplaces/vinted`,
    origin: appOrigin,
    tab: { id: 4, incognito: false },
  };
  const validExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  function startBackground() {
    const listeners = [];
    const lifecycle = {};
    const local = {
      setAccessLevel: async (options) => assert.equal(options.accessLevel, 'TRUSTED_CONTEXTS'),
      get: async (key) => ({ [key]: structuredClone(stored[key]) }),
      set: async (input) => {
        stored = { ...stored, ...structuredClone(input) };
      },
      remove: async (key) => {
        delete stored[key];
      },
    };
    const chrome = {
      storage: { local },
      permissions: { contains: async () => permissionGranted },
      runtime: {
        id: 'extension',
        getURL: (path) => `chrome-extension://extension/${path}`,
        onMessage: { addListener: (listener) => listeners.push(listener) },
        ...(enableLifecycle
          ? {
              onStartup: {
                addListener: (listener) => {
                  lifecycle.startup = listener;
                },
              },
              onInstalled: {
                addListener: (listener) => {
                  lifecycle.installed = listener;
                },
              },
            }
          : {}),
      },
      windows: {
        create: async (options) => {
          consentWindows.push(options);
          if (consent !== null)
            queueMicrotask(() => {
              listeners[0](
                {
                  type: 'VINTED_PAIRING_CONFIRM',
                  nonce: options.url.split('#')[1],
                  approved: consent,
                },
                { id: 'extension', frameId: 0, url: options.url },
                () => {},
              );
            });
          return { id: 99 };
        },
        remove: async () => {},
      },
      tabs: {
        ...(enableLifecycle
          ? {
              onRemoved: {
                addListener: (listener) => {
                  lifecycle.removed = listener;
                },
              },
            }
          : {}),
        remove: async (tabId) => tabs.delete(tabId),
        create: async (options) => {
          createdTabs.push(options);
          const { url } = options;
          const tab = { ...options, id: nextTabId++, url, status: 'complete', incognito: false };
          tabs.set(tab.id, tab);
          return tab;
        },
        get: async (tabId) => {
          if (!tabs.has(tabId)) throw new Error('closed');
          return tabs.get(tabId);
        },
        update: async (tabId, options) => {
          updatedTabs.push({ tabId, ...options });
          const tab = { ...tabs.get(tabId), ...options };
          tabs.set(tabId, tab);
          return tab;
        },
        move: async (tabId, options) => {
          const tab = { ...tabs.get(tabId), ...options };
          tabs.set(tabId, tab);
          return tab;
        },
        sendMessage: async (tabId, message) => {
          assert.ok(tabs.has(tabId));
          messages.push({ tabId, message });
          if (receive) {
            const response = await receive(tabId, message);
            if (response !== undefined) return response;
          }
          if (message.type === 'VINTED_LOCAL_READY')
            return { success: true, ready: true, capabilities: { sellerOffers: true } };
          assert.ok(message.timeoutMs > 0 && message.timeoutMs <= 35000);
          return {
            success: true,
            result:
              message.type === 'VINTED_LOCAL_IDENTITY'
                ? { identity }
                : {
                    snapshot: core.parseSnapshot(
                      identity,
                      profile,
                      [item],
                      new Date().toISOString(),
                      true,
                    ),
                  },
          };
        },
      },
    };
    const context = vm.createContext({
      chrome,
      globalThis: { FlipbaseVintedLocal: core, FlipbaseVintedNegotiation: negotiationRuntime },
      crypto: webcrypto,
      TextEncoder,
      URL,
      Date: FixtureDate,
      Number,
      Error,
      JSON,
      Uint8Array,
      AbortSignal,
      setTimeout: (callback, timeoutMs) =>
        setTimeout(
          () => {
            if (accelerateTimers && timeoutMs <= 300) currentTime += timeoutMs;
            callback();
          },
          accelerateTimers && timeoutMs <= 300 ? 1 : timeoutMs,
        ),
      clearTimeout,
      fetch: async (url, options) => {
        assert.equal(url, payload.apiUrl);
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'error');
        const auth = options.headers.Authorization;
        assert.match(auth, /^Bearer [0-9a-f]{64}$/);
        const body = JSON.parse(options.body);
        edgeCalls.push(body);
        return {
          status: edgeStatus,
          ok: edgeStatus === 200,
          json: async () =>
            edgeResponse
              ? edgeResponse(body, validExpires)
              : body.action === 'heartbeat'
                ? { ok: true, externalAccountId: '123', expiresAt: validExpires }
                : {
                    ok: true,
                    counts: { profile: 1, publication: 1 },
                    observedAt: body.snapshot.observedAt,
                  },
        };
      },
    });
    vm.runInContext(
      readFileSync(
        new URL('../tools/flipbase-extension/vinted-local-background.js', import.meta.url),
        'utf8',
      ),
      context,
    );
    const listener = listeners[0];
    return {
      listener,
      lifecycle,
      call: (message, from = sender) => new Promise((resolve) => listener(message, from, resolve)),
    };
  }
  return {
    startBackground,
    tabs,
    messages,
    edgeCalls,
    createdTabs,
    updatedTabs,
    consentWindows,
    validExpires,
    sender,
    get stored() {
      return stored;
    },
    setEdgeStatus: (status) => (edgeStatus = status),
  };
}

test('Pairing requires an extension-window decision and rejects website forgeries and replay', async () => {
  const fixture = createChromeBackgroundFixture({ consent: null });
  const background = fixture.startBackground();
  await background.call({ type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'consent-prepare' });
  const bindingPayload = {
    ...payload,
    tokenHash: fixture.stored[core.storageKey].tokenHash,
    expiresAt: fixture.validExpires,
  };
  const binding = background.call({
    type: 'FLIPBASE_VINTED_LOCAL_BIND',
    requestId: 'consent-bind',
    payload: bindingPayload,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(fixture.edgeCalls.length, 0);
  assert.equal(fixture.stored[core.storageKey].binding, undefined);
  const url = fixture.consentWindows[0].url;
  const nonce = url.split('#')[1];
  const decision = { type: 'VINTED_PAIRING_CONFIRM', nonce, approved: true };
  for (const sender of [fixture.sender, { id: 'other', url }, { id: 'extension', frameId: 1, url }])
    assert.equal(
      background.listener(decision, sender, () => assert.fail('Forged approval')),
      false,
    );
  assert.equal(fixture.edgeCalls.length, 0);
  const sender = { id: 'extension', frameId: 0, url };
  const details = await background.call({ type: 'VINTED_PAIRING_READ', nonce }, sender);
  assert.equal(details.workspaceId, workspaceId);
  assert.equal(details.externalAccountId, '123');
  assert.ok(!JSON.stringify(details).includes(fixture.stored[core.storageKey].secret));
  await background.call({ ...decision, approved: false }, sender);
  assert.equal((await binding).success, false);
  assert.equal(fixture.edgeCalls.length, 0);
  assert.equal(
    background.listener(decision, sender, () => assert.fail('Replay')),
    false,
  );
});

test('Runtime fails closed without its trusted consent adapter and permits explicit approval', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  setup.adapter.confirmBinding = undefined;
  await assert.rejects(
    () => setup.runtime.run(request('BIND', payload), appOrigin),
    /nicht bestätigt/,
  );
  assert.equal(setup.edgeCalls.length, 0);
  assert.equal(setup.saved.pendingScope, undefined);
  setup.adapter.confirmBinding = async (binding, current) => {
    assert.equal(binding.workspaceId, workspaceId);
    assert.equal(current.id, '123');
    return true;
  };
  await setup.runtime.run(request('BIND', payload), appOrigin);
  assert.equal(setup.saved.binding.workspaceId, workspaceId);
});

test('Readiness accepts only a payload-free trusted request', () => {
  const message = { type: 'FLIPBASE_VINTED_LOCAL_READINESS', requestId: 'readiness' };
  assert.deepEqual(core.parseRequest(message, appOrigin), {
    action: 'READINESS',
    requestId: 'readiness',
  });
  assert.equal(core.parseRequest({ ...message, payload: scope }, appOrigin), null);
  assert.equal(core.parseRequest(message, 'https://evil.test'), null);
});

test('Explicit recheck accepts only a payload-free trusted request', () => {
  const message = { type: 'FLIPBASE_VINTED_LOCAL_RECHECK', requestId: 'recheck' };
  assert.deepEqual(core.parseRequest(message, appOrigin), {
    action: 'RECHECK',
    requestId: 'recheck',
  });
  assert.equal(core.parseRequest({ ...message, payload: scope }, appOrigin), null);
  assert.equal(core.parseRequest(message, 'https://evil.test'), null);
});

test('Explicit recheck can recover a completed human check without sending while automatic readiness stays paused', async () => {
  for (const pauseReason of ['interaction_required', 'verification_required']) {
    const setup = harness();
    await setup.runtime.run(request('PREPARE'), appOrigin);
    await setup.runtime.run(request('BIND', payload), appOrigin);
    await setup.adapter.save({ ...setup.saved, schedule: { pauseReason } });
    setup.edgeCalls.length = 0;
    assert.equal(
      (await setup.runtime.run(request('READINESS'), appOrigin)).state,
      'challenge_required',
    );
    assert.deepEqual(setup.edgeCalls, []);
    assert.equal(setup.saved.schedule.pauseReason, pauseReason);
    assert.equal((await setup.runtime.run(request('RECHECK'), appOrigin)).state, 'ready');
    assert.equal(setup.saved.schedule.pauseReason, undefined);
    assert.deepEqual(
      setup.edgeCalls.map((entry) => entry.action),
      ['heartbeat'],
    );
  }
});

test('Explicit recheck preserves incomplete challenges and never clears a manual pause, revocation, block or identity change', async () => {
  for (const [pauseReason, expected] of [
    ['interaction_required', 'challenge_required'],
    ['verification_required', 'challenge_required'],
    ['manual', 'paused'],
    ['local_binding_revoked', 'revoked'],
    ['session_blocked', 'blocked'],
    ['identity_changed', 'identity_mismatch'],
  ]) {
    const setup = harness();
    await setup.runtime.run(request('PREPARE'), appOrigin);
    await setup.runtime.run(request('BIND', payload), appOrigin);
    await setup.adapter.save({ ...setup.saved, schedule: { pauseReason } });
    setup.edgeCalls.length = 0;
    setup.adapter.readIdentity = async () => {
      assert.ok(['interaction_required', 'verification_required'].includes(pauseReason));
      const error = new Error('Human check still visible');
      error.code = pauseReason;
      throw error;
    };
    assert.equal((await setup.runtime.run(request('RECHECK'), appOrigin)).state, expected);
    assert.equal(setup.saved.schedule.pauseReason, pauseReason);
    assert.ok(setup.edgeCalls.every((entry) => entry.action === 'heartbeat'));
  }
});

test('Explicit recheck rejects a changed identity after a completed challenge', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  await setup.adapter.save({ ...setup.saved, schedule: { pauseReason: 'interaction_required' } });
  setup.setIdentity({ id: '456', username: 'other' });
  setup.edgeCalls.length = 0;
  assert.equal((await setup.runtime.run(request('RECHECK'), appOrigin)).state, 'identity_mismatch');
  assert.equal(setup.saved.binding.externalAccountId, '123');
  assert.deepEqual(
    setup.edgeCalls.map((entry) => entry.action),
    ['heartbeat'],
  );
});

test('Readiness is unbound without opening Vinted and never exposes installation secrets', async () => {
  const setup = harness();
  setup.adapter.readIdentity = async () => assert.fail('Unbound readiness must not open Vinted');
  const result = await setup.runtime.run(request('READINESS'), appOrigin);
  assert.deepEqual(result, {
    state: 'unbound',
    workspaceId: null,
    connectionId: null,
    externalAccountId: null,
    checkedAt: observedAt,
    version: '1.7.0',
  });
  assert.deepEqual(setup.edgeCalls, []);
});

test('Readiness restores only a verified identity and clears only an ordinary login pause without sends', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  await setup.adapter.save({
    ...setup.saved,
    schedule: { pauseReason: 'login_required' },
    pendingFinish: { outcome: 'outcome_unknown' },
  });
  setup.edgeCalls.length = 0;
  const result = await setup.runtime.run(request('READINESS'), appOrigin);
  assert.equal(result.state, 'ready');
  assert.equal(result.workspaceId, workspaceId);
  assert.equal(result.connectionId, connectionId);
  assert.equal(result.externalAccountId, '123');
  assert.equal(setup.saved.schedule.pauseReason, undefined);
  assert.ok(setup.saved.pendingFinish);
  assert.deepEqual(
    setup.edgeCalls.map((entry) => entry.action),
    ['heartbeat'],
  );
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(
    (await setup.runtime.run(request('READINESS'), 'https://flipbase.de')).state,
    'unbound',
  );
  setup.setIdentity({ id: '456', username: 'other' });
  assert.equal(
    (await setup.runtime.run(request('READINESS'), appOrigin)).state,
    'identity_mismatch',
  );
});

test('Readiness preserves manual pauses, challenges, blocked sessions and explicit revocation', async () => {
  for (const [pauseReason, expected] of [
    ['manual', 'paused'],
    ['interaction_required', 'challenge_required'],
    ['verification_required', 'challenge_required'],
    ['session_blocked', 'blocked'],
    ['local_binding_revoked', 'revoked'],
  ]) {
    const setup = harness();
    await setup.runtime.run(request('PREPARE'), appOrigin);
    await setup.runtime.run(request('BIND', payload), appOrigin);
    await setup.adapter.save({ ...setup.saved, schedule: { pauseReason } });
    setup.adapter.readIdentity = async () => assert.fail('Do not bypass pause');
    setup.edgeCalls.length = 0;
    assert.equal((await setup.runtime.run(request('READINESS'), appOrigin)).state, expected);
    assert.equal(setup.saved.schedule.pauseReason, pauseReason);
    assert.deepEqual(setup.edgeCalls, []);
  }
});

test('Readiness distinguishes expired grants from ambiguous server rejection', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  setup.adapter.edge = async () => {
    throw new core.LocalBindingInvalidError();
  };
  assert.equal((await setup.runtime.run(request('READINESS'), appOrigin)).state, 'unavailable');
  setup.setTime(Date.parse(expiresAt) + 1);
  assert.equal((await setup.runtime.run(request('READINESS'), appOrigin)).state, 'expired');
});

test('Denied Chrome website access performs no tab creation or receiver recovery', async () => {
  const fixture = createChromeBackgroundFixture({ permissionGranted: false });
  const result = await fixture
    .startBackground()
    .call({ type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'permission-denied' });
  assert.equal(result.success, false);
  assert.equal(fixture.createdTabs.length, 0);
  assert.equal(fixture.messages.length, 0);
});

test('A bound worker restart immediately verifies readiness without claiming or sending', async () => {
  const fixture = createChromeBackgroundFixture({ enableLifecycle: true });
  const first = fixture.startBackground();
  await new Promise((resolve) => setImmediate(resolve));
  await first.call({ type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'startup-prepare' });
  await first.call({
    type: 'FLIPBASE_VINTED_LOCAL_BIND',
    requestId: 'startup-bind',
    payload: {
      ...payload,
      tokenHash: fixture.stored[core.storageKey].tokenHash,
      expiresAt: fixture.validExpires,
    },
  });
  fixture.tabs.delete(fixture.stored[core.storageKey].tabId);
  fixture.edgeCalls.length = 0;
  const restarted = fixture.startBackground();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(fixture.stored[core.storageKey].readiness?.state, 'ready');
  assert.equal(fixture.tabs.size, 1);
  assert.deepEqual(
    fixture.edgeCalls.map((entry) => entry.action),
    ['heartbeat'],
  );
  assert.ok(fixture.createdTabs.every((entry) => entry.active === false && entry.pinned));
  const lostTabId = fixture.stored[core.storageKey].tabId;
  fixture.tabs.delete(lostTabId);
  restarted.lifecycle.removed(lostTabId);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.notEqual(fixture.stored[core.storageKey].tabId, lostTabId);
  assert.equal(fixture.tabs.size, 1);
  assert.equal(fixture.stored[core.storageKey].readiness.state, 'ready');
});

test('Bound application and ordinary Vinted frames receive the same safe checked readiness', async () => {
  const fixture = createChromeBackgroundFixture();
  const background = fixture.startBackground();
  await background.call({ type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'checked-prepare' });
  await background.call({
    type: 'FLIPBASE_VINTED_LOCAL_BIND',
    requestId: 'checked-bind',
    payload: {
      ...payload,
      tokenHash: fixture.stored[core.storageKey].tokenHash,
      expiresAt: fixture.validExpires,
    },
  });
  const checked = await background.call({
    type: 'FLIPBASE_VINTED_LOCAL_READINESS',
    requestId: 'checked-readiness',
  });
  assert.equal(checked.success, true);
  assert.equal(checked.result.state, 'ready');
  assert.deepEqual(Object.keys(checked.result).sort(), [
    'checkedAt',
    'connectionId',
    'externalAccountId',
    'state',
    'version',
    'workspaceId',
  ]);
  const sender = {
    ...fixture.sender,
    origin: 'https://www.vinted.de',
    url: 'https://www.vinted.de/',
  };
  const status = await background.call({ type: 'VINTED_LOCAL_ACCOUNT_STATUS' }, sender);
  assert.equal(status.result.readiness.state, 'ready');
  assert.equal(status.result.binding.workspaceId, workspaceId);
  const explicit = await background.call({ type: 'VINTED_LOCAL_ACCOUNT_READINESS' }, sender);
  assert.equal(explicit.result.state, 'ready');
  fixture.stored[core.storageKey].schedule = { pauseReason: 'interaction_required' };
  fixture.edgeCalls.length = 0;
  assert.equal(
    (await background.call({ type: 'VINTED_LOCAL_ACCOUNT_READINESS' }, sender)).result.state,
    'challenge_required',
  );
  assert.deepEqual(fixture.edgeCalls, []);
  assert.equal(
    (await background.call({ type: 'VINTED_LOCAL_ACCOUNT_RECHECK' }, sender)).result.state,
    'ready',
  );
  assert.deepEqual(
    fixture.edgeCalls.map((entry) => entry.action),
    ['heartbeat'],
  );
  fixture.stored[core.storageKey].schedule = { pauseReason: 'manual' };
  assert.equal(
    (
      await background.call({
        type: 'FLIPBASE_VINTED_LOCAL_RECHECK',
        requestId: 'manual-pause-preserved',
      })
    ).result.state,
    'paused',
  );
  assert.equal(fixture.stored[core.storageKey].schedule.pauseReason, 'manual');
  assert.equal(
    background.listener({ type: 'VINTED_LOCAL_ACCOUNT_READINESS', payload: scope }, sender, () =>
      assert.fail('Unexpected status'),
    ),
    false,
  );
  assert.equal(
    background.listener({ type: 'VINTED_LOCAL_ACCOUNT_RECHECK', payload: scope }, sender, () =>
      assert.fail('Unexpected recheck'),
    ),
    false,
  );
  assert.ok(!JSON.stringify(status).includes(fixture.stored[core.storageKey].secret));
  const foreignApp = {
    ...fixture.sender,
    origin: 'https://flipbase.de',
    url: 'https://flipbase.de/',
  };
  const foreign = await background.call({ type: 'VINTED_LOCAL_ACCOUNT_STATUS' }, foreignApp);
  assert.equal(foreign.result.localAccount, null);
  assert.equal(foreign.result.readiness.workspaceId, null);
});

test('Seller-offer capability requires the new extension runtime but no existing work tab', async () => {
  for (const [negotiationRuntime, available] of [
    [{}, false],
    [require('../tools/flipbase-extension/vinted-local-negotiation.js'), true],
  ]) {
    const fixture = createChromeBackgroundFixture({ negotiationRuntime });
    const status = await fixture.startBackground().call({ type: 'VINTED_LOCAL_ACCOUNT_STATUS' });
    assert.equal(status.capabilities.sellerOffers, available);
    assert.equal(fixture.createdTabs.length, 0);
    assert.deepEqual(fixture.edgeCalls, []);
    assert.deepEqual(fixture.messages, []);
  }
});

for (const previousTab of ['outdated', 'closed', 'missing']) {
  test(`Seller offer prepares an ${previousTab} work tab before Begin and sends only in the capable work tab`, async () => {
    const fixture = createChromeBackgroundFixture({
      existingTab: { id: 90, url: 'https://www.vinted.de/', status: 'complete', incognito: false },
      accelerateTimers: true,
      receive: async (tabId, message) => {
        if (tabId === 90 && message.type === 'VINTED_LOCAL_READY')
          return { success: true, ready: true };
        if (message.type === 'VINTED_LOCAL_NEGOTIATION_SEND') {
          assert.equal(tabId, 10);
          return { success: true, result: { outcome: { outcome: 'sent', externalId: '98' } } };
        }
      },
      edgeResponse: (body, expiresAt) => {
        if (body.action === 'heartbeat')
          return {
            ok: true,
            externalAccountId: '123',
            expiresAt,
            messagesRead: true,
            messagesSend: true,
          };
        if (body.action === 'negotiation_claim')
          return {
            jobId: anotherId,
            claimToken: anotherId,
            ...scope,
            externalAccountId: '123',
            expiresAt,
            command: {
              kind: 'seller_offer',
              externalConversationId: '77',
              itemId: '42',
              buyerId: '73',
              originalPriceCents: 5000,
              priceCents: 3500,
              currency: 'EUR',
            },
            sourceOffer: null,
            confirmedOffer: null,
          };
        if (body.action === 'negotiation_start')
          assert.equal(fixture.stored[core.storageKey].tabId, 10);
        return { ok: true };
      },
    });
    fixture.tabs.set(91, { id: 91, url: 'https://www.vinted.de/', status: 'complete' });
    const background = fixture.startBackground();
    const prepared = await background.call({
      type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
      requestId: 'old-receiver-prepare',
    });
    assert.equal(prepared.success, true);
    await background.call({
      type: 'FLIPBASE_VINTED_LOCAL_BIND',
      requestId: 'old-receiver-bind',
      payload: {
        ...payload,
        tokenHash: prepared.result.tokenHash,
        expiresAt: fixture.validExpires,
      },
    });
    if (previousTab !== 'outdated') fixture.tabs.delete(90);
    if (previousTab === 'missing') delete fixture.stored[core.storageKey].tabId;
    const status = await background.call({ type: 'VINTED_LOCAL_ACCOUNT_STATUS' });
    assert.equal(status.capabilities.sellerOffers, true);
    const sent = await background.call({
      type: 'FLIPBASE_VINTED_LOCAL_NEGOTIATIONS_SEND',
      requestId: 'old-receiver-send',
      payload: scope,
    });
    assert.equal(sent.success, true, sent.error);
    assert.equal(sent.result.outcome, 'sent');
    assert.equal(fixture.stored[core.storageKey].tabId, 10);
    assert.equal(fixture.tabs.has(90), false);
    assert.equal(fixture.tabs.has(91), true);
    assert.deepEqual(
      fixture.messages
        .filter(({ message }) => message.type === 'VINTED_LOCAL_NEGOTIATION_SEND')
        .map(({ tabId }) => tabId),
      [10],
    );
    assert.ok(!fixture.messages.some(({ tabId }) => tabId === 91));
  });
}

test('Scheduler rechecks a login pause once but never checks a persisted human challenge', async () => {
  let stored = { binding: { expiresAt }, schedule: { pauseReason: 'login_required' } };
  let checks = 0;
  const calls = [];
  const runner = scheduler.createScheduler({
    now: () => Date.parse(observedAt),
    load: async () => stored,
    save: async (next) => {
      stored = next;
    },
    readiness: async () => {
      checks++;
      stored = { ...stored, schedule: {} };
      return { state: 'ready' };
    },
    run: async (action) => {
      calls.push(action);
      return {};
    },
  });
  await runner.tick();
  assert.equal(checks, 1);
  assert.equal(calls[0], 'INBOX_SYNC');
  stored.schedule.pauseReason = 'interaction_required';
  await runner.tick();
  assert.equal(checks, 1);
});

test('Chrome background adapter recovers the reserved tab and refuses non-application senders', async () => {
  const fixture = createChromeBackgroundFixture();
  const { startBackground, tabs, edgeCalls, validExpires, sender } = fixture;
  const background = startBackground();
  const prepare = { type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId: 'prepare-tab' };
  assert.equal(
    background.listener(prepare, { ...sender, origin: 'https://evil.test' }, () => {}),
    false,
  );
  assert.equal(
    background.listener(prepare, { ...sender, frameId: 1 }, () => {}),
    false,
  );
  const prepared = await background.call(prepare);
  assert.equal(prepared.success, true);
  assert.equal(tabs.size, 1);
  const boundPayload = {
    ...payload,
    expiresAt: validExpires,
    tokenHash: prepared.result.tokenHash,
  };
  const bound = await background.call({
    type: 'FLIPBASE_VINTED_LOCAL_BIND',
    requestId: 'bind-tab',
    payload: boundPayload,
  });
  assert.equal(bound.success, true);
  const restarted = startBackground();
  const synced = await restarted.call({
    type: 'FLIPBASE_VINTED_LOCAL_SYNC',
    requestId: 'sync-tab',
    payload: scope,
  });
  assert.equal(synced.success, true);
  assert.equal(tabs.size, 1);
  const installationSecret = fixture.stored[core.storageKey].secret;
  assert.ok(!JSON.stringify([prepared, bound, synced]).includes(installationSecret));
  assert.equal(edgeCalls.at(-1).action, 'import');
  const reservedTabId = fixture.stored[core.storageKey].tabId;
  tabs.delete(reservedTabId);
  assert.equal((await restarted.call({ ...prepare, requestId: 'prepare-reopen' })).success, true);
  assert.equal(tabs.size, 1);
  assert.notEqual(fixture.stored[core.storageKey].tabId, reservedTabId);
  fixture.setEdgeStatus(503);
  assert.equal((await restarted.call({ ...prepare, requestId: 'prepare-offline' })).success, false);
  assert.equal(fixture.stored[core.storageKey].secret, installationSecret);
  fixture.setEdgeStatus(401);
  const freshPrepare = await restarted.call({ ...prepare, requestId: 'prepare-deleted' });
  assert.equal(freshPrepare.success, true);
  assert.notEqual(freshPrepare.result.tokenHash, prepared.result.tokenHash);
  assert.equal(fixture.stored[core.storageKey].binding, undefined);
  fixture.setEdgeStatus(200);
  const freshScope = { workspaceId, connectionId: anotherId };
  const freshBind = await restarted.call({
    type: 'FLIPBASE_VINTED_LOCAL_BIND',
    requestId: 'bind-new',
    payload: { ...boundPayload, ...freshScope, tokenHash: freshPrepare.result.tokenHash },
  });
  assert.equal(freshBind.success, true);
  assert.equal(freshBind.result.connectionId, anotherId);
  assert.equal(
    (
      await restarted.call({
        type: 'FLIPBASE_VINTED_LOCAL_DISCONNECT',
        requestId: 'disconnect-tab',
        payload: freshScope,
      })
    ).success,
    true,
  );
  assert.equal(fixture.stored[core.storageKey], undefined);
});

test('Closed send work tab is restored in the background once and reused after worker restart', async () => {
  let sent = false;
  const fixture = createChromeBackgroundFixture({
    receive: async (_tabId, request) => {
      if (request.type === 'VINTED_LOCAL_SEND') {
        assert.equal(sent, false);
        sent = true;
        return { success: true, result: { outcome: { outcome: 'sent', externalMessageId: '62' } } };
      }
    },
    edgeResponse: (body, validExpires) => {
      if (body.action === 'heartbeat')
        return {
          ok: true,
          externalAccountId: '123',
          expiresAt: validExpires,
          messagesSend: true,
        };
      if (body.action === 'message_claim')
        return {
          ok: true,
          command: sent
            ? null
            : {
                id: anotherId,
                claimToken: anotherId,
                externalConversationId: '51',
                text: 'Hallo',
                attachment: null,
              },
        };
      return { ok: true };
    },
  });
  const background = fixture.startBackground();
  const prepared = await background.call({
    type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
    requestId: 'prepare-send',
  });
  assert.equal(prepared.success, true);
  assert.equal(
    (
      await background.call({
        type: 'FLIPBASE_VINTED_LOCAL_BIND',
        requestId: 'bind-send',
        payload: {
          ...payload,
          expiresAt: fixture.validExpires,
          tokenHash: prepared.result.tokenHash,
        },
      })
    ).success,
    true,
  );
  const oldTabId = fixture.stored[core.storageKey].tabId;
  fixture.tabs.delete(oldTabId);
  const sendRequest = {
    type: 'FLIPBASE_VINTED_LOCAL_MESSAGES_SEND',
    requestId: 'send-closed-tab',
    payload: scope,
  };
  assert.equal((await background.call(sendRequest)).success, true);
  const newTabId = fixture.stored[core.storageKey].tabId;
  assert.notEqual(newTabId, oldTabId);
  assert.equal(fixture.createdTabs.length, 2);
  assert.ok(fixture.createdTabs.every((tab) => !tab.active && tab.pinned && tab.index === 0));
  assert.equal(
    fixture.messages.find((entry) => entry.message.type === 'VINTED_LOCAL_SEND').tabId,
    newTabId,
  );
  assert.equal(
    (await fixture.startBackground().call({ ...sendRequest, requestId: 'send-restart' })).success,
    true,
  );
  assert.equal(fixture.createdTabs.length, 2);
  assert.equal(
    fixture.messages.filter((entry) => entry.message.type === 'VINTED_LOCAL_SEND').length,
    1,
  );
});

test('Content sends with the current Next.js CSRF frame and verifies the provider reply', async () => {
  let sent = false;
  const frame = JSON.stringify([1, '{"CSRF_TOKEN":"synthetic-token"}']);
  const fixture = createReservedTabFixture(
    '<main></main><script>self.__next_f.push(' + frame + ')</script>',
    (path, options) => {
      if (path === '/api/v2/users/current') return profile;
      if (options?.method === 'POST') {
        assert.equal(path, `${chatUrl}/replies`);
        assert.equal(options.headers['X-Csrf-Token'], 'synthetic-token');
        assert.equal(sent, false);
        sent = true;
        return chatReply('62', { content: 'Hallo' });
      }
      return readChat(path);
    },
  );
  try {
    const response = await fixture.sendMessage({
      externalConversationId: '51',
      text: 'Hallo',
      attachment: null,
    });
    assert.equal(response.success, true, response.error);
    assert.equal(response.result.outcome.outcome, 'sent');
    assert.equal(response.result.outcome.externalMessageId, '62');
    assert.equal(sent, true);
  } finally {
    fixture.dom.window.close();
  }
});

test('A reloaded extension replaces only its unreachable stored work tab before a single read', async () => {
  const fixture = createChromeBackgroundFixture({
    existingTab: { id: 90, url: 'https://www.vinted.de/', status: 'complete', incognito: false },
    accelerateTimers: true,
    receive: async (tabId) => {
      if (tabId === 90)
        throw new Error('Could not establish connection. Receiving end does not exist.');
    },
  });
  fixture.tabs.set(91, { id: 91, url: 'https://www.vinted.de/', status: 'complete' });
  const result = await fixture.startBackground().call({
    type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
    requestId: 'recover-reloaded-extension',
  });
  assert.equal(result.success, true);
  assert.equal(fixture.stored[core.storageKey].tabId, 10);
  assert.equal(fixture.tabs.size, 2);
  assert.equal(fixture.tabs.has(90), false);
  assert.equal(fixture.tabs.has(91), true);
  assert.ok(!fixture.messages.some(({ tabId }) => tabId === 91));
  assert.deepEqual(
    fixture.messages
      .filter(({ message }) => message.type === 'VINTED_LOCAL_IDENTITY')
      .map(({ tabId }) => tabId),
    [10],
  );
});

test('A completed tab waits for document-idle receiver readiness without creating another tab', async () => {
  let readyAttempts = 0;
  const fixture = createChromeBackgroundFixture({
    accelerateTimers: true,
    receive: async (_tabId, message) => {
      if (message.type === 'VINTED_LOCAL_READY' && ++readyAttempts < 3)
        throw new Error('Receiving end does not exist.');
    },
  });
  const result = await fixture.startBackground().call({
    type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
    requestId: 'wait-for-document-idle',
  });
  assert.equal(result.success, true);
  assert.equal(readyAttempts, 3);
  assert.equal(fixture.tabs.size, 1);
  assert.equal(
    fixture.messages.filter(({ message }) => message.type === 'VINTED_LOCAL_IDENTITY').length,
    1,
  );
});

test('Missing receivers stop after one recovery and perform no Vinted read or import', async () => {
  const fixture = createChromeBackgroundFixture({
    existingTab: { id: 90, url: 'https://www.vinted.de/', status: 'complete', incognito: false },
    accelerateTimers: true,
    receive: async () => {
      throw new Error('Receiving end does not exist.');
    },
  });
  const result = await fixture.startBackground().call({
    type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
    requestId: 'bounded-receiver-recovery',
  });
  assert.equal(result.success, false);
  assert.match(result.error, /zugreifen darf/);
  assert.equal(fixture.tabs.size, 1);
  assert.equal(fixture.stored[core.storageKey].tabId, 90);
  assert.ok(fixture.messages.every(({ message }) => message.type === 'VINTED_LOCAL_READY'));
  assert.equal(fixture.edgeCalls.length, 0);
});

test('An unresponsive newly created receiver times out without opening more tabs', async () => {
  const fixture = createChromeBackgroundFixture({
    accelerateTimers: true,
    receive: () => new Promise(() => {}),
  });
  const result = await fixture.startBackground().call({
    type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
    requestId: 'unresponsive-receiver',
  });
  assert.equal(result.success, false);
  assert.match(result.error, /zugreifen darf/);
  assert.equal(fixture.tabs.size, 1);
  assert.ok(fixture.messages.length < 10);
  assert.ok(fixture.messages.every(({ message }) => message.type === 'VINTED_LOCAL_READY'));
  assert.equal(fixture.edgeCalls.length, 0);
});

test('A receiver transport failure during the read is not retried after the ready handshake', async () => {
  const fixture = createChromeBackgroundFixture({
    receive: async (_tabId, message) => {
      if (message.type === 'VINTED_LOCAL_IDENTITY') throw new Error('Message port closed.');
    },
  });
  const result = await fixture.startBackground().call({
    type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
    requestId: 'do-not-repeat-read',
  });
  assert.equal(result.success, false);
  assert.equal(fixture.tabs.size, 1);
  assert.equal(
    fixture.messages.filter(({ message }) => message.type === 'VINTED_LOCAL_IDENTITY').length,
    1,
  );
});

test('Provider login, SMS, CAPTCHA and block errors do not recover or repeat the read', async () => {
  for (const state of [
    'login_required',
    'verification_required',
    'interaction_required',
    'session_blocked',
  ]) {
    const fixture = createChromeBackgroundFixture({
      receive: async (_tabId, message) =>
        message.type === 'VINTED_LOCAL_IDENTITY' ? { success: false, error: state } : undefined,
    });
    const result = await fixture.startBackground().call({
      type: 'FLIPBASE_VINTED_LOCAL_PREPARE',
      requestId: `provider-${state}`,
    });
    assert.equal(result.success, false);
    assert.equal(result.error, state);
    assert.equal(fixture.tabs.size, 1);
    assert.equal(
      fixture.messages.filter(({ message }) => message.type === 'VINTED_LOCAL_IDENTITY').length,
      1,
    );
    assert.equal(fixture.edgeCalls.length, 0);
    assert.equal(fixture.createdTabs[0].active, false);
    assert.equal(fixture.createdTabs[0].pinned, true);
    assert.equal(fixture.createdTabs[0].index, 0);
    assert.ok(fixture.updatedTabs.every((tab) => tab.active !== true));
  }
});

test('The reserved tab stays pinned, is reused and never steals focus during reads', async () => {
  const fixture = createChromeBackgroundFixture({
    existingTab: {
      id: 91,
      url: 'https://www.vinted.de/',
      status: 'complete',
      pinned: false,
      index: 5,
    },
  });
  const background = fixture.startBackground();
  for (const requestId of ['first-read', 'second-read'])
    assert.equal(
      (await background.call({ type: 'FLIPBASE_VINTED_LOCAL_PREPARE', requestId })).success,
      true,
    );
  assert.equal(fixture.createdTabs.length, 0);
  assert.equal(fixture.tabs.size, 1);
  assert.equal(fixture.tabs.get(91).pinned, true);
  assert.equal(fixture.tabs.get(91).autoDiscardable, false);
  assert.equal(fixture.tabs.get(91).index, 0);
  assert.ok(fixture.updatedTabs.every((tab) => tab.active !== true));
});

test('Only the reserved page receives the Flipbase title and yellow tab icon', async () => {
  const fixture = createReservedTabFixture();
  try {
    const { document } = fixture.dom.window;
    assert.equal(document.querySelector('[data-flipbase-work-tab-icon]'), null);
    await fixture.readIdentity();
    assert.equal(document.title, 'Flipbase · Vinted-Arbeitstab');
    assert.match(
      document.querySelector('[data-flipbase-work-tab-icon]').href,
      /^data:image\/svg\+xml,/,
    );
    await fixture.readIdentity();
    assert.equal(document.querySelectorAll('[data-flipbase-work-tab-icon]').length, 1);
  } finally {
    fixture.dom.window.close();
  }
});

test('Manual reads cannot bypass a persisted provider Retry-After', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  await setup.adapter.save({
    ...setup.saved,
    schedule: { retryAfter: Date.parse(observedAt) + 120_000 },
  });
  const before = setup.edgeCalls.length;
  await assert.rejects(
    setup.runtime.run(request('INBOX_SYNC', scope), appOrigin),
    (error) => error.code === 'rate_limited',
  );
  assert.equal(setup.edgeCalls.length, before);
});

test('Scheduler persists Retry-After and backfills only once when the cursor is pending', async () => {
  let stored = {
    binding: { expiresAt: '2099-01-01T00:00:00Z' },
    schedule: { latestAt: 2_000_000, backfillAt: 1, commandsAt: 2_000_000 },
  };
  let time = 1_000_000;
  const calls = [];
  const runner = scheduler.createScheduler({
    load: async () => stored,
    save: async (next) => {
      stored = next;
    },
    now: () => time,
    run: async (action) => {
      calls.push(action);
      const error = new Error('429');
      error.code = 'rate_limited';
      error.retryAfter = 1_500_000;
      throw error;
    },
  });
  await runner.tick();
  time = 1_400_000;
  await runner.tick();
  assert.deepEqual(calls, ['INBOX_BACKFILL']);
  assert.equal(stored.schedule.retryAfter, 1_500_000);
});

test('Latest inbox always reads page one while preserving pending backfill cursor', async () => {
  const reader = inboxReader([{ ...inboxConversation, unread: true }], {}, 8);
  const batch = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 3, versions: [], mode: 'latest' },
    () => observedAt,
  );
  assert.ok(reader.calls.includes('inbox:1'));
  assert.equal(batch.nextPage, 3);
  assert.ok(!reader.calls.some((path) => path.includes('/conversations/')));
});

test('Explicit detail uses normal GET and preserves unread and the global cursor', async () => {
  const calls = [];
  const batch = await core.readInboxDetail(
    async (path) => {
      calls.push(path);
      if (path === '/api/v2/users/current') return profile;
      if (path === 'conversation:51')
        return {
          conversation: {
            ...inboxConversation,
            unread: true,
            messages: [inboxMessage],
            item: { id: 456, title: 'Jacke', price: { amount: '12.00', currency_code: 'EUR' } },
            opposite_user: { id: 456, login: 'Interessentin', last_loged_on_ts: 1791100800 },
          },
        };
      throw new Error('Unexpected endpoint');
    },
    '123',
    { externalConversationId: '51', nextPage: 3, versions: [] },
    () => observedAt,
  );
  assert.equal(calls.filter((path) => path === 'conversation:51').length, 1);
  assert.ok(!calls.some((path) => path.includes('mark_as_read')));
  assert.equal(batch.nextPage, 3);
  assert.equal(batch.conversationsComplete, false);
  const entry = batch.entries.find((item) => item.kind === 'conversation');
  assert.equal(entry.body.unread, true);
  assert.equal(entry.body.itemTitle, 'Jacke');
  assert.equal(entry.body.itemPrice, 12);
  assert.equal(entry.body.partnerId, '456');
  assert.ok(entry.body.lastActiveAt);
  assert.ok(
    parseLocalExtensionRequest({
      ...scope,
      action: 'inbox_detail_import',
      conversationId: anotherId,
      batch,
    }),
  );
});

async function outboxHarness() {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  const command = {
    id: anotherId,
    claimToken: anotherId,
    externalConversationId: '51',
    text: 'Hallo',
    attachment: null,
  };
  setup.adapter.edge = async (_binding, _authorization, body) => {
    assert.ok(parseLocalExtensionRequest(body));
    setup.edgeCalls.push(body);
    if (body.action === 'heartbeat')
      return { ok: true, externalAccountId: '123', expiresAt, messagesSend: true };
    if (body.action === 'message_claim') return { ok: true, command };
    return { ok: true };
  };
  return setup;
}

async function favoriteHarness(enabled = true) {
  const setup = await outboxHarness();
  setup.adapter.edge = async (_binding, _secret, body) => {
    assert.ok(parseLocalExtensionRequest(body));
    setup.edgeCalls.push(body);
    if (body.action === 'heartbeat')
      return {
        ok: true,
        externalAccountId: '123',
        expiresAt,
        messagesRead: true,
        messagesSend: true,
      };
    if (body.action === 'favorites_state')
      return { ok: true, enabled, externalAccountId: '123', expiresAt };
    if (body.action === 'favorite_claim')
      return {
        ok: true,
        command: {
          id: anotherId,
          claimToken: anotherId,
          actorId: '456',
          itemId: '777',
          text: 'Danke für Dein Interesse!',
        },
      };
    return { ok: true };
  };
  setup.adapter.readFavorites = async () => ({
    tabId: 77,
    events: [{ externalId: anotherId, actorId: '456', itemId: '777', eventAt: observedAt }],
  });
  setup.adapter.sendFavorite = async () => ({
    tabId: 77,
    outcome: { outcome: 'sent', externalMessageId: '62' },
  });
  return setup;
}

test('A confirmed favorite without an offer stores its exact conversation receipt once', async () => {
  const setup = await favoriteHarness();
  let providerSends = 0;
  setup.adapter.sendFavorite = async () => {
    providerSends++;
    return {
      tabId: 77,
      outcome: { outcome: 'sent', externalMessageId: '62', conversationId: '84' },
    };
  };
  const edge = setup.adapter.edge;
  let offline = true;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'favorite_message_sent' && offline) throw new Error('offline');
    return edge(...args);
  };
  await assert.rejects(setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), /offline/);
  offline = false;
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), {
    reported: true,
  });
  assert.equal(providerSends, 1);
  const receipt = setup.edgeCalls.at(-1);
  assert.equal(receipt.action, 'favorite_message_sent');
  assert.equal(receipt.conversationId, '84');
  assert.equal(receipt.externalMessageId, '62');
  assert.ok(!setup.edgeCalls.some((call) => call.action === 'favorite_offer_start'));
});

test('Favorite offer resumes after message checkpoint without repeating the confirmed text', async () => {
  const setup = await favoriteHarness();
  const edge = setup.adapter.edge;
  let stage = 'message';
  let sends = 0;
  setup.adapter.edge = async (...args) => {
    const result = await edge(...args);
    if (args[2].action === 'favorite_claim') {
      assert.equal(args[2].offerSupported, true);
      result.command = {
        ...result.command,
        stage,
        offer: { type: 'amount', value: 5 },
        ...(stage === 'offer'
          ? { conversationId: '15', transactionId: '22', externalMessageId: '62' }
          : {}),
      };
    }
    if (args[2].action === 'favorite_message_sent') stage = 'offer';
    return result;
  };
  setup.adapter.sendFavorite = async () => {
    sends++;
    return {
      outcome: {
        outcome: 'sent',
        externalMessageId: '62',
        conversationId: '15',
        transactionId: '22',
      },
    };
  };
  setup.adapter.prepareFavoriteOffer = async () => ({
    outcome: { originalPriceCents: 4000, offerPriceCents: 3500 },
  });
  setup.adapter.sendFavoriteOffer = async () => {
    assert.equal(setup.saved.pendingFinish.favoriteAction, 'favorite_offer_finish');
    assert.equal(setup.saved.pendingFinish.outcome, 'outcome_unknown');
    assert.ok(setup.edgeCalls.some((call) => call.action === 'favorite_offer_start'));
    return { outcome: { outcome: 'sent', externalOfferId: '99' } };
  };
  await setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin);
  assert.ok(setup.edgeCalls.some((call) => call.action === 'favorite_message_sent'));
  await core.createRuntime(setup.adapter).run(request('FAVORITES_SEND', scope), appOrigin);
  assert.equal(sends, 1);
  assert.equal(setup.edgeCalls.at(-1).action, 'favorite_offer_finish');
  assert.equal(setup.saved.pendingFinish, undefined);
});

test('Lost favorite message checkpoint is replayed after restart without a second provider write', async () => {
  const setup = await favoriteHarness();
  const edge = setup.adapter.edge;
  let offline = true;
  let sends = 0;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'favorite_message_sent' && offline) throw new Error('offline');
    const result = await edge(...args);
    if (args[2].action === 'favorite_claim')
      result.command.offer = { type: 'percentage', value: 10 };
    return result;
  };
  setup.adapter.sendFavorite = async () => {
    sends++;
    return {
      outcome: {
        outcome: 'sent',
        externalMessageId: '62',
        conversationId: '15',
        transactionId: '22',
      },
    };
  };
  await assert.rejects(setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), /offline/);
  assert.equal(setup.saved.pendingFinish.favoriteAction, 'favorite_message_sent');
  offline = false;
  await core.createRuntime(setup.adapter).run(request('MESSAGES_SEND', scope), appOrigin);
  assert.equal(sends, 1);
  assert.equal(setup.edgeCalls.at(-1).action, 'favorite_message_sent');
});

async function offerRuntimeFixture() {
  const setup = await favoriteHarness();
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    const result = await edge(...args);
    if (args[2].action === 'favorite_claim')
      result.command = {
        ...result.command,
        stage: 'offer',
        offer: { type: 'amount', value: 5 },
        conversationId: '15',
        transactionId: '22',
        externalMessageId: '62',
      };
    return result;
  };
  setup.adapter.sendFavorite = async () => {
    throw new Error('confirmed message must never repeat');
  };
  setup.adapter.prepareFavoriteOffer = async () => ({
    outcome: { originalPriceCents: 4000, offerPriceCents: 3500 },
  });
  setup.adapter.sendFavoriteOffer = async () => ({
    outcome: { outcome: 'sent', externalOfferId: '99' },
  });
  return setup;
}
test('Lost offer completion replays the stored receipt without a new claim or offer write', async () => {
  const setup = await offerRuntimeFixture();
  const edge = setup.adapter.edge;
  let offline = true;
  let offers = 0;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'favorite_offer_finish' && offline) throw new Error('offline');
    return edge(...args);
  };
  setup.adapter.sendFavoriteOffer = async () => {
    offers++;
    return { outcome: { outcome: 'sent', externalOfferId: '99' } };
  };
  await assert.rejects(setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), /offline/);
  offline = false;
  await core.createRuntime(setup.adapter).run(request('FAVORITES_SEND', scope), appOrigin);
  assert.equal(offers, 1);
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'favorite_claim').length, 1);
  assert.equal(setup.saved.pendingFinish, undefined);
});
test('Refused offer start and invalid live item result in zero offer writes', async () => {
  for (const mode of ['refused', 'inactive']) {
    const setup = await offerRuntimeFixture();
    let offers = 0;
    const edge = setup.adapter.edge;
    setup.adapter.edge = async (...args) => {
      if (mode === 'refused' && args[2].action === 'favorite_offer_start')
        throw new core.LocalBindingInvalidError();
      return edge(...args);
    };
    if (mode === 'inactive')
      setup.adapter.prepareFavoriteOffer = async () => ({
        outcome: { outcome: 'skipped', errorCode: 'inactive_item' },
      });
    setup.adapter.sendFavoriteOffer = async () => {
      offers++;
    };
    await assert.rejects(setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin));
    assert.equal(offers, 0);
    assert.equal(setup.saved.pendingFinish, undefined);
    assert.notEqual(setup.saved.schedule?.pauseReason, 'local_binding_invalid');
    assert.equal(
      setup.edgeCalls.some((call) => call.action === 'favorite_offer_finish'),
      mode === 'inactive',
    );
  }
});
test('Offer result reporting holds the runtime lock until its acknowledgement', async () => {
  const setup = await offerRuntimeFixture();
  const edge = setup.adapter.edge;
  let acknowledge;
  let finishStarted;
  const observed = new Promise((resolve) => {
    finishStarted = resolve;
  });
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'favorite_offer_finish') {
      finishStarted();
      await new Promise((resolve) => {
        acknowledge = resolve;
      });
    }
    return edge(...args);
  };
  const sending = setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin);
  await observed;
  await assert.rejects(
    setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin),
    /läuft bereits/,
  );
  acknowledge();
  await sending;
});

test('Disabled favorites perform no provider reads or writes and never claim', async () => {
  const setup = await favoriteHarness(false);
  setup.adapter.readIdentity =
    setup.adapter.readFavorites =
    setup.adapter.sendFavorite =
      async () => {
        throw new Error('must not touch Vinted');
      };
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SYNC', scope), appOrigin), {
    skipped: true,
  });
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), {
    skipped: true,
  });
  assert.ok(!setup.edgeCalls.some((call) => call.action === 'favorite_claim'));
});

test('Favorite import stays scoped and sending persists the start before one provider attempt', async () => {
  const setup = await favoriteHarness();
  await setup.runtime.run(request('FAVORITES_SYNC', scope), appOrigin);
  assert.equal(setup.saved.tabId, 77);
  assert.equal(setup.edgeCalls.find((call) => call.action === 'favorites_import').events.length, 1);
  setup.adapter.sendFavorite = async () => {
    assert.equal(setup.saved.pendingFinish.favorite, true);
    assert.equal(setup.saved.pendingFinish.outcome, 'outcome_unknown');
    assert.ok(setup.edgeCalls.some((call) => call.action === 'favorite_start'));
    return { outcome: { outcome: 'skipped', errorCode: 'inactive_item' } };
  };
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), {
    outcome: 'skipped',
  });
});

test('A verified local binding dispatches enabled favorites without the old send flag', async () => {
  const setup = await favoriteHarness();
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    const result = await edge(...args);
    return args[2].action === 'heartbeat' ? { ...result, messagesSend: false } : result;
  };
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), {
    outcome: 'sent',
  });
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'favorite_claim').length, 1);
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'favorite_start').length, 1);
});

test('Read-only local grants import native favorite notifications without a send claim', async () => {
  const setup = await favoriteHarness(false);
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    const result = await edge(...args);
    if (args[2].action === 'heartbeat') return { ...result, messagesSend: false };
    if (args[2].action === 'favorites_state')
      return { ...result, enabled: false, notificationReadEnabled: true };
    return result;
  };
  setup.adapter.sendFavorite = async () => assert.fail('Read-only notifications must not send');
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SYNC', scope), appOrigin), {
    imported: true,
  });
  assert.deepEqual(await setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), {
    skipped: true,
  });
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'favorites_import').length, 1);
  assert.equal(
    setup.edgeCalls.find((call) => call.action === 'favorites_import').notificationOnly,
    true,
  );
  assert.ok(!setup.edgeCalls.some((call) => call.action === 'favorite_claim'));
});

test('A favorite receipt after restart is reported as favorite without another claim or send', async () => {
  const setup = await favoriteHarness();
  let sends = 0;
  let offline = true;
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'favorite_finish' && offline) throw new Error('offline');
    return edge(...args);
  };
  setup.adapter.sendFavorite = async () => {
    sends++;
    return { outcome: { outcome: 'sent', externalMessageId: '62' } };
  };
  await assert.rejects(setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin), /offline/);
  offline = false;
  await core.createRuntime(setup.adapter).run(request('MESSAGES_SEND', scope), appOrigin);
  assert.equal(sends, 1);
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'favorite_claim').length, 1);
  assert.equal(setup.saved.pendingFinish, undefined);
  assert.ok(!setup.edgeCalls.some((call) => call.action === 'message_finish'));
});

test('A denied favorite start leaves no receipt and does not block later manual messages', async () => {
  const setup = await favoriteHarness();
  let sends = 0;
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'favorite_start') throw new core.LocalBindingInvalidError();
    if (args[2].action === 'message_claim') return { ok: true, command: null };
    return edge(...args);
  };
  setup.adapter.sendFavorite = async () => {
    sends++;
  };
  await assert.rejects(
    setup.runtime.run(request('FAVORITES_SEND', scope), appOrigin),
    (error) => error.code === 'favorite_not_started',
  );
  assert.equal(setup.saved.pendingFinish, undefined);
  assert.equal(sends, 0);
  assert.deepEqual(
    await core.createRuntime(setup.adapter).run(request('MESSAGES_SEND', scope), appOrigin),
    { pending: false },
  );
  assert.ok(!setup.edgeCalls.some((call) => call.action === 'favorite_finish'));
});

test('Favorite contracts reject forged targets, extra keys and unproven sent receipts', () => {
  const input = {
    ...scope,
    action: 'favorites_import',
    events: [{ externalId: anotherId, actorId: '456', itemId: '777', eventAt: observedAt }],
  };
  assert.ok(parseLocalExtensionRequest(input));
  assert.equal(
    parseLocalExtensionRequest({ ...input, events: [{ ...input.events[0], actorId: null }] }),
    null,
  );
  assert.equal(
    parseLocalExtensionRequest({ ...input, events: [{ ...input.events[0], token: 'secret' }] }),
    null,
  );
  assert.equal(
    parseLocalExtensionRequest({
      ...scope,
      action: 'favorite_finish',
      id: anotherId,
      claimToken: anotherId,
      outcome: 'sent',
    }),
    null,
  );
});

test('Message worker restores and verifies its tab before claiming, and persists the sending tab', async () => {
  const setup = await outboxHarness();
  const order = [];
  setup.adapter.readIdentity = async () => {
    order.push('identity');
    return { identity, tabId: 77 };
  };
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    order.push(args[2].action);
    return edge(...args);
  };
  setup.adapter.sendMessage = async (tabId) => {
    assert.equal(tabId, 77);
    order.push('send');
    return { tabId: 88, outcome: { outcome: 'sent', externalMessageId: '62' } };
  };
  await setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin);
  assert.ok(order.indexOf('identity') < order.indexOf('message_claim'));
  assert.equal(setup.saved.tabId, 88);
});

test('Message worker leaves the job unclaimed when the restored session cannot be verified', async () => {
  const setup = await outboxHarness();
  setup.adapter.readIdentity = async () => {
    const error = new Error('login');
    error.code = 'login_required';
    throw error;
  };
  setup.adapter.sendMessage = async () => {
    throw new Error('must not send');
  };
  await assert.rejects(
    setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin),
    (error) => error.code === 'login_required',
  );
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'message_claim').length, 0);
  assert.equal(setup.saved.pendingFinish, undefined);
});

test('Message result retry after worker restart reports without another claim or provider write', async () => {
  const setup = await outboxHarness();
  let sends = 0;
  let rejectFinish = true;
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'message_finish' && rejectFinish) throw new Error('offline');
    return edge(...args);
  };
  setup.adapter.sendMessage = async () => {
    sends++;
    assert.equal(setup.saved.pendingFinish.outcome, 'outcome_unknown');
    assert.ok(setup.edgeCalls.some((call) => call.action === 'message_start'));
    return { outcome: { outcome: 'sent', externalMessageId: '62' } };
  };
  await assert.rejects(setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin), /offline/);
  assert.equal(setup.saved.pendingFinish.externalMessageId, '62');
  rejectFinish = false;
  await core.createRuntime(setup.adapter).run(request('MESSAGES_SEND', scope), appOrigin);
  assert.equal(sends, 1);
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'message_claim').length, 1);
  assert.equal(setup.saved.pendingFinish, undefined);
});

test('Denied server start produces zero provider writes and only reports unknown after restart', async () => {
  const setup = await outboxHarness();
  let sends = 0;
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) =>
    args[2].action === 'message_start' ? { ok: false } : edge(...args);
  setup.adapter.sendMessage = async () => {
    sends++;
  };
  await assert.rejects(
    setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin),
    /freigegeben/,
  );
  await core.createRuntime(setup.adapter).run(request('MESSAGES_SEND', scope), appOrigin);
  assert.equal(sends, 0);
  assert.equal(setup.edgeCalls.filter((call) => call.action === 'message_claim').length, 1);
});

test('A verified local binding claims manual messages without the old send flag', async () => {
  const setup = await outboxHarness();
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    const result = await edge(...args);
    if (args[2].action === 'heartbeat') return { ...result, messagesSend: false };
    if (args[2].action === 'message_claim') return { ok: true, command: null };
    return result;
  };
  await setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin);
  assert.ok(setup.edgeCalls.some((call) => call.action === 'message_claim'));
});

test('Send rate limit remains persisted even when finish reporting fails', async () => {
  const setup = await outboxHarness();
  const edge = setup.adapter.edge;
  setup.adapter.edge = async (...args) => {
    if (args[2].action === 'message_finish') throw new Error('offline');
    return edge(...args);
  };
  setup.adapter.sendMessage = async () => ({
    outcome: {
      outcome: 'failed',
      errorCode: 'rate_limited',
      retryAfter: Date.parse(observedAt) + 180_000,
    },
  });
  await assert.rejects(setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin), /offline/);
  assert.equal(setup.saved.schedule.retryAfter, Date.parse(observedAt) + 180_000);
  assert.equal(setup.saved.pendingFinish.outcome, 'failed');
});

test('Image send validates binary signature and uploads and posts at most once', async () => {
  assert.throws(() =>
    messages.attachmentBytes({
      name: 'x.png',
      mimeType: 'image/png',
      base64: Buffer.from('not an image').toString('base64'),
    }),
  );
  const attachment = {
    name: 'test.png',
    mimeType: 'image/png',
    base64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]).toString('base64'),
  };
  const writes = [];
  const result = await messages.send(
    {
      csrf: 'synthetic-token',
      read: async (path) => readChat(path),
      write: async (path, options) => {
        writes.push(path);
        if (path === '/api/v2/photos') {
          assert.equal(options.body.get('photo[type]'), 'user_msg');
          return { photo_temp_uuid: anotherId };
        }
        assert.deepEqual(JSON.parse(options.body), {
          content: '',
          is_personal_data_sharing_check_skipped: false,
          photo_temp_uuids: [anotherId],
        });
        return {};
      },
    },
    '123',
    { externalConversationId: '51', text: null, attachment },
    async () => undefined,
  );
  assert.deepEqual(writes, ['/api/v2/photos', `${chatUrl}/replies`]);
  assert.equal(result.outcome, 'outcome_unknown');
});

test('Two image replies are confirmed by their own reply IDs while the conversation still lags', async () => {
  const attachment = {
    name: 'test.png',
    mimeType: 'image/png',
    base64: 'iVBORw0KGgo=',
  };
  let replied = 0;
  let detailReads = 0;
  const adapter = {
    csrf: 'synthetic-token',
    read: async (path) => {
      if (path === chatUrl) detailReads++;
      return readChat(path);
    },
    write: async (path) => {
      if (path === '/api/v2/photos') return { photo_temp_uuid: anotherId };
      assert.equal(path, `${chatUrl}/replies`);
      replied++;
      return chatReply(
        String(60 + replied),
        { photos: [{ id: 90 + replied, url: 'https://images.vinted.net/test.jpg' }] },
        `01a27dca-9044-79ad-ba33-fabf96b05a4${replied}`,
      );
    },
  };
  const command = { externalConversationId: '51', text: null, attachment };
  assert.deepEqual(await messages.send(adapter, '123', command), {
    outcome: 'sent',
    externalMessageId: '61',
  });
  assert.deepEqual(await messages.send(adapter, '123', command), {
    outcome: 'sent',
    externalMessageId: '62',
  });
  assert.equal(replied, 2);
  assert.equal(detailReads, 2);
});

test('Background recreates missing Chrome alarm on startup and uses automatic scoped requests', async () => {
  let alarm;
  let onAlarm;
  let onStartup;
  let pump;
  let creates = 0;
  const operations = [];
  const chrome = {
    storage: {
      local: {
        setAccessLevel: async () => {},
        get: async () => ({}),
        set: async () => {},
        remove: async () => {},
      },
    },
    alarms: {
      get: async () => alarm,
      create: async (name, options) => {
        creates++;
        alarm = { name, ...options };
      },
      onAlarm: {
        addListener: (handler) => {
          onAlarm = handler;
        },
      },
    },
    runtime: {
      onMessage: { addListener: () => {} },
      onStartup: {
        addListener: (handler) => {
          onStartup = handler;
        },
      },
      onInstalled: { addListener: () => {} },
    },
  };
  const fakeCore = {
    ...core,
    createRuntime: () => ({
      run: async (request, origin) => {
        operations.push({ request, origin });
      },
    }),
  };
  const fakeScheduler = {
    createScheduler: (adapter) => {
      pump = adapter.run;
      return {
        tick: async () => {
          operations.push('alarm');
        },
      };
    },
  };
  vm.runInNewContext(
    readFileSync(
      new URL('../tools/flipbase-extension/vinted-local-background.js', import.meta.url),
      'utf8',
    ),
    {
      globalThis: { FlipbaseVintedLocal: fakeCore, FlipbaseVintedScheduler: fakeScheduler },
      chrome,
      Date,
      console,
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(creates, 1);
  assert.equal(alarm.periodInMinutes, 0.5);
  alarm = undefined;
  onStartup();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(creates, 2);
  onAlarm({ name: 'flipbase-vinted-sync' });
  await pump('INBOX_BACKFILL', { ...scope, appOrigin });
  assert.equal(operations[0], 'alarm');
  assert.equal(operations[1].request.action, 'INBOX_SYNC');
  assert.equal(operations[1].request.mode, 'backfill');
  assert.equal(operations[1].request.automatic, true);
  assert.equal(operations[1].origin, appOrigin);
});

test('Scheduler and manual runtime cannot execute overlapping operations', async () => {
  const setup = await outboxHarness();
  let finish;
  setup.adapter.sendMessage = async () => {
    await new Promise((resolve) => {
      finish = resolve;
    });
    return { outcome: { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' } };
  };
  const sending = setup.runtime.run(request('MESSAGES_SEND', scope), appOrigin);
  while (!finish) await new Promise((resolve) => setImmediate(resolve));
  const calls = [];
  const runner = scheduler.createScheduler({
    ...setup.adapter,
    run: async (action) => {
      calls.push(action);
    },
  });
  await runner.tick();
  assert.deepEqual(calls, []);
  await assert.rejects(setup.runtime.run(request('INBOX_SYNC', scope), appOrigin), /Vorgang/);
  finish();
  await sending;
});

test('A scoped pending finish is reported after grant expiry without heartbeat, claim or provider write', async () => {
  const setup = await outboxHarness();
  await setup.adapter.save({
    ...setup.saved,
    pendingFinish: {
      id: anotherId,
      claimToken: anotherId,
      outcome: 'sent',
      externalMessageId: '62',
    },
  });
  setup.setTime(Date.parse(expiresAt) + 1000);
  const calls = [];
  setup.adapter.edge = async (_binding, _secret, body) => {
    calls.push(body.action);
    assert.equal(body.action, 'message_finish');
    return { ok: true };
  };
  setup.adapter.sendMessage = async () => {
    throw new Error('No provider send during reporting');
  };
  const restarted = core.createRuntime(setup.adapter);
  await assert.rejects(
    restarted.run(request('MESSAGES_SEND', { ...scope, connectionId: anotherId }), appOrigin),
    /Browserprofil/,
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(await restarted.run(request('MESSAGES_SEND', scope), appOrigin), {
    reported: true,
  });
  assert.deepEqual(calls, ['message_finish']);
  assert.equal(setup.saved.pendingFinish, undefined);
});

test('Scheduler reports persisted results despite expired grant and provider pause without an inbox read', async () => {
  let stored = {
    binding: { expiresAt: '2000-01-01T00:00:00Z' },
    pendingFinish: { outcome: 'outcome_unknown' },
    schedule: { pauseReason: 'session_blocked', retryAfter: 5_000_000 },
  };
  const calls = [];
  const runner = scheduler.createScheduler({
    load: async () => stored,
    save: async (next) => {
      stored = next;
    },
    now: () => 1_000_000,
    run: async (action) => {
      calls.push(action);
      return { reported: true };
    },
  });
  await runner.tick();
  await runner.tick();
  assert.deepEqual(calls, ['MESSAGES_SEND']);
  assert.equal(stored.schedule.pauseReason, 'session_blocked');
});

test('Vinted-Quelldetails verwenden nur die aktuelle Lesefreigabe und importieren für genau das eigene Inserat', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  const previous = setup.adapter.edge;
  const entryId = '50100000-0000-4000-8000-000000000031';
  const state = {
    ok: true,
    ...scope,
    entryId,
    externalId: '41',
    externalAccountId: '123',
    generation: 3,
    expiresAt,
  };
  setup.adapter.edge = async (...args) => {
    const input = args[2];
    if (input.action === 'source_details_state') return state;
    if (input.action === 'source_details_import') {
      assert.equal(input.generation, 3);
      assert.equal(input.source.description, 'Vollständig');
      return { ...state, fingerprint: 'c'.repeat(64) };
    }
    return previous(...args);
  };
  setup.adapter.readTransferSource = async () => ({
    tabId: 12,
    source: {
      externalAccountId: '123',
      externalId: '41',
      title: 'Jacke',
      description: 'Vollständig',
      priceCents: 1200,
      currency: 'EUR',
      photoReferences: ['https://images1.vinted.net/a.jpg'],
      attributeHints: {},
    },
  });
  const result = await core
    .createRuntime(setup.adapter)
    .run(request('SOURCE_DETAILS', { ...scope, entryId, externalId: '41' }), appOrigin);
  assert.equal(result.fingerprint, 'c'.repeat(64));
  assert.equal('source' in result, false);
  assert.equal(JSON.stringify(result).includes(secret), false);
});
test('Lokale Quelldetails mit falscher Bindung werden vor dem Anbieterabruf abgebrochen', async () => {
  const setup = harness();
  await setup.runtime.run(request('PREPARE'), appOrigin);
  await setup.runtime.run(request('BIND', payload), appOrigin);
  const previous = setup.adapter.edge;
  let reads = 0;
  setup.adapter.edge = async (...args) =>
    args[2].action === 'source_details_state'
      ? {
          ok: true,
          ...scope,
          entryId: '50100000-0000-4000-8000-000000000031',
          externalId: '41',
          externalAccountId: '999',
          generation: 3,
          expiresAt,
        }
      : previous(...args);
  setup.adapter.readTransferSource = async () => {
    reads++;
  };
  await assert.rejects(() =>
    core.createRuntime(setup.adapter).run(
      request('SOURCE_DETAILS', {
        ...scope,
        entryId: '50100000-0000-4000-8000-000000000031',
        externalId: '41',
      }),
      appOrigin,
    ),
  );
  assert.equal(reads, 0);
});

const unavailableActivityTime = '2026-10-04T09:45:00.000Z';
const previousActivityTime = '2026-10-03T08:00:00.000Z';
const previousActivity = {
  externalId: '51',
  sourceUpdatedAt: previousActivityTime,
  detailCheckedAt: '2026-10-03T08:30:00.000Z',
  text: 'Passt, danke!',
  occurredAt: previousActivityTime,
};
function unavailableNotice(
  title = 'Dieser Artikel ist nicht mehr verfügbar.',
  type = 'status_message',
) {
  return { id: 62, entity_type: type, created_at_ts: unavailableActivityTime, entity: { title } };
}
async function activityImports(
  messages,
  { previous = [], description = 'Dieser Artikel ist nicht mehr verfügbar.', details = true } = {},
) {
  const { parseVintedAccountImport } =
    await import('../services/marketplace-worker/src/vinted-account-import.ts');
  const conversation = { ...inboxConversation, updated_at: unavailableActivityTime, description };
  const detail = { conversation: { id: 51, messages } };
  const reader = inboxReader([conversation], { 'conversation:51': detail });
  const cloud = parseVintedAccountImport(
    { id: '123', username: 'testkonto' },
    profile,
    [],
    [conversation],
    details ? [detail] : [],
    observedAt,
    previous,
  );
  // Ohne bestätigten Partner bleiben ungelesene Listenzeilen absichtlich ohne Detailabruf.
  if (!details) conversation.unread = true;
  const local = await core.readInbox(
    reader.read,
    '123',
    { nextPage: 1, versions: previous },
    () => observedAt,
  );
  return [cloud, local];
}

test('Unavailable Vinted status stays in the transcript but does not replace chat activity in either importer', async () => {
  for (const [title, type] of [
    ['Dieser Artikel ist nicht mehr verfügbar.', 'status_message'],
    ['Artikel ist nicht verfügbar', 'action_message'],
    ['Der Artikel ist nicht mehr verfügbar', 'status_message'],
    ['Artikel nicht mehr verfügbar', 'status_message'],
    ['This item is no longer available.', 'status_message'],
    ['Item is no longer available', 'action_message'],
  ]) {
    for (const reverse of [false, true]) {
      const human = {
        ...inboxMessage,
        created_at_ts: previousActivityTime,
        entity: { body: 'Passt, danke!', user_id: 456 },
      };
      const notice = unavailableNotice(title, type);
      const snapshots = await activityImports(reverse ? [notice, human] : [human, notice]);
      for (const snapshot of snapshots) {
        const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
        assert.equal(conversation.body.text, 'Passt, danke!');
        assert.equal(conversation.body.occurredAt, previousActivityTime);
        assert.equal(conversation.sortAt, previousActivityTime);
        assert.equal(conversation.body.sourceUpdatedAt, unavailableActivityTime);
        assert.ok(
          snapshot.entries.some((entry) => entry.kind === 'message' && entry.body.text === title),
        );
      }
    }
  }
});

test('Unavailable list revisions preserve known activity until bounded details are read and across repeated syncs', async () => {
  for (const sourceUpdatedAt of [previousActivityTime, unavailableActivityTime]) {
    const snapshots = await activityImports([], {
      previous: [{ ...previousActivity, sourceUpdatedAt }],
      details: false,
    });
    for (const snapshot of snapshots) {
      const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
      assert.equal(conversation.sortAt, previousActivityTime);
      assert.equal(conversation.body.occurredAt, previousActivityTime);
      assert.equal(conversation.body.text, 'Passt, danke!');
      assert.equal(conversation.body.sourceUpdatedAt, unavailableActivityTime);
      assert.equal(
        conversation.body.detailCheckedAt,
        sourceUpdatedAt === previousActivityTime ? null : '2026-10-03T08:30:00.000Z',
      );
    }
  }
});

test('A detail containing only unavailable status preserves earlier activity, including explicitly opened details', async () => {
  const snapshots = await activityImports([unavailableNotice()], { previous: [previousActivity] });
  const reader = inboxReader([], {
    'conversation:51': { conversation: { id: 51, messages: [unavailableNotice()] } },
  });
  snapshots.push(
    await core.readInboxDetail(
      reader.read,
      '123',
      { externalConversationId: '51', nextPage: 1, versions: [previousActivity] },
      () => observedAt,
    ),
  );
  for (const snapshot of snapshots) {
    const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
    assert.equal(conversation.body.text, 'Passt, danke!');
    assert.equal(conversation.body.occurredAt, previousActivityTime);
    assert.equal(conversation.sortAt, previousActivityTime);
    assert.equal(snapshot.entries.filter((entry) => entry.kind === 'message').length, 1);
  }
});

test('Real messages with identical unavailable wording and actionable statuses still update chat activity', async () => {
  for (const [type, text] of [
    ['message', 'Dieser Artikel ist nicht mehr verfügbar.'],
    ['text_message', 'Dieser Artikel ist nicht mehr verfügbar.'],
    ['offer_request_message', 'Angebot'],
    ['status_message', 'Angebot angenommen'],
    ['action_message', 'Bitte versende den Artikel'],
    ['status_message', 'Geliefert'],
  ]) {
    const latest = {
      ...unavailableNotice(text, type),
      entity: {
        title: text,
        body: text,
        ...(type === 'message' || type === 'text_message' ? { user_id: 456 } : {}),
      },
    };
    for (const snapshot of await activityImports(
      [{ ...inboxMessage, created_at_ts: previousActivityTime }, latest],
      { previous: [previousActivity] },
    )) {
      const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
      assert.equal(conversation.body.text, text);
      assert.equal(conversation.body.occurredAt, unavailableActivityTime);
      assert.equal(conversation.sortAt, unavailableActivityTime);
    }
  }
});

test('Previously polluted local chat previews are repaired even while their detail cache is recent', async () => {
  const reader = inboxReader(
    [
      {
        ...inboxConversation,
        updated_at: unavailableActivityTime,
        description: 'Dieser Artikel ist nicht mehr verfügbar.',
      },
    ],
    {
      'conversation:51': {
        conversation: {
          id: 51,
          messages: [
            {
              ...inboxMessage,
              created_at_ts: previousActivityTime,
              entity: { body: 'Passt, danke!', user_id: 456 },
            },
            unavailableNotice(),
          ],
        },
      },
    },
  );
  const snapshot = await core.readInbox(
    reader.read,
    '123',
    {
      nextPage: 1,
      versions: [
        {
          ...previousActivity,
          sourceUpdatedAt: unavailableActivityTime,
          occurredAt: unavailableActivityTime,
          text: 'Dieser Artikel ist nicht mehr verfügbar.',
          detailCheckedAt: '2026-10-04T09:50:00.000Z',
        },
      ],
    },
    () => observedAt,
  );
  const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation.body.text, 'Passt, danke!');
  assert.equal(conversation.body.occurredAt, previousActivityTime);
  assert.equal(conversation.sortAt, previousActivityTime);
});

test('Unavailable notices with nested body text preserve existing activity when the detail has no list description', async () => {
  const message = {
    ...unavailableNotice(),
    entity: { title: 'Status', message: { body: 'Dieser Artikel ist nicht mehr verfügbar.' } },
  };
  for (const snapshot of await activityImports([message], {
    previous: [previousActivity],
    description: 'Status',
  })) {
    const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
    assert.equal(conversation.body.text, 'Passt, danke!');
    assert.equal(conversation.body.occurredAt, previousActivityTime);
    assert.equal(conversation.sortAt, previousActivityTime);
  }
});

test('Opening a truncated history provides dated preview evidence without confirming the full detail revision', async () => {
  const messages = [
    unavailableNotice(),
    ...Array.from({ length: 200 }, (_, index) => ({
      id: 1000 + index,
      entity_type: 'message',
      created_at_ts: new Date(Date.parse(previousActivityTime) - index * 1000).toISOString(),
      entity: { body: index === 0 ? 'Passt, danke!' : 'Ältere Nachricht', user_id: 456 },
    })),
  ];
  const reader = inboxReader([], {
    'conversation:51': { conversation: { id: 51, messages } },
  });
  const snapshot = await core.readInboxDetail(
    reader.read,
    '123',
    {
      externalConversationId: '51',
      nextPage: 1,
      versions: [
        {
          ...previousActivity,
          sourceUpdatedAt: unavailableActivityTime,
          occurredAt: unavailableActivityTime,
          text: 'Dieser Artikel ist nicht mehr verfügbar.',
          detailCheckedAt: '2026-10-04T09:50:00.000Z',
        },
      ],
    },
    () => observedAt,
  );
  const conversation = snapshot.entries.find((entry) => entry.kind === 'conversation');
  assert.equal(conversation.body.text, 'Passt, danke!');
  assert.equal(conversation.body.occurredAt, previousActivityTime);
  assert.equal(conversation.sortAt, previousActivityTime);
  assert.equal(conversation.body.detailCheckedAt, null);
  assert.equal(snapshot.entries.filter((entry) => entry.kind === 'message').length, 200);
  assert.ok(
    snapshot.entries.some(
      (entry) =>
        entry.kind === 'message' &&
        entry.body.text === 'Passt, danke!' &&
        entry.body.occurredAt === previousActivityTime,
    ),
  );
});

test('Local message sending falls back to messaging/main when legacy v2 conversation endpoints return 404', async () => {
  const messagingId = '01a27931-53aa-7c31-89e1-a33a69f1a79e';
  const calls = [];
  const adapter = {
    csrf: 'local-csrf',
    async read(path) {
      calls.push({ method: 'GET', path });
      if (path === '/api/v2/users/current') return { user: { id: 123 } };
      if (path === 'conversation:909') {
        const error = new Error('Not found');
        error.httpStatus = 404;
        throw error;
      }
      if (path === 'https://api.vinted.de/messaging/main/inbox') {
        return {
          conversations: [
            {
              id: messagingId,
              is_unread_by_current_user: false,
              created_at: '2026-12-16T07:00:00Z',
              opposite_users: [{ data: { id: 456, login_name: 'SinaMarie23' } }],
            },
          ],
          pagination: { has_next: false, next_cursor: null },
        };
      }
      if (path === `https://api.vinted.de/messaging/main/conversations/${messagingId}`) {
        return {
          id: messagingId,
          core_id_deprecated: '909',
          allow_reply: true,
          is_unread_by_current_user: false,
          messages: [
            {
              id: '01a27931-53aa-7c31-89e1-a33a69f1a79f',
              conversation_id: messagingId,
              sender_id: '456',
              message_type: 'reply_plain',
              data: { id: '701', content: 'Noch da?' },
            },
          ],
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    },
    async write(path, request) {
      calls.push({ method: 'POST', path, body: JSON.parse(request.body) });
      assert.equal(
        path,
        `https://api.vinted.de/messaging/main/conversations/${messagingId}/replies`,
      );
      return {
        id: '01a27dca-9044-79ad-ba33-fabf96b05a99',
        conversation_id: messagingId,
        sender_id: '123',
        message_type: 'reply_plain',
        data: { id: '78258618299', content: 'Ja, noch verfügbar!' },
      };
    },
  };
  const outcome = await messages.send(
    adapter,
    '123',
    { externalConversationId: '909', text: 'Ja, noch verfügbar!', attachment: null },
    async () => undefined,
  );
  assert.deepEqual(outcome, { outcome: 'sent', externalMessageId: '78258618299' });
  const writeCall = calls.find((entry) => entry.method === 'POST');
  assert.deepEqual(writeCall?.body, {
    content: 'Ja, noch verfügbar!',
    is_personal_data_sharing_check_skipped: false,
    photo_temp_uuids: [],
  });
});

test('Local photo sending is confirmed from the conversation when the direct reply lacks the proof', async () => {
  const photo =
    (id, uuid, sender = '123') =>
    (messagingId) => ({
      id: uuid,
      conversation_id: messagingId,
      sender_id: sender,
      message_type: 'message',
      data: {
        entity_type: 'message',
        entity: {
          id,
          user_id: Number(sender),
          body: '',
          photos: [{ url: `https://images1.vinted.net/${id}.jpeg` }],
        },
      },
    });
  const own = photo('78409007293', '01a27dca-9044-79ad-ba33-fabf96b05aa1');
  const foreign = photo('555', '01a27dca-9044-79ad-ba33-fabf96b05aa2', '456');
  const second = photo('78409007294', '01a27dca-9044-79ad-ba33-fabf96b05aa3');
  for (const [conversationId, added, expected] of [
    ['921', [own, foreign], { outcome: 'sent', externalMessageId: '78409007293' }],
    ['922', [foreign], { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' }],
    ['923', [own, second], { outcome: 'outcome_unknown', errorCode: 'reply_unconfirmed' }],
  ]) {
    const messagingId = `01a27931-53aa-7c31-89e1-a33a69f1a${conversationId}`;
    let replies = 0;
    const adapter = {
      csrf: 'local-csrf',
      async read(path) {
        if (path === '/api/v2/users/current') return { user: { id: 123 } };
        if (path === `conversation:${conversationId}`)
          throw Object.assign(new Error('Not found'), { httpStatus: 404 });
        if (path === 'https://api.vinted.de/messaging/main/inbox')
          return {
            conversations: [
              {
                id: messagingId,
                is_unread_by_current_user: false,
                created_at: '2026-12-16T07:00:00Z',
                opposite_users: [{ data: { id: 456, login_name: 'SinaMarie23' } }],
              },
            ],
            pagination: { has_next: false, next_cursor: null },
          };
        assert.equal(path, `https://api.vinted.de/messaging/main/conversations/${messagingId}`);
        return {
          id: messagingId,
          core_id_deprecated: conversationId,
          allow_reply: true,
          is_unread_by_current_user: false,
          messages: replies ? added.map((message) => message(messagingId)) : [],
        };
      },
      async write(path) {
        if (path === '/api/v2/photos')
          return { photo_temp_uuid: '10000000-0000-4000-8000-000000000001' };
        replies += 1;
        return { status: 'ok' };
      },
    };
    const outcome = await messages.send(
      adapter,
      '123',
      {
        externalConversationId: conversationId,
        text: '',
        attachment: { name: 'test.png', mimeType: 'image/png', base64: 'iVBORw0KGgo=' },
      },
      async () => undefined,
    );
    assert.deepEqual(outcome, expected);
    assert.equal(replies, 1);
  }
});

test('local and cloud import read a temporary Vinted restriction with its end date', async () => {
  const { parseVintedAccountBan } =
    await import('../services/marketplace-worker/src/vinted-account-ban.ts');
  const identity = { id: '123', username: 'testkonto' };
  const observedAt = '2026-12-17T16:00:00Z';
  const profile = (actionRestriction) => ({
    user: {
      id: 123,
      login: 'testkonto',
      is_account_banned: false,
      account_ban_date: null,
      action_restriction: actionRestriction,
    },
  });
  const temporary = profile({ action: 6, expiration_date: '2026-12-22' });
  const local = core.parseSnapshot(identity, temporary, [], observedAt, false);
  const cloud = parseVintedAccountBan(temporary);
  assert.deepEqual(local.accountBan, { banned: true, banDate: '2026-12-22T00:00:00.000Z' });
  assert.equal(cloud?.banned, true);
  assert.equal(cloud?.banDate, local.accountBan.banDate);
  assert.deepEqual(core.parseSnapshot(identity, profile(null), [], observedAt, false).accountBan, {
    banned: false,
    banDate: null,
  });
});

test('Fotoregler eines Auftrags gelten mit und ohne Tönung nur in ihrem erlaubten Bereich', () => {
  const workspaceId = '20000000-0000-4000-8000-000000000001';
  const connectionId = '20000000-0000-4000-8000-000000000002';
  const older = {
    exposure: 4,
    contrast: -50,
    warmth: 50,
    saturation: 0,
    sharpness: 100,
    denoise: 0,
    straighten: -1.5,
    flipX: true,
  };
  const parse = (adjustments) =>
    vintedListing.parseSnapshot(
      {
        connectionId,
        inventoryItemId: null,
        aiPhoto: false,
        bump: false,
        content: {
          title: 'Hemd',
          description: 'Blau',
          priceCents: 1200,
          currency: 'EUR',
          categoryId: 5,
          categoryLabel: 'Hemden',
          brandId: null,
          brandLabel: '',
          sizeId: null,
          sizeLabel: '',
          conditionId: 2,
          conditionLabel: 'Sehr gut',
          colorIds: [],
          colorLabels: [],
          materialIds: [],
          materialLabels: [],
          packageSizeId: 1,
          attributes: {},
        },
        images: [
          {
            id: '7',
            storagePath: workspaceId + '/5/30000000-0000-4000-8000-000000000001.jpg',
            fileName: 'Foto.jpg',
            mimeType: 'image/jpeg',
            byteSize: 123,
          },
        ],
        photoOptions: { resize: null, crops: {}, photoAdjustments: { 7: adjustments } },
      },
      workspaceId,
      connectionId,
    ).photoOptions.photoAdjustments['7'];
  assert.deepEqual({ ...parse(older) }, older);
  assert.deepEqual({ ...parse({ ...older, tint: -12 }) }, { ...older, tint: -12 });
  for (const invalid of [
    null,
    { ...older, tint: 51 },
    { ...older, tint: 0.5 },
    { ...older, tint: '3' },
    { ...older, warmth: -51 },
    { ...older, sharpness: -1 },
    { ...older, denoise: 101 },
    { ...older, straighten: 0.25 },
    { ...older, straighten: '1' },
    { ...older, straighten: 15.5 },
    { ...older, flipX: 1 },
    { ...older, unbekannt: 1 },
    { exposure: 4 },
  ])
    assert.throws(() => parse(invalid), JSON.stringify(invalid));
});
