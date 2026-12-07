import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { submitVintedRegistration } from '../../src/vinted-browser-registration.ts';

for (const [language, submitLabel] of [
  ['German', 'Weiter'],
  ['English', 'Continue'],
] as const)
  test(`fills the registration once on a ${language} page, keeps the newsletter off and accepts the terms`, async () => {
    const browser = await chromium.launch({ headless: true });
    const fixture = (
      await readFile(new URL('../fixtures/vinted-registration.html', import.meta.url), 'utf8')
    )
      .replace('>Weiter</button>', `>${submitLabel}</button>`)
      // Wie bei Vinted: ein weiterer Knopf im Formular, der nichts absendet.
      .replace(
        '<input name="password" type="password" placeholder="Passwort" />',
        '<input name="password" type="password" placeholder="Passwort" /><button type="button">Show password</button>',
      );
    try {
      const page = await browser.newPage();
      const submissions: URLSearchParams[] = [];
      await page.route('**/*', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/member/register/email')
          return route.fulfill({
            contentType: 'text/html',
            body: fixture.replace(
              '<body>',
              `<body><section style="position:fixed;inset:0;background:white;z-index:999"><button id="onetrust-reject-all-handler" onclick="this.parentElement.remove()">Notwendige auswählen</button></section>`,
            ),
          });
        if (path === '/synthetic-registration') {
          submissions.push(new URLSearchParams(route.request().postData() ?? ''));
          return route.fulfill({ contentType: 'text/html', body: '<h1>Gesendet</h1>' });
        }
        return route.abort();
      });
      assert.equal(
        await submitVintedRegistration(page, {
          username: 'synthetic1',
          email: 'synthetic@example.com',
          password: 'secret12',
          termsAccepted: true,
        }),
        'submitted',
      );
      await page.waitForURL('https://www.vinted.de/synthetic-registration');
      assert.equal(submissions.length, 1);
      const sent = submissions[0]!;
      assert.equal(sent.get('login'), 'synthetic1');
      assert.equal(sent.get('email'), 'synthetic@example.com');
      assert.equal(sent.get('password'), 'secret12');
      assert.equal(sent.get('agreeRules'), 'on');
      assert.equal(sent.has('subscribeToNewsletter'), false);
    } finally {
      await browser.close();
    }
  });
