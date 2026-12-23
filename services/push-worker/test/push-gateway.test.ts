import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import test from 'node:test';
import { createPushGateway } from '../src/push-gateway.ts';

test('MCP discovery and native token forms use the isolated runtime with authentication headers', async () => {
  const shortHosts: (string | string[] | undefined)[] = [];
  const observed: {
    path: string;
    contentType: string | undefined;
    authorization: string | undefined;
    body: string;
  }[] = [];
  const backend = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    shortHosts.push(request.headers['x-flipbase-mcp']);
    observed.push({
      path: request.url ?? '',
      contentType: request.headers['content-type'],
      authorization: request.headers.authorization,
      body,
    });
    response
      .writeHead(request.url?.endsWith('/oauth/token') ? 400 : 401, {
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer resource_metadata="https://api.test/metadata"',
      })
      .end('{"error":"invalid_grant"}');
  });
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const backendAddress = backend.address();
  assert.ok(backendAddress && typeof backendAddress !== 'string');
  const gateway = createPushGateway({
    commit: 'a'.repeat(40),
    upstream: `http://127.0.0.1:${backendAddress.port}`,
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const address = gateway.address();
  assert.ok(address && typeof address !== 'string');
  const root = `http://127.0.0.1:${address.port}/functions/v1/ai-connection`;
  try {
    const discovery = await fetch(root + '/.well-known/oauth-protected-resource', {
      headers: { 'x-flipbase-mcp': '1' },
    });
    assert.equal(discovery.status, 401);
    assert.match(discovery.headers.get('www-authenticate') ?? '', /resource_metadata=/);
    const token = await fetch(root + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic test' },
      body: 'grant_type=authorization_code&code=test',
    });
    assert.equal(token.status, 400);
    assert.deepEqual(observed[1], {
      path: '/ai-connection/oauth/token',
      contentType: 'application/x-www-form-urlencoded',
      authorization: 'Basic test',
      body: 'grant_type=authorization_code&code=test',
    });
    await new Promise<void>((resolve, reject) => {
      httpRequest(root, { headers: { Host: 'mcp.flipbase.de' } }, (res) => {
        res.resume();
        res.on('end', resolve);
      })
        .on('error', reject)
        .end();
    });
    assert.deepEqual(shortHosts, [undefined, undefined, '1']);
    assert.equal((await fetch(root + '/unrestricted')).status, 404);
  } finally {
    gateway.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
  }
});

test('Kunden- und Partnerverwaltung erreicht nur den vorgesehenen Pfad mit Anmeldung und Browserfreigabe', async () => {
  const customers = Array.from({ length: 400 }, (_, id) => ({
    id,
    plan: 'standard',
    status: 'active',
  }));
  const backend = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    response
      .writeHead(request.method === 'OPTIONS' ? 204 : request.headers.authorization ? 200 : 401, {
        'Access-Control-Allow-Origin': request.headers.origin ?? '',
        'Content-Type': 'application/json',
      })
      .end(
        JSON.stringify({
          path: request.url,
          authorization: request.headers.authorization,
          signature: request.headers['stripe-signature'],
          customers: request.headers.authorization ? customers : undefined,
          body,
        }),
      );
  });
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const upstream = backend.address();
  assert.ok(upstream && typeof upstream !== 'string');
  const gateway = createPushGateway({
    commit: 'a'.repeat(40),
    upstream: `http://127.0.0.1:${upstream.port}`,
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const address = gateway.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/functions/v1/cloud-billing/partners`;
  const origin = 'https://app.flipbase.de';
  try {
    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: { origin, 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal((await fetch(url)).status, 405);
    assert.equal((await fetch(url + '/other', { method: 'POST' })).status, 404);
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    const body = JSON.stringify({ operation: 'report' });
    const response = await fetch(url, {
      method: 'POST',
      headers: { origin, Authorization: 'Bearer session', 'Stripe-Signature': 'ignored' },
      body,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      path: '/cloud-billing/partners',
      authorization: 'Bearer session',
      customers,
      body,
    });
    const post = (body: string) =>
      fetch(url, { method: 'POST', headers: { Authorization: 'Bearer session' }, body });
    // Der Testserver liefert auch für Schreibanfragen einen übergroßen Bericht.
    // Nur der Bericht selbst darf die normale Antwortgrenze überschreiten.
    assert.equal(
      (await post(JSON.stringify({ operation: 'grant', action: 'status' }))).status,
      503,
    );
    assert.equal((await post('x'.repeat(65537))).status, 413);
  } finally {
    gateway.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
  }
});

test('Öffentlicher Vertragswiderruf wird begrenzt und ohne Stripe-Signatur weitergeleitet', async () => {
  const backend = createServer((request, response) => {
    response
      .writeHead(202, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ path: request.url, signature: request.headers['stripe-signature'] }));
  });
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const backendAddress = backend.address();
  assert.ok(backendAddress && typeof backendAddress !== 'string');
  const gateway = createPushGateway({
    commit: 'a'.repeat(40),
    upstream: `http://127.0.0.1:${backendAddress.port}`,
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const address = gateway.address();
  assert.ok(address && typeof address !== 'string');
  const root = `http://127.0.0.1:${address.port}/functions/v1/cloud-billing/withdraw`;
  const submit = (body: string) =>
    fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 'ignored' },
      body,
    });
  try {
    assert.equal((await fetch(root)).status, 405);
    assert.equal((await submit('x'.repeat(4097))).status, 413);
    for (let count = 0; count < 5; count++) {
      const response = await submit('{}');
      assert.equal(response.status, 202);
      assert.deepEqual(await response.json(), { path: '/cloud-billing/withdraw' });
    }
    assert.equal((await submit('{}')).status, 429);
  } finally {
    gateway.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
  }
});

