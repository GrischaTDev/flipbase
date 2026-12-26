import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from './service-worker-test-fixture.mjs';

test('installation caches the complete verified build without forcing activation', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  assert.equal(worker.skipCount, 0);
  assert.equal(await (await worker.request('/chunk-A1.js')).text(), 'lazy-a');
  worker.resources.clear();
  assert.equal(
    await (await worker.request('navigate:/purchases/new')).text(),
    '<html>build-a</html>',
  );
  assert.equal(
    await (await worker.request('navigate:/auth/register')).text(),
    '<html>build-a</html>',
  );
  const consent = await worker.request('navigate:/auth/ai-connection?authorization_id=own-request');
  assert.ok(consent, 'AI consent must use the pinned app navigation');
  assert.equal(await consent.text(), '<html>build-a</html>');
});
test('mismatched inventory or missing file does not activate a partial build', async () => {
  const corrupt = createWorker({ corrupt: true });
  await assert.rejects(corrupt.dispatch('install'));
  const missing = createWorker();
  missing.resources.delete('/chunk-A1.js');
  await assert.rejects(missing.dispatch('install'));
  assert.equal(missing.skipCount, 0);
  assert.equal(
    (await missing.caches.keys()).filter((name) => name.startsWith('flipbase-app-')).length,
    0,
  );
});
test('worker excludes auth, business and external requests, including misleading file extensions', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  for (const path of [
    '/auth/token.js',
    '/rest/v1/data.json',
    '/storage/private.png',
    '/functions/v1/action.js',
    '/api/session.js',
    '/marketplace-browser/image.png',
    '/orders.json',
    '/sounds/unlisted.mp3',
    '/sounds/private.json',
    '/sounds/../private.wav',
    'https://external.test/a.js',
    'https://external.test/sounds/sale-cash-register.wav',
  ]) {
    assert.equal(await worker.request(path), undefined, path);
  }
});
test('requests the worker never answers bypass it, app files and navigations do not', async () => {
  const worker = createWorker();
  let routes = [];
  await worker.dispatch('install', {
    addRoutes: async (rules) => {
      routes = rules;
    },
  });
  const bypasses = (path) => {
    const url = new URL(path, 'https://app.flipbase.test').href;
    return routes.some(({ condition, source }) => {
      assert.equal(source, 'network');
      return condition.not ? !condition.not.urlPattern.test(url) : condition.urlPattern.test(url);
    });
  };
  for (const path of [
    'https://api.flipbase.test/rest/v1/rpc/marketplace_list_connections?select=id',
    'https://external.test/image.png',
    'http://app.flipbase.test/index.html',
    '/marketplace-browser/cloud-setups/1?wait=1',
  ])
    assert.equal(bypasses(path), true, path);
  for (const path of [
    '/',
    '/auth/login',
    '/purchases/new?draft=1',
    '/chunk-A1.js',
    '/images/a.png',
  ])
    assert.equal(bypasses(path), false, path);
});
test('installation succeeds when the browser rejects the network routes', async () => {
  const worker = createWorker();
  await worker.dispatch('install', {
    addRoutes: async () => {
      throw new TypeError('unsupported condition');
    },
  });
  assert.equal(await (await worker.request('/chunk-A1.js')).text(), 'lazy-a');
});
test('runtime repairs only matching build bytes and refuses corrupted/new release content', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const cache = await worker.caches.open(`flipbase-app-${worker.inventory.buildId}`);
  await cache.delete('/chunk-A1.js');
  assert.equal(await (await worker.request('/chunk-A1.js')).text(), 'lazy-a');
  await cache.put('/chunk-A1.js', new Response('damaged'));
  worker.resources.set('/chunk-A1.js', 'new release');
  assert.equal((await worker.request('/chunk-A1.js')).status, 503);
  const callsBefore = worker.calls.length;
  assert.equal((await worker.request('/chunk-A1.js')).status, 503);
  assert.equal(worker.calls.length, callsBefore, 'repair is bounded');
});
async function seedPreviousBuild(worker, files) {
  const previousId = 'b'.repeat(64);
  const previous = await worker.caches.open(`flipbase-app-${previousId}`);
  await previous.put(
    '/pwa-assets.json',
    Response.json({ ...worker.inventory, buildId: previousId }),
  );
  for (const [url, content] of Object.entries(files))
    await previous.put(url, new Response(content));
}
test('an update reuses unchanged verified files from the previous build instead of downloading them', async () => {
  const worker = createWorker();
  await seedPreviousBuild(worker, { '/chunk-A1.js': 'lazy-a', '/app-startup.js': 'startup-a' });
  worker.resources.delete('/chunk-A1.js');
  worker.resources.delete('/app-startup.js');
  await worker.dispatch('install');
  assert.ok(!worker.calls.some((url) => url.endsWith('/chunk-A1.js')));
  assert.ok(worker.calls.some((url) => url.endsWith('/index.html')));
  worker.resources.clear();
  assert.equal(await (await worker.request('/chunk-A1.js')).text(), 'lazy-a');
  assert.equal(await (await worker.request('/app-startup.js')).text(), 'startup-a');
});
test('an update downloads a previous file again when its cached bytes no longer match', async () => {
  const worker = createWorker();
  await seedPreviousBuild(worker, { '/chunk-A1.js': 'damaged', '/app-startup.js': 'startup-a' });
  await worker.dispatch('install');
  assert.ok(worker.calls.some((url) => url.endsWith('/chunk-A1.js')));
  worker.resources.clear();
  assert.equal(await (await worker.request('/chunk-A1.js')).text(), 'lazy-a');
});
test('a failed parallel download leaves no partial build behind', async () => {
  const worker = createWorker();
  worker.resources.set('/app-startup.js', 'unexpected bytes');
  await assert.rejects(worker.dispatch('install'));
  assert.ok(!(await worker.caches.keys()).includes(`flipbase-app-${worker.inventory.buildId}`));
});
test('activation preserves unrelated browser caches', async () => {
  const worker = createWorker();
  await worker.caches.open('another-app-cache');
  await worker.dispatch('install');
  await worker.dispatch('activate');
  assert.ok((await worker.caches.keys()).includes('another-app-cache'));
});

