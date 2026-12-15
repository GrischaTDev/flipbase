import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { submitVintedLogin } from '../../src/vinted-browser-login.ts';
import { submitVintedVerificationCode } from '../../src/vinted-browser-verification.ts';
import { readVintedAccountIdentity } from '../../src/vinted-browser-reader.ts';

test('reuses a prefilled form through a readonly transition and a cookie dialog interrupting selection', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let loginLoads = 0;
    const submissions: unknown[] = [];
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://www.vinted.de') return route.abort();
      if (url.pathname === '/synthetic-session' && request.method() === 'POST') {
        submissions.push(request.postDataJSON());
        return route.fulfill({ contentType: 'application/json', body: '{}' });
      }
      if (url.pathname !== '/member/login/email') return route.abort();
      loginLoads++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">
          <form>
            <label>Testmitglied <input name="username" value="previous-user"></label>
            <label>Testpasswort <input name="password" type="password" value="previous-password"></label>
            <button type="submit" disabled>Continue</button>
          </form>
          <script>
            const form = document.querySelector('form');
            const username = form.elements.username;
            const password = form.elements.password;
            const submit = form.querySelector('button');
            const events = {};
            let cookieOpened = false;
            let cookieDismissed = false;
            let readonlyKeyAttempted = false;
            username.addEventListener('click', () => {
              username.readOnly = true;
              setTimeout(() => { username.readOnly = false; }, 250);
            }, { once: true });
            username.addEventListener('keydown', () => {
              if (username.readOnly) readonlyKeyAttempted = true;
            });
            for (const input of [username, password]) {
              const observed = events[input.name] = {
                click: false, keydown: false, keyup: false, input: false, change: false
              };
              for (const type of Object.keys(observed)) {
                input.addEventListener(type, (event) => {
                  if ((type === 'keydown' || type === 'keyup') && (
                    event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey
                  )) return;
                  observed[type] = true;
                  submit.disabled = !Object.values(events).every(
                    (field) => Object.values(field).every(Boolean)
                  );
                });
              }
            }
            username.addEventListener('keyup', (event) => {
              if (cookieOpened || event.key.toLowerCase() !== 'a' || !(event.ctrlKey || event.metaKey)) return;
              cookieOpened = true;
              const banner = document.createElement('section');
              banner.style.cssText = 'position:fixed;inset:0;background:white;z-index:999';
              const button = document.createElement('button');
              button.id = 'onetrust-reject-all-handler';
              button.textContent = 'Notwendige auswählen';
              button.addEventListener('click', () => {
                cookieDismissed = true;
                password.focus();
                banner.remove();
              });
              banner.append(button);
              document.body.append(banner);
            });
            form.addEventListener('submit', async (event) => {
              event.preventDefault();
              await fetch('/synthetic-session', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ username: username.value, password: password.value, events, cookieDismissed, readonlyKeyAttempted })
              });
              document.body.dataset.submitted = 'true';
            });
          </script>`,
      });
    });
    await page.goto('https://www.vinted.de/member/login/email');
    await page.evaluate(() => {
      document.body.dataset.openedForm = 'preserved';
    });

    assert.equal(
      await submitVintedLogin(page, {
        username: 'replacement-user',
        password: 'replacement-password',
      }),
      'submitted',
    );
    await page.waitForFunction(() => document.body.dataset.submitted === 'true');
    assert.equal(loginLoads, 1);
    assert.equal(await page.locator('body').getAttribute('data-opened-form'), 'preserved');
    assert.deepEqual(submissions, [
      {
        username: 'replacement-user',
        password: 'replacement-password',
        events: {
          username: { click: true, keydown: true, keyup: true, input: true, change: true },
          password: { click: true, keydown: true, keyup: true, input: true, change: true },
        },
        cookieDismissed: true,
        readonlyKeyAttempted: false,
      },
    ]);
  } finally {
    await browser.close();
  }
});

for (const state of ['verification', 'challenge'] as const) {
  test(`preserves an already open ${state} without reloading or entering credentials`, async () => {
    const browser = await chromium.launch({ headless: true });
    const fixture = await readFile(
      new URL('../fixtures/vinted-login.html', import.meta.url),
      'utf8',
    );
    try {
      const page = await browser.newPage();
      const requests: string[] = [];
      const address = `https://www.vinted.de/member/login/${state === 'verification' ? '2fa' : 'email'}`;
      await page.route('**/*', (route) => {
        if (route.request().isNavigationRequest()) requests.push(route.request().url());
        if (route.request().url() !== address) return route.abort();
        return route.fulfill({
          contentType: 'text/html',
          body:
            state === 'challenge'
              ? fixture.replace('<body>', '<body><p>Verify that you are human</p>')
              : fixture,
        });
      });
      await page.goto(address);

      assert.equal(
        await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
        state === 'verification' ? 'verification_required' : 'interaction_required',
      );
      assert.equal(page.url(), address);
      assert.deepEqual(requests, [address]);
      assert.equal(await page.locator('input[name="username"]').inputValue(), '');
      assert.equal(await page.locator('input[name="password"]').inputValue(), '');
    } finally {
      await browser.close();
    }
  });
}

