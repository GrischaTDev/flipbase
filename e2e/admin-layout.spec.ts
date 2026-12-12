import { test as previewTest } from '@playwright/test';
import axe from 'axe-core';
import { mockMarketplace } from './support/marketplace-account-fixture';
import { expect, openDashboard, test } from './support/fixtures';

/**
 * Wie viele Pixel die Seite breiter ist als der Platz, den sie hat. Null heißt:
 * kein seitlicher Überlauf.
 *
 * Bewusst gegen `clientWidth` und nicht gegen die eingestellte Fensterbreite:
 * WebKit blendet auf diesen Seiten eine klassische Bildlaufleiste ein und
 * nimmt damit sechs Pixel weg. Gegen die Fensterbreite gemessen sähe das wie
 * ein Layoutfehler aus, obwohl nichts seitlich hinausragt.
 */
const horizontalOverflow = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

test('begrenzt Datenansichten auf breiten Bildschirmen ohne seitlichen Seitenüberlauf', async ({
  page,
}) => {
  await page.setViewportSize({ width: 2560, height: 1080 });
  await openDashboard(page);
  for (const route of ['/dashboard', '/purchases', '/inventory', '/sales']) {
    await page.goto(route);
    await expect(page.locator('main h1')).toBeVisible();
    const content = page.locator('[data-page-content]');
    await expect(content).toHaveCSS('max-width', '1408px');
    expect((await content.boundingBox())!.width).toBe(1408);
    expect(await page.evaluate(horizontalOverflow)).toBe(0);
  }
});

// Eine Prüfung je Breite statt aller fünf in einem Test: Zwanzig Seitenaufrufe
// hintereinander sprengen in Firefox das 30-Sekunden-Limit eines Tests, und
// beim Abbruch war nicht erkennbar, welche Breite klemmt. Getrennt läuft jede
// Breite in ihrem eigenen Zeitfenster und benennt sich im Fehlerfall selbst.
for (const width of [390, 768, 1024, 1100, 1280]) {
  test(`hält Datenansichten bei ${width}px im Fenster`, async ({ page }) => {
    await openDashboard(page);
    await page.setViewportSize({ width, height: 900 });
    for (const route of ['/dashboard', '/purchases', '/inventory', '/sales']) {
      await page.goto(route);
      await expect(page.locator('main h1')).toBeVisible();
      await expect
        .poll(() => page.evaluate(horizontalOverflow), {
          message: `${route}: ${width}px`,
        })
        .toBe(0);
    }
  });
}

