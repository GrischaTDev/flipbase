/**
 * Misst den Direktaufruf der Übersicht an einem Produktionsbau.
 *
 *   ng build --configuration=production,pwa-testing --output-path=<ordner>
 *   node scripts/measure-app-start.mjs --build vorher=<ordner> --build nachher=<ordner>
 *
 * Ablauf und Grenzen: docs/testing/app-start-measurement.md
 */
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createSecureServer } from 'node:http2';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const { values } = parseArgs({
  options: {
    build: { type: 'string', multiple: true, default: [] },
    runs: { type: 'string', default: '5' },
    profile: { type: 'string', multiple: true, default: ['desktop', 'mobile'] },
    json: { type: 'string' },
    requests: { type: 'boolean', default: false },
  },
});
const runs = Number(values.runs);
if (!values.build.length || !Number.isInteger(runs) || runs < 1)
  throw new Error('Aufruf: --build name=<ordner> [--build …] [--runs 5] [--profile desktop]');

/** Verzögerung je Anfrage in Millisekunden. Bandbreite in Byte je Sekunde, -1 ist unbegrenzt. */
const profiles = {
  desktop: { latency: 40, cpu: 1, bandwidth: -1, viewport: { width: 1280, height: 900 } },
  mobile: { latency: 150, cpu: 4, bandwidth: 1_250_000, viewport: { width: 390, height: 844 } },
};
const entries = ['first-visit', 'next-day', 'reload'];

