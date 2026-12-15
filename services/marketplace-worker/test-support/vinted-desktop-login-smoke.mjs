import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { ChromiumDesktopControls } from '../src/chromium-desktop-controls.ts';
import { vintedBrowserActions } from '../src/vinted-browser-actions.ts';

const loginUrl = 'https://www.vinted.de/member/login/email';
const verificationUrl = 'https://www.vinted.de/member/login/2fa';
const submissionUrl = 'https://www.vinted.de/synthetic-desktop-session';

function forbidPlaywrightInput(page) {
  const restorations = [];
  const forbid = (prototype, name, allowTrial = false) => {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    assert.equal(typeof descriptor?.value, 'function', `Die öffentliche Methode ${name} fehlt`);
    Object.defineProperty(prototype, name, {
      ...descriptor,
      value(...argumentsList) {
        if (allowTrial && argumentsList[0]?.trial === true)
          return descriptor.value.apply(this, argumentsList);
        throw new Error(`Die native Anmeldeprüfung verbietet Playwright-Eingaben über ${name}`);
      },
    });
    restorations.push(() => Object.defineProperty(prototype, name, descriptor));
  };
  const restore = () => {
    for (const restoration of restorations.reverse()) restoration();
  };
  try {
    const locatorPrototype = Object.getPrototypeOf(page.locator('body'));
    forbid(locatorPrototype, 'click', true);
    for (const name of ['fill', 'press', 'pressSequentially', 'type'])
      forbid(locatorPrototype, name);
    for (const name of ['click', 'dblclick', 'move', 'down', 'up', 'wheel'])
      forbid(Object.getPrototypeOf(page.mouse), name);
    for (const name of ['type', 'press', 'insertText', 'down', 'up'])
      forbid(Object.getPrototypeOf(page.keyboard), name);
    return restore;
  } catch (error) {
    restore();
    throw error;
  }
}

function loginFixture(options) {
  return `<!doctype html><html lang="de"><meta charset="utf-8">
    <title>Lokale Anmeldeprüfung</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: white; }
      form { display: grid; gap: 16px; width: min(520px, 75vw); }
      label { display: grid; gap: 6px; font: 16px sans-serif; }
      input, button { box-sizing: border-box; width: 100%; height: 48px; padding: 10px; font: 16px sans-serif; }
      #cookie-banner { position: fixed; inset: 0; display: grid; place-items: center; z-index: 99; background: white; }
      #onetrust-reject-all-handler { width: 260px; }
    </style>
    <form autocomplete="off">
      <label>Testmitglied <input name="username" value="previous-user"></label>
      <label>Testpasswort <input name="password" type="password" value="previous-password" autocomplete="new-password"></label>
      <button type="submit">Einloggen</button>
    </form>
    <script>
      const options = ${JSON.stringify(options)};
      const form = document.querySelector('form');
      const username = form.elements.username;
      const password = form.elements.password;
      const submit = form.querySelector('button');
      const observed = {};
      let cookieOpened = false;
      let cookieDismissed = false;
      let readonlyKeyAttempted = false;
      let submissions = 0;
      for (const input of [username, password]) {
        const events = observed[input.name] = { click: 0, keydown: 0, input: 0, change: 0, blur: 0, untrusted: 0 };
        for (const type of ['click', 'keydown', 'input', 'change', 'blur']) {
          input.addEventListener(type, (event) => {
            events[type]++;
            if (!event.isTrusted) events.untrusted++;
            if (type === 'keydown' && input.readOnly) readonlyKeyAttempted = true;
          });
        }
      }
      if (options.readonlyTransition) {
        username.addEventListener('click', () => {
          username.readOnly = true;
          setTimeout(() => { username.readOnly = false; }, 250);
        }, { once: true });
      }
      if (options.lateCookie) {
        username.addEventListener('keyup', (event) => {
          if (cookieOpened || event.key.toLowerCase() !== 'a' || !(event.ctrlKey || event.metaKey)) return;
          cookieOpened = true;
          const banner = document.createElement('section');
          banner.id = 'cookie-banner';
          const button = document.createElement('button');
          button.id = 'onetrust-reject-all-handler';
          button.type = 'button';
          button.textContent = 'Notwendige auswählen';
          button.addEventListener('click', () => {
            cookieDismissed = true;
            password.focus();
            banner.remove();
          });
          banner.append(button);
          document.body.append(banner);
        });
      }
      if (options.resetPasswordOnBlur) password.addEventListener('blur', () => { password.value = ''; });
      if (options.resetOnSubmitPointer) {
        submit.addEventListener('mouseenter', () => {
          // Tab aus dem gefüllten Passwortfeld hat den Submit bereits fokussiert.
          if (document.activeElement !== submit || !username.value || !password.value) return;
          username.value = '';
          document.body.dataset.lateReset = 'true';
        });
      }
      const showBlock = () => {
        const message = document.createElement('p');
        message.textContent = 'Deine Sitzung wurde blockiert';
        document.body.prepend(message);
      };
      if (options.blocked) showBlock();
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        submissions++;
        const response = fetch('/synthetic-desktop-session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: username.value, password: password.value, observed, cookieDismissed, readonlyKeyAttempted, trustedSubmit: event.isTrusted })
        });
        if (options.blockAfterSubmit) showBlock();
        await response;
        document.body.dataset.submissions = String(submissions);
      });
    </script></html>`;
}

