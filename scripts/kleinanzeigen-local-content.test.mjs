import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { JSDOM } from 'jsdom';
const extensionId = 'a'.repeat(32);
function fixture({ stale = false, login = false, publications = false, detailFetch } = {}) {
  const now = Date.now();
  const dom = new JSDOM(
    (login
      ? ''
      : '<script id="astroSharedData" type="application/json">' +
        JSON.stringify({
          user: { userId: 123, accountType: 'PRIVATE' },
          userProfile: {
            userId: '123',
            contactName: 'Testkonto',
            commercialUser: false,
            email: 'private@example.test',
            csrfToken: 'never-return',
          },
        }) +
        '</script>') +
      (publications
        ? '<main><h1>Mein Profil und meine Anzeigen</h1><ul id="my-manageitems-adlist"><li data-testid="ad-card" data-adid="101"><h3><a href="/s-anzeige/test/101-160-1">Anzeige Test</a></h3><button>Reservieren</button></li></ul><nav aria-label="Seiten-Navigation"><button aria-current="page">Seite 1</button><button aria-label="Nächste" aria-disabled="false">Nächste</button></nav></main>'
        : '<main>Du hast aktuell 17 Anzeigen online. Du hast in den letzten 30 Tagen 8 Anzeigen aufgegeben.</main>'),
    {
      url:
        'https://www.kleinanzeigen.de/' +
        (publications ? 'm-meine-anzeigen.html' : 'm-einstellungen.html'),
    },
  );
  let listener;
  const win = {};
  win.top = win;
  const context = vm.createContext({
    URL,
    DOMParser: dom.window.DOMParser,
    AbortSignal,
    fetch: detailFetch,
    document: dom.window.document,
    window: win,
    performance: { timeOrigin: now - (stale ? 10000 : 0) },
    chrome: { runtime: { id: extensionId, onMessage: { addListener: (fn) => (listener = fn) } } },
  });
  for (const file of ['kleinanzeigen-provider-reader.js', 'kleinanzeigen-local-content.js'])
    vm.runInContext(readFileSync('tools/flipbase-extension/' + file, 'utf8'), context);
  assert.equal(typeof listener, 'function');
  return { now, listener, document: dom.window.document };
}
test('reads only public identity and official quota from a fresh account document', () => {
  const f = fixture();
  let response;
  f.listener(
    { type: 'KLEINANZEIGEN_READ_ACCOUNT', minimumDocumentTime: f.now - 100 },
    { id: extensionId },
    (value) => (response = value),
  );
  assert.equal(response.success, true);
  assert.equal(response.result.quota.used, 8);
  assert.equal(response.result.identity.externalAccountId, '123');
  assert.ok(!JSON.stringify(response).includes('private@example.test'));
  assert.ok(!JSON.stringify(response).includes('never-return'));
});
test('rejects other extensions and unrecognized commands', () => {
  const f = fixture();
  assert.equal(
    f.listener(
      { type: 'KLEINANZEIGEN_READ_ACCOUNT', minimumDocumentTime: f.now },
      { id: 'b'.repeat(32) },
      () => assert.fail(),
    ),
    false,
  );
  assert.equal(
    f.listener({ type: 'CLICK_SUBMIT' }, { id: extensionId }, () => assert.fail()),
    false,
  );
});
test('does not timestamp an old document as a fresh quota observation', () => {
  const f = fixture({ stale: true });
  let result;
  f.listener(
    { type: 'KLEINANZEIGEN_READ_ACCOUNT', minimumDocumentTime: f.now - 100 },
    { id: extensionId },
    (value) => (result = value),
  );
  assert.equal(result.success, false);
  assert.equal(result.errorCode, 'not_ready');
});
test('a login page cannot prove a connected empty account', () => {
  const f = fixture({ login: true });
  let result;
  f.listener(
    { type: 'KLEINANZEIGEN_READ_ACCOUNT', minimumDocumentTime: f.now - 100 },
    { id: extensionId },
    (value) => (result = value),
  );
  assert.equal(result.success, false);
  assert.equal(result.errorCode, 'needs_login');
});

test('unterscheidet eine unvollständige Ladeansicht von ungültigen Anzeigen', () => {
  const f = fixture({ publications: true });
  const read = () => {
    let code;
    f.listener(
      {
        type: 'KLEINANZEIGEN_READ_PAGE',
        minimumDocumentTime: f.now - 100,
        expectedExternalAccountId: '123',
        expectedCursor: 'page:1',
      },
      { id: extensionId },
      (result) => {
        code = result.errorCode;
      },
    );
    return code;
  };
  f.document.querySelector('[data-adid]').removeAttribute('data-adid');
  assert.equal(read(), 'schema_changed');
  f.document.querySelector('#my-manageitems-adlist').replaceChildren();
  assert.equal(read(), 'not_ready');
});

