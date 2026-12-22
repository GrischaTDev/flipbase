import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { firefox } from 'playwright';
import { BrowserSessionCommands } from '../../src/browser-session-commands.ts';
import { isolatedBrowserActions } from '../../src/isolated-browser-actions.ts';
import { MarketplaceBrowserHttpApi } from '../../src/marketplace-browser-http-api.ts';
import { MarketplaceBrowserSessionBroker } from '../../src/marketplace-browser-session-broker.ts';
import { vintedBrowserActions } from '../../src/vinted-browser-actions.ts';
import { observeLoginPage } from '../../src/vinted-login-observation.ts';
import type { LoginTraceEvent } from '../../src/vinted-login-trace.ts';
import type { VintedLoginDiagnosticEvent } from '../../src/vinted-browser-login.ts';

test('Manuelle Cloud-Einrichtung erlaubt Cookie-Dialog und Wechsel von der Registrierung zur E-Mail-Anmeldung', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const home = 'https://www.vinted.de/';
    let status = 403;
    await page.route('**/*', (route) => {
      if (route.request().url() === home + 'api/v2/users/current')
        return route.fulfill({
          status,
          json: status === 200 ? { user: { id: 123, login: 'seller' } } : {},
        });
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<header><a data-testid="header--login-button" href="/member/signup/select_type">Anmelden</a></header>',
      });
    });
    const runtime = new BrowserSessionCommands(vintedBrowserActions(browser));
    const remote = isolatedBrowserActions({ request: (input) => runtime.request(input) });
    const allow = remote.canEnterSetupInput!;
    await page.goto(home);
    await remote.capture!();
    await page.evaluate(() => {
      const consent = document.createElement('button');
      consent.id = 'onetrust-reject-all-handler';
      consent.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
      consent.textContent = 'Nur notwendige Cookies';
      consent.onclick = () => consent.remove();
      document.body.appendChild(consent);
    });
    await remote.capture!();
    assert.equal(await allow(), true, 'Öffentliche Startseite mit Cookie-Dialog');
    await remote.click!(0.5, 0.5);
    assert.equal(await page.locator('#onetrust-reject-all-handler').count(), 0);
    assert.equal(await allow(), true, 'Anmeldung nach Schließen des Banners');
    assert.equal(await remote.identify!(), null, 'Keine Kontobestätigung durch einen Gastnachweis');
    status = 200;
    assert.equal(await allow(), false, 'Bestätigte Identität schlägt veralteten Link');
    status = 503;
    assert.equal(await allow(), false, 'Serverfehler ist kein Gastnachweis');
    status = 403;
    await page.goto(home + 'inbox');
    assert.equal(await allow(), false, 'Privater Bereich mit demselben Link');
    await page.goto(home);
    await page
      .locator('header')
      .evaluate((el) => el.insertAdjacentHTML('beforeend', '<a href="/inbox">Postfach</a>'));
    assert.equal(await allow(), false, 'Widersprüchliche Kontonavigation');
    await page.locator('header').evaluate((el) => el.setAttribute('hidden', ''));
    assert.equal(await allow(), false, 'Versteckter Gastlink');
    await page.setContent('<button id="onetrust-reject-all-handler">OK</button>');
    assert.equal(await allow(), false, 'Cookie-Dialog allein reicht nicht');
    await page.setContent(
      '<header><a data-testid="header--login-button" href="https://other.invalid/member/signup/select_type">Anmelden</a></header>',
    );
    assert.equal(await allow(), false, 'Fremdes Linkziel');
    await page.goto(home + 'member/signup/select_type');
    await page.setContent('<a href="/member/login/select_type">Einloggen</a>');
    assert.equal(await allow(), true);
    await page.goto(home + 'member/login/select_type');
    await page.setContent('<a href="/member/login/email">Mit E-Mail einloggen</a>');
    assert.equal(await allow(), true);
    await page.goto(home + 'member/register/select_type');
    assert.equal((await remote.loginObservation!()).view, 'register_choice');
    assert.equal(await allow(), false, 'Der Header allein belegt keine Registrierungsauswahl');
    await page.setContent(`
      <header><a data-testid="header--login-button" href="/member/signup/select_type">Anmelden</a></header>
      Hast du schon einen Account?
      <span role="button" data-testid="auth-select-type--register-switch"
        onclick="location.href='/member/login/select_type'"><span>Einloggen</span></span>`);
    const clickChoice = async (label: string, destination: string) => {
      const box = await page.getByRole('button', { name: label }).boundingBox();
      assert.ok(box);
      assert.equal(await allow(), true, label);
      await remote.click!((box.x + box.width / 2) / 800, (box.y + box.height / 2) / 600);
      await page.waitForURL(home + destination, { timeout: 3000 });
    };
    await clickChoice('Einloggen', 'member/login/select_type');
    assert.equal((await remote.loginObservation!()).view, 'login_choice');
    await page.setContent(`
      <span role="button" data-testid="auth-select-type--login-email"
        onclick="location.href='/member/login/email'">Mit E-Mail einloggen</span>`);
    await clickChoice('Mit E-Mail einloggen', 'member/login/email');
    assert.equal((await remote.loginObservation!()).view, 'login');
    await page.setContent(
      '<form><input name="username"><input name="password" type="password"><button type="submit">Anmelden</button></form>',
    );
    assert.equal(await allow(), true, 'Anmeldeformular ohne Konto');
    await page.setContent('<main>Kein Formular</main>');
    assert.equal(await allow(), false, 'Gastansicht ist verschwunden');
    await page.setContent('<h1>Deine Sitzung wurde blockiert</h1>');
    assert.equal(await allow(), false);
    await page.goto(home + 'member/register/select_type');
    await page.setContent(
      '<span role="button" data-testid="auth-select-type--register-switch" hidden>Einloggen</span>',
    );
    assert.equal(await allow(), false, 'Versteckte Auswahl');
    await page.setContent('<span role="button">Einloggen</span>');
    assert.equal(await allow(), false, 'Beschriftung allein genügt nicht');
    await page.setContent(
      '<span role="button" data-testid="auth-select-type--login-email">E-Mail</span>',
    );
    assert.equal(await allow(), false, 'Schaltfläche der falschen Auswahlseite');
    await page.goto(home + 'inbox');
    await page.setContent(
      '<span role="button" data-testid="auth-select-type--register-switch">Einloggen</span>',
    );
    assert.equal(await allow(), false, 'Keine Freigabe auf privaten Seiten');
  } finally {
    await browser.close();
  }
});