test('an old document repairs a missing file from its exact archived release after deployment', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const build = 'b'.repeat(64);
  const old = { ...worker.inventory, buildId: build };
  worker.resources.set(`/app-builds/${build}/pwa-assets.json`, JSON.stringify(old));
  worker.resources.set(`/app-builds/${build}/chunk-A1.js`, 'lazy-a');
  worker.resources.set('/chunk-A1.js', 'incompatible-new-release');
  await (
    await worker.caches.open('flipbase-pwa-clients')
  ).put('/__pwa_clients/old', new Response(build));
  const response = await worker.request('/chunk-A1.js', 'old');
  assert.equal(response.status, 200);
  assert.equal(response.url, '', 'archive repairs must retain the intercepted module address');
  assert.equal(await response.text(), 'lazy-a');
  worker.resources.clear();
  const cached = await worker.request('/chunk-A1.js', 'old');
  assert.equal(cached.url, '', 'cached archive responses must retain the same module address');
  assert.equal(await cached.text(), 'lazy-a');
});

test('an old document keeps its exact archived sale recording available offline', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const build = 'b'.repeat(64);
  const path = '/sounds/sale-cash-register.wav';
  const bytes = new Uint8Array([82, 73, 70, 70, 255, 0, 128, 64]);
  const { createHash } = await import('node:crypto');
  worker.resources.set(
    `/app-builds/${build}/pwa-assets.json`,
    JSON.stringify({
      ...worker.inventory,
      buildId: build,
      assets: [
        ...worker.inventory.assets,
        { url: path, sha256: createHash('sha256').update(bytes).digest('hex') },
      ],
    }),
  );
  worker.resources.set(`/app-builds/${build}${path}`, bytes);
  worker.resources.set(path, 'incompatible new recording');
  await (
    await worker.caches.open('flipbase-pwa-clients')
  ).put('/__pwa_clients/old', new Response(build));
  const response = await worker.request(path, 'old');
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  worker.resources.clear();
  const offline = await worker.request(path, 'old');
  assert.deepEqual(new Uint8Array(await offline.arrayBuffer()), bytes);
});

test('an unknown foreign client does not prevent another document from repairing its own cache', async () => {
  const other = { id: 'unknown', postMessage() {} };
  const worker = createWorker({ clients: [other] });
  await worker.dispatch('install');
  await (
    await worker.caches.open('flipbase-pwa-clients')
  ).put('/__pwa_clients/unknown', new Response('unassigned'));
  await (
    await worker.caches.open(`flipbase-app-${worker.inventory.buildId}`)
  ).delete('/app-startup.js');
  assert.equal((await worker.request('/app-startup.js', 'current')).status, 200);
});

test('an unbound first legacy window repairs only an unambiguous versioned old asset', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const build = 'b'.repeat(64);
  const path = '/chunk-LEGACY123.js';
  const bytes = 'previous exact bytes';
  const { createHash } = await import('node:crypto');
  const previous = await worker.caches.open(`flipbase-app-${build}`);
  await previous.put(
    '/pwa-assets.json',
    Response.json({
      ...worker.inventory,
      buildId: build,
      assets: [
        ...worker.inventory.assets,
        { url: path, sha256: createHash('sha256').update(bytes).digest('hex') },
      ],
    }),
  );
  worker.resources.set(`/app-builds/${build}${path}`, bytes);
  worker.resources.set(path, 'incompatible current bytes');
  const clients = await worker.caches.open('flipbase-pwa-clients');
  await clients.put('/__pwa_clients/first-legacy', new Response('unassigned'));
  const response = await worker.request(path, 'first-legacy');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), bytes);
  assert.equal(await (await clients.match('/__pwa_clients/first-legacy')).text(), 'unassigned');
  assert.equal((await worker.request('/app-startup.js', 'first-legacy')).status, 503);
  worker.resources.set('/chunk-NEWONLY1.js', 'new build only');
  assert.equal((await worker.request('/chunk-NEWONLY1.js', 'first-legacy')).status, 503);
});

