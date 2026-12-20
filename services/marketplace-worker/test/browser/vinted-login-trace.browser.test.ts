import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { BrowserSessionCommands } from '../../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../../src/isolated-browser-actions.ts';
import { MarketplaceBrowserHttpApi } from '../../src/marketplace-browser-http-api.ts';
import { MarketplaceBrowserSessionBroker } from '../../src/marketplace-browser-session-broker.ts';
import { vintedBrowserActions } from '../../src/vinted-browser-actions.ts';
import { observeLoginPage } from '../../src/vinted-login-observation.ts';
import type { LoginTraceEvent } from '../../src/vinted-login-trace.ts';
import type { VintedLoginDiagnosticEvent } from '../../src/vinted-browser-login.ts';

test('Cloud-Eingaben teilen die Gastprüfung nur bis zum nächsten möglichen Kontowechsel', async () => {
  const chrome = await chromium.launch();
  try {
    const context = await chrome.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const origin = 'https://www.vinted.de';
    const login = origin + '/member/login/email';
    let status = 401;
    let checks = 0;
    await context.route('**/*', (route) => {
      if (route.request().url() === origin + '/api/v2/users/current') {
        checks++;
        return route.fulfill({
          status,
          json: status === 200 ? { user: { id: 123, login: 'test' } } : {},
        });
      }
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<input autofocus><button>Anmelden</button>',
      });
    });
    const runtime = new BrowserSessionCommands(vintedBrowserActions(chrome));
    const remote = isolatedBrowserActions({ request: (input) => runtime.request(input) });
    const allow = remote.canEnterSetupInput!;
    await page.goto(login);
    assert.equal(await allow(), true);
    await remote.type!('Test');
    assert.equal(await allow(), true);
    await remote.press!('Tab');
    assert.equal(await allow(), true);
    assert.equal(checks, 1);
    await remote.click!(0.5, 0.5);
    status = 200;
    assert.equal(await allow(), false, 'Anmeldung bestätigt, altes Formular bleibt sichtbar');
    assert.equal(checks, 2);
    status = 503;
    assert.equal(await allow(), false);
    status = 401;
    assert.equal(await allow(), true);
    await remote.press!('Enter');
    status = 200;
    assert.equal(await allow(), false);
    status = 401;
    assert.equal(await allow(), true);
    await page.reload();
    status = 200;
    assert.equal(await allow(), false);
    status = 401;
    assert.equal(await allow(), true);
    await page.evaluate(() => fetch('/changed'));
    status = 200;
    assert.equal(await allow(), false);
    status = 401;
    assert.equal(await allow(), true);
    await context.addCookies([
      { name: 'access_token_web', value: 'fixture', url: origin, httpOnly: true },
    ]);
    status = 200;
    assert.equal(await allow(), false);
    const previous = checks;
    await page.goto(origin + '/member/login/2fa');
    assert.equal(await allow(), true);
    await page.setContent('<h1>Deine Sitzung wurde blockiert</h1>');
    assert.equal(await allow(), false);
    await page.goto('https://other.invalid/member/login/email');
    assert.equal(await allow(), false);
    await context.newPage();
    assert.equal(await allow(), false);
    assert.equal(checks, previous);
  } finally {
    await chrome.close();
  }
});

test('sichtbarer Prüfrahmen, SMS und direkte Sperrmeldung liefern nur feste Zustände', async () => {
  const chrome = await chromium.launch();
  try {
    const page = await chrome.newPage();
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<p>VPN/Bot deaktivieren</p>',
      }),
    );
    await page.goto('https://www.vinted.de/member/login/2fa');
    const read = () => observeLoginPage(page, chrome.version());
    assert.deepEqual(await read(), {
      version: chrome.version(),
      view: 'verification',
      check: 'vpn_notice',
    });
    await page.setContent(
      '<div hidden></div>'.repeat(200) +
        '<p hidden>Deine Sitzung wurde blockiert</p><p>Bist du ein Mensch?</p>',
    );
    assert.equal((await read()).check, 'human_check');
    await page.setContent('<div>Deine Sitzung wurde blockiert</div>');
    assert.equal((await read()).check, 'blocked');
    await page.setContent('<iframe src="https://geo.captcha-delivery.com/check"></iframe>');
    assert.equal((await read()).check, 'vpn_notice');
    await page.setContent('<iframe hidden src="https://geo.captcha-delivery.com/check"></iframe>');
    assert.equal((await read()).check, 'none');
    await page.goto('https://other.invalid/member/login/2fa');
    assert.equal((await read()).check, 'unknown');
  } finally {
    await chrome.close();
  }
});

