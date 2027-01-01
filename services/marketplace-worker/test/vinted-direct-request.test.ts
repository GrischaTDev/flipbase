import { IsolatedChromiumBrowser } from '../src/isolated-chromium-browser.ts';
import { buyerPreviewSession } from '../src/marketplace-browser-buyer.ts';
import { parseVintedDirectResponse } from '../src/vinted-direct-allowed-addresses.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Impit } from 'impit';
import type { ChromiumContainerLauncher } from '../src/chromium-container-launcher.ts';
import {
  VintedDirectRequests,
  readVintedProfileCookies,
  requestThroughProxy,
  vintedAccessExpiresAt,
} from '../src/vinted-direct-request.ts';
import {
  chromiumHostOperations,
  dispatchChromiumHostCommand,
} from '../src/chromium-host-broker.ts';
import { isVintedDirectReadPath } from '../src/vinted-direct-allowed-addresses.ts';

const profileId = 'chromium_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const proxy = { server: 'http://proxy.example:8080' };
const answer = {
  status: 200,
  isJson: true,
  isChallenge: false,
  retryAfter: null,
  failure: null,
  body: '{}',
};

async function profileRoot(expiresAt: number): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-direct-'));
  const directory = join(root, profileId, 'camoucat');
  await mkdir(directory, { recursive: true });
  const database = new DatabaseSync(join(directory, 'cookies.sqlite'));
  try {
    database.exec('create table moz_cookies (host text, name text, value text)');
    const insert = database.prepare('insert into moz_cookies values (?, ?, ?)');
    const token = `h.${Buffer.from(JSON.stringify({ exp: expiresAt / 1000, scope: 'user' })).toString('base64url')}.s`;
    for (const [host, name, value] of [
      ['.vinted.de', 'access_token_web', token],
      ['.vinted.de', 'refresh_token_web', 'refresh-secret'],
      ['.vinted.de', 'cf_clearance', 'clearance-secret'],
      ['.vinted.de', 'datadome', 'datadome-secret'],
      ['.www.vinted.de', '__cf_bm', 'bm-secret'],
      ['www.vinted.de', 'anon_id', 'abc'],
      ['.example.com', 'foreign', 'foreign-secret'],
      ['.vinted.de', 'invalid', 'broken\nvalue'],
    ] as const)
      insert.run(host, name, value);
  } finally {
    database.close();
  }
  return root;
}

test('ohne Camoucat-Anmeldung bleibt der Direktzugriff gesperrt und das Profil unverändert', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'flipbase-direct-missing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, profileId);
  const direct = new VintedDirectRequests(async () => assert.fail('Kein Abruf ohne Anmeldung'));
  for (const path of [directory, join(directory, 'camoucat')]) {
    await mkdir(path, { recursive: true });
    const { session, accessExpiresAt } = direct.open(profileId, directory, proxy);
    assert.equal(accessExpiresAt, null);
    await assert.rejects(direct.read(profileId, session, '/api/v2/users/current'), /anmelden/);
    assert.deepEqual(await readdir(path), []);
  }
});

test('eine beschädigte Camoucat-Datenbank ist ein Lesefehler und sperrt frühere Direktzugriffe', async (t) => {
  const root = await profileRoot(Date.now() + 3_600_000);
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, profileId);
  const direct = new VintedDirectRequests(async () =>
    assert.fail('Kein Abruf mit alter Anmeldung'),
  );
  const { session } = direct.open(profileId, directory, proxy);
  await writeFile(join(directory, 'camoucat', 'cookies.sqlite'), 'keine Datenbank');
  assert.throws(() => direct.open(profileId, directory, proxy), { code: 'ERR_SQLITE_ERROR' });
  await assert.rejects(direct.read(profileId, session, '/api/v2/users/current'), /abgelaufen/);
});