test('does not submit when blur validation changes a credential after keyboard entry', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(new URL('../fixtures/vinted-login.html', import.meta.url), 'utf8');
  try {
    const page = await browser.newPage();
    let loginLoads = 0;
    let submissions = 0;
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://www.vinted.de') return route.abort();
      if (url.pathname === '/synthetic-session') {
        submissions++;
        return route.fulfill({ contentType: 'text/html', body: '<h1>Testbestätigung</h1>' });
      }
      if (url.pathname !== '/member/login/email') return route.abort();
      loginLoads++;
      return route.fulfill({
        contentType: 'text/html',
        body: fixture.replace(
          '</body>',
          `<script>
          document.querySelector('input[name="password"]').addEventListener('change', () => {
            document.querySelector('input[name="username"]').value = 'reset-by-page';
          });
        </script></body>`,
        ),
      });
    });
    await page.goto('https://www.vinted.de/member/login/email');

    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic-user', password: 'synthetic-password' }),
      'form_unavailable',
    );
    assert.equal(await page.locator('input[name="username"]').inputValue(), 'reset-by-page');
    assert.equal(await page.locator('input[name="password"]').inputValue(), 'synthetic-password');
    assert.equal(loginLoads, 1);
    assert.equal(submissions, 0);
  } finally {
    await browser.close();
  }
});

test('dismisses an initially visible cookie banner exactly once before filling the form', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(new URL('../fixtures/vinted-login.html', import.meta.url), 'utf8');
  try {
    const page = await browser.newPage();
    let submissions = 0;
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).pathname === '/member/login/email')
        return route.fulfill({
          contentType: 'text/html',
          body: fixture.replace(
            '<body>',
            `<body><section style="position:fixed;inset:0;background:white;z-index:999"><button id="onetrust-reject-all-handler" onclick="this.parentElement.remove()">Notwendige auswählen</button></section>`,
          ),
        });
      submissions++;
      return route.fulfill({ contentType: 'text/html', body: '<h1>Bestätigt</h1>' });
    });
    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.equal(submissions, 1);
  } finally {
    await browser.close();
  }
});

