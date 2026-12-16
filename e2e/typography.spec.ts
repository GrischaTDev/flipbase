import { expect, test, type Page } from '@playwright/test';
import { mockMarketplace } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
async function openDashboard(page: Page) {
  await mockMarketplace(page);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/dashboard');
  await expect(page.locator('main h1')).toBeVisible();
}

test('verwendet die Systemschrift im Verwaltungsbereich und Inter als lokalen Fallback @core-smoke', async ({
  page,
}) => {
  const fontRequests: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'font') fontRequests.push(request.url());
  });
  await openDashboard(page);
  const loaded = await page.evaluate(async () => {
    const faces = await document.fonts.load('450 13px Inter', 'ÄÖÜäöüß €');
    return faces.length;
  });
  expect(loaded).toBeGreaterThan(0);
  // Dieselbe Schriftliste, unterschiedlich geschrieben: Jede Engine setzt die
  // Anführungszeichen um Schriftnamen nach eigener Regel. Firefox meldet
  // `"Inter", …`, Chromium und WebKit `Inter, …`; bei `JetBrains Mono` quotet
  // Chromium, WebKit nicht. Das sagt nichts über die Seite aus, deshalb sind
  // die Anführungszeichen unten überall freigestellt.
  await expect(page.locator('body')).toHaveCSS('font-family', /^"?Inter"?,/);
  await expect(page.getByRole('combobox', { name: 'Plattform filtern' })).toHaveCSS(
    'font-family',
    /^"?-apple-system"?,/,
  );
  await expect(page.locator('[data-kpi] .metric-value').first()).toHaveCSS(
    'font-family',
    /^"?-apple-system"?,/,
  );

  for (const route of [
    '/dashboard',
    '/sales',
    '/purchases',
    '/inventory',
    '/catalog',
    '/accounting',
  ]) {
    // Seiten wie im normalen Gebrauch wechseln, ohne die ganze App pro Abschnitt neu zu starten.
    if (new URL(page.url()).pathname !== route) {
      if (route === '/inventory') {
        // Der direkte Bestandsweg ist kein eigener Eintrag in der Navigation.
        await page.goto(route);
      } else {
        if (route === '/accounting') {
          const finances = page
            .locator('app-sidebar nav')
            .getByRole('button', { name: 'Finanzen', exact: true });
          if ((await finances.getAttribute('aria-expanded')) === 'false') await finances.click();
        }
        await page.locator(`app-sidebar a[href="${route}"]`).first().click();
        await expect(page).toHaveURL(route);
      }
    }
    await expect(page.locator('main h1')).toBeVisible();
    const unexpectedFontElements = await page.evaluate(() => {
      const isVisible = (element: HTMLElement): boolean => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0
        );
      };

      return Array.from(document.querySelectorAll<HTMLElement>('body *'))
        .filter((element) => element.textContent?.trim() && isVisible(element))
        .map((element) => ({
          element: element.tagName.toLowerCase(),
          fontFamily: getComputedStyle(element).fontFamily,
          admin: !!element.closest('app-shell.fb-admin'),
        }))
        .filter(
          ({ fontFamily, admin }) =>
            !(admin ? /^"?-apple-system"?,/ : /^"?Inter"?,/).test(fontFamily),
        );
    });
    expect(unexpectedFontElements, `Unerwartete Schrift auf ${route}`).toEqual([]);
  }

  await page.evaluate(() => {
    const fixture = document.createElement('div');
    fixture.dataset.typographyFixture = 'true';
    fixture.innerHTML = '<code>code</code><pre>pre</pre><kbd>kbd</kbd><samp>samp</samp>';
    document.body.append(fixture);
  });
  const nativeTextElements = page.locator('[data-typography-fixture] :is(code, pre, kbd, samp)');
  await expect(nativeTextElements).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) {
    await expect(nativeTextElements.nth(index)).toHaveCSS('font-family', /^"?Inter"?,/);
  }
  expect(fontRequests.some((url) => url.endsWith('/fonts/inter-variable-4.1.woff2'))).toBe(true);
  expect(fontRequests.every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(
    true,
  );
});
