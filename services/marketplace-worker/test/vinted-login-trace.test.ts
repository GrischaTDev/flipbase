import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { inspectLoginNetwork } from '../src/vinted-login-network.ts';
import { VintedLoginTrace, type LoginTraceEvent } from '../src/vinted-login-trace.ts';
import { validateBrowserResult } from '../src/isolated-browser-actions.ts';

const network = {
  kind: 'proxy' as const,
  server: 'http://192.0.2.1:8080',
  username: 'private',
  password: 'secret',
};
const rows = ['192.0.2.1', '192.0.2.2'].map((ip, i) => ({
  id: i + 1,
  provider: 'iproyal',
  exit_ip_fingerprint: createHash('sha256').update(ip).digest('hex'),
}));

test('IP-Stichprobe unterscheidet den konfigurierten und den beobachteten Ausgang ohne Klartext im Log', async () => {
  for (const [ip, probe, exitIpId] of [
    ['192.0.2.1', 'matched', 1],
    ['192.0.2.2', 'different', 2],
    ['192.0.2.3', 'different', null],
    ['', 'unavailable', null],
  ] as const) {
    let calls = 0;
    const result = await inspectLoginNetwork(network, {
      supabaseUrl: 'https://db.invalid',
      serviceRoleKey: 'service-key',
      probe: async (proxy, timeout, includeAsn) => {
        assert.equal(proxy, network);
        assert.equal(timeout, 5000);
        assert.equal(includeAsn, true);
        if (!ip) throw new Error('secret');
        return { ip, countryCode: 'DE', asn: exitIpId ? 64500 : -1 };
      },
      fetch: async (input, init) => {
        calls++;
        const url = new URL(String(input));
        assert.equal(url.pathname, '/rest/v1/marketplace_cloud_ips');
        assert.equal(init?.redirect, 'error');
        assert.doesNotMatch(url.href, /private|secret|192\.0\.2/);
        const filter = url.searchParams.get('exit_ip_fingerprint')!;
        return Response.json(rows.filter((row) => filter.includes(row.exit_ip_fingerprint)));
      },
    });
    assert.equal(calls, 1);
    assert.deepEqual(result, {
      cloudIpId: 1,
      exitIpId,
      probe,
      proxyProvider: 'iproyal',
      ...(exitIpId ? { exitAsn: 64500 } : {}),
    });
  }
});

test('eine direkte Verbindung löst keine externe IP-Prüfung aus', async () => {
  assert.deepEqual(
    await inspectLoginNetwork(
      { kind: 'direct' },
      {
        supabaseUrl: '',
        serviceRoleKey: '',
        probe: async () => assert.fail(),
        fetch: async () => assert.fail(),
      },
    ),
    { cloudIpId: null, exitIpId: null, probe: 'direct' },
  );
});

test('Diagnose verwirft ungeprüfte Browserdaten und übersteht Ausfälle von Protokoll und Netzwerk', async () => {
  const snapshot = { version: '145.0.1.2', view: 'login' as const, check: 'device_check' as const };
  const failures = { transport: 0, http4xx: 0, http5xx: 0, accountForbidden: false };
  for (const value of [
    { ...snapshot, failures: { ...failures, url: 'secret' } },
    { ...snapshot, failures: { ...failures, transport: -1 } },
    { ...snapshot, failures: { ...failures, http4xx: 1000 } },
    { ...snapshot, failures: { ...failures, http5xx: 'secret' } },
    { ...snapshot, failures: { ...failures, accountForbidden: 'secret' } },
    { ...snapshot, secret: 'password' },
    { ...snapshot, version: 'secret' },
    { ...snapshot, view: 'https://example.com' },
    { ...snapshot, check: 'private' },
  ])
    assert.throws(() => validateBrowserResult('loginObservation', value));
  const events: LoginTraceEvent[] = [];
  let probes = 0;
  const trace = new VintedLoginTrace(
    {
      run: async () => assert.fail(),
      close: async () => undefined,
      loginNetwork: async () => {
        probes++;
        throw new Error('secret');
      },
    },
    'chromium',
    (event) => {
      events.push(event);
      throw new Error('disk');
    },
  );
  const browser = { version: () => 'private', loginObservation: async () => snapshot };
  const attempt = randomUUID();
  await trace.observe(browser, 'precheck', undefined, attempt);
  await trace.observe(browser, 'after_login');
  await trace.observe(
    {
      ...browser,
      loginObservation: async () => {
        throw new Error('private');
      },
    },
    'input',
  );
  await trace.observe(browser, 'identify', 'interaction_required');
  trace.inputDenied();
  trace.close();
  assert.equal(events.at(-1)?.summary?.inputDenied, true);
  assert.equal(events.at(-1)?.summary?.result, 'unconfirmed');
  assert.equal(probes, 1);
  assert.ok(events.every((e) => e.attemptId === attempt));
  assert.equal(events.find((e) => e.phase === 'network')?.network?.probe, 'unavailable');
  assert.equal(events.find((e) => e.phase === 'input')?.mode, 'assisted');
  assert.equal(events.find((e) => e.phase === 'input')?.observation?.check, 'unknown');
  assert.doesNotMatch(JSON.stringify(events), /secret|password|private/);
});

test('Geänderte Fehlerzähler allein erzeugen keine Eingabechronik', async () => {
  const events: LoginTraceEvent[] = [];
  const trace = new VintedLoginTrace(
    { run: async () => assert.fail(), close: async () => undefined },
    'chromium',
    (event) => events.push(event),
  );
  for (const transport of [0, 1, 2]) {
    await trace.observe(
      {
        version: () => 'private',
        loginObservation: async () => ({
          version: null,
          view: 'login',
          check: 'none',
          failures: { transport, http4xx: 0, http5xx: 0, accountForbidden: false },
        }),
      },
      'input',
    );
  }
  trace.close();
  assert.deepEqual(
    events.map((e) => e.phase),
    ['input', 'closed'],
  );
  assert.equal(events[0]?.observation?.failures, undefined);
  assert.equal(events[1]?.summary?.failures?.transport, 2);
  assert.equal(events[1]?.summary?.network, null);
  assert.equal(events[1]?.summary?.environment, null);
});
