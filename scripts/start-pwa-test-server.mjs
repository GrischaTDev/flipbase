import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { build } from 'esbuild';

const root = resolve(process.env.PWA_TEST_ROOT ?? 'dist/flipbase/browser');
const secondRoot = process.env.PWA_TEST_BUILD_B ? resolve(process.env.PWA_TEST_BUILD_B) : null;
const legacyRoot = process.env.PWA_TEST_BUILD_LEGACY
  ? resolve(process.env.PWA_TEST_BUILD_LEGACY)
  : null;
let activeRoot = root;
let delayedAsset = '';
const openRequests = new Set();
const port = Number(process.env.PWA_TEST_PORT ?? 4218);
const security = await readFile(
  new URL('../docker/security-headers.conf', import.meta.url),
  'utf8',
);
const axeSource = await readFile(resolve('node_modules/axe-core/axe.min.js'));
const storeFixture = await build({
  entryPoints: ['e2e/support/offline-store-browser-fixture.ts'],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
});
const csp = security.match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1];
if (!csp) throw new Error('Produktions-CSP fehlt.');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};
const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
  const path = requestUrl.pathname;
  const isBuildWorker = /^\/(?:app-builds\/[\w-]+\/)?worker-[A-Z0-9]{8}\.js$/.test(path);
  response.setHeader(
    'Content-Security-Policy',
    csp.replace('$flipbase_script_sources', isBuildWorker ? "'self' 'wasm-unsafe-eval'" : "'self'"),
  );
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (path === '/api/__pwa_test__/asset-delay' && request.method === 'POST') {
    const asset = requestUrl.searchParams.get('path') ?? '';
    // index.html ist die einzige Datei, die sich zwischen den Testbauten a und b
    // unterscheidet; unveränderte Dateien übernimmt der Worker ohne Download.
    if (asset && !/^\/(?:fonts\/[\w.-]+|index\.html)$/.test(asset)) {
      response.writeHead(400).end();
      return;
    }
    delayedAsset = asset;
    response.setHeader('Cache-Control', 'no-store');
    response.end('ok');
    return;
  }
  // Eine unbeantwortete Anfrage hält den bisherigen Worker beschäftigt wie ein schlechtes Mobilnetz.
  if (path === '/images/pwa-test-open-request.png') {
    openRequests.add(response);
    response.on('close', () => openRequests.delete(response));
    return;
  }
  if (path === '/api/__pwa_test__/finish-open-requests' && request.method === 'POST') {
    for (const pending of openRequests) pending.writeHead(404).end();
    response.setHeader('Cache-Control', 'no-store');
    response.end('ok');
    return;
  }
  if (path === '/api/__pwa_test__/file-roundtrip' && request.method === 'POST') {
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > 21 * 1024 * 1024) {
        response.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    response.setHeader(
      'Content-Type',
      request.headers['content-type'] ?? 'application/octet-stream',
    );
    response.setHeader('X-File-Name', request.headers['x-file-name'] ?? '');
    response.setHeader('Cache-Control', 'no-store');
    response.end(Buffer.concat(chunks));
    return;
  }
  if (path === '/api/__pwa_test__/legacy-worker.js') {
    response.setHeader('Content-Type', 'application/javascript');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Service-Worker-Allowed', '/');
    response.end(`
      self.addEventListener('install', () => self.skipWaiting());
      self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
      self.addEventListener('fetch', event => {
        if (new URL(event.request.url).origin === self.location.origin)
          event.respondWith(fetch(event.request));
      });
    `);
    return;
  }
  if (path === '/api/__pwa_test__/legacy-page') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(
      '<!doctype html><html lang="de"><title>Bisherige Ansicht</title><body>Bisherige Ansicht</body></html>',
    );
    return;
  }
  if (path === '/api/__pwa_test__/axe.js') {
    response.setHeader('Content-Type', 'application/javascript');
    response.setHeader('Cache-Control', 'no-store');
    response.end(axeSource);
    return;
  }
  if (path === '/api/__pwa_test__/offline-store.js') {
    response.setHeader('Content-Type', 'application/javascript');
    response.setHeader('Cache-Control', 'no-store');
    response.end(storeFixture.outputFiles[0].contents);
    return;
  }
  if (path === '/api/__pwa_test__/build' && request.method === 'POST') {
    if (!secondRoot) {
      response.writeHead(409).end();
      return;
    }
    const target = requestUrl.searchParams.get('name');
    activeRoot =
      target === 'legacy' && legacyRoot
        ? legacyRoot
        : target === 'a'
          ? root
          : target === 'b'
            ? secondRoot
            : activeRoot === root
              ? secondRoot
              : root;
    response.setHeader('Cache-Control', 'no-store');
    response.end('ok');
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405).end();
    return;
  }
  try {
    let selectedRoot = activeRoot;
    let selectedPath = /^\/(kuendigen|widerrufen)$/.test(path) ? `${path}.html` : path;
    const archived = /^\/app-builds\/([a-f0-9]{64})(\/.*)$/.exec(path);
    if (archived) {
      const candidates = [root, secondRoot, legacyRoot].filter(Boolean);
      selectedRoot = (
        await Promise.all(
          candidates.map(async (candidate) => {
            const inventory = JSON.parse(
              await readFile(resolve(candidate, 'pwa-assets.json'), 'utf8'),
            );
            return inventory.buildId === archived[1] ? candidate : null;
          }),
        )
      ).find(Boolean);
      if (!selectedRoot) {
        response.writeHead(404).end();
        return;
      }
      selectedPath = archived[2];
    }
    let file = resolve(selectedRoot, `.${decodeURIComponent(selectedPath)}`);
    if (!file.startsWith(`${selectedRoot}${sep}`) && file !== selectedRoot) {
      response.writeHead(403).end();
      return;
    }
    const existing = await stat(file).catch(() => null);
    if (!existing?.isFile()) {
      if (request.headers.accept?.includes('text/html') || path === '/')
        file = resolve(activeRoot, 'index.html');
      else {
        response.writeHead(404).end();
        return;
      }
    }
    const extension = extname(file);
    if (path === delayedAsset) await new Promise((resolve) => setTimeout(resolve, 12_000));
    response.setHeader('Content-Type', mime[extension] ?? 'application/octet-stream');
    response.setHeader(
      'Cache-Control',
      /-[\w-]{8,}\.(?:js|css|woff2?)$/.test(file)
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, no-store, must-revalidate',
    );
    response.end(request.method === 'HEAD' ? undefined : await readFile(file));
  } catch {
    response.writeHead(500).end();
  }
});
server.listen(port, '127.0.0.1', () =>
  console.log(`PWA-Produktionsvorschau: http://127.0.0.1:${port}`),
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
