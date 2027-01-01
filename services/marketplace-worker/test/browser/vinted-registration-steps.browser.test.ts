import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firefox, type Page } from 'playwright';
import { submitVintedRegistrationStep } from '../../src/vinted-browser-registration-steps.ts';

// Nachbildungen der am 07.12.2026 aus Vinteds Seitendateien gelesenen Felder.
const emailCodePage = `<!doctype html><form method="post" action="/synthetic-session">
  <p id="email-code-description">Code aus der E-Mail</p>
  <input name="code" inputmode="numeric" autocomplete="one-time-code" aria-label="Code">
  <button type="submit">Verify</button></form>`;
const smsCodePage = `<!doctype html><div>
  <input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="one-time-code"
    style="position:absolute;opacity:0;width:1px;height:1px">
  <span>_</span><span>_</span><span>_</span><span>_</span></div>
  <script>
    document.getElementById('pin').addEventListener('input', (event) => {
      if (event.target.value.length === 4)
        fetch('/synthetic-session', { method: 'POST', body: 'pin=' + event.target.value });
    });
  </script>`;
const phonePage = `<!doctype html><div>
  <div data-testid="phone-number-prefix">+49</div>
  <input name="number" id="number" inputmode="numeric" type="text" data-testid="phone-number">
  <button type="button">Continue</button></div>`;

async function openFixture(page: Page, body: string, sent: string[]) {
  await page.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'https://www.vinted.de') return route.abort();
    if (url.pathname === '/users/verification/synthetic')
      return route.fulfill({ contentType: 'text/html', body });
    if (url.pathname === '/synthetic-session') {
      sent.push(request.postData() ?? '');
      return route.fulfill({ contentType: 'text/html', body: '<h1>Künstlich bestätigt</h1>' });
    }
    return route.abort();
  });
  await page.goto('https://www.vinted.de/users/verification/synthetic');
}

test('sendet den E-Mail-Code über das Formular mit Absendeknopf', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const sent: string[] = [];
    await openFixture(page, emailCodePage, sent);
    assert.equal(
      await submitVintedRegistrationStep(page, 'code', '654321', async () => undefined),
      'submitted',
    );
    await page.waitForURL('https://www.vinted.de/synthetic-session');
    assert.deepEqual(sent, ['code=654321']);
  } finally {
    await browser.close();
  }
});

test('trägt den SMS-Code in das überlagerte Codefeld ein, das selbst absendet', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const sent: string[] = [];
    await openFixture(page, smsCodePage, sent);
    // Das Feld sendet beim Eintippen selbst ab; die Antwort kann vor dem Rückgabewert da sein.
    const [, result] = await Promise.all([
      page.waitForResponse('https://www.vinted.de/synthetic-session'),
      submitVintedRegistrationStep(page, 'code', '4321', async () => undefined),
    ]);
    assert.equal(result, 'submitted');
    assert.deepEqual(sent, ['pin=4321']);
  } finally {
    await browser.close();
  }
});

test('trägt die Telefonnummer ein und überlässt die Bestätigung ohne Formularknopf der Person', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const sent: string[] = [];
    await openFixture(page, phonePage, sent);
    assert.equal(
      await submitVintedRegistrationStep(page, 'phone_number', '1701234567', async () => undefined),
      'filled',
    );
    assert.equal(await page.locator('#number').inputValue(), '1701234567');
    assert.deepEqual(sent, []);
  } finally {
    await browser.close();
  }
});

test('lehnt ungültige Werte, fremde Seiten und fehlende Felder ohne Eingabe ab', async () => {
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const sent: string[] = [];
    await openFixture(page, phonePage, sent);
    assert.equal(
      await submitVintedRegistrationStep(page, 'code', '12ab', async () => undefined),
      'form_unavailable',
    );
    assert.equal(
      await submitVintedRegistrationStep(page, 'code', '1234', async () => undefined),
      'form_unavailable',
    );
    await page.goto('about:blank');
    await page.setContent(emailCodePage);
    assert.equal(
      await submitVintedRegistrationStep(page, 'code', '1234', async () => undefined),
      'form_unavailable',
    );
    assert.deepEqual(sent, []);
  } finally {
    await browser.close();
  }
});
