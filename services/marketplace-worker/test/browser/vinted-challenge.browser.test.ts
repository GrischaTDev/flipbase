import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { hasVisibleVintedChallenge } from '../../src/vinted-browser-challenge.ts';
import {
  submitVintedLogin,
  type VintedLoginDiagnosticEvent,
} from '../../src/vinted-browser-login.ts';
import {
  readVintedAccountIdentity,
  readVintedIdentityStatus,
  VintedLoginRejectedError,
  VintedLoginPendingError,
} from '../../src/vinted-browser-reader.ts';
import { submitVintedVerificationCode } from '../../src/vinted-browser-verification.ts';

test('detects visible human-check frames and text while ignoring hidden widgets and scripts', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.abort());
    for (const body of [
      '<script>const captcha = "datadome geetest challenge";</script><p>Challenge accepted</p>',
      '<iframe hidden src="https://geo.captcha-delivery.com/captcha/"></iframe>',
      '<section style="opacity:0"><p>Bist du ein Mensch?</p></section>',
      '<p hidden>Verify you are human</p>',
      '<iframe src="https://normal.example/challenge/"></iframe>',
    ]) {
      await page.setContent(body);
      assert.equal(await hasVisibleVintedChallenge(page), false);
    }
    for (const body of [
      '<iframe src="https://geo.captcha-delivery.com/captcha/"></iframe>',
      '<h1>Bist du ein Mensch?</h1>',
      '<p>Verify you are human</p>',
      '<h1>Deine Sitzung wurde blockiert</h1>',
      '<p>Your session has been blocked</p>',
      '<div role="slider" aria-label="Slide to verify" style="width:200px;height:30px"></div>',
    ]) {
      await page.setContent(body);
      assert.equal(await hasVisibleVintedChallenge(page), true);
    }
  } finally {
    await browser.close();
  }
});

test('reports a human check before waiting for absent login controls or submitting credentials', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let posts = 0;
    await page.route('**/*', (route) => {
      if (route.request().method() === 'POST') posts++;
      return route.fulfill({ contentType: 'text/html', body: '<h1>Are you human?</h1>' });
    });
    assert.equal(
      await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
      'interaction_required',
    );
    assert.equal(posts, 0);
  } finally {
    await browser.close();
  }
});

for (const step of ['login', 'sms'] as const) {
  test(`detects a delayed human check after one explicit ${step} submission without identity fetch or retry`, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      let submissions = 0;
      let identityFetches = 0;
      const loginForm =
        '<input name="username"><input name="password" type="password"><button type="submit">Weiter</button>';
      const smsForm =
        '<input name="code" autocomplete="one-time-code"><button type="submit">Bestätigen</button>';
      await page.route('**/*', (route) => {
        if (new URL(route.request().url()).pathname === '/api/v2/users/current') {
          identityFetches++;
          return route.fulfill({ status: 401 });
        }
        return route.fulfill({
          contentType: 'text/html',
          body: `<meta charset="utf-8"><form>${step === 'login' ? loginForm : smsForm}</form><script>
            document.querySelector('form').onsubmit = (event) => {
              event.preventDefault(); window.submissions = (window.submissions || 0) + 1;
              setTimeout(() => { document.body.innerHTML = '<h1>Bist du ein Mensch?</h1>'; }, 300);
            };
          </script>`,
        });
      });
      if (step === 'login') {
        // Die Anmeldung prüft nach dem einzigen Absenden kurz nach und meldet die Sperre sofort.
        assert.equal(
          await submitVintedLogin(page, { username: 'synthetic', password: 'synthetic' }),
          'interaction_required',
        );
      } else {
        await page.goto('https://www.vinted.de/member/login/2fa');
        assert.equal(
          await submitVintedVerificationCode(page, '123456', async () => undefined),
          'submitted',
        );
      }
      await page.getByRole('heading', { name: 'Bist du ein Mensch?' }).waitFor();
      submissions = await page.evaluate(() => Reflect.get(window, 'submissions') as number);
      await assert.rejects(readVintedAccountIdentity(page), {
        name: 'VintedInteractionRequiredError',
      });
      assert.equal(submissions, 1);
      assert.equal(identityFetches, 0);
    } finally {
      await browser.close();
    }
  });
}

