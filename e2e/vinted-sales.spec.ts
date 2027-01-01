import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  mockMarketplace,
  workspaceId,
  accountIds,
  conversationId,
} from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

for (const [width, theme] of [
  [390, 'light'],
  [1440, 'dark'],
] as const) {
  test.describe(`${width}px`, () => {
    test.use({ hasTouch: width === 390 });

    test(`trennt Vinted-Paketverkauf, Stornierung und Wiederaufnahme bei ${width}px in ${theme} @core-smoke`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await mockMarketplace(page, false, false, false, false, []);
      const imageUrl = 'https://images.example.test/sale.svg';
      await page.route(imageUrl, (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#344b46"/></svg>',
        }),
      );
      let cancellationRelisted = false;
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.route('**/rest/v1/marketplace_visible_account_entries?**', (route) => {
        const query = new URL(route.request().url()).searchParams;
        if (route.request().method() === 'HEAD')
          return route.fulfill({
            headers: {
              'content-range': `0-0/${query.get('kind') === 'eq.sale' ? (cancellationRelisted ? 1 : 2) : 0}`,
            },
            body: '',
          });
        return route.fulfill({ json: null });
      });
      await page.route('**/rest/v1/rpc/marketplace_read_sync_schedule', (route) =>
        route.fulfill({
          json: {
            workspaceId,
            connectionId: route.request().postDataJSON()['p_connection_id'],
            enabled: false,
            intervalMinutes: 15,
            nextDueAt: null,
            lastAttemptAt: null,
            lastSuccessAt: null,
            pausedReason: null,
            retryAfter: null,
            authorizationVersion: 1,
          },
        }),
      );
      await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) => {
        const scope = { workspaceId, connectionId: accountIds[0] };
        const empty = { items: [], total: 0, nextCursor: null };
        return route.fulfill({
          json: {
            ...scope,
            profile: null,
            publications: empty,
            conversations: empty,
            activity: empty,
            sales: {
              items: ['sold', 'cancelled', 'relisted'].map((saleState, index) => ({
                ...scope,
                id: `sale-${index}`,
                imageUrl: index === 1 ? imageUrl : null,
                title:
                  index === 0
                    ? 'Besonders langer verkaufter Artikel mit vielen Angaben und ohne umbrechenden Titel'
                    : `Paket ${index + 1}`,
                saleState: index === 1 && cancellationRelisted ? 'relisted' : saleState,
                occurredAt: '2026-10-21T10:00:00Z',
                itemCount: 6,
                itemIds: ['41', '42', '43', '44', '45', '46'],
                price: 40,
                currency: 'EUR',
                conversationId,
                shipmentStatus: 'Sendung zugestellt',
              })),
              total: 3,
              nextCursor: null,
            },
          },
        });
      });
      await page.goto(`/marketplaces/vinted/sales?connectionId=${accountIds[0]}`);
      const active = page.getByRole('region', { name: 'Aktuelle Verkaufsvorgänge' });
      const history = page.getByRole('region', { name: 'Wieder eingestellte Stornierungen' });
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
      await expect(
        page.getByText('Die Kontodaten konnten nicht sicher zugeordnet werden.', {
          exact: false,
        }),
      ).toHaveCount(0);
      await expect(active.getByRole('heading', { level: 3 })).toHaveText([
        'Besonders langer verkaufter Artikel mit vielen Angaben und ohne umbrechenden Titel',
        'Paket 2',
      ]);
      await expect(active).toContainText('Storniert');
      await expect(page.locator('app-vinted-sales details')).toHaveCount(0);
      await expect(page.getByText('Verkaufsdetails', { exact: true })).toHaveCount(0);
      await expect(history).toHaveCount(0);
      await expect(page.locator('app-vinted-sales')).not.toContainText('Paket 3');
      await expect(
        active.getByRole('link', { name: /^Chat zu .* öffnen$/ }).first(),
      ).toHaveAttribute(
        'href',
        new RegExp(`connectionId=${accountIds[0]}.*conversationId=${conversationId}`),
      );
      await expect(active).not.toContainText('Sendung zugestellt');
      await expect(
        active
          .locator('[data-sale-footer]')
          .first()
          .getByRole('link', { name: /^Chat zu/ }),
      ).toHaveAttribute('aria-label', /Chat zu/);
      const title = active.getByRole('heading', { level: 3 }).first();
      expect(
        await title.evaluate((element) => ({
          truncated: element.scrollWidth > element.clientWidth,
          oneLine: getComputedStyle(element).whiteSpace === 'nowrap',
        })),
      ).toEqual({ truncated: true, oneLine: true });
      await checkSurface(page, 'app-vinted-sales');
      await expect(page.locator('app-vinted-workspace [role=alert]')).toHaveCount(0);
      await screenshot(page, `vinted-sales-${width}-${theme}`);
      await active.getByRole('button', { name: /Artikeldetails zu Paket 2.*Storniert/ }).click();
      const panel = page.getByRole('dialog', { name: 'Artikeldetails' });
      await expect(panel.getByRole('group', { name: 'Artikelfotos' })).toBeVisible();
      await expect(panel.getByRole('link', { name: 'Chat öffnen' })).toBeVisible();
      await checkSurface(page, 'app-vinted-sales [role="dialog"]');
      await panel.getByRole('button', { name: 'Dialog schließen' }).click();
      cancellationRelisted = true;
      await page.reload();
      await expect(active.getByRole('heading', { level: 3 })).toHaveCount(1);
      await expect(page.locator('app-vinted-sales')).not.toContainText('Paket 2');
      await expect(history).toHaveCount(0);
      await checkSurface(page, 'app-vinted-sales');
    });
  });
}

async function checkSurface(page: Page, selector: string) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async (selector) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error('Geprüfte Oberfläche fehlt');
    return (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations;
  }, selector);
  expect(violations).toEqual([]);
  const overflow = await page.evaluate(() => {
    if (document.documentElement.scrollWidth <= innerWidth) return null;
    const offenders: string[] = [];
    for (const el of document.querySelectorAll('*')) {
      const rect = el.getBoundingClientRect();
      if (rect.right > innerWidth + 0.5) {
        offenders.push(
          `${el.tagName}.${el.className} [right=${rect.right.toFixed(1)}, width=${rect.width.toFixed(1)}]`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      offenders: offenders.slice(0, 15),
    };
  });
  expect(overflow).toBeNull();
}

async function screenshot(page: Page, name: string) {
  const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: false });
}
