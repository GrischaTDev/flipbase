import { test, expect, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mockMarketplace } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

async function mockAdministration(page: Page) {
  await mockMarketplace(page);
  const user = {
    user_id: 'u1',
    full_name: 'Lena Hoffmann',
    email: 'lena@example.test',
    registered_at: '2026-09-10',
  };
  const customers = [
    'Lena Hoffmann',
    'Simon Klein',
    'Pauline Schmidt',
    'Nora Schmitz',
    'Hanna Becker',
    'Markus Lindner',
    'Sarah Fischer',
    'Elisa Brandt',
    'Emma Krüger',
    'Nina Lehmann',
    'Luis Berg',
  ].map((full_name, i) => ({
    ...user,
    user_id: 'subscriber' + i,
    full_name,
    email: full_name.toLowerCase().split(' ')[0] + '@example.test',
  }));
  await page.route('**/rest/v1/rpc/list_platform_user_usage', (route) =>
    route.fulfill({
      json: [
        ...customers,
        {
          ...user,
          user_id: 'u2',
          full_name: 'Mia Berg',
          application_status: 'accepted',
          license_status: 'active',
        },
        { ...user, user_id: 'u3', full_name: 'Ella König' },
      ],
    }),
  );
  await page.route('**/rest/v1/rpc/list_platform_beta_lifecycle', (route) =>
    route.fulfill({ json: [{ auth_user_id: 'u2', application_id: 'a2' }] }),
  );
  await page.route('**/rest/v1/beta_applications*', (route) => route.fulfill({ json: [] }));
  let online = false;
  await page.route('**/functions/v1/cloud-billing/partners', (route) => {
    if (!online) return route.fulfill({ status: 404, json: {} });
    return route.fulfill({
      json: {
        customers: Object.fromEntries(
          customers.map((item, index) => [
            item.user_id,
            {
              since: '2026-10-12',
              until: '2027-01-12',
              paid: true,
              plan: ['pro', 'standard', 'ultra'][index % 3],
              status: 'active',
              seats: 3,
              used: 1,
              bookings: [],
              credit: { credits: 1500, planUsed: 10 },
              balance: 0,
            },
          ]),
        ),
        partners: [
          {
            id: 1,
            name: 'Anna Mode',
            handle: 'anna',
            reward_cents: 500,
            hold_days: 14,
            recurring: false,
          },
        ],
        gifts: [],
        invoices: [],
        commissions: [],
        payouts: [],
        plans: ['pro'],
        codes: [],
      },
    });
  });
  return (value: boolean) => {
    online = value;
  };
}

async function checkAccessibility(page: Page) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      })
    ).violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
  );
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const width of [1440, 1024, 390]) {
  test.describe('Kundenverwaltung ' + width + 'px', () => {
    test.use({
      viewport: { width, height: 930 },
      hasTouch: width <= 1024,
      colorScheme: width === 1024 ? 'dark' : 'light',
    });
    test('lädt beide Übersichten nach Ausfall und zeigt Details erst nach Auswahl', async ({
      page,
    }, testInfo) => {
      const online = await mockAdministration(page);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const checkTabs = async (name: string) => {
        const tabs = page.getByRole('group', { name }).getByRole('button');
        const rows = await tabs.evaluateAll((elements) =>
          elements.map((el) => Math.round(el.getBoundingClientRect().top)),
        );
        expect(rows).toHaveLength(4);
        expect(new Set(rows).size).toBe(width === 390 ? 2 : 1);
      };
      await page.goto('/admin/users');
      const list = page.getByRole('region', { name: 'Kundenliste' });
      const fullWidth = async () =>
        expect(
          await list.evaluate((el) =>
            Math.abs(el.clientWidth - el.parentElement!.parentElement!.clientWidth),
          ),
        ).toBeLessThan(5);
      await expect(list.getByRole('alert')).toBeVisible();
      await fullWidth();
      online(true);
      await button('Erneut laden').click();
      await expect(button('Lena Hoffmann')).toBeVisible();
      await fullWidth();
      await checkTabs('Kundengruppen');
      const view = page.locator('[data-data-table-view]');
      await expect(view).toContainText('Alle Status');
      const filters = page.locator('[data-data-table-filters]');
      await expect(filters).toContainText('Alle Tarife');
      await expect(list.locator('[data-table-pager]')).toContainText('1–10 von 11');
      await button('Nächste Seite').click();
      await expect(button('Luis Berg')).toBeVisible();
      await button('Vorherige Seite').click();
      await expect(button('Lena Hoffmann')).toBeVisible();
      if (width === 1440) {
        const nav = page.locator('[data-admin-navigation]');
        await expect(
          nav.getByRole('group', { name: 'Kunden & Vertrieb' }).getByRole('link'),
        ).toHaveCount(2);
        await expect(nav.getByRole('group', { name: 'Anwendung' }).getByRole('link')).toHaveCount(
          3,
        );
        await expect(
          nav.getByRole('group', { name: 'Server & System' }).getByRole('link'),
        ).toHaveCount(2);
      }
      await checkAccessibility(page);
      if (process.env['RESPONSIVE_SCREENSHOT_DIR'])
        await page.screenshot({ path: testInfo.outputPath('list.png') });
      if (width <= 1024) await button('Lena Hoffmann').tap();
      else await button('Lena Hoffmann').click();
      const details = page.getByRole(width === 1440 ? 'complementary' : 'dialog', {
        name: 'Kundendetails',
      });
      await expect(details.getByText('lena@example.test')).toBeVisible();
      if (process.env['RESPONSIVE_SCREENSHOT_DIR'])
        await page.screenshot({ path: testInfo.outputPath('details.png'), animations: 'disabled' });
      if (width === 1440) await button('Kundendetails schließen').click();
      else await page.keyboard.press('Escape');
      await expect(details).toHaveCount(0);
      await fullWidth();
      for (const group of ['Kostenlose Beta', 'Bewerbungen', 'Ohne Abo']) {
        await button(group).click();
        await expect(view).toContainText('Alle Status');
        await expect(page.locator('[data-data-table-search]')).toBeVisible();
        if (group === 'Kostenlose Beta') await expect(button('Mia Berg')).toBeVisible();
        if (group === 'Ohne Abo') await expect(button('Ella König')).toBeVisible();
        if (group === 'Bewerbungen')
          await expect(page.locator('[data-data-table-settings]')).toBeVisible();
      }
      online(false);
      await page.goto('/admin/partners');
      await expect(button('Erneut laden')).toBeVisible();
      online(true);
      await button('Erneut laden').click();
      await expect(page.getByText('Anna Mode', { exact: true })).toBeVisible();
      await checkTabs('Partnerverwaltung');
      await button('Empfehlungen').click();
      await expect(view).toContainText('Alle Partner');
      await expect(filters).toContainText('Alle Monate');
      await expect(page.locator('[data-data-table-filters]')).toContainText('CSV exportieren');
      await checkAccessibility(page);
    });
  });
}