test('Cloud-Eingaben teilen die Gastprüfung nur bis zum nächsten möglichen Kontowechsel', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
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
    const runtime = new BrowserSessionCommands(vintedBrowserActions(browser));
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
    await browser.close();
  }
});

test('sichtbarer Prüfrahmen, SMS und direkte Sperrmeldung liefern nur feste Zustände', async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<p>VPN/Bot deaktivieren</p>',
      }),
    );
    await page.goto('https://www.vinted.de/member/login/2fa');
    const read = () => observeLoginPage(page, browser.version());
    assert.deepEqual(await read(), {
      version: browser.version(),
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
    await browser.close();
  }
});

test('manuelle Geräteprüfung und Sperre sowie automatischer Vorabstopp bleiben über die Prozessgrenze zuordenbar', async () => {
  const browser = await firefox.launch();
  const page = await browser.newPage();
  const events: LoginTraceEvent[] = [];
  const automatic: VintedLoginDiagnosticEvent[] = [];
  const scope = { workspaceId: randomUUID(), connectionId: randomUUID() };
  const session = randomUUID();
  const profile = 'chromium_' + randomUUID();
  let runtime = new BrowserSessionCommands(vintedBrowserActions(browser));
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
        loginEnvironment: { profile: 'existing', sessionImage: 'sha256:' + 'a'.repeat(64) },
        loginNetwork: async () => {
          probes++;
          return { cloudIpId: 42, exitIpId: 42, probe: 'matched', exitAsn: 64500 };
        },
        run: async (operation) => operation(remote),
        close: async () => undefined,
      }),
      stop: async () => undefined,
    },
    onLoginTrace: (event) => events.push(event),
  });
  const userId = randomUUID();
  let confirmAccount = false;
  const api = new MarketplaceBrowserHttpApi({
    broker,
    users: { userId: async () => userId },
    accounts: {
      confirm: async () => {
        if (!confirmAccount) throw new Error('secret-confirmation');
      },
    },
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
    assert.equal(events.find((e) => e.observation)?.observation?.version, browser.version());
    assert.equal(events.at(-1)?.phase, 'closed');
    assert.equal(events.at(-1)?.summary?.result, 'blocked');
    assert.equal(events.at(-1)?.summary?.deviceCheck, true);
    assert.equal(events.at(-1)?.summary?.blocked, true);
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
    runtime = new BrowserSessionCommands(vintedBrowserActions(browser));
    await page.setContent('<button style="width:100vw;height:100vh">Einloggen</button>');
    await page.route('**/api/v2/users/current', (route) =>
      route.fulfill({ json: { user: { id: 123, login: 'secret-user' } } }),
    );
    assert.equal((await post('')).status, 201);
    assert.equal((await post('frame')).status, 200);
    await page.route('**/failed?*', (route) => route.abort('connectionfailed'));
    await page.route('**/server', (route) => route.fulfill({ status: 503 }));
    await page.route('**/missing', (route) => route.fulfill({ status: 404 }));
    await page.route('**/api/v2/users/current', (route) => route.fulfill({ status: 403 }), {
      times: 1,
    });
    await page.evaluate(async () => {
      for (const path of ['/failed?secret-query', '/server', '/missing', '/api/v2/users/current'])
        await fetch(path).catch(() => undefined);
    });
    assert.equal((await post('input', { input: { kind: 'click', x: 0.5, y: 0.5 } })).status, 200);
    assert.ok(!(await post('identify')).ok);
    assert.ok(!events.some((event) => event.phase === 'confirmed'));
    confirmAccount = true;
    assert.equal((await post('identify')).status, 200);
    const confirmed = events.at(-1)!;
    assert.equal(confirmed.phase, 'confirmed');
    assert.equal(confirmed.mode, 'manual');
    assert.equal(confirmed.summary?.result, 'confirmed');
    assert.equal(confirmed.summary?.network?.exitAsn, 64500);
    assert.equal(confirmed.summary?.environment?.profile, 'existing');
    assert.equal(confirmed.summary?.version, browser.version());
    assert.deepEqual(confirmed.summary?.failures, {
      transport: 1,
      http4xx: 1,
      http5xx: 1,
      accountForbidden: true,
    });
    assert.equal((await post('close')).status, 204);
    assert.deepEqual(events.at(-1)?.summary, confirmed.summary);

    assert.equal((await post('')).status, 201);
    assert.deepEqual(
      await (
        await post('login', {
          credentials: { username: 'secret-user', password: 'secret-password' },
        })
      ).json(),
      { status: 'already_authenticated' },
    );
    assert.equal(events.at(-1)?.summary?.result, 'already_authenticated');
    assert.equal((await post('close')).status, 204);
    for (const value of [session, profile, userId, scope.connectionId, 'secret-', 'vinted.de'])
      assert.ok(!JSON.stringify(events).includes(value));
  } finally {
    server.close();
    await browser.close();
  }
});
