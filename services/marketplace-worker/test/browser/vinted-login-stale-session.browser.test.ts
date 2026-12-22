import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type BrowserContext } from 'playwright';
import { submitVintedLogin } from '../../src/vinted-browser-login.ts';

const credentials = { username: 'synthetic', password: 'synthetic' };

/** Vinted leitet mit abgelehnten Anmeldedaten auf eine Erneuerungsseite um, die nie fertig lädt. */
async function fixture(
  context: BrowserContext,
  options: { clientRedirect?: boolean; alwaysRefresh?: boolean } = {},
) {
  let submissions = 0,
    loginRequests = 0;
  const page = await context.newPage();
  await context.addCookies(
    ['access_token_web', 'refresh_token_web', 'anon_id'].map((name) => ({
      name,
      value: 'stale',
      domain: '.vinted.de',
      path: '/',
    })),
  );
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const fulfill = (status: number, body: string, headers: Record<string, string> = {}) =>
      route.fulfill({
        status,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          ...headers,
        },
        body,
      });
    if (url.origin !== 'https://www.vinted.de') return fulfill(404, '');
    if (url.pathname === '/session-refresh')
      return fulfill(200, '<div role="progressbar">Lädt</div>');
    if (url.pathname === '/fixture/login') {
      submissions++;
      return fulfill(200, '{"ok":true}', { 'content-type': 'application/json' });
    }
    if (url.pathname !== '/member/login/email') return fulfill(404, '');
    loginRequests++;
    // Der Netzwerkstack ergänzt Cookie-Header erst nach der Request-Interception.
    const cookies = await context.cookies(url.href);
    const stale =
      options.alwaysRefresh ||
      cookies.some(({ name }) => name === 'access_token_web' || name === 'refresh_token_web');
    const target = '/session-refresh?ref_url=%2Fmember%2Flogin%2Femail';
    // Beim HTTP-302-Folgeabruf greift Playwrights Route nicht. Refresh bleibt komplett lokal.
    if (stale && !options.clientRedirect) return fulfill(200, '', { refresh: '0;url=' + target });
    return fulfill(
      200,
      stale
        ? `<script>setTimeout(() => { location.href = '${target}'; }, 50);</script>`
        : `<form onsubmit="event.preventDefault();fetch('/fixture/login',{method:'POST'})"><input name="username"><input name="password" type="password"><button type="submit">Weiter</button></form>`,
    );
  });
  return { page, submissions: () => submissions, loginRequests: () => loginRequests };
}

for (const clientRedirect of [false, true])
  test(`discards rejected Vinted tokens once and reaches the login form (${clientRedirect ? 'client' : 'server'} redirect)`, async () => {
    const browser = await firefox.launch();
    try {
      const context = await browser.newContext(),
        f = await fixture(context, { clientRedirect });
      const page = f.page;
      const loginResponse = page.waitForResponse('**/fixture/login');
      await Promise.all([
        submitVintedLogin(page, credentials).then((result) => assert.equal(result, 'submitted')),
        loginResponse,
      ]);
      assert.equal(f.submissions(), 1);
      assert.equal(f.loginRequests(), 2);
      const names = (await context.cookies('https://www.vinted.de')).map((cookie) => cookie.name);
      // Nur die abgelehnte Anmeldung wird verworfen; Geräte- und Schutzcookies bleiben.
      assert.equal(names.includes('anon_id'), true);
      assert.equal(
        names.some((name) => name.endsWith('_token_web')),
        false,
      );
    } finally {
      await browser.close();
    }
  });

test('stops after one retry when Vinted keeps redirecting and never submits credentials', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext(),
      f = await fixture(context, { alwaysRefresh: true });
    const page = f.page;
    assert.equal(await submitVintedLogin(page, credentials), 'form_unavailable');
    assert.equal(f.loginRequests(), 2);
    assert.equal(f.submissions(), 0);
  } finally {
    await browser.close();
  }
});

test('does not discard tokens when authority was revoked', async () => {
  const browser = await firefox.launch();
  try {
    const context = await browser.newContext(),
      f = await fixture(context);
    const page = f.page;
    let checks = 0;
    assert.equal(
      await submitVintedLogin(page, credentials, async () => {
        if (++checks > 2) throw new Error('revoked');
      }),
      'form_unavailable',
    );
    assert.equal(f.loginRequests(), 1);
    const names = (await context.cookies('https://www.vinted.de')).map((cookie) => cookie.name);
    assert.equal(names.includes('access_token_web') && names.includes('refresh_token_web'), true);
  } finally {
    await browser.close();
  }
});

for (const state of ['challenge', 'verification'] as const) {
  test(`preserves the pending ${state} when it appears during session recovery authorization`, async () => {
    const browser = await firefox.launch();
    try {
      const context = await browser.newContext();
      const f = await fixture(context);
      const page = f.page;
      const initialCookies = await context.cookies();
      let initialFormUnavailable = false;
      const result = await submitVintedLogin(
        page,
        credentials,
        async () => {
          // Die Weiterleitung kann vor oder nach der ersten Formularprüfung stattfinden.
          if (!initialFormUnavailable || new URL(page.url()).pathname !== '/session-refresh')
            return;
          await page.evaluate((nextState) => {
            if (nextState === 'challenge') {
              document.body.innerHTML = '<h1>Are you human?</h1>';
            } else {
              history.replaceState(null, '', '/member/login/2fa');
              document.body.innerHTML = '<input name="code" autocomplete="one-time-code">';
            }
          }, state);
        },
        (event) => {
          if (event.outcome === 'form_unavailable') initialFormUnavailable = true;
        },
      );
      assert.equal(
        result,
        state === 'challenge' ? 'interaction_required' : 'verification_required',
      );
      assert.equal(f.loginRequests(), 1);
      assert.equal(f.submissions(), 0);
      assert.deepEqual(await context.cookies(), initialCookies);
      assert.equal(
        new URL(page.url()).pathname,
        state === 'challenge' ? '/session-refresh' : '/member/login/2fa',
      );
    } finally {
      await browser.close();
    }
  });
}