test('an unbound legacy window refuses conflicting hashes for the same versioned path', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const path = '/chunk-COLLISION.js';
  const { createHash } = await import('node:crypto');
  for (const build of ['b'.repeat(64), 'c'.repeat(64)]) {
    const previous = await worker.caches.open(`flipbase-app-${build}`);
    await previous.put(
      '/pwa-assets.json',
      Response.json({
        ...worker.inventory,
        buildId: build,
        assets: [
          ...worker.inventory.assets,
          { url: path, sha256: createHash('sha256').update(build).digest('hex') },
        ],
      }),
    );
    worker.resources.set(`/app-builds/${build}${path}`, build);
  }
  await (
    await worker.caches.open('flipbase-pwa-clients')
  ).put('/__pwa_clients/unknown', new Response('unassigned'));
  const callsBefore = worker.calls.length;
  assert.equal((await worker.request(path, 'unknown')).status, 503);
  assert.equal(worker.calls.length, callsBefore, 'ambiguous bytes never reach a repair request');
});

test('a restarted old active worker repairs its own manifest and navigation from its archived release', async () => {
  const worker = createWorker();
  const build = worker.inventory.buildId;
  worker.resources.set(`/app-builds/${build}/pwa-assets.json`, JSON.stringify(worker.inventory));
  worker.resources.set(`/app-builds/${build}/index.html`, '<html>build-a</html>');
  worker.resources.set(
    '/pwa-assets.json',
    JSON.stringify({ ...worker.inventory, buildId: 'b'.repeat(64) }),
  );
  worker.resources.set('/index.html', '<html>incompatible build-b</html>');
  const response = await worker.request('navigate:/settings', '', 'reopened');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<html>build-a</html>');
});
test('old views report readiness for their own build and can retry on a new app start', async () => {
  const view = {
    id: 'old-view',
    messages: [],
    postMessage(message) {
      this.messages.push(message);
    },
  };
  const worker = createWorker({ clients: [view] });
  await worker.dispatch('install');
  const previousId = 'b'.repeat(64);
  const previous = await worker.caches.open(`flipbase-app-${previousId}`);
  await previous.put(
    '/pwa-assets.json',
    Response.json({ ...worker.inventory, buildId: previousId }),
  );
  for (const asset of worker.inventory.assets.filter((asset) => asset.url !== '/chunk-A1.js'))
    await previous.put(asset.url, new Response(worker.resources.get(asset.url)));
  const clients = await worker.caches.open('flipbase-pwa-clients');
  await clients.put('/__pwa_clients/old-view', new Response(previousId));
  worker.resources.delete('/chunk-A1.js');
  assert.equal((await worker.request('/chunk-A1.js', view.id)).status, 503);
  await worker.dispatch('message', { source: view, data: { type: 'PWA_STATUS' } });
  assert.equal(view.messages.at(-1).buildId, previousId);
  assert.equal(view.messages.at(-1).ready, false);
  worker.resources.set('/chunk-A1.js', 'lazy-a');
  assert.equal(
    (await worker.request('/chunk-A1.js', view.id)).status,
    503,
    'same start stays bounded',
  );
  await clients.put('/__pwa_clients/reopened-view', new Response(previousId));
  assert.equal(
    (await worker.request('/chunk-A1.js', 'reopened-view')).status,
    200,
    'a reopened view gets one verified repair',
  );
  await worker.dispatch('message', { source: view, data: { type: 'PWA_STATUS' } });
  assert.equal(view.messages.at(-1).ready, true);
});
test('cold navigations use the resulting document identity for repair limits', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  await (
    await worker.caches.open(`flipbase-app-${worker.inventory.buildId}`)
  ).delete('/index.html');
  worker.resources.delete('/index.html');
  assert.equal((await worker.request('navigate:/auth/login', '', 'cold-one')).status, 503);
  worker.resources.set('/index.html', '<html>build-a</html>');
  assert.equal((await worker.request('navigate:/auth/login', '', 'cold-one')).status, 503);
  assert.equal((await worker.request('navigate:/auth/login', '', 'cold-two')).status, 200);
});