test('manuelle Geräteprüfung und Sperre sowie automatischer Vorabstopp bleiben über die Prozessgrenze zuordenbar', async () => {
  const chrome = await chromium.launch();
  const page = await chrome.newPage();
  const events: LoginTraceEvent[] = [];
  const automatic: VintedLoginDiagnosticEvent[] = [];
  const scope = { workspaceId: randomUUID(), connectionId: randomUUID() };
  const session = randomUUID();
  const profile = 'chromium_' + randomUUID();
  const runtime = new BrowserSessionCommands(vintedBrowserActions(chrome));
  const remote = isolatedBrowserActions({
    request: async (input) =>
      JSON.parse(JSON.stringify(await runtime.request(JSON.parse(JSON.stringify(input))))),
  });
  let probes = 0;
  const broker = new MarketplaceBrowserSessionBroker({
    recovery: { recover: async () => undefined },
    leases: {
      acquire: async (scope) => ({
        id: session,
        scope,
        expiresAt: Date.now() + 60_000,
        active: true,
      }),
      assertActive: async () => true,
      release: async () => undefined,
    },
    profiles: { resolve: async () => profile },
    browsers: {
      open: async () => ({
        loginNetwork: async () => {
          probes++;
          return { cloudIpId: 42, exitIpId: 42, probe: 'matched' };
        },
        run: async (operation) => operation(remote),
        close: async () => undefined,
      }),
      stop: async () => undefined,
    },
    onLoginTrace: (event) => events.push(event),
  });
  const userId = randomUUID();
  const api = new MarketplaceBrowserHttpApi({
    broker,
    users: { userId: async () => userId },
    accounts: { confirm: async () => assert.fail('unexpected confirmation') },
    onLoginDiagnostic: (event) => automatic.push(event),
  });
  const server = api.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const post = async (action: string, body = {}) =>
    fetch(
      'http://127.0.0.1:' +
        port +
        '/marketplace-browser/sessions' +
        (action ? '/' + session + '/' + action : ''),
      {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, ...body }),
      },
    );
  try {
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<button style="width:100vw;height:100vh" onclick="document.body.innerHTML=\'<h1>Dein Gerät wird überprüft</h1>\'">Anmelden</button>',
      }),
    );
    await page.goto('https://www.vinted.de/member/login/email?private=secret-query');
    assert.equal((await post('')).status, 201);
    const preview = await post('frame');
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get('X-Flipbase-Login-Trace'), events[0]!.traceId);
    assert.equal((await post('input', { input: { kind: 'click', x: 0.5, y: 0.5 } })).status, 200);
    assert.equal(
      await page.locator('h1').innerText({ timeout: 1000 }),
      'Dein Gerät wird überprüft',
    );
    await page.setContent('<h1>Deine Sitzung wurde blockiert</h1><p>secret-text</p>');
    for (let i = 0; i < 2; i++) assert.equal((await post('frame')).status, 200);
    assert.equal((await post('close')).status, 204);
    assert.equal(probes, 1);
    assert.equal(events.find((e) => e.phase === 'network')?.network?.exitIpId, 42);
    assert.deepEqual(
      events.filter((e) => e.observation).map((e) => [e.mode, e.observation!.check]),
      [
        ['preview', 'none'],
        ['manual', 'device_check'],
        ['manual', 'blocked'],
      ],
    );
    assert.equal(events.find((e) => e.observation)?.observation?.version, chrome.version());
    assert.equal(events.at(-1)?.phase, 'closed');
    assert.equal(new Set(events.map((e) => e.traceId)).size, 1);
    assert.equal(automatic.length, 0);

    assert.equal((await post('')).status, 201);
    const response = await post('login', {
      credentials: { username: 'secret-user', password: 'secret-password' },
    });
    assert.deepEqual(await response.json(), { status: 'interaction_required' });
    assert.equal((await post('close')).status, 204);
    const precheck = events.find((e) => e.phase === 'precheck')!;
    assert.notEqual(precheck.traceId, events[0]!.traceId);
    assert.equal(response.headers.get('X-Flipbase-Login-Trace'), precheck.traceId);
    assert.equal(precheck.provider, 'chromium');
    assert.equal(precheck.observation?.check, 'blocked');
    assert.equal(precheck.attemptId, automatic[0]!.attemptId);
    assert.equal(automatic[0]!.submissionAttempts, 0);

    await page.route('**/api/v2/users/current', (route) =>
      route.fulfill({ status: 401, body: '' }),
    );
    await page.setContent(`<button id="onetrust-reject-all-handler" onclick="this.remove()">OK</button>
      <form onsubmit="event.preventDefault();document.body.innerHTML='<h1>Deine Sitzung wurde blockiert</h1>'">
      <input name="username"><input name="password" type="password"><button type="submit">Anmelden</button></form>`);
    assert.equal((await post('')).status, 201);
    const submitted = await post('login', {
      credentials: { username: 'secret-user', password: 'secret-password' },
    });
    assert.deepEqual(await submitted.json(), { status: 'interaction_required' });
    assert.equal((await post('close')).status, 204);
    const after = events.find((e) => e.phase === 'after_login')!;
    assert.equal(after.observation?.check, 'blocked');
    assert.equal(after.mode, 'automatic');
    assert.deepEqual(
      automatic
        .filter((e) => e.attemptId === after.attemptId)
        .map((e) => [e.phase, e.submissionAttempts]),
      [
        ['submit_started', 1],
        ['post_submit', 1],
        ['form_login', 1],
        ['session_close', 1],
      ],
    );
    assert.equal(probes, 3);
    for (const value of [session, profile, userId, scope.connectionId, 'secret-', 'vinted.de'])
      assert.ok(!JSON.stringify(events).includes(value));
  } finally {
    server.close();
    await chrome.close();
  }
});