const userId = '10000000-0000-4000-8000-000000000001';
const workspaceId = '20000000-0000-4000-8000-000000000001';
const now = new Date().toISOString();
const user = {
  id: userId,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'start@example.test',
  app_metadata: {},
  user_metadata: { full_name: 'Testperson' },
  created_at: now,
};
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const session = (expiresIn) => {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
      sub: userId,
      role: 'authenticated',
      session_id: '30000000-0000-4000-8000-000000000001',
      exp: expiresAt,
    })}.c2lnbmF0dXI`,
    refresh_token: 'messung',
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: expiresAt,
    user,
  };
};
const workspace = {
  id: workspaceId,
  name: 'Messkonto',
  currency: 'EUR',
  tax_mode: 'diff_25a',
  min_roi_percent: 30,
  min_profit_amount: 15,
  created_at: now,
  updated_at: now,
  archived_at: null,
  shop_enabled: false,
  shop_entitled: false,
  shop_version: 1,
};
const sale = {
  id: '40000000-0000-4000-8000-000000000001',
  workspace_id: workspaceId,
  platform: 'vinted',
  sale_date: now,
  created_at: now,
  updated_at: now,
  sale_price: 1234.5,
  shipping_income: 0,
  platform_fee: 0,
  shipping_cost: 0,
  status: 'completed',
  voided_at: null,
  inventory_item: null,
  sale_lines: [],
  correction: [],
  refunds: [],
  cost_entries: [],
};
const noSales = {
  sales: 0,
  salesWithoutCost: 0,
  revenue: 0,
  grossProfit: 0,
  buckets: [],
  platforms: [],
};
const responses = {
  '/auth/v1/user': user,
  '/rest/v1/rpc/list_my_workspace_access': [
    {
      workspace_id: workspaceId,
      member_role: 'owner',
      owner_name: 'Testperson',
      workspace_name: workspace.name,
      archived: false,
      permissions: [],
      role_name: null,
      access_status: 'active',
      ends_at: null,
      server_time: now,
    },
  ],
  '/rest/v1/workspaces': [workspace],
  '/rest/v1/workspace_members': [{ workspace_id: workspaceId, role: 'owner' }],
  '/rest/v1/profiles': { id: userId, full_name: 'Testperson', role: 'user' },
  // Ältere Bauten lesen die Verkäufe selbst, neuere die fertigen Kennzahlen.
  '/rest/v1/sales': [sale],
  '/rest/v1/rpc/read_dashboard_overview': {
    current: { ...noSales, sales: 1, salesWithoutCost: 1, revenue: 1234.5, grossProfit: null },
    previous: noSales,
    rows: [
      {
        saleId: sale.id,
        date: now.slice(0, 10),
        articles: 'Artikel',
        platform: sale.platform,
        revenue: 1234.5,
        resultAfterDirectCosts: null,
        imagePath: null,
        shippingStatus: null,
      },
    ],
    hasSales: true,
    soldPlatforms: [sale.platform],
    purchaseDrafts: 0,
    openPackages: [],
  },
  '/rest/v1/rpc/list_used_sale_platforms': [sale.platform],
  '/rest/v1/rpc/read_list_revision': '1',
  '/rest/v1/marketplace_user_settings': [{ vinted: true, ebay: true, kleinanzeigen: true }],
};

const state = { latency: 0, preflightMaxAge: 0, log: [] };
const wait = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));

const workspaceFolder = await mkdtemp(join(tmpdir(), 'flipbase-start-'));
/** Wie in Produktion HTTP/2, sonst bremst die Grenze von sechs Verbindungen je Adresse. */
function createServer(handler) {
  return createSecureServer({ key, cert, allowHTTP1: true }, handler);
}
execFileSync(
  'openssl',
  ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1'].concat([
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    join(workspaceFolder, 'key.pem'),
    '-out',
    join(workspaceFolder, 'cert.pem'),
  ]),
  { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } },
);
const key = await readFile(join(workspaceFolder, 'key.pem'));
const cert = await readFile(join(workspaceFolder, 'cert.pem'));

const api = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://api').pathname;
  state.log.push({ at: Date.now(), method: request.method, path });
  request.resume();
  await wait(state.latency);
  response.setHeader('Access-Control-Allow-Origin', request.headers.origin ?? '*');
  response.setHeader('Access-Control-Expose-Headers', '*');
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD');
    response.setHeader(
      'Access-Control-Allow-Headers',
      request.headers['access-control-request-headers'] ?? '*',
    );
    response.setHeader('Access-Control-Max-Age', String(state.preflightMaxAge));
    response.end();
    return;
  }
  response.setHeader('Content-Type', 'application/json');
  const single = request.headers.accept?.includes('vnd.pgrst.object');
  const body =
    path === '/auth/v1/token'
      ? session(900)
      : path in responses
        ? responses[path]
        : single || path.startsWith('/rest/v1/rpc/')
          ? null
          : [];
  // Vollständig geladene Listen vergleichen ihre Zeilen mit dieser Gesamtzahl.
  if (Array.isArray(body))
    response.setHeader(
      'Content-Range',
      body.length ? `0-${body.length - 1}/${body.length}` : '*/0',
    );
  response.end(JSON.stringify(body));
});
// Live-Verbindungen gehören nicht zur Messung. Die App startet auch ohne sie.
api.on('upgrade', (_request, socket) => socket.destroy());

const security = await readFile(
  new URL('../docker/security-headers.conf', import.meta.url),
  'utf8',
);
const policy = security.match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1];
if (!policy) throw new Error('Produktions-CSP fehlt.');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
let apiOrigin = '';
function serveBuild(root) {
  return createServer(async (request, response) => {
    await wait(state.latency);
    const path = decodeURIComponent(new URL(request.url, 'http://app').pathname);
    let file = resolve(root, `.${path}`);
    if (file !== root && !file.startsWith(`${root}${sep}`)) return response.writeHead(403).end();
    const found = await stat(file).catch(() => null);
    if (!found?.isFile()) {
      if (extname(path)) return response.writeHead(404).end();
      file = join(root, 'index.html');
    }
    response.setHeader(
      'Content-Security-Policy',
      policy
        .replace('$flipbase_script_sources', "'self'")
        .replaceAll('https://api.flipbase.de', apiOrigin),
    );
    response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
    response.setHeader(
      'Cache-Control',
      /-[\w-]{8,}\.(?:js|css|woff2?)$/.test(file)
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, no-store, must-revalidate',
    );
    response.end(await readFile(file));
  });
}
const listen = (server) =>
  new Promise((done) =>
    server.listen(0, '127.0.0.1', () => done(`https://127.0.0.1:${server.address().port}`)),
  );