/** Prüft den Produktionsadapter im laufenden Sitzungsimage mit echter Chrome-Fensterleiste. */
export async function verifyVintedDesktopLogin(browser) {
  const context = browser.contexts()[0];
  assert.ok(context, 'Die native Prüfung benötigt den gestarteten Produktionsbrowser');
  assert.equal(context.pages().length, 1, 'Die native Prüfung benötigt genau einen Ausgangstab');
  const page = context.pages()[0];
  const submissions = [];
  const navigations = [];
  let fixtureOptions = {};
  const routeFixture = async (route) => {
    const request = route.request();
    if (request.method() === 'GET' && [loginUrl, verificationUrl].includes(request.url())) {
      if (request.isNavigationRequest()) navigations.push(request.url());
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: loginFixture(fixtureOptions),
      });
    } else if (request.method() === 'POST' && request.url() === submissionUrl) {
      submissions.push(request.postDataJSON());
      await route.fulfill({ contentType: 'application/json', body: '{}' });
    } else {
      // Jede nicht ausdrücklich lokale Fixture-Antwort endet hier, auch Anbieter-Unteranfragen.
      await route.abort();
    }
  };
  // Vor der ersten Navigation installieren: Kein Vinted-Aufruf verlässt diese Fixture.
  await context.route('**/*', routeFixture);
  const restorePlaywrightInput = forbidPlaywrightInput(page);
  let extraPage;
  try {
    const openFixture = async (options = {}, url = loginUrl) => {
      fixtureOptions = options;
      submissions.length = 0;
      navigations.length = 0;
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.bringToFront();
    };
    const createActions = (afterType) => {
      const commands = [];
      const diagnostics = [];
      const desktop = new ChromiumDesktopControls({
        width: 1280,
        height: 900,
        authorize: async () => undefined,
        execute: async (argumentsList, input, signal) => {
          commands.push({ argumentsList: [...argumentsList], input });
          const output = await new Promise((resolve, reject) => {
            const child = execFile(
              argumentsList[0],
              argumentsList.slice(1),
              { encoding: 'buffer', timeout: 15_000, maxBuffer: 8 * 1024 * 1024, signal },
              (error, stdout) => (error ? reject(error) : resolve(stdout)),
            );
            child.stdin?.on('error', () =>
              reject(new Error('Native Fixture-Eingabe fehlgeschlagen')),
            );
            child.stdin?.end(input ?? '');
          });
          if (argumentsList[0] === 'xdotool' && argumentsList[1] === 'type') await afterType?.();
          return output;
        },
      });
      const actions = vintedBrowserActions(browser, desktop);
      assert.equal(typeof actions.login, 'function');
      const login = (credentials) =>
        actions.login(
          credentials,
          async () => undefined,
          undefined,
          (event) => diagnostics.push(event),
        );
      return { login, commands, diagnostics };
    };
    const typed = (commands) =>
      commands.filter(({ argumentsList }) => argumentsList[1] === 'type').map(({ input }) => input);
    const credentials = { username: 'Müller.ök@example.test', password: 'Äöß€!^[]{}@\\|:\"\'<>+~' };

    // Ein Fall prüft Toolbar-Geometrie, native Ereignisse und den bekannten Fokuswechsel gemeinsam.
    await openFixture({ readonlyTransition: true, lateCookie: true });
    assert.ok(
      await page.evaluate(() => window.outerHeight > window.innerHeight),
      'Die Prüfung benötigt das echte Chrome-Fenster mit Leiste über dem Seiteninhalt',
    );
    let active = createActions();
    assert.equal(await active.login(credentials), 'submitted');
    await page.waitForFunction(() => document.body.dataset.submissions === '1');
    assert.equal(submissions.length, 1, 'Die native Anmeldung darf nur einmal absenden');
    assert.deepEqual(navigations, [loginUrl], 'Das vorgeöffnete Formular muss erhalten bleiben');
    assert.deepEqual(typed(active.commands), [credentials.username, credentials.password]);
    const submitted = submissions[0];
    assert.equal(submitted.username, credentials.username);
    assert.equal(submitted.password, credentials.password);
    assert.equal(submitted.cookieDismissed, true);
    assert.equal(submitted.readonlyKeyAttempted, false);
    assert.equal(submitted.trustedSubmit, true);
    for (const events of Object.values(submitted.observed)) {
      for (const type of ['click', 'keydown', 'input', 'change', 'blur'])
        assert.ok(events[type] > 0);
      assert.equal(events.untrusted, 0);
    }
    assert.ok(
      active.commands.some(
        ({ argumentsList }) => argumentsList[0] === 'xdotool' && argumentsList.includes('click'),
      ),
    );
    assert.ok(
      active.commands.every(
        ({ argumentsList }) =>
          !argumentsList.includes(credentials.username) &&
          !argumentsList.includes(credentials.password),
      ),
    );
    process.stdout.write(
      'Native Anmeldung: Unicode, vorhandene Werte, Cookie-Fokus und Einzelübermittlung bestätigt.\n',
    );

    await openFixture();
    let focusStolen = false;
    active = createActions(async () => {
      if (focusStolen) return;
      focusStolen = true;
      // Dieser fremde Tab hat keine Anbieteradresse; die Eingabe läuft bereits im echten X-Server.
      extraPage = await context.newPage();
      await extraPage.setContent('<input aria-label="Fremdes Eingabefeld" autofocus>');
      await extraPage.bringToFront();
      await extraPage.locator('input').focus();
    });
    assert.equal(await active.login(credentials), 'form_unavailable');
    assert.equal(focusStolen, true);
    assert.equal(await extraPage.locator('input').inputValue(), '');
    assert.deepEqual(typed(active.commands), [credentials.username]);
    assert.equal(submissions.length, 0);
    await extraPage.close();
    extraPage = undefined;
    process.stdout.write(
      'Native Anmeldung: Tab- und Originwechsel stoppen vor Passwort und Absenden.\n',
    );

    await openFixture({ resetPasswordOnBlur: true });
    active = createActions();
    assert.equal(await active.login(credentials), 'form_unavailable');
    assert.deepEqual(typed(active.commands), [credentials.username, credentials.password]);
    assert.equal(submissions.length, 0);
    process.stdout.write('Native Anmeldung: Veränderte Feldwerte verhindern das Absenden.\n');

    await openFixture({ resetOnSubmitPointer: true });
    active = createActions();
    assert.equal(await active.login(credentials), 'submission_unconfirmed');
    assert.equal(await page.locator('body').getAttribute('data-late-reset'), 'true');
    assert.ok(
      active.diagnostics.some(
        (event) => event.phase === 'submit_started' && event.submissionStarted,
      ),
    );
    assert.deepEqual(typed(active.commands), [credentials.username, credentials.password]);
    assert.equal(submissions.length, 0);
    process.stdout.write(
      'Native Anmeldung: Feldänderung am Absendezeiger verhindert den tatsächlichen Klick.\n',
    );

    for (const state of ['blocked', 'verification']) {
      const url = state === 'verification' ? verificationUrl : loginUrl;
      await openFixture({ blocked: state === 'blocked' }, url);
      active = createActions();
      assert.equal(
        await active.login(credentials),
        state === 'blocked' ? 'interaction_required' : 'verification_required',
      );
      assert.deepEqual(
        active.commands,
        [],
        'Ein bestehender Prüfschritt darf keine native Eingabe erhalten',
      );
      assert.deepEqual(navigations, [url]);
      assert.equal(submissions.length, 0);
    }
    process.stdout.write(
      'Native Anmeldung: Bestehende Sperrseite und Zwei-Faktor-Prüfung bleiben unverändert.\n',
    );

    await openFixture({ blockAfterSubmit: true });
    active = createActions();
    assert.equal(await active.login(credentials), 'interaction_required');
    await page.waitForFunction(() => document.body.dataset.submissions === '1');
    const countBeforeBlockedAttempt = active.commands.length;
    assert.equal(await active.login(credentials), 'interaction_required');
    assert.equal(active.commands.length, countBeforeBlockedAttempt);
    assert.equal(submissions.length, 1, 'Eine Sperrantwort darf keinen zweiten Versand auslösen');
    process.stdout.write(
      'Native Anmeldung: Sperrantwort bleibt sichtbar und löst keine zweite Übermittlung aus.\n',
    );
  } finally {
    restorePlaywrightInput();
    await extraPage?.close().catch(() => undefined);
    await context.unroute('**/*', routeFixture);
  }
}