previewTest.describe('Einheitliche Seitenbreite', () => {
  previewTest.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

  for (const theme of ['light', 'dark'] as const) {
    previewTest(
      `wendet Layoutwahl, Seitenwechsel und gespeicherte Breite an ${theme} @core-smoke`,
      async ({ page }) => {
        await page.setViewportSize({ width: 2560, height: 1080 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await mockMarketplace(page);
        await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
        await page.goto('/marketplaces/overview');
        const content = page.locator('[data-page-content]');
        await expect(page.locator('main h1')).toBeVisible();
        await expect(content).toHaveCSS('max-width', '1408px');
        expect((await content.boundingBox())!.width).toBe(1408);
        await page.getByRole('button', { name: 'Benutzermenü öffnen' }).click();
        const layout = page.getByRole('group', { name: 'Layout', exact: true });
        await expect(layout.getByRole('button', { name: 'Normal', exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await page.evaluate(axe.source);
        expect(
          await page.evaluate(
            async () =>
              (await (window as unknown as { axe: typeof axe }).axe.run('#header-user-menu'))
                .violations,
          ),
        ).toEqual([]);
        await expect(layout.getByRole('button', { name: 'Schmal', exact: true })).toHaveCount(0);
        const defaultPadding = await content
          .locator('..')
          .evaluate((node) => parseFloat(getComputedStyle(node).paddingInlineStart));
        await layout.getByRole('button', { name: 'Volle Breite', exact: true }).click();
        await expect(content).toHaveCSS('max-width', 'none');
        expect((await content.boundingBox())!.width).toBeGreaterThan(2100);
        await expect
          .poll(() =>
            content
              .locator('..')
              .evaluate((node) => parseFloat(getComputedStyle(node).paddingInlineStart)),
          )
          .toBeGreaterThan(defaultPadding);
        await page.keyboard.press('Escape');
        await page.getByRole('link', { name: 'Übersicht', exact: true }).first().click();
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(content).toHaveCSS('max-width', 'none');
        await page.reload();
        await expect(content).toHaveCSS('max-width', 'none');
        await page.goto('/marketplaces/overview');
        await expect(content).toHaveCSS('max-width', 'none');
        const overview = content.locator('app-marketplace-overview > div');
        expect((await overview.boundingBox())!.width).toBeGreaterThan(2100);
        await page.keyboard.press('Escape');
        expect(await page.evaluate(horizontalOverflow)).toBe(0);
      },
    );
  }

  // Unabhängige Seiten teilen sich kein Zeitbudget für zwölf vollständige App-Starts.
  for (const route of [
    '/marketplaces/vinted/accounts',
    '/vinted-bot',
    '/vinted-bot/favorites',
    '/marketplaces/ebay/listings',
    '/expenses',
    '/accounting',
    '/analytics',
    '/dashboard',
    '/purchases',
    '/catalog?view=stock',
    '/sales',
  ]) {
    previewTest(`hält ${route} im gemeinsamen Rahmen @core-smoke`, async ({ page }) => {
      await page.setViewportSize({ width: 2560, height: 1080 });
      await mockMarketplace(page);
      await page.goto(route);
      const target = route.replace(/^\/vinted-bot/, '/marketplaces/vinted/feed');
      await expect(page).toHaveURL(new URL(target, page.url()).href);
      await expect(page.locator('main h1').first()).toBeVisible();
      const content = page.locator('[data-page-content]');
      await expect(content).toHaveCSS('max-width', '1408px');
      expect((await content.boundingBox())!.width).toBe(1408);
      expect(await page.evaluate(horizontalOverflow)).toBe(0);
    });
  }

  // Seitenbreite gehört an den Desktop: Handy und Tablet (Touch) sowie schmale Fenster blenden sie aus.
  for (const { width, height, touch } of [
    { width: 320, height: 900, touch: true },
    { width: 390, height: 900, touch: true },
    { width: 768, height: 1024, touch: true },
    { width: 1180, height: 820, touch: true },
    { width: 900, height: 900, touch: false },
  ]) {
    previewTest(
      `blendet die Layoutwahl bei ${width}px ${touch ? 'per Touch' : 'mit Maus'} aus @core-smoke`,
      async ({ browser }) => {
        const context = await browser.newContext({
          viewport: { width, height },
          hasTouch: touch,
          isMobile: touch,
          storageState: { cookies: [], origins: [] },
          serviceWorkers: 'block',
        });
        const page = await context.newPage();
        try {
          await mockMarketplace(page);
          await page.goto('/marketplaces/overview');
          await expect(page.locator('main h1')).toBeVisible();
          const menuButton = page.getByRole('button', { name: 'Benutzermenü öffnen' });
          if (touch) await menuButton.tap();
          else await menuButton.click();
          const profileMenu = page.locator('#header-user-menu');
          await expect(
            profileMenu.getByRole('group', { name: 'Sprache', exact: true }),
          ).toBeVisible();
          await expect(profileMenu.locator('[data-header-layout-settings]')).toBeHidden();
          await expect(profileMenu.getByRole('group', { name: 'Layout', exact: true })).toHaveCount(
            0,
          );
          expect(await page.evaluate(horizontalOverflow)).toBe(0);
        } finally {
          await context.close();
        }
      },
    );
  }
});