/** Der Bau zeigt auf die Produktionsadresse. Eine Kopie spricht mit der lokalen Test-API. */
async function prepareBuild(source, target) {
  await cp(source, target, { recursive: true });
  for (const name of await readdir(target)) {
    if (!/\.(?:js|html)$/.test(name)) continue;
    const path = join(target, name);
    const content = await readFile(path, 'utf8');
    if (content.includes('https://api.flipbase.de'))
      await writeFile(path, content.replaceAll('https://api.flipbase.de', apiOrigin));
  }
  const environment = join(target, '..', 'environment.ts');
  await writeFile(environment, `export const environment = { supabaseUrl: '${apiOrigin}' };`);
  // Ein älterer Bau bringt sein eigenes Skript mit, sonst erhielte er neue Verbesserungen.
  const ownScript = join(source, '..', 'write-pwa-assets.mjs');
  execFileSync(process.execPath, [
    existsSync(ownScript) ? ownScript : 'scripts/write-pwa-assets.mjs',
    target,
    '.angular/cache/flipbase-build-version.json',
    environment,
  ]);
}

/**
 * Läuft vor der App und hält das erste Bild mit richtigen Zahlen und mit bedienbarem Rahmen
 * fest. Mit gespeichertem Stand erscheinen die Zahlen zuerst, sonst der Rahmen.
 */
function observeStart() {
  const marks = {};
  window.__appStart = marks;
  const check = () => {
    const time = performance.now();
    const visible =
      !!document.querySelector('app-shell') &&
      !document.querySelector('#app-startup:not([hidden])');
    if (visible && !marks.usable && !document.querySelector('app-shell > [inert]'))
      marks.usable = time;
    const text = document.querySelector('app-dashboard')?.textContent ?? '';
    if (visible && !marks.current && !text.includes('· Stand ') && /1\.234,50\s*€/.test(text))
      marks.current = time;
    if (visible && !marks.revenue && /1\.234,50\s*€/.test(text)) marks.revenue = time;
    if (!marks.current || !marks.usable) requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

async function openPage(context, profile) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  if (profile.bandwidth > 0) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: profile.bandwidth,
      uploadThroughput: profile.bandwidth,
    });
  }
  return page;
}

async function measure(browser, origin, entry, profile) {
  const context = await browser.newContext({ viewport: profile.viewport, locale: 'de-DE' });
  try {
    const key = `sb-${new URL(apiOrigin).hostname.split('.')[0]}-auth-token`;
    // Noch vor dem ersten App-Skript anmelden, wie bei einer bereits gespeicherten Sitzung.
    const signIn = (page, expiresIn) =>
      page.addInitScript(
        ([name, value]) => localStorage.setItem(name, value),
        [key, JSON.stringify(session(expiresIn))],
      );
    if (entry !== 'first-visit') {
      state.latency = 0;
      // Nur beim Neuladen sind die Vorabanfragen des Browsers noch bekannt.
      state.preflightMaxAge = entry === 'reload' ? 3600 : 0;
      const setup = await context.newPage();
      await signIn(setup, 900);
      await setup.addInitScript(observeStart);
      await setup.goto(`${origin}/dashboard`);
      await setup.waitForFunction(() => window.__appStart?.revenue);
      await setup.evaluate(() => navigator.serviceWorker.ready);
      await setup.waitForFunction(() => navigator.serviceWorker.controller);
      // Neuere Bauten merken sich den Stand der Übersicht, ältere nicht.
      await setup
        .waitForFunction(
          () =>
            Object.keys(localStorage).some((name) => name.startsWith('flipbase_last_overview:')),
          undefined,
          { timeout: 1000 },
        )
        .catch(() => undefined);
      await setup.close();
    }

    state.latency = profile.latency;
    state.preflightMaxAge = 3600;
    const page = await openPage(context, profile);
    // Am nächsten Tag ist das Zugriffstoken abgelaufen und muss zuerst erneuert werden.
    await signIn(page, entry === 'next-day' ? -3600 : 900);
    await page.addInitScript(observeStart);
    state.log = [];
    const started = Date.now();
    await page.goto(`${origin}/dashboard`, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => window.__appStart?.current && window.__appStart.usable,
      undefined,
      { timeout: 30_000 },
    );
    const marks = await page.evaluate(() => window.__appStart);
    const log = state.log
      .map((row) => ({ ...row, at: row.at - started }))
      .filter((row) => row.at <= Math.max(marks.current, marks.usable) + 50);
    return {
      ...marks,
      requests: log.filter((row) => row.method !== 'OPTIONS').length,
      preflights: log.filter((row) => row.method === 'OPTIONS').length,
      log,
    };
  } finally {
    await context.close();
  }
}

