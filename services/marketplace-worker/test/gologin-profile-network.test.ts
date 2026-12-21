import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoLoginProfileNetwork } from '../src/gologin-profile-network.ts';
import { GoLoginApiLimitError } from '../src/gologin-api-limit.ts';

test('assigns a German residential proxy from existing traffic without purchasing or rotating', async () => {
  const calls: { path: string; body: unknown }[] = [];
  const network = new GoLoginProfileNetwork('synthetic', async (input, init) => {
    assert.equal(init?.redirect, 'error');
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.endsWith('/traffic'))
      return Response.json({
        residentTrafficData: { trafficUsedBytes: 0, trafficLimitBytes: 500 },
      });
    if (path.endsWith('/mobile-proxy')) return Response.json({});
    return Response.json({
      proxyEnabled: true,
      proxy: { mode: 'geolocation', host: 'synthetic.example', port: 1234 },
    });
  });
  await network.configureNew('profile-a');
  assert.deepEqual(calls[1], {
    path: '/users-proxies/mobile-proxy',
    body: {
      countryCode: 'de',
      isDc: false,
      isMobile: false,
      profileIdToLink: 'profile-a',
    },
  });
  assert.equal(calls.length, 3);
});

test('refuses exhausted traffic before assigning a proxy', async () => {
  let calls = 0;
  const network = new GoLoginProfileNetwork('synthetic', async () => {
    calls++;
    return Response.json({
      residentTrafficData: { trafficUsedBytes: 500, trafficLimitBytes: 500 },
    });
  });
  await assert.rejects(network.configureNew('profile-a'));
  assert.equal(calls, 1);
});

test('recognizes the provider free API limit without exposing its response', async () => {
  const network = new GoLoginProfileNetwork(
    'synthetic',
    async () =>
      new Response('You have reached your free API requests limit. Please subscribe to continue.', {
        status: 403,
      }),
  );
  await assert.rejects(network.configureNew('profile-a'), GoLoginApiLimitError);
});

test('never starts a saved profile without a confirmed proxy and never rotates an existing proxy', async () => {
  for (const mode of ['none', 'geolocation']) {
    const methods: string[] = [];
    const network = new GoLoginProfileNetwork('synthetic', async (_input, init) => {
      methods.push(init?.method ?? 'GET');
      return Response.json({
        proxyEnabled: true,
        proxy: { mode, host: 'synthetic.example', port: 1234 },
      });
    });
    if (mode === 'none') await assert.rejects(network.assertConfigured('profile-a'));
    else await network.assertConfigured('profile-a');
    assert.deepEqual(methods, ['GET']);
  }
});

test('assigns a dedicated custom HTTP proxy via PATCH and confirms it', async () => {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const network = new GoLoginProfileNetwork('synthetic', async (input, init) => {
    assert.equal(init?.redirect, 'error');
    const path = new URL(String(input)).pathname;
    calls.push({
      method: init?.method ?? 'GET',
      path,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (init?.method === 'PATCH' && path === '/browser/profile-custom/proxy')
      return new Response(null, { status: 204 });
    return Response.json({
      proxyEnabled: true,
      proxy: { mode: 'http', host: '203.0.113.10', port: 12321 },
    });
  });
  await network.configureCustomProxy('profile-custom', {
    mode: 'http',
    host: ' 203.0.113.10 ',
    port: 12321,
    username: 'user-a',
    password: 'secret',
  });
  assert.deepEqual(calls[0], {
    method: 'PATCH',
    path: '/browser/profile-custom/proxy',
    body: {
      mode: 'http',
      host: '203.0.113.10',
      port: 12321,
      username: 'user-a',
      password: 'secret',
    },
  });
  assert.equal(calls.length, 2);
});

test('rejects a different proxy endpoint or mode after a successful update', async () => {
  const expected = { mode: 'http', host: 'proxy.example', port: 8080 } as const;
  for (const mismatch of [{ host: 'other.example' }, { port: 8081 }, { mode: 'socks5' }]) {
    const network = new GoLoginProfileNetwork('synthetic', async (_input, init) => {
      if (init?.method === 'PATCH') return new Response(null, { status: 204 });
      return Response.json({ proxyEnabled: true, proxy: { ...expected, ...mismatch } });
    });
    await assert.rejects(network.configureCustomProxy('profile-custom', expected), {
      message: 'GoLogin hat die angeforderte Proxy-Zuordnung nicht bestätigt',
    });
  }
});