test('erkennt nur sichtbare Ablehnungen im Anmeldeformular, auch bei einer Gastantwort', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let status = 401;
    await page.route('**/*', (route) =>
      new URL(route.request().url()).pathname === '/api/v2/users/current'
        ? route.fulfill({ status, json: { code: 106, message_code: 'access_denied' } })
        : route.fulfill({ contentType: 'text/html', body: '<main></main>' }),
    );
    await page.goto('https://www.vinted.de/member/login/email');
    await page.setContent('<p hidden>Falsches Passwort</p><a>Passwort vergessen?</a>');
    await assert.rejects(readVintedAccountIdentity(page), VintedLoginPendingError);
    for (const notice of [
      'Ungültiger Benutzername oder Passwort',
      'E-Mail-Adresse oder Passwort ist falsch.',
      'Invalid username or password',
      'Mitgliedsname oder<br>Passwort ist falsch.',
    ]) {
      await page.setContent(`<p role="alert">${notice}</p>`);
      await assert.rejects(readVintedAccountIdentity(page), VintedLoginRejectedError);
    }
    status = 403;
    await page.setContent('<p>Bitte melde dich an.</p>');
    assert.equal(await readVintedAccountIdentity(page), null);
    await page.setContent('<p>Ungültiger Mitgliedsname oder Passwort</p>');
    await assert.rejects(readVintedAccountIdentity(page), VintedLoginRejectedError);
    assert.equal(await readVintedIdentityStatus(page), 'forbidden');
  } finally {
    await browser.close();
  }
});

for (const scenario of ['authenticated', 'pending', 'rejected', 'invalid', 'forbidden'] as const) {
  test(`checks the account API before a remaining login form: ${scenario}`, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      let identityFetches = 0;
      let submissions = 0;
      await page.route('**/*', (route) => {
        const request = route.request();
        if (request.method() !== 'GET') submissions++;
        if (new URL(request.url()).pathname === '/api/v2/users/current') {
          identityFetches++;
          return route.fulfill({
            status:
              scenario === 'pending' || scenario === 'rejected'
                ? 401
                : scenario === 'forbidden'
                  ? 403
                  : 200,
            contentType: 'application/json',
            body: JSON.stringify(
              scenario === 'invalid'
                ? { user: { id: 0 } }
                : { user: { id: 12345, login: 'fixture' } },
            ),
          });
        }
        return route.fulfill({
          contentType: 'text/html',
          body: '<meta charset="utf-8"><input name="password" type="password"><p>Ungültiger Mitgliedsname oder Passwort</p>',
        });
      });
      await page.goto('https://www.vinted.de/member/login/email');
      if (scenario === 'authenticated') {
        assert.deepEqual(await readVintedAccountIdentity(page), {
          id: '12345',
          username: 'fixture',
        });
      } else if (scenario === 'pending' || scenario === 'rejected') {
        if (scenario === 'pending')
          await page.locator('p').evaluate((paragraph) => paragraph.remove());
        await assert.rejects(readVintedAccountIdentity(page), {
          name: scenario === 'pending' ? 'VintedLoginPendingError' : 'Error',
          message:
            scenario === 'pending'
              ? 'Vinted zeigt weiterhin das Anmeldeformular'
              : 'Vinted hat die Zugangsdaten abgelehnt',
        });
      } else {
        assert.equal(await readVintedAccountIdentity(page), null);
      }
      assert.equal(identityFetches, 1);
      assert.equal(submissions, 0);
    } finally {
      await browser.close();
    }
  });
}

