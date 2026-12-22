import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { ChromiumDesktopControls } from '../src/chromium-desktop-controls.ts';
import { vintedBrowserActions } from '../src/vinted-browser-actions.ts';

const loginUrl = 'https://www.vinted.de/member/login/email';
const verificationUrl = 'https://www.vinted.de/member/login/2fa';
const submissionUrl = 'https://www.vinted.de/synthetic-desktop-session';

function forbidPlaywrightInput(page) {
  const restorations = [];
  const forbid = (prototype, name) => {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    assert.equal(typeof descriptor?.value, 'function', `Die öffentliche Methode ${name} fehlt`);
    Object.defineProperty(prototype, name, {
      ...descriptor,
      value() {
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
    forbid(locatorPrototype, 'click');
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

function safeCommandArguments(argumentsList) {
  const fixed = new Set([
    'xdotool',
    'getmouselocation',
    '--shell',
    'mousemove',
    '--sync',
    'click',
    'key',
    '--clearmodifiers',
    'ctrl+a',
    'Return',
    'Tab',
    'Escape',
    'BackSpace',
    'type',
    '--delay',
    '--file',
    '-',
    'import',
    '-window',
    'root',
    '-quality',
    'jpeg:-',
  ]);
  return argumentsList.map((value) =>
    fixed.has(value) || /^[0-9]{1,6}$/.test(value) ? value : '[redacted]',
  );
}

function safeErrorCode(error) {
  if (Number.isSafeInteger(error?.code)) return error.code;
  return ['ABORT_ERR', 'EPIPE', 'ENOENT', 'ETIMEDOUT', 'ERR_STREAM_DESTROYED'].includes(error?.code)
    ? error.code
    : 'unknown';
}

async function probeNativeUnicode(page, signal) {
  const probes = [];
  for (const delayMs of [1, 12, 50, 100]) {
    let status = 'error';
    let skippedUnsupportedCharacter = false;
    let measured = {
      exactMatch: false,
      actualLength: null,
      euroKeydownCount: null,
      euroInputCount: null,
    };
    try {
      signal.throwIfAborted();
      await page.bringToFront();
      signal.throwIfAborted();
      await page.evaluate(() => {
        const input = document.createElement('input');
        input.id = 'native-unicode-probe';
        input.type = 'password';
        input.autocomplete = 'off';
        input.dataset.euroKeydownCount = '0';
        input.dataset.euroInputCount = '0';
        input.addEventListener('keydown', (event) => {
          if (event.key === '€')
            input.dataset.euroKeydownCount = String(Number(input.dataset.euroKeydownCount) + 1);
        });
        input.addEventListener('input', (event) => {
          if (event.data?.includes('€'))
            input.dataset.euroInputCount = String(Number(input.dataset.euroInputCount) + 1);
        });
        document.body.replaceChildren(input);
        input.focus();
        if (document.activeElement !== input || !document.hasFocus())
          throw new Error('Die lokale Zeichenprobe ist nicht fokussiert');
      });
      signal.throwIfAborted();
      status = await new Promise((resolve, reject) => {
        const child = execFile(
          'xdotool',
          ['type', '--clearmodifiers', '--delay', String(delayMs), '--file', '-'],
          { timeout: 5_000, maxBuffer: 64 * 1024, signal },
          (error, _stdout, stderr) => {
            skippedUnsupportedCharacter = /I don't know which key produces/.test(stderr);
            if (error) reject(error);
            else resolve();
          },
        );
        child.stdin?.on('error', reject);
        child.stdin?.end('A€B');
      }).then(
        () => 'success',
        () => 'error',
      );
      signal.throwIfAborted();
      measured = await page.evaluate(() => {
        const input = document.querySelector('#native-unicode-probe');
        return {
          exactMatch: input.value === 'A€B',
          actualLength: Array.from(input.value).length,
          euroKeydownCount: Number(input.dataset.euroKeydownCount),
          euroInputCount: Number(input.dataset.euroInputCount),
        };
      });
      signal.throwIfAborted();
    } catch {
      if (signal.aborted) return;
      status = 'error';
    }
    probes.push({ delayMs, status, skippedUnsupportedCharacter, ...measured });
  }
  process.stderr.write(`${JSON.stringify({ event: 'vinted_desktop_unicode_probe', probes })}\n`);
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
      window.fixtureNativeMouseMoves = [];
      window.addEventListener('mousemove', (event) => {
        window.fixtureNativeMouseMoves.push({ clientX: event.clientX, clientY: event.clientY, isTrusted: event.isTrusted, timeStamp: Math.round(event.timeStamp) });
        if (window.fixtureNativeMouseMoves.length > 16) window.fixtureNativeMouseMoves.shift();
      }, true);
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
        let selectAllArmed = false;
        username.addEventListener('keydown', (event) => {
          if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)) selectAllArmed = true;
        });
        username.addEventListener('keyup', (event) => {
          // Die native Tastenkombination kann Ctrl bereits vor dem Loslassen von A lösen.
          if (cookieOpened || !selectAllArmed || event.key.toLowerCase() !== 'a') return;
          selectAllArmed = false;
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
      if (options.droppedPasswordCharacters) {
        // Stellt von xdotool verlorene Sonderzeichen an Position 2 in aufeinanderfolgenden
        // Eingaben nach.
        let remaining = options.droppedPasswordCharacters;
        let droppedInThisRun = false;
        password.addEventListener('beforeinput', (event) => {
          if (password.value.length === 0) droppedInThisRun = false;
          if (droppedInThisRun || remaining === 0 || event.inputType !== 'insertText' || password.value.length !== 1) return;
          remaining--;
          droppedInThisRun = true;
          event.preventDefault();
        });
      }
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

/** Prüft den Produktionsadapter im laufenden Sitzungsimage mit echter Camoucat-Fensterleiste. */
export async function verifyVintedDesktopLogin(browser) {
  assert.equal(
    process.env.LANG,
    'de_DE.UTF-8',
    'Die native Prüfung benötigt die Produktionslocale',
  );
  const charmap = await new Promise((resolve, reject) => {
    execFile('locale', ['charmap'], { encoding: 'utf8', timeout: 5_000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
  const keyboard = await new Promise((resolve, reject) => {
    execFile('setxkbmap', ['-query'], { encoding: 'utf8', timeout: 5_000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
  assert.match(keyboard, /^layout:\s+de$/m, 'Die deutsche Tastaturbelegung fehlt');
  assert.equal(
    charmap.trim(),
    'UTF-8',
    'Die Produktionslocale muss native Unicode-Eingaben erlauben',
  );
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
  const credentials = { username: 'Müller.ök@example.test', password: 'Äöß€!^[]{}@\\|:\"\'<>+~' };
  let extraPage;
  let active;
  let caseName = 'fixture_setup';
  let expectedStatus;
  let actualStatus;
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
      const startedAt = performance.now();
      const desktop = new ChromiumDesktopControls({
        width: 1280,
        height: 900,
        authorize: async () => undefined,
        execute: async (argumentsList, input, signal) => {
          const command = {
            argumentsList: [...argumentsList],
            input,
            startMs: Math.round(performance.now() - startedAt),
            status: 'running',
          };
          commands.push(command);
          try {
            const output = await new Promise((resolve, reject) => {
              const child = execFile(
                argumentsList[0],
                argumentsList.slice(1),
                { encoding: 'buffer', timeout: 15_000, maxBuffer: 8 * 1024 * 1024, signal },
                (error, stdout) => (error ? reject(error) : resolve(stdout)),
              );
              child.stdin?.on('error', (error) =>
                reject(
                  Object.assign(new Error('Native Fixture-Eingabe fehlgeschlagen'), {
                    code: error.code,
                  }),
                ),
              );
              child.stdin?.end(input ?? '');
            });
            command.status = 'success';
            command.completedMs = Math.round(performance.now() - startedAt);
            if (argumentsList[0] === 'xdotool' && argumentsList[1] === 'type') await afterType?.();
            return output;
          } catch (error) {
            command.status = 'error';
            command.errorCode = safeErrorCode(error);
            command.completedMs ??= Math.round(performance.now() - startedAt);
            throw error;
          } finally {
            command.aborted = signal?.aborted === true;
          }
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
    // Ein von xdotool verlorenes Zeichen löst höchstens drei Neueingaben desselben Feldes aus.
    const assertTypedCredentials = (commands) => {
      const values = typed(commands);
      const usernameRuns = values.filter((value) => value === credentials.username).length;
      const passwordRuns = values.filter((value) => value === credentials.password).length;
      assert.equal(usernameRuns + passwordRuns, values.length);
      assert.ok(usernameRuns >= 1 && usernameRuns <= 4 && passwordRuns >= 1 && passwordRuns <= 4);
      assert.equal(
        values.slice(0, usernameRuns).every((value) => value === credentials.username),
        true,
      );
    };
    const expectLogin = async (name, expected) => {
      caseName = name;
      expectedStatus = expected;
      actualStatus = 'pending';
      actualStatus = await active.login(credentials);
      assert.equal(actualStatus, expectedStatus);
    };

    // Ein Fall prüft Toolbar-Geometrie, native Ereignisse und den bekannten Fokuswechsel gemeinsam.
    await openFixture({ readonlyTransition: true, lateCookie: true });
    assert.ok(
      await page.evaluate(() => window.outerHeight > window.innerHeight),
      'Die Prüfung benötigt das echte Camoucat-Fenster mit Leiste über dem Seiteninhalt',
    );
    active = createActions();
    await expectLogin('native_unicode_cookie', 'submitted');
    await page.waitForFunction(() => document.body.dataset.submissions === '1');
    assert.equal(submissions.length, 1, 'Die native Anmeldung darf nur einmal absenden');
    assert.deepEqual(navigations, [loginUrl], 'Das vorgeöffnete Formular muss erhalten bleiben');
    assertTypedCredentials(active.commands);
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
    await expectLogin('foreign_tab_focus', 'form_unavailable');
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
    await expectLogin('password_blur_reset', 'form_unavailable');
    assertTypedCredentials(active.commands);
    assert.equal(submissions.length, 0);
    process.stdout.write('Native Anmeldung: Veränderte Feldwerte verhindern das Absenden.\n');

    await openFixture({ droppedPasswordCharacters: 2 });
    active = createActions();
    await expectLogin('dropped_password_character', 'submitted');
    await page.waitForFunction(() => document.body.dataset.submissions === '1');
    assertTypedCredentials(active.commands);
    // Ein zusätzlich echt verlorenes Zeichen darf eine weitere Neueingabe auslösen.
    assert.ok(typed(active.commands).filter((value) => value === credentials.password).length >= 3);
    assert.equal(submissions.length, 1, 'Eine Neueingabe darf nur einmal absenden');
    assert.equal(submissions[0].password, credentials.password);
    process.stdout.write(
      'Native Anmeldung: Verlorene Zeichen werden vor dem Absenden auch wiederholt neu eingegeben.\n',
    );

    await openFixture({ resetOnSubmitPointer: true });
    active = createActions();
    await expectLogin('submit_pointer_reset', 'submission_unconfirmed');
    assert.equal(await page.locator('body').getAttribute('data-late-reset'), 'true');
    assert.ok(
      active.diagnostics.some(
        (event) => event.phase === 'submit_started' && event.submissionStarted,
      ),
    );
    assertTypedCredentials(active.commands);
    assert.equal(submissions.length, 0);
    process.stdout.write(
      'Native Anmeldung: Feldänderung am Absendezeiger verhindert den tatsächlichen Klick.\n',
    );

    for (const state of ['blocked', 'verification']) {
      const url = state === 'verification' ? verificationUrl : loginUrl;
      await openFixture({ blocked: state === 'blocked' }, url);
      active = createActions();
      await expectLogin(
        `existing_${state}`,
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
    await expectLogin('block_after_submit', 'interaction_required');
    await page.waitForFunction(() => document.body.dataset.submissions === '1');
    const countBeforeBlockedAttempt = active.commands.length;
    await expectLogin('preserve_block_after_submit', 'interaction_required');
    assert.equal(active.commands.length, countBeforeBlockedAttempt);
    assert.equal(submissions.length, 1, 'Eine Sperrantwort darf keinen zweiten Versand auslösen');
    process.stdout.write(
      'Native Anmeldung: Sperrantwort bleibt sichtbar und löst keine zweite Übermittlung aus.\n',
    );
  } catch (error) {
    // Nur fehlgeschlagene Fixtures protokollieren: keine Feldwerte, stdin-Daten oder Fehlermeldungen.
    const pageState = await page
      .evaluate((expected) => {
        const username = document.querySelector('input[name="username"]');
        const password = document.querySelector('input[name="password"]');
        const field = (element, value) => ({
          present: element instanceof HTMLInputElement,
          matches: element instanceof HTMLInputElement && element.value === value,
          caseFoldMatches:
            element instanceof HTMLInputElement &&
            element.value.toLocaleLowerCase('de-DE') === value.toLocaleLowerCase('de-DE'),
          length: element instanceof HTMLInputElement ? Array.from(element.value).length : null,
          mismatchPositions:
            element instanceof HTMLInputElement
              ? Array.from(value)
                  .flatMap((character, index) =>
                    character === Array.from(element.value)[index] ? [] : [index],
                  )
                  .slice(0, 8)
              : [],
          oneOmittedExpectedPosition:
            element instanceof HTMLInputElement
              ? Array.from(value).findIndex(
                  (_, index, expected) =>
                    element.value === expected.filter((_, position) => position !== index).join(''),
                )
              : -1,
          empty: element instanceof HTMLInputElement && element.value === '',
          readonly: element instanceof HTMLInputElement && element.readOnly,
          disabled: element instanceof HTMLInputElement && element.disabled,
        });
        return {
          available: true,
          hasFocus: document.hasFocus(),
          visibility: document.visibilityState,
          activeElement: {
            tag: document.activeElement?.tagName ?? null,
            name: document.activeElement?.getAttribute('name') ?? null,
          },
          inner: { width: window.innerWidth, height: window.innerHeight },
          outer: { width: window.outerWidth, height: window.outerHeight },
          username: field(username, expected.username),
          password: field(password, expected.password),
          cookiePresent: document.querySelector('#onetrust-reject-all-handler') !== null,
          mouseMoves: window.fixtureNativeMouseMoves ?? [],
        };
      }, credentials)
      .catch(() => ({ available: false }));
    process.stderr.write(
      `${JSON.stringify({
        event: 'vinted_desktop_login_fixture_failure',
        case: caseName,
        expectedStatus,
        actualStatus,
        phases: (active?.diagnostics ?? [])
          .slice(-8)
          .map(
            ({ phase, elapsedMs, submissionStarted, submissionAttempts, outcome, abortKind }) => ({
              phase,
              elapsedMs,
              submissionStarted,
              submissionAttempts,
              outcome,
              abortKind,
            }),
          ),
        commandCount: active?.commands.length ?? 0,
        commands: (active?.commands ?? [])
          .slice(-40)
          .map(({ argumentsList, startMs, completedMs, status, errorCode, aborted }) => ({
            arguments: safeCommandArguments(argumentsList),
            startMs,
            completedMs,
            status,
            errorCode,
            aborted,
          })),
        page: pageState,
      })}\n`,
    );
    if (caseName === 'native_unicode_cookie') {
      const controller = new AbortController();
      let timeout;
      const deadline = new Promise((resolve) => {
        timeout = setTimeout(() => {
          controller.abort();
          resolve();
        }, 5_000);
      });
      try {
        await Promise.race([
          probeNativeUnicode(page, controller.signal).catch(() => undefined),
          deadline,
        ]);
      } finally {
        clearTimeout(timeout);
        controller.abort();
      }
    }
    throw error;
  } finally {
    restorePlaywrightInput();
    await extraPage?.close().catch(() => undefined);
    await context.unroute('**/*', routeFixture);
  }
}