test('Gateway begrenzt unbekannte Widerrufe pro IP und global; nur feste Routen', async () => {
  let forwarded = 0;
  const backend = createServer((_request, response) => {
    forwarded++;
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"revoked":true}');
  });
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const address = backend.address();
  assert.ok(address && typeof address !== 'string');
  const server = createPushGateway({
    commit: 'a'.repeat(40),
    upstream: `http://127.0.0.1:${address.port}`,
    perIp: 2,
    global: 3,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const gateway = server.address();
  assert.ok(gateway && typeof gateway !== 'string');
  const url = `http://127.0.0.1:${gateway.port}`;
  try {
    const send = (ip: string, body = '{}', path = 'push-revoke') =>
      fetch(`${url}/functions/v1/${path}`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': ip, 'Content-Type': 'application/json' },
        body,
      });
    assert.equal((await send('a', 'x'.repeat(513))).status, 413);
    assert.equal((await send('a', '{}', 'evil')).status, 404);
    assert.equal((await send('a')).status, 200);
    assert.equal((await send('a')).status, 200);
    assert.equal((await send('a')).status, 429);
    assert.equal((await send('b')).status, 200);
    assert.equal((await send('c')).status, 429);
    assert.equal(forwarded, 3);
    const health = await (await fetch(`${url}/healthz`)).json();
    assert.equal(health.commit, 'a'.repeat(40));
  } finally {
    await Promise.all([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
  }
});

test('Statusabfragen im Abo-Bereich lassen zwei aufeinanderfolgende Checkouts zu', async () => {
  const backend = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
  });
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const address = backend.address();
  assert.ok(address && typeof address !== 'string');
  const gateway = createPushGateway({
    commit: 'a'.repeat(40),
    upstream: `http://127.0.0.1:${address.port}`,
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const gatewayAddress = gateway.address();
  assert.ok(gatewayAddress && typeof gatewayAddress !== 'string');
  const url = `http://127.0.0.1:${gatewayAddress.port}/functions/v1/cloud-billing`;
  const send = (action: string, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ action }),
    });

  try {
    for (let visit = 0; visit < 3; visit++) {
      for (const action of ['account_status', 'credit_status', 'status']) {
        assert.equal((await send(action)).status, 200);
      }
      if (visit > 0) assert.equal((await send('credit_checkout')).status, 200);
    }

    for (let checkout = 0; checkout < 8; checkout++) {
      assert.equal((await send('credit_checkout')).status, 200);
    }
    assert.equal((await send('credit_checkout')).status, 429);
    assert.equal((await send('credit_status', { 'Stripe-Signature': 'fixture' })).status, 429);
    assert.equal((await send('credit_status')).status, 200);
    for (let read = 0; read < 20; read++) {
      assert.equal((await send('credit_status')).status, 200);
    }
    assert.equal((await send('credit_status')).status, 429);
  } finally {
    gateway.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
  }
});

test('Schnittstellenprüfung nutzt eigenen Gateway-Pfad, größere Antworten und 30er Rate-Limit', async () => {
  const largePayload = JSON.stringify({
    results: Array.from({ length: 160 }, (_, index) => ({
      id: `endpoint-${index}`,
      note: 'x'.repeat(160),
    })),
  });
  assert.ok(Buffer.byteLength(largePayload) > 16384);
  const backend = createServer((request, response) => {
    if (request.method === 'OPTIONS') {
      response
        .writeHead(204, {
          'Access-Control-Allow-Origin': request.headers.origin ?? '',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        })
        .end();
      return;
    }
    if (!request.headers.authorization) {
      response
        .writeHead(401, {
          'Access-Control-Allow-Origin': request.headers.origin ?? '',
          'Content-Type': 'application/json',
        })
        .end('{"error":"unauthorized"}');
      return;
    }
    response
      .writeHead(200, {
        'Access-Control-Allow-Origin': request.headers.origin ?? '',
        'Content-Type': 'application/json',
      })
      .end(largePayload);
  });
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const address = backend.address();
  assert.ok(address && typeof address !== 'string');
  const gateway = createPushGateway({
    commit: 'a'.repeat(40),
    upstream: `http://127.0.0.1:${address.port}`,
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const gatewayAddress = gateway.address();
  assert.ok(gatewayAddress && typeof gatewayAddress !== 'string');
  const url = `http://127.0.0.1:${gatewayAddress.port}/functions/v1/provider-interface-probe`;
  const origin = 'https://app.flipbase.de';

  try {
    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: { origin, 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal((await fetch(url)).status, 405);
    assert.equal((await fetch(`${url}/extra`, { method: 'POST' })).status, 404);
    assert.equal(
      (await fetch(url, { method: 'POST', headers: { origin }, body: '{}' })).status,
      401,
    );

    const authorized = await fetch(url, {
      method: 'POST',
      headers: {
        origin,
        Authorization: 'Bearer operator-session',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'probe_all' }),
    });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.headers.get('access-control-allow-origin'), origin);
    assert.equal((await authorized.json()).results.length, 160);

    for (let index = 2; index < 30; index++) {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          origin,
          Authorization: 'Bearer operator-session',
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      assert.equal(response.status, 200, `Request ${index + 1} sollte unter 30/min liegen`);
    }
    assert.equal(
      (
        await fetch(url, {
          method: 'POST',
          headers: {
            origin,
            Authorization: 'Bearer operator-session',
            'Content-Type': 'application/json',
          },
          body: '{}',
        })
      ).status,
      429,
    );
  } finally {
    gateway.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
  }
});