test('stops at verification after dismissing cookies even while the old login form remains visible', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let submissions = 0;
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://www.vinted.de') return route.abort();
      if (url.pathname === '/fixture/login') {
        submissions++;
        return route.fulfill({ contentType: 'application/json', body: '{}' });
      }
      if (url.pathname !== '/member/login/email') return route.abort();
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">
          <form onsubmit="event.preventDefault();fetch('/fixture/login',{method:'POST'})">
            <input name="username"><input name="password" type="password">
            <button type="submit">Continue</button>
          </form>
          <section style="position:fixed;inset:0;background:white;z-index:999">
            <button id="onetrust-reject-all-handler" onclick="
              history.pushState(null, '', '/member/login/2fa');
              this.parentElement.remove();
            ">Notwendige auswählen</button>
          </section>`,
      });
    });
    const result = await submitVintedLogin(page, {
      username: 'synthetic',
      password: 'synthetic',
    });
    assert.equal(result, 'verification_required');
    assert.equal(new URL(page.url()).pathname, '/member/login/2fa');
    assert.equal(await page.locator('input[name="username"]').inputValue(), '');
    assert.equal(await page.locator('input[name="password"]').inputValue(), '');
    assert.equal(submissions, 0);
  } finally {
    await browser.close();
  }
});

test('aborts keyboard entry when a late cookie handler reaches verification without leaking errors', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(new URL('../fixtures/vinted-login.html', import.meta.url), 'utf8');
  const asynchronousErrors: unknown[] = [];
  const recordError = (error: unknown) => asynchronousErrors.push(error);
  process.on('uncaughtExceptionMonitor', recordError);
  process.on('unhandledRejection', recordError);
  try {
    const page = await browser.newPage();
    let submissions = 0;
    let handlerCalls = 0;
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://www.vinted.de') return route.abort();
      if (url.pathname === '/member/login/email')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      if (url.pathname === '/synthetic-session') {
        submissions++;
        return route.fulfill({ contentType: 'text/html', body: '<h1>Testbestätigung</h1>' });
      }
      return route.abort();
    });
    const addLocatorHandler = page.addLocatorHandler.bind(page);
    page.addLocatorHandler = async (locator, handler, options) => {
      await addLocatorHandler(
        locator,
        async (observedLocator) => {
          handlerCalls++;
          await handler(observedLocator);
        },
        options,
      );
      // Das Banner entsteht erst beim Benutzernamen, nach den Bereitschaftsprüfungen.
      // Der echte Handler muss vor der anschließenden Passworteingabe abbrechen.
      await page.evaluate(() => {
        const username = document.querySelector('input[name="username"]');
        if (!username) throw new Error('Testformular fehlt');
        username.addEventListener(
          'input',
          () => {
            const banner = document.createElement('section');
            banner.style.cssText = 'position:fixed;inset:0;background:white;z-index:999';
            const button = document.createElement('button');
            button.id = 'onetrust-reject-all-handler';
            button.textContent = 'Notwendige auswählen';
            button.addEventListener('click', () => {
              history.pushState(null, '', '/member/login/2fa');
              banner.remove();
            });
            banner.append(button);
            document.body.append(banner);
          },
          { once: true },
        );
      });
    };
    const result = await submitVintedLogin(page, {
      username: 'synthetic',
      password: 'synthetic',
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(result, 'verification_required');
    assert.equal(handlerCalls, 1);
    assert.equal(new URL(page.url()).pathname, '/member/login/2fa');
    assert.equal(await page.locator('input[name="username"]').inputValue(), 'synthetic');
    assert.equal(await page.locator('input[name="password"]').inputValue(), '');
    assert.equal(submissions, 0);
    assert.deepEqual(asynchronousErrors, []);
  } finally {
    process.off('uncaughtExceptionMonitor', recordError);
    process.off('unhandledRejection', recordError);
    await browser.close();
  }
});

test('submits the login form once on an English Vinted page', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = (
    await readFile(new URL('../fixtures/vinted-login.html', import.meta.url), 'utf8')
  ).replace('>Weiter</button>', '>Continue</button>');
  try {
    const page = await browser.newPage();
    let submissions = 0;
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).pathname === '/member/login/email')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      submissions++;
      return route.fulfill({ contentType: 'text/html', body: '<h1>Confirmed</h1>' });
    });
    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.equal(submissions, 1);
  } finally {
    await browser.close();
  }
});

test('waits for the form and dismisses a late cookie overlay without a screenshot or manual input', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(
    new URL('../fixtures/vinted-login-delayed.html', import.meta.url),
    'utf8',
  );
  try {
    const page = await browser.newPage();
    let submissions = 0;
    let submittedFields: Record<string, string> | undefined;
    await page.route('**/*', async (route) => {
      if (new URL(route.request().url()).pathname === '/member/login/email')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      if (new URL(route.request().url()).pathname === '/synthetic-session') {
        submissions++;
        submittedFields = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
        return route.fulfill({ contentType: 'text/html', body: '<h1>Bestätigt</h1>' });
      }
      return route.abort();
    });
    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.equal(submissions, 1);
    assert.deepEqual(submittedFields, {
      cookie_choice: 'necessary',
      username: 'synthetic',
      password: 'synthetic',
    });
  } finally {
    await browser.close();
  }
});

test('dismisses late cookie consent when the login form is hidden from the accessibility tree', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(
    new URL('../fixtures/vinted-login-cookie-hidden.html', import.meta.url),
    'utf8',
  );
  try {
    const page = await browser.newPage();
    const submissions: string[] = [];
    await page.route('**/*', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/member/login/email')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      if (path === '/synthetic-session') {
        submissions.push(request.postData() ?? '');
        return route.fulfill({ contentType: 'text/html', body: '<h1>Bestätigt</h1>' });
      }
      return route.abort();
    });
    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.deepEqual(submissions, [
      'cookie_choice=necessary&username=synthetic&password=synthetic',
    ]);
  } finally {
    await browser.close();
  }
});

test('real browser submits only to our intercepted fixture and keeps account contexts separate', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(new URL('../fixtures/vinted-login.html', import.meta.url), 'utf8');
  try {
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    for (const [index, context] of contexts.entries()) {
      const submitted: string[] = [];
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== 'https://www.vinted.de') return route.abort();
        if (url.pathname === '/member/login/email')
          return route.fulfill({ contentType: 'text/html', body: fixture });
        if (url.pathname === '/synthetic-session') {
          submitted.push(request.postData() ?? '');
          return route.fulfill({
            contentType: 'text/html',
            body: '<h1>Eigene Testbestätigung</h1>',
            headers: { 'Set-Cookie': `synthetic_account=${index}; Path=/; Secure; HttpOnly` },
          });
        }
        return route.abort();
      });
      const page = await context.newPage();
      assert.equal(
        await submitVintedLogin(page, {
          username: `synthetic-${index}`,
          password: 'synthetic-only',
        }),
        'submitted',
      );
      await page.waitForURL('https://www.vinted.de/synthetic-session');
      assert.deepEqual(submitted, [`username=synthetic-${index}&password=synthetic-only`]);
      assert.equal(
        (await context.cookies()).find((cookie) => cookie.name === 'synthetic_account')?.value,
        String(index),
      );
    }
    assert.equal(
      (await contexts[0]!.cookies()).find((cookie) => cookie.name === 'synthetic_account')?.value,
      '0',
    );
  } finally {
    await browser.close();
  }
});

test('does not dismiss cookies or send the password after permission expires during form loading', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(
    new URL('../fixtures/vinted-login-delayed.html', import.meta.url),
    'utf8',
  );
  try {
    const page = await browser.newPage();
    let submissions = 0;
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).pathname === '/member/login/email')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      submissions++;
      return route.abort();
    });
    const result = await submitVintedLogin(
      page,
      { username: 'synthetic', password: 'synthetic' },
      async () => {
        if (await page.locator('#onetrust-reject-all-handler').isVisible())
          throw new Error('expired');
      },
    );
    assert.equal(result, 'form_unavailable');
    assert.equal(submissions, 0);
    assert.equal(await page.locator('input[name="password"]').inputValue(), '');
    assert.equal(await page.locator('#onetrust-reject-all-handler').isVisible(), true);
  } finally {
    await browser.close();
  }
});

test('reports a visible rejected login after one account check without retrying credentials', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const requests: { method: string; url: string }[] = [];
    await context.route('**/*', async (route) => {
      const request = route.request();
      requests.push({ method: request.method(), url: request.url() });
      if (request.url() === 'https://www.vinted.de/api/v2/users/current') {
        return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      }
      if (request.url() !== 'https://www.vinted.de/member/login/email') return route.abort();
      return route.fulfill({
        contentType: 'text/html',
        body: '<meta charset="utf-8"><main><h1>Log-in</h1><p>Ungültiger Mitgliedsname oder Passwort</p><input name="username"><input name="password" type="password"></main>',
      });
    });
    const page = await context.newPage();
    await page.goto('https://www.vinted.de/member/login/email');
    await assert.rejects(readVintedAccountIdentity(page), /Zugangsdaten/);
    assert.deepEqual(requests, [
      { method: 'GET', url: 'https://www.vinted.de/member/login/email' },
      { method: 'GET', url: 'https://www.vinted.de/api/v2/users/current' },
    ]);
  } finally {
    await browser.close();
  }
});

test('reports an anonymous homepage as pending and permits a subsequent login check', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let authenticated = false;
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).pathname === '/api/v2/users/current')
        return route.fulfill({
          status: authenticated ? 200 : 401,
          contentType: 'application/json',
          body: authenticated ? JSON.stringify({ user: { id: 123, login: 'seller' } }) : '{}',
        });
      return route.fulfill({ contentType: 'text/html', body: '<main>Vinted</main>' });
    });
    await page.goto('https://www.vinted.de/');
    await assert.rejects(readVintedAccountIdentity(page), { name: 'VintedLoginPendingError' });
    authenticated = true;
    assert.deepEqual(await readVintedAccountIdentity(page), { id: '123', username: 'seller' });
  } finally {
    await browser.close();
  }
});

test('reports a remaining login form after one unauthorized account check', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const requests: { method: string; url: string }[] = [];
    await context.route('**/*', async (route) => {
      const request = route.request();
      requests.push({ method: request.method(), url: request.url() });
      if (request.url() === 'https://www.vinted.de/api/v2/users/current') {
        return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      }
      if (request.url() !== 'https://www.vinted.de/member/login/email') return route.abort();
      return route.fulfill({
        contentType: 'text/html',
        body: '<main><h1>Log-in</h1><input name="username"><input name="password" type="password"></main>',
      });
    });
    const page = await context.newPage();
    await page.goto('https://www.vinted.de/member/login/email');
    await assert.rejects(readVintedAccountIdentity(page), {
      name: 'VintedLoginPendingError',
      message: 'Vinted zeigt weiterhin das Anmeldeformular',
    });
    assert.deepEqual(requests, [
      { method: 'GET', url: 'https://www.vinted.de/member/login/email' },
      { method: 'GET', url: 'https://www.vinted.de/api/v2/users/current' },
    ]);
  } finally {
    await browser.close();
  }
});

test('erkennt und sendet einen SMS-Code nur auf der abgefangenen eigenen Testseite', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(
    new URL('../fixtures/vinted-verification.html', import.meta.url),
    'utf8',
  );
  try {
    const page = await browser.newPage();
    const sent: string[] = [];
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://www.vinted.de') return route.abort();
      if (url.pathname === '/member/login/2fa')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      if (url.pathname === '/synthetic-session') {
        sent.push(request.postData() ?? '');
        return route.fulfill({ contentType: 'text/html', body: '<h1>Künstlich bestätigt</h1>' });
      }
      return route.abort();
    });
    await page.goto('https://www.vinted.de/member/login/2fa');
    await assert.rejects(readVintedAccountIdentity(page), {
      name: 'VintedVerificationRequiredError',
    });
    assert.equal(
      await submitVintedVerificationCode(page, '123456', async () => undefined),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.deepEqual(sent, ['code=123456']);
  } finally {
    await browser.close();
  }
});

test('sendet einen vierstelligen Code über das zugehörige Formular ohne Buttonnamen-Annahme', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(
    new URL('../fixtures/vinted-verification-multiple-forms.html', import.meta.url),
    'utf8',
  );
  try {
    const page = await browser.newPage();
    const sent: string[] = [];
    await page.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://www.vinted.de') return route.abort();
      if (url.pathname === '/member/login/2fa')
        return route.fulfill({ contentType: 'text/html', body: fixture });
      if (url.pathname === '/synthetic-session') {
        sent.push(request.postData() ?? '');
        return route.fulfill({ contentType: 'text/html', body: '<h1>Künstlich bestätigt</h1>' });
      }
      return route.abort();
    });
    await page.goto('https://www.vinted.de/member/login/2fa');
    assert.equal(
      await submitVintedVerificationCode(page, '1234', async () => undefined),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.deepEqual(sent, ['code=1234']);
  } finally {
    await browser.close();
  }
});

test('nutzt keinen Submit-Button aus einem fremden Formular', async () => {
  const browser = await chromium.launch({ headless: true });
  const fixture = await readFile(
    new URL('../fixtures/vinted-verification-multiple-forms.html', import.meta.url),
    'utf8',
  );
  try {
    const page = await browser.newPage();
    let submissions = 0;
    await page.route('**/*', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/member/login/2fa')
        return route.fulfill({
          contentType: 'text/html',
          body: fixture.replace('<button type="submit">Anmelden</button>', ''),
        });
      submissions++;
      return route.abort();
    });
    await page.goto('https://www.vinted.de/member/login/2fa');
    assert.equal(
      await submitVintedVerificationCode(page, '1234', async () => undefined),
      'form_unavailable',
    );
    assert.equal(submissions, 0);
  } finally {
    await browser.close();
  }
});