const quantile = (numbers, share) => {
  const sorted = [...numbers].sort((left, right) => left - right);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)]);
};

const servers = [api];
const browser = await chromium.launch({
  // Nur dieses eine Zertifikat gilt als gültig. Bei allgemein ignorierten Fehlern
  // speichert Chromium weder Dateien noch Vorabanfragen zwischen.
  args: [
    `--ignore-certificate-errors-spki-list=${createHash('sha256')
      .update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }))
      .digest('base64')}`,
  ],
});
try {
  apiOrigin = await listen(api);
  const builds = [];
  for (const [index, value] of values.build.entries()) {
    const [name, folder] = value.split(/=(.*)/su);
    const target = join(workspaceFolder, String(index), 'browser');
    await prepareBuild(resolve(folder, 'browser'), target);
    const server = serveBuild(target);
    servers.push(server);
    builds.push({ name, origin: await listen(server) });
  }
  const results = [];
  for (const profileName of values.profile)
    for (const entry of entries) {
      const samples = new Map(builds.map(({ name }) => [name, []]));
      // Abwechselnd messen, damit Schwankungen des Rechners beide Bauten gleich treffen.
      for (let run = 0; run < runs; run++)
        for (const build of run % 2 ? [...builds].reverse() : builds)
          samples
            .get(build.name)
            .push(await measure(browser, build.origin, entry, profiles[profileName]));
      for (const { name } of builds) {
        const rows = samples.get(name);
        const pick = (key) => rows.map((row) => row[key]);
        results.push({
          profile: profileName,
          entry,
          build: name,
          usableMedian: quantile(pick('usable'), 0.5),
          usableP75: quantile(pick('usable'), 0.75),
          revenueMedian: quantile(pick('revenue'), 0.5),
          revenueP75: quantile(pick('revenue'), 0.75),
          currentMedian: quantile(pick('current'), 0.5),
          currentP75: quantile(pick('current'), 0.75),
          requests: quantile(pick('requests'), 0.5),
          preflights: quantile(pick('preflights'), 0.5),
        });
        if (values.requests && profileName === values.profile[0]) {
          console.log(`\n${entry} · ${name}`);
          for (const row of rows[0].log)
            console.log(`${String(row.at).padStart(6)} ms ${row.method.padEnd(7)} ${row.path}`);
        }
      }
    }
  console.table(results);
  if (values.json) await writeFile(values.json, `${JSON.stringify({ runs, results }, null, 2)}\n`);
} finally {
  await browser.close();
  for (const server of servers) {
    server.close();
  }
  await rm(workspaceFolder, { recursive: true, force: true });
}
// Offene HTTP/2-Verbindungen halten den Prozess sonst bis zu ihrem Zeitlimit offen.
process.exit();