test('Camoucat-Direktzugriffe verwenden Firefox und ignorieren Browsernachweise und fremde Cookies', async () => {
  const expiresAt = Date.now() + 3_600_000;
  const root = await profileRoot(expiresAt);
  const profileDir = join(root, profileId);
  try {
    const cookies = readVintedProfileCookies(profileDir);
    assert.deepEqual(cookies.map((cookie) => cookie.name).sort(), ['access_token_web', 'anon_id']);
    const browsers: (string | undefined)[] = [];
    const direct = new VintedDirectRequests(async (_url, _headers, _proxy, browser) => {
      browsers.push(browser);
      return answer;
    });
    const opened = direct.open(profileId, profileDir, proxy);
    assert.equal(opened.accessExpiresAt, expiresAt);
    await direct.read(profileId, opened.session, '/api/v2/users/current');
    assert.deepEqual(browsers, ['firefox']);
    assert.deepEqual(await readdir(join(profileDir, 'camoucat')), ['cookies.sqlite']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the browser service reads directly without starting a container or returning credentials', async () => {
  const expiresAt = Date.now() + 3_600_000;
  const root = await profileRoot(expiresAt);
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const launcher = {
    inspectProfileProcesses: async () => [],
    launch: async () => undefined,
    recover: async () => undefined,
  } as unknown as ChromiumContainerLauncher;
  const operations = chromiumHostOperations(
    launcher,
    root,
    1,
    new VintedDirectRequests(async (url, headers) => {
      requests.push({ url, headers });
      return answer;
    }),
  );
  const command = (parameters: Record<string, unknown>) =>
    dispatchChromiumHostCommand({ profileId, ...parameters }, operations) as Promise<
      Record<string, unknown>
    >;
  try {
    const opened = await command({ action: 'openDirectRead', proxy });
    assert.equal(opened['accessExpiresAt'], expiresAt);
    assert.deepEqual(Object.keys(opened).sort(), ['accessExpiresAt', 'session']);
    const session = opened['session'];
    await command({ action: 'directRead', session, path: '/api/v2/users/current' });
    await command({
      action: 'directRead',
      session,
      path: 'https://api.vinted.de/messaging/main/inbox?page=1&per_page=20',
    });
    await command({ action: 'directRead', session, path: '/items/41-jacke' });
    assert.equal(requests[0]?.url, 'https://www.vinted.de/api/v2/users/current');
    assert.equal(requests[0]?.headers['User-Agent'], undefined);
    assert.equal(requests[0]?.headers['Referer'], 'https://www.vinted.de/');
    assert.equal(requests[0]?.headers['Sec-Fetch-Site'], 'same-origin');
    assert.equal(requests[1]?.headers['Sec-Fetch-Site'], 'same-site');
    assert.equal(requests[2]?.url, 'https://www.vinted.de/items/41-jacke');
    assert.match(requests[2]?.headers['Accept'] ?? '', /text\/html/);
    assert.equal(requests[2]?.headers['Sec-Fetch-Dest'], 'document');
    assert.equal(requests[2]?.headers['Sec-Fetch-Mode'], 'navigate');
    assert.match(requests[0]?.headers['Cookie'] ?? '', /anon_id=abc/);
    assert.doesNotMatch(requests[1]?.headers['Cookie'] ?? '', /anon_id/);
    assert.doesNotMatch(JSON.stringify(requests), /-secret/);
    for (const path of ['/api/v2/items', 'https://example.com/', '/api/v2/users/current/../x'])
      await assert.rejects(command({ action: 'directRead', session, path }), /Leseadresse/);
    // Sobald Camoucat dieses Profil öffnet, endet die Lesesitzung.
    await command({ action: 'launch', settings: {} });
    await assert.rejects(
      command({ action: 'directRead', session, path: '/api/v2/users/current' }),
      /noch geöffnet/,
    );
    await assert.rejects(command({ action: 'openDirectRead', proxy }), /noch geöffnet/);
    await command({ action: 'recover' });
    await assert.rejects(
      command({ action: 'directRead', session, path: '/api/v2/users/current' }),
      /abgelaufen/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('only the known reading addresses are allowed', () => {
  for (const path of [
    '/api/v2/users/456',
    '/api/v2/wardrobe/123/items?page=1&per_page=96',
    '/items/41-jacke-schwarz',
    '/items/41',
    '/web/api/notifications/notifications?page=1&per_page=100&mark_as_read=false',
    'https://api.vinted.de/messaging/main/conversations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  ])
    assert.equal(isVintedDirectReadPath(path), true, path);
  for (const path of [
    '/items/41/edit',
    '/items/41-jacke?redirect=/login',
    '/items/0-jacke',
    'https://api.vinted.de.example.com/messaging/main/inbox',
    '/api/v2/users/current\n',
    'https://api.vinted.de/messaging/main/inquiries',
    undefined,
  ])
    assert.equal(isVintedDirectReadPath(path), false, String(path));
});

// Sowohl das Ziel als auch der Testproxy sind derselbe lokale HTTP-Server.
async function localResponse(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await requestThroughProxy(url + '/read', {}, { server: url });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

const failedRead = {
  status: 0,
  isJson: false,
  isChallenge: false,
  retryAfter: null,
  failure: 'network',
  body: '',
};

test('invalid proxy setup returns a sanitized error before issuing a request', async () => {
  assert.deepEqual(
    await requestThroughProxy(
      'http://127.0.0.1/',
      {},
      {
        server: 'invalid secret address',
        password: 'private',
      },
    ),
    failedRead,
  );
});

for (const name of ['TimeoutError', 'ReadTimeout']) {
  test(name + ' discloses no exception details', async (t) => {
    t.mock.method(Impit.prototype, 'fetch', async () => {
      throw Object.assign(new Error('private'), { name });
    });
    const url = 'http://127.0.0.1:8080';
    assert.deepEqual(await requestThroughProxy(url, {}, { server: url }), {
      ...failedRead,
      failure: 'timeout',
    });
  });
}

test('discards partial data after a broken transfer', async () => {
  const response = await localResponse((_, res) => {
    res.writeHead(200, { 'content-length': '100', connection: 'close' });
    res.end('partial response');
  });
  assert.deepEqual(response, failedRead);
});

test('invalid UTF-8 is rejected without returning a partial message', async () => {
  const response = await localResponse((_, res) => res.end(Buffer.from([65, 0xc3])));
  assert.deepEqual(response, failedRead);
});

test('reads exactly 3 MiB of UTF-8 through the real client', async () => {
  const body = JSON.stringify('ä'.repeat((3 * 1024 * 1024 - 2) / 2));
  const response = await localResponse((_, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(body);
  });
  assert.equal(response.failure, null);
  assert.equal(response.status, 200);
  assert.equal(response.isJson, true);
  assert.ok(response.body === body);
});

test(
  'rejects a chunked body one byte over the limit before the server ends it',
  { timeout: 5000 },
  async () => {
    const response = await localResponse((_, res) => {
      res.write(Buffer.alloc(3 * 1024 * 1024, 65));
      res.write('!');
    });
    assert.deepEqual(response, failedRead);
  },
);

test('returns a redirect without requesting its destination', async () => {
  let requests = 0;
  const response = await localResponse((_, res) => {
    requests++;
    res.writeHead(302, { Location: '/other' });
    res.end();
  });
  assert.equal(requests, 1);
  assert.equal(response.status, 302);
  assert.equal(response.body, '');
});

test('liest eine gebundene Artikelvorschau samt Preisvorschlägen über den Host ohne Browserstart', async (t) => {
  const root = await profileRoot(Date.now() + 3600000);
  t.after(() => rm(root, { recursive: true, force: true }));
  const operations = chromiumHostOperations(
    { inspectProfileProcesses: async () => [] } as unknown as ChromiumContainerLauncher,
    root,
    1,
  );
  const command = (action: string, data: Record<string, unknown> = {}) =>
    dispatchChromiumHostCommand({ action, profileId, ...data }, operations);
  const calls: string[] = [];
  const eur = (amount: string) => ({ amount, currency_code: 'EUR' });
  const listing = {
    id: '41',
    catalog_id: '13',
    seller_id: '9',
    title: 'Jacke',
    price: eur('12.10'),
    can_buy: true,
    photos: [
      { url: 'https://images1.vinted.net/1.jpeg' },
      { url: 'https://images1.vinted.net/2.jpeg' },
    ],
    plugins: [
      { type: 'make_offer', data: { item_id: 41 } },
      {
        type: 'user_info_header',
        data: {
          item_id: 41,
          seller_id: 9,
          name: 'test',
          feedback_count: 5,
          feedback_reputation: 1,
        },
      },
    ],
  };
  const html =
    '<meta name="csrf-token" content="fixture"><script>self.__next_f.push(' +
    JSON.stringify([1, '0:' + JSON.stringify(listing) + '\n']) +
    ')</script><span data-testid="item-shipping-banner-price">ab 5,45 €</span>';
  const optionsUrl = 'https://core.vinted.de/api/v2/offers/request_options';
  const pricingUrl = 'https://api.edge.vinted.de/pricing/public/api/v1/order/services';
  const accountUrl = 'https://www.vinted.de/api/v2/users/current';
  const itemUrl = 'https://www.vinted.de/items/41';
  t.mock.method(Impit.prototype, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(init.method + ' ' + url);
    assert.equal(init.redirect, 'manual');
    if (url === accountUrl) return Response.json({ user: { id: 123, login: 'testkonto' } });
    if (url === itemUrl) return Response.redirect(itemUrl + '-jacke', 307);
    if (url === itemUrl + '-jacke')
      return new Response(html, { headers: { 'content-type': 'text/html' } });
    const headers = new Headers(init.headers);
    assert.equal(headers.get('X-CSRF-Token'), 'fixture');
    assert.doesNotMatch(headers.get('Cookie') ?? '', /anon_id|-secret/);
    if (url === pricingUrl) {
      assert.deepEqual(JSON.parse(String(init.body)), {
        services: ['buyer_protection'],
        item_ids: [41],
        order_value: eur('12.10'),
        offer_value: eur('10.80'),
      });
      return Response.json({ total_price: eur('12.03') });
    }
    assert.equal(url, optionsUrl);
    assert.deepEqual(JSON.parse(String(init.body)), {
      item_ids: [41],
      seller_id: 9,
      price: eur('12.10'),
    });
    return Response.json({
      request_options: {
        min_price: eur('7.26'),
        max_price: eur('50'),
        max_offer_count: 25,
        remaining_offer_count: 19,
      },
    });
  });
  const browser = new IsolatedChromiumBrowser({
    profiles: {
      acquire: async () => ({
        directory: join(root, profileId),
        confirmStopped: async () => undefined,
      }),
      prepareStopped: async () => join(root, profileId),
      recoverStopped: async () => undefined,
    },
    network: { resolve: async () => ({ kind: 'proxy', ...proxy }) },
    launcher: {
      launch: async () => assert.fail('Kein Browserstart'),
      recover: async () => undefined,
      openDirectRead: async () => {
        const { session, accessExpiresAt } = (await command('openDirectRead', { proxy })) as {
          session: string;
          accessExpiresAt: number;
        };
        const read = async (path: string, offer?: unknown) =>
          parseVintedDirectResponse(await command('directRead', { session, path, offer }));
        return {
          accessExpiresAt,
          read,
          close: async () => {
            await command('closeDirectRead');
          },
        };
      },
    },
  });
  const openPreview = async () =>
    buyerPreviewSession(
      await browser.openDirectFirst(profileId, 'connection', 'listing', async () =>
        assert.fail('kein Browserplatz'),
      ),
      'vinted_preview:123:41',
    );
  const session = await openPreview();
  await session.run(async (source) => {
    assert.equal(source.sendBuyer, undefined);
    assert.equal(source.capture, undefined);
    await assert.rejects(source.readBuyer!('456', { kind: 'item', itemId: '41' }));
    await assert.rejects(source.readBuyer!('123', { kind: 'item', itemId: '40' }));
    await assert.rejects(source.readBuyer!('123', { kind: 'orders', page: 1 }));
    const read = () => source.readBuyer!('123', { kind: 'item', itemId: '41' });
    const result = await read();
    assert.ok(result.kind === 'item');
    assert.equal(result.item.sellerName, 'test');
    assert.equal(result.item.sellerRating, 5);
    assert.equal(result.item.available, true);
    assert.equal(result.item.images.length, 2);
    assert.equal(result.item.shippingLabel, 'ab 5,45 €');
    assert.equal(result.item.options?.remaining, 19);
    await assert.rejects(read());
  });
  await session.close();
  assert.deepEqual(calls, [
    'GET ' + accountUrl,
    'GET ' + itemUrl,
    'GET ' + itemUrl + '-jacke',
    'POST ' + optionsUrl,
    'GET ' + accountUrl,
  ]);
  calls.length = 0;
  const pricing = await openPreview();
  await pricing.run(async (source) => {
    const query = { kind: 'pricing', itemId: '41', offerCents: 1080 } as const;
    await assert.rejects(source.readBuyer!('456', query));
    await assert.rejects(source.readBuyer!('123', { ...query, itemId: '42' }));
    assert.deepEqual(await source.readBuyer!('123', query), {
      ...query,
      originalPriceCents: 1210,
      totalCents: 1203,
      currency: 'EUR',
    });
    await assert.rejects(source.readBuyer!('123', query));
  });
  await pricing.close();
  assert.deepEqual(calls, [
    'GET ' + accountUrl,
    'GET ' + itemUrl,
    'GET ' + itemUrl + '-jacke',
    'POST ' + pricingUrl,
    'GET ' + accountUrl,
  ]);
});

test('folgt weder anderen Artikeln noch anderen Ursprüngen oder freien Weiterleitungen', async (t) => {
  const url = 'https://www.vinted.de/items/41';
  for (const location of [
    '/items/42-jacke',
    'https://example.com/items/41-jacke',
    '/items/41-jacke?ziel=2',
    '/items/41-jacke/../login',
    '//example.org/items/41-jacke',
  ]) {
    let calls = 0;
    const mock = t.mock.method(Impit.prototype, 'fetch', async () => {
      calls++;
      return new Response('', { status: 307, headers: { location } });
    });
    assert.equal((await requestThroughProxy(url, {}, proxy)).status, 307);
    assert.equal(calls, 1);
    mock.mock.restore();
  }
});

test('Preisoptionen dürfen nur einmal für den gerade geladenen Artikel abgerufen werden', async (t) => {
  const root = await profileRoot(Date.now() + 3600000);
  t.after(() => rm(root, { recursive: true, force: true }));
  const direct = new VintedDirectRequests(async () => ({
    ...answer,
    isHtml: true,
    body: '<meta name="csrf-token" content="fixture">',
  }));
  const { session } = direct.open(profileId, join(root, profileId), proxy);
  const offer = { itemId: '41', sellerId: '12', currency: 'EUR', priceCents: 1234 };
  const url = 'https://core.vinted.de/api/v2/offers/request_options';
  const fetchOptions = (extra = {}, path = url) =>
    direct.read(profileId, session, path, { ...offer, ...extra });
  await assert.rejects(fetchOptions());
  await direct.read(profileId, session, '/items/41');
  await assert.rejects(fetchOptions({}, '/api/v2/users/current'));
  for (const field of [
    { itemId: '8' },
    { sellerId: '17.5' },
    { currency: 'abc' },
    { priceCents: 4.5 },
    { extra: 1 },
  ]) {
    await assert.rejects(fetchOptions(field));
  }
  const pricingUrl = 'https://api.edge.vinted.de/pricing/public/api/v1/order/services';
  const quote = (offerCents: unknown) => fetchOptions({ offerCents }, pricingUrl);
  for (const invalid of [-1, 0, '500', 10.1, 1_000_000_000]) await assert.rejects(quote(invalid));
  await assert.rejects(fetchOptions({ offerCents: 850, itemId: '42' }, pricingUrl));
  await assert.rejects(fetchOptions({ offerCents: 850 }, pricingUrl + '/extra'));
  await fetchOptions();
  await assert.rejects(fetchOptions());
  await assert.rejects(quote(850));
  await direct.read(profileId, session, '/items/41');
  await quote(850);
  await assert.rejects(quote(850));
});

test('direct requests leave only through the account proxy', async () => {
  let connect: { target?: string; authorization?: string } = {};
  const server = createServer();
  server.on('connect', (request, socket) => {
    connect = { target: request.url, authorization: request.headers['proxy-authorization'] };
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await requestThroughProxy(
      'https://unreachable.invalid/api',
      {},
      {
        server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        username: 'user',
        password: 'p@ss:word',
      },
    );
    assert.equal(response.failure, 'network');
    assert.equal(connect.target, 'unreachable.invalid:443');
    assert.equal(
      connect.authorization,
      `Basic ${Buffer.from('user:p@ss:word').toString('base64')}`,
    );
  } finally {
    server.close();
  }
});

test('Versandscheine nutzen die Kontoverbindung ohne Browser, auch bei Ablehnung und abgelaufener Anmeldung', async (t) => {
  const root = await profileRoot(Date.now() + 3600000);
  t.after(() => rm(root, { recursive: true, force: true }));
  let launches = 0,
    stops = 0,
    writes = 0,
    grants = 0;
  let scenario = 'fetch';
  const actions: string[] = [];
  const direct = new VintedDirectRequests(async (url, _headers, _proxy, _browser, order) => {
    const path = new URL(url).pathname;
    actions.push(path);
    const json = (value: unknown) => ({ ...answer, body: JSON.stringify(value) });
    if (path === '/api/v2/users/current') {
      if (scenario === 'challenge') return { ...answer, status: 403, isChallenge: true };
      if (scenario === 'expired') return { ...answer, status: 401 };
      return json({ user: { id: scenario === 'foreign' ? 2 : 1, login: 'konto' } });
    }
    if (path === '/api/v2/transactions/12')
      return json({
        transaction: {
          id: 12,
          user_side: 'seller',
          seller_id: 1,
          order: { transaction_id: 12, user_msg_thread_id: 34 },
          shipment: { id: 56 },
          available_actions: [
            scenario === 'fetch' ? 'send_shipping_label' : 'order_shipping_label',
          ],
        },
      });
    if (path === '/api/v2/shipments/56/label_options')
      return json({
        label_options: { drop_offs: [{ options: [{ label_types: ['printable'] }] }] },
      });
    if (path === '/api/v2/user_addresses')
      return json({ user_addresses: [{ id: 78, entry_type: 2 }] });
    if (path === '/')
      return {
        ...answer,
        isJson: false,
        body: scenario === 'missing' ? '' : '<meta name="csrf-token" content="test-only">',
      };
    if (path === '/api/v2/transactions/12/shipment/order') {
      writes++;
      assert.equal(grants, writes);
      assert.deepEqual(order, {
        token: 'test-only',
        body: { seller_address_id: 78, drop_off_type: null, label_type: 'printable' },
      });
      return answer;
    }
    if (path === '/api/v2/shipments/56/label_url')
      return json({
        label_url: 'https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/test.pdf',
      });
    throw new Error('Unerwartete Anfrage');
  });
  const ops = chromiumHostOperations(
    { inspectProfileProcesses: async () => [] } as unknown as ChromiumContainerLauncher,
    root,
    1,
    direct,
  );
  const command = (action: string, data: Record<string, unknown>) =>
    dispatchChromiumHostCommand({ action, profileId, ...data }, ops);
  const records: string[] = [];
  const provider = new IsolatedChromiumBrowser({
    onReadAttempts: (id, attempts, purpose) => {
      records.push(JSON.stringify({ id, attempts, purpose }));
    },
    profiles: {
      acquire: async () => ({
        directory: join(root, profileId),
        confirmStopped: async () => {
          stops++;
        },
      }),
      prepareStopped: async () => join(root, profileId),
      recoverStopped: async () => undefined,
    },
    network: {
      resolve: async () =>
        scenario === 'unavailable' ? { kind: 'direct' } : { kind: 'proxy', ...proxy },
    },
    launcher: {
      launch: async () => {
        launches++;
        throw new Error('Unerwarteter Start');
      },
      recover: async () => undefined,
      openDirectRead: async (_directory, route, shipping) => {
        const { session, accessExpiresAt } = (await command('openDirectRead', {
          proxy: route,
          shipping,
        })) as { session: string; accessExpiresAt: number };
        return {
          accessExpiresAt,
          read: async (path) =>
            parseVintedDirectResponse(await command('directRead', { session, path })),
          orderShippingLabel: async (order) =>
            parseVintedDirectResponse(await command('orderShippingLabel', { session, order })),
          close: async () => {
            await command('closeDirectRead', {});
          },
        };
      },
    },
  });
  const run = async (name: string, mode: 'read' | 'print') => {
    scenario = name;
    actions.length = 0;
    const lease = await provider.openShipping(profileId, 'account');
    const guard = Object.assign(async () => undefined, {
      beforeWrite: async () => {
        if (scenario === 'revoked') throw new Error('Widerrufen');
        grants++;
      },
    });
    try {
      return await lease.run((client) =>
        client.requestShippingLabel!('1', '34', '12', guard, { mode, shipmentId: '56' }),
      );
    } finally {
      await lease.close();
    }
  };
  assert.equal((await run('fetch', 'read')).outcome, 'ready');
  assert.match(records[0]!, /Versandschein abrufen/);
  assert.match(records[0]!, /"method":"direct"/);
  assert.match(records[0]!, /"purpose":"shipping"/);
  assert.doesNotMatch(records[0]!, /https:|api\/|test-only/);
  assert.ok(!actions.includes('/api/v2/user_addresses') && !actions.includes('/'));
  assert.equal((await run('pending', 'read')).outcome, 'pending');
  assert.equal((await run('challenge', 'read')).errorCode, 'challenge_required');
  assert.equal((await run('expired', 'read')).errorCode, 'login_required');
  assert.equal((await run('foreign', 'print')).errorCode, 'not_seller');
  assert.equal((await run('unavailable', 'read')).errorCode, 'provider_unavailable');
  assert.equal((await run('revoked', 'print')).outcome, 'failed');
  assert.equal((await run('missing', 'print')).outcome, 'failed');
  assert.equal(writes, 0);
  const result = await run('order', 'print');
  assert.equal(result.outcome, 'ready');
  assert.equal(result.requested, true);
  assert.deepEqual(
    { launches, stops, grants, writes },
    { launches: 0, stops: 9, grants: 1, writes: 1 },
  );
});

test('Der Host bindet die einmalige Bestellung an die freigegebene Transaktion und die gewählte Absenderadresse', async (t) => {
  const root = await profileRoot(Date.now() + 3600000);
  t.after(() => rm(root, { recursive: true, force: true }));
  let orders = 0;
  const direct = new VintedDirectRequests(async (url, _headers, _proxy, _browser, order) => {
    if (order) {
      orders++;
      assert.equal(order.token, 'frame-test');
      assert.equal(new URL(url).pathname, '/api/v2/transactions/12/shipment/order');
      return answer;
    }
    if (url.endsWith('/12'))
      return {
        ...answer,
        body: JSON.stringify({
          transaction: {
            id: 12,
            shipment: { id: 56 },
            available_actions: ['order_shipping_label'],
          },
        }),
      };
    if (url.endsWith('/user_addresses'))
      return {
        ...answer,
        body: JSON.stringify({ user_addresses: [{ id: 78, entry_type: 2, street: 'privat' }] }),
      };
    if (url.endsWith('/'))
      return {
        ...answer,
        isJson: false,
        body:
          '<script>self.__next_f.push(' +
          JSON.stringify([1, '{"CSRF_TOKEN":"frame-test"}']) +
          ')</script>',
      };
    throw new Error('Andere Adresse');
  });
  const order = { seller_address_id: 78, label_type: 'digital', drop_off_type: null };
  for (const scope of [
    undefined,
    { transactionId: '12', readOnly: true },
    { transactionId: '12', readOnly: false },
  ]) {
    const { session } = direct.open(profileId, join(root, profileId), proxy, scope);
    const read = (path: string) => direct.read(profileId, session, '/api/v2/' + path);
    const issue = (input: unknown) => direct.orderShippingLabel(profileId, session, input);
    await assert.rejects(issue(order));
    if (scope) {
      await assert.rejects(read('transactions/123'));
      await read('transactions/12');
      await assert.rejects(read('shipments/57/label_url'));
    }
    if (!scope || scope.readOnly) {
      await assert.rejects(read('user_addresses'));
      await assert.rejects(issue(order));
    } else {
      const data = await read('user_addresses');
      assert.deepEqual(JSON.parse(data.body), { user_addresses: [{ id: 78, entry_type: 2 }] });
      await assert.rejects(issue({ ...order, seller_address_id: 1 }));
      await assert.rejects(issue({ ...order, label_type: 'other' }));
      await assert.rejects(issue({ ...order, extra: true }));
      await issue(order);
      await assert.rejects(issue(order));
    }
    direct.close(profileId);
  }
  assert.equal(orders, 1);
});

test('vintedAccessExpiresAt lehnt Gast-Tokens mit scope public ab und akzeptiert user-Tokens', () => {
  const jwt = (payload: Record<string, unknown>) =>
    `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
  const expSec = 1_900_000_000;
  assert.equal(
    vintedAccessExpiresAt([
      {
        host: '.vinted.de',
        name: 'access_token_web',
        value: jwt({ scope: 'public', exp: expSec }),
      },
    ]),
    null,
  );
  assert.equal(
    vintedAccessExpiresAt([
      { host: '.vinted.de', name: 'access_token_web', value: jwt({ scope: 'user', exp: expSec }) },
    ]),
    expSec * 1000,
  );
});