test('a reloaded document receives the active build while the old document keeps its build', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  const previousId = 'b'.repeat(64);
  const previousHtml = '<html>old-build</html>';
  const { createHash } = await import('node:crypto');
  const previous = await worker.caches.open(`flipbase-app-${previousId}`);
  await previous.put('/index.html', new Response(previousHtml));
  await previous.put(
    '/pwa-assets.json',
    Response.json({
      version: 1,
      buildId: previousId,
      assets: [
        { url: '/index.html', sha256: createHash('sha256').update(previousHtml).digest('hex') },
      ],
    }),
  );
  await (
    await worker.caches.open('flipbase-pwa-clients')
  ).put('/__pwa_clients/old-document', new Response(previousId));
  assert.equal(await (await worker.request('/index.html', 'old-document')).text(), previousHtml);
  assert.equal(
    await (await worker.request('navigate:/settings/app', 'old-document', 'new-document')).text(),
    '<html>build-a</html>',
  );
});

for (const resultingClientId of ['', 'old-document']) {
  test(`navigation leaves the previous build even without a fresh document ID (${resultingClientId || 'missing'})`, async () => {
    const worker = createWorker();
    await worker.dispatch('install');
    const previousId = 'b'.repeat(64);
    const previousHtml = '<html>old-build</html>';
    const { createHash } = await import('node:crypto');
    const previous = await worker.caches.open(`flipbase-app-${previousId}`);
    await previous.put('/index.html', new Response(previousHtml));
    await previous.put(
      '/pwa-assets.json',
      Response.json({
        version: 1,
        buildId: previousId,
        assets: [
          { url: '/index.html', sha256: createHash('sha256').update(previousHtml).digest('hex') },
        ],
      }),
    );
    const bindings = await worker.caches.open('flipbase-pwa-clients');
    await bindings.put('/__pwa_clients/old-document', new Response(previousId));
    await bindings.put('/__pwa_clients/other-document', new Response(previousId));
    assert.equal(
      await (
        await worker.request('navigate:/settings/notifications', 'old-document', resultingClientId)
      ).text(),
      '<html>build-a</html>',
    );
    assert.equal(await (await worker.request('/chunk-A1.js', 'old-document')).text(), 'lazy-a');
    assert.equal(
      await (await worker.request('/index.html', 'other-document')).text(),
      previousHtml,
    );
  });
}

async function prepareNextBuild(
  worker,
  { broken = false, listed = true, from = 'a'.repeat(64), at = Date.now() } = {},
) {
  const build = 'b'.repeat(64);
  const html = '<html>build-b</html>';
  const cache = await worker.caches.open(`flipbase-app-${build}`);
  await cache.put('/index.html', new Response(broken ? 'defekt' : html));
  await cache.put('/chunk-B1.js', new Response('lazy-b'));
  const sha256 = (text) => createHash('sha256').update(text).digest('hex');
  if (listed)
    await cache.put(
      '/pwa-assets.json',
      new Response(
        JSON.stringify({
          version: 1,
          buildId: build,
          assets: [
            { url: '/index.html', sha256: sha256(html) },
            { url: '/chunk-B1.js', sha256: sha256('lazy-b') },
          ],
        }),
      ),
    );
  await (
    await worker.caches.open('flipbase-pwa-versions')
  ).put('/__pwa_next_build', new Response(JSON.stringify({ from, to: build, at })));
}

test('the active worker opens a requested complete build while its successor still waits', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  await prepareNextBuild(worker);
  assert.match(await (await worker.request('navigate:/dashboard', '', 'new')).text(), /build-b/);
  assert.equal(await (await worker.request('/chunk-B1.js', 'new')).text(), 'lazy-b');
  assert.equal(await (await worker.request('/chunk-A1.js', '')).text(), 'lazy-a');
});

for (const [name, options] of [
  ['incomplete', { listed: false }],
  ['corrupted', { broken: true }],
  ['foreign', { from: 'c'.repeat(64) }],
])
  test(`an ${name} requested build never replaces the active one`, async () => {
    const worker = createWorker();
    await worker.dispatch('install');
    await prepareNextBuild(worker, options);
    assert.match(await (await worker.request('navigate:/dashboard', '', 'new')).text(), /build-a/);
  });

test('activation keeps a request that a page made while the worker was taking over', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  await prepareNextBuild(worker);
  await worker.dispatch('activate');
  assert.match(await (await worker.request('navigate:/dashboard', '', 'new')).text(), /build-b/);
});

test('activation clears an outdated request from an earlier run of the same build', async () => {
  const worker = createWorker();
  await worker.dispatch('install');
  await prepareNextBuild(worker, { at: Date.now() - 120_000 });
  await worker.dispatch('activate');
  assert.match(await (await worker.request('navigate:/dashboard', '', 'new')).text(), /build-a/);
});