test('publication reads require the requested page and bound account', () => {
  const f = fixture({ publications: true });
  let reply;
  const message = {
    type: 'KLEINANZEIGEN_READ_PAGE',
    minimumDocumentTime: f.now - 100,
    expectedExternalAccountId: '123',
    expectedCursor: 'page:1',
  };
  f.listener(message, { id: extensionId }, (value) => {
    reply = value;
  });
  assert.equal(reply.success, true);
  assert.equal(reply.result.pageCursor, 'page:1');
  assert.equal(reply.result.nextCursor, 'page:2');
  f.listener({ ...message, expectedCursor: 'page:2' }, { id: extensionId }, (value) => {
    reply = value;
  });
  assert.equal(reply.success, false);
  assert.equal(reply.errorCode, 'not_ready');
  f.listener({ ...message, expectedExternalAccountId: '124' }, { id: extensionId }, (value) => {
    reply = value;
  });
  assert.equal(reply.errorCode, 'account_changed');
});
test('advances exactly one observed page and never clicks a mismatching or disabled navigation', () => {
  const f = fixture({ publications: true });
  let clicks = 0;
  const next = f.document.querySelector('[aria-label="Nächste"]');
  next.addEventListener('click', () => {
    clicks++;
  });
  let reply;
  const message = {
    type: 'KLEINANZEIGEN_ADVANCE_PAGE',
    minimumDocumentTime: f.now - 100,
    expectedExternalAccountId: '123',
    expectedCursor: 'page:1',
    nextCursor: 'page:2',
  };
  f.listener({ ...message, expectedExternalAccountId: '124' }, { id: extensionId }, (value) => {
    reply = value;
  });
  assert.equal(clicks, 0);
  assert.equal(reply.errorCode, 'account_changed');
  f.listener(message, { id: extensionId }, (value) => {
    reply = value;
  });
  assert.equal(clicks, 1);
  assert.equal(reply.success, true);
  next.setAttribute('aria-disabled', 'true');
  f.listener(message, { id: extensionId }, (value) => {
    reply = value;
  });
  assert.equal(clicks, 1);
  assert.equal(reply.success, false);
});

test('only an explicit sync read enriches calendar days from the exact own listing URL', async () => {
  let requests = 0;
  const f = fixture({
    publications: true,
    detailFetch: async (url, options) => {
      requests++;
      assert.equal(url, 'https://www.kleinanzeigen.de/s-anzeige/test/101-160-1');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      return {
        ok: true,
        url,
        headers: new Headers({ 'content-type': 'text/html' }),
        text: async () =>
          '<div id="viewad-main-info"><h1 id="viewad-title">Test</h1><div><svg data-title="calendarOutline"></svg><span>21.08.2026</span></div></div>',
      };
    },
  });
  const message = {
    type: 'KLEINANZEIGEN_READ_PAGE',
    minimumDocumentTime: f.now - 100,
    expectedExternalAccountId: '123',
    expectedCursor: 'page:1',
  };
  let response;
  f.listener(message, { id: extensionId }, (value) => {
    response = value;
  });
  assert.equal(requests, 0);
  const enriched = await new Promise((resolve) => {
    f.listener({ ...message, includeDetails: true }, { id: extensionId }, resolve);
  });
  assert.equal(requests, 1);
  assert.equal(enriched.result.items[0].publishedOn, '2026-08-21');
  assert.equal(enriched.result.items[0].publishedAt, null);
});

test('unavailable details keep a valid own-listing snapshot and unknown date', async () => {
  const f = fixture({
    publications: true,
    detailFetch: async () => {
      throw Error('unavailable');
    },
  });
  const reply = await new Promise((resolve) => {
    f.listener(
      {
        type: 'KLEINANZEIGEN_READ_PAGE',
        minimumDocumentTime: f.now - 100,
        expectedExternalAccountId: '123',
        expectedCursor: 'page:1',
        includeDetails: true,
      },
      { id: extensionId },
      resolve,
    );
  });
  assert.equal(reply.success, true);
  assert.equal(reply.result.items[0].publishedOn, null);
});