test('distinguishes blocked sessions before vs after login submission with exact submission counts', async () => {
  const browser = await chromium.launch({ headless: true });
  const loginForm =
    '<input name="username"><input name="password" type="password"><button type="submit">Weiter</button>';
  try {
    for (const variant of [
      {
        name: 'blocked_frame_before_form',
        body: '<iframe src="https://geo.captcha-delivery.com/captcha/?t=bv"></iframe>',
      },
      {
        name: 'blocked_text_before_form',
        body: '<meta charset="utf-8"><h1>Deine Sitzung wurde blockiert</h1><p>Deaktiviere VPN oder Proxy.</p>',
      },
    ]) {
      const page = await browser.newPage();
      let posts = 0;
      let identityFetches = 0;
      const diagnostics: VintedLoginDiagnosticEvent[] = [];
      await page.route('**/*', (route) => {
        if (route.request().method() === 'POST') posts++;
        if (new URL(route.request().url()).pathname === '/api/v2/users/current') {
          identityFetches++;
          return route.fulfill({ status: 401 });
        }
        return route.fulfill({ contentType: 'text/html', body: variant.body });
      });
      assert.equal(
        await submitVintedLogin(
          page,
          { username: 'synthetic', password: 'synthetic' },
          undefined,
          (event) => diagnostics.push(event),
        ),
        'interaction_required',
        variant.name,
      );
      assert.equal(posts, 0, variant.name);
      assert.equal(diagnostics.length, 1, variant.name);
      assert.equal(diagnostics[0]?.phase, 'goto_login', variant.name);
      assert.equal(diagnostics[0]?.submissionAttempts, 0, variant.name);
      assert.equal(diagnostics[0]?.submissionStarted, false, variant.name);
      assert.equal(diagnostics[0]?.responseConfirmed, true, variant.name);
      await assert.rejects(readVintedAccountIdentity(page), {
        name: 'VintedInteractionRequiredError',
      });
      assert.equal(identityFetches, 0, variant.name);
      await page.close();
    }

    const page = await browser.newPage();
    let identityFetches = 0;
    const diagnostics: VintedLoginDiagnosticEvent[] = [];
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).pathname === '/api/v2/users/current') {
        identityFetches++;
        return route.fulfill({ status: 401 });
      }
      return route.fulfill({
        contentType: 'text/html',
        body: `<meta charset="utf-8"><form>${loginForm}</form><script>
          document.querySelector('form').onsubmit = (event) => {
            event.preventDefault();
            window.submissions = (window.submissions || 0) + 1;
            setTimeout(() => {
              document.body.innerHTML = '<h1>Deine Sitzung wurde blockiert</h1>';
            }, 150);
          };
        </script>`,
      });
    });
    assert.equal(
      await submitVintedLogin(
        page,
        { username: 'synthetic', password: 'synthetic' },
        undefined,
        (event) => diagnostics.push(event),
      ),
      'interaction_required',
    );
    assert.deepEqual(
      diagnostics.map((event) => event.phase),
      ['submit_started', 'post_submit'],
    );
    assert.equal(diagnostics[0]?.attemptId, diagnostics[1]?.attemptId);
    assert.deepEqual(
      diagnostics.map((event) => event.outcome),
      ['unknown', 'interaction_required'],
    );
    for (const diagnostic of diagnostics) {
      assert.equal(diagnostic.submissionAttempts, 1);
      assert.equal(diagnostic.submissionStarted, true);
    }
    // Erst die nach dem Absenden sichtbare Sperre bestätigt eine Antwort der Seite.
    assert.deepEqual(
      diagnostics.map((event) => [event.responseConfirmed, event.challengeDetected]),
      [
        [false, false],
        [true, true],
      ],
    );
    await page.getByRole('heading', { name: 'Deine Sitzung wurde blockiert' }).waitFor();
    assert.equal(await page.evaluate(() => Reflect.get(window, 'submissions') as number), 1);
    await assert.rejects(readVintedAccountIdentity(page), {
      name: 'VintedInteractionRequiredError',
    });
    assert.equal(identityFetches, 0);
    await page.close();
  } finally {
    await browser.close();
  }
});