for (const variant of ['valid', 'foreign-account', 'redirect', 'missing-quota']) {
  test('reads fresh account without a settings tab: ' + variant, async () => {
    const requests = [];
    const f = fixture({
      publications: true,
      stale: true,
      detailFetch: async (address, options) => {
        requests.push({ address, options });
        return {
          ok: true,
          url: variant === 'redirect' ? 'https://elsewhere.test/m-einstellungen.html' : address,
          headers: new Headers({ 'content-type': 'text/html' }),
          text: async () =>
            '<script type="application/json" id="astroSharedData">' +
            JSON.stringify({
              user: { userId: variant === 'foreign-account' ? 999 : 123, accountType: 'PRIVATE' },
              userProfile: {
                userId: variant === 'foreign-account' ? 999 : 123,
                contactName: 'Testkonto',
                commercialUser: false,
              },
            }) +
            '</script><main>' +
            (variant === 'missing-quota'
              ? ''
              : 'Du hast in den letzten 30 Tagen 8 Anzeigen aufgegeben.') +
            '</main>',
        };
      },
    });
    const reply = await new Promise((resolve) => {
      assert.equal(
        f.listener(
          {
            type: 'KLEINANZEIGEN_READ_ACCOUNT',
            minimumDocumentTime: f.now - 100,
            requireQuota: false,
          },
          { id: extensionId },
          resolve,
        ),
        true,
      );
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].address, 'https://www.kleinanzeigen.de/m-einstellungen.html');
    assert.equal(requests[0].options.cache, 'no-store');
    assert.equal(requests[0].options.credentials, 'same-origin');
    assert.equal(requests[0].options.redirect, 'error');
    if (variant === 'redirect') assert.equal(reply.success, false);
    else {
      assert.equal(reply.success, true);
      assert.equal(
        reply.result.identity.externalAccountId,
        variant === 'foreign-account' ? '999' : '123',
      );
      assert.equal(reply.result.quota?.used ?? null, variant === 'missing-quota' ? null : 8);
    }
    assert.equal(f.document.querySelectorAll('iframe').length, 0);
  });
}

for (const variant of [
  'valid',
  'changed-account',
  'wrong-owner',
  'missing-count',
  'network-error',
]) {
  test('reads official JSON quota without an embedded settings page: ' + variant, async () => {
    const requests = [];
    let htmlReads = 0;
    const f = fixture({
      publications: true,
      stale: true,
      detailFetch: async (address, options) => {
        requests.push({ address, options });
        if (variant === 'network-error') throw new TypeError('Failed to fetch');
        const counters = address.endsWith('.json');
        if (!counters) htmlReads++;
        const id = variant === 'changed-account' && htmlReads > 1 ? 999 : 123;
        return {
          ok: true,
          status: 200,
          url: address,
          headers: new Headers({
            'content-type': counters ? 'application/json;charset=UTF-8' : 'text/html',
            'x-frame-options': 'DENY',
          }),
          text: async () =>
            counters
              ? JSON.stringify({
                  emailAddress:
                    variant === 'wrong-owner' ? 'other@example.test' : 'owner@example.test',
                  accountType: 'PRIVATE',
                  newAdCount: variant === 'missing-count' ? undefined : 5,
                  liveAdCount: 88,
                })
              : '<script id="astroSharedData" type="application/json">' +
                JSON.stringify({
                  user: { userId: id, accountType: 'PRIVATE', email: 'owner@example.test' },
                  userProfile: {
                    userId: id,
                    contactName: 'Testkonto',
                    commercialUser: false,
                    email: 'owner@example.test',
                  },
                }) +
                '</script><main><p id="quota"></p></main>',
        };
      },
    });
    const reply = await new Promise((resolve) =>
      f.listener(
        {
          type: 'KLEINANZEIGEN_READ_ACCOUNT',
          minimumDocumentTime: f.now - 100,
          requireQuota: true,
        },
        { id: extensionId },
        resolve,
      ),
    );
    assert.equal(reply.readerRevision, 2);
    if (variant === 'valid') {
      assert.equal(reply.success, true);
      assert.equal(reply.result.quota.used, 5);
      assert.equal(reply.result.quota.externalAccountId, '123');
      assert.ok(!JSON.stringify(reply).includes('example.test'));
    } else {
      assert.equal(reply.success, false);
      assert.equal(
        reply.errorCode,
        variant === 'changed-account'
          ? 'account_changed'
          : variant === 'network-error'
            ? 'provider_unavailable'
            : 'quota_unknown',
      );
    }
    assert.equal(requests.length, variant === 'network-error' ? 1 : 3);
    for (const { options } of requests) {
      assert.equal(options.method, 'GET');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.redirect, 'error');
    }
    assert.equal(f.document.querySelectorAll('iframe').length, 0);
  });
}
