import { test, expect, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mockMarketplace } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

async function mockAdministration(page: Page) {
  await mockMarketplace(page);
  let firstCloudDetails = true;
  await page.route('**/marketplace-browser/admin/cloud-accounts', (route) => {
    const { accountId } = route.request().postDataJSON();
    if (accountId === 'u3' && firstCloudDetails) {
      firstCloudDetails = false;
      return route.fulfill({ status: 503, json: {} });
    }
    const active = { accounts: 2, activeIps: 1, totalIps: 2 };
    if (!accountId)
      return route.fulfill({
        json: {
          customers: [
            { id: 'u3', accounts: 2 },
            { id: 'subscriber0', accounts: 1 },
          ],
        },
      });
    return route.fulfill({
      json:
        accountId === 'u3'
          ? {
              ...active,
              addresses: [
                {
                  ip: '192.0.2.21',
                  status: 'active',
                  accounts: [
                    { name: 'Store A', status: 'connected' },
                    { name: 'Store B', status: 'connected' },
                  ],
                },
                {
                  ip: '192.0.2.22',
                  status: 'retired',
                  accounts: [{ name: 'Store C', status: 'banned' }],
                },
              ],
            }
          : {
              accounts: 1,
              activeIps: 1,
              totalIps: 1,
              addresses: [
                {
                  ip: '192.0.2.23',
                  status: 'active',
                  accounts: [{ name: 'Store D', status: 'connected' }],
                },
              ],
            },
    });
  });
  const user = {
    user_id: 'u1',
    workspace_id: 'space-1',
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
        { ...user, user_id: 'u3', full_name: 'Ella König', email: 'ella@example.test' },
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
              bookings:
                index === 0
                  ? [
                      { quantity: 1, gift: false },
                      { quantity: 1, gift: true },
                    ]
                  : [],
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
        commissions: [
          {
            id: 21,
            partner_id: 1,
            stripe_code_id: 'promo1',
            account_id: 'subscriber0',
            paid_at: '2026-10-12',
            available_at: '2026-10-26',
            first_order: true,
            reward_cents: 500,
            state: 'paid',
          },
        ],
        payouts: [
          {
            id: 1,
            partner_id: 1,
            paid_at: '2026-10-26',
            receipt_ids: [21],
            correction_ids: [],
            paid_cents: 500,
          },
        ],
        plans: ['pro'],
        codes: [
          {
            id: 10,
            partner_id: 1,
            stripe_code_id: 'promo1',
            code: 'ANNA10',
            plan_keys: ['pro'],
            percent_off: 10,
            active: true,
            duration_months: 1,
          },
        ],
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

test('Proxy-IPs bleiben in beiden Designs kundengefiltert und buchen nur nach Bestätigung', async ({
  page,
}, testInfo) => {
  const online = await mockAdministration(page);
  online(true);
  const writes: string[] = [];
  const ip = {
    owner: 'u3',
    capacity: 3,
    created: '2026-12-01',
    expires: '2099-12-31',
    enabled: true,
    managed: true,
    retired: false,
    busy: false,
    renewal: false,
    accounts: [],
  };
  await page.route('**/marketplace-browser/admin/proxy-ips', (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'list')
      return route.fulfill({
        json: {
          canBuy: true,
          canManage: true,
          history: [],
          ips: [
            { ...ip, id: 4, address: '192.0.2.4' },
            {
              ...ip,
              id: 3,
              address: '192.0.2.3',
              accounts: [
                { id: 'one', name: 'Store A', status: 'connected', movable: true },
                { id: 'two', name: 'Store B', status: 'banned', movable: false },
              ],
            },
            { ...ip, id: 2, address: '192.0.2.2', owner: 'u2' },
          ],
        },
      });
    if (body.action === 'quote') return route.fulfill({ json: { price: 490 } });
    writes.push([body.action, body.owner, body.source, body.price].join('/'));
    return route.fulfill({ json: { pending: true } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/admin/users/profile/u3');
  await page.getByRole('link', { name: 'IPs verwalten' }).click();
  await expect(page.getByText('2 von 3 IPs')).toBeVisible();
  await checkAccessibility(page);
  await page.screenshot({ path: testInfo.outputPath('classic.png'), fullPage: true });
  await page.locator('[data-header-action="design"] button').click();
  await expect(page.getByText('2 von 3 IPs')).toBeVisible();
  await page.getByRole('button', { name: /IP #3/ }).click();
  await expect(page.getByRole('button', { name: 'Store B verschieben' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'IP austauschen' })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('new.png'), fullPage: true });
  await checkAccessibility(page);
  await page.getByRole('button', { name: 'Store A verschieben' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Konto verschieben' })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Ziel-IP' }).click();
  await expect(page.getByRole('option', { name: /IP #2/ })).toHaveCount(0);
  await page.getByRole('option', { name: /IP #4/ }).click();
  await dialog.getByText('Ich bestätige die Änderung.').click();
  await expect(dialog.getByRole('button', { name: 'Konto verschieben' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByRole('button', { name: /IP #4/ }).click();
  await page.getByRole('button', { name: 'IP austauschen' }).click();
  await expect(dialog.getByText('4,90 USD')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('replace.png'), animations: 'disabled' });
  const submit = dialog.getByRole('button', { name: 'IP austauschen' });
  await expect(submit).toBeDisabled();
  await dialog.getByText('Ich bestätige die kostenpflichtige Buchung.').click();
  await expect(submit).toBeEnabled();
  expect(writes).toEqual([]);
  await submit.click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual(['replace/u3/4/490']);
  await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
  await expect(page.getByRole('button', { name: 'Helles Design aktivieren' })).toBeVisible();
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished),
    );
  });
  await checkAccessibility(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await expect(page.getByText('3 von 3 IPs')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('mobile.png'), fullPage: true });
  await checkAccessibility(page);
});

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

      const menu = button('Spalten und Sortierung anpassen');
      const table = page.locator('app-data-table table');
      const headers = table.locator('thead th');
      const cells = table.locator('tbody tr').first().getByRole('cell');
      const hideColumn = async (label: string, count: number) => {
        await expect(cells.first()).toBeVisible();
        await expect(headers).toHaveCount(count);
        await expect(headers.filter({ hasText: label })).toHaveCount(1);
        if (width <= 1024) await menu.tap();
        else await menu.click();
        await button('Spalte ' + label + ' ausblenden').click();
        await expect(headers).toHaveCount(count - 1);
        await expect(cells).toHaveCount(count - 1);
        await expect(headers.filter({ hasText: label })).toHaveCount(0);
        await page.keyboard.press('Escape');
      };
      const checkTabs = async (name: string) => {
        const tabs = page.getByRole('group', { name }).getByRole('button');
        const rows = await tabs.evaluateAll((elements) =>
          elements.map((el) => Math.round(el.getBoundingClientRect().top)),
        );
        const customers = name === 'Kundengruppen';
        expect(rows).toHaveLength(customers ? 5 : 4);
        expect(new Set(rows).size).toBe(width === 390 ? (customers ? 3 : 2) : 1);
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
      await expect(button('Simon Klein')).toBeVisible();
      await button('Vorherige Seite').click();
      await expect(button('Lena Hoffmann')).toBeVisible();
      if (width === 1440) {
        const nav = page.locator('[data-admin-navigation]');
        const customers = nav.getByRole('group', { name: 'Kunden & Vertrieb' });
        await expect(customers.getByRole('link')).toHaveCount(5);
        await expect(customers.getByRole('link', { name: 'Support-FAQ' })).toHaveAttribute(
          'href',
          '/admin/faq',
        );
        await expect(nav.getByRole('link', { name: 'Datenschutz' })).toHaveAttribute(
          'href',
          '/admin/privacy',
        );
        await expect(nav.getByRole('link', { name: 'Community & Support' })).toHaveAttribute(
          'href',
          '/admin/community',
        );
        await expect(nav.getByRole('group', { name: 'Anwendung' }).getByRole('link')).toHaveCount(
          3,
        );
        await expect(
          nav.getByRole('group', { name: 'Server & System' }).getByRole('link'),
        ).toHaveCount(5);
        await expect(nav.getByRole('link', { name: 'Proxy-IPs' })).toHaveAttribute(
          'href',
          '/admin/proxy-ips',
        );
        await expect(nav.getByRole('link', { name: 'Schnittstellen' })).toHaveAttribute(
          'href',
          '/admin/interfaces',
        );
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
      await expect(details.getByText('192.0.2.23')).toBeVisible();
      await expect(details.getByText('Dazugebucht', { exact: false })).toBeVisible();
      if (process.env['RESPONSIVE_SCREENSHOT_DIR'])
        await page.screenshot({ path: testInfo.outputPath('details.png'), animations: 'disabled' });
      if (width === 1440) await button('Kundendetails schließen').click();
      else await page.keyboard.press('Escape');
      await expect(details).toHaveCount(0);
      await fullWidth();

      await button('Nach Name sortieren').click();
      await expect(cells.first()).toContainText('Simon Klein');
      await menu.click();
      if (process.env['RESPONSIVE_SCREENSHOT_DIR']) {
        await expect(button('Spalte Tarif ausblenden')).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('columns.png'), animations: 'disabled' });
      }
      await button('Spalte Tarif nach oben verschieben').press('Enter');
      await expect(headers.first()).toContainText('Tarif');
      await expect(button('Spalte Tarif nach unten verschieben')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await expect(menu).toBeFocused();
      await expect(cells.first()).toContainText('Standard');
      await hideColumn('Status', 3);
      await page.reload();
      await expect(headers.first()).toContainText('Tarif');
      await expect(headers).toHaveCount(2);
      await expect(cells.last()).toContainText('Simon Klein');
      for (const group of ['Kostenlose Beta', 'Bewerbungen', 'Ohne Abo']) {
        await button(group).click();
        await expect(view).toContainText('Alle Status');
        await expect(page.locator('[data-data-table-search]')).toBeVisible();
        if (group === 'Kostenlose Beta') await expect(button('Mia Berg')).toBeVisible();
        if (group === 'Ohne Abo') await expect(button('Ella König')).toBeVisible();

        await expect(menu).toBeVisible();
        if (group !== 'Bewerbungen') {
          await hideColumn('Status', group === 'Kostenlose Beta' ? 4 : 2);
          await button('Ansicht zurücksetzen').click();
          await expect(headers.filter({ hasText: 'Status' })).toHaveCount(1);
        }
      }

      await button('Cloud-Konten').click();
      await expect(table.locator('tbody tr')).toHaveCount(2);
      await expect(headers).toHaveText(['Name', 'Aktive Konten', 'Status']);
      await expect(table).not.toContainText('aktive IP');
      await expect(
        table.locator('tbody tr').filter({ hasText: 'Ella König' }).getByRole('cell').nth(1),
      ).toHaveText('2');
      await button('Nach Aktive Konten sortieren').click();
      await expect(cells.first()).toContainText('Lena Hoffmann');
      await expect(cells.nth(1)).toHaveText('1 von 5');
      await button('Nach Aktive Konten sortieren').click();
      await expect(cells.first()).toContainText('Ella König');
      await expect(button('Lena Hoffmann')).toBeVisible();
      if (width <= 1024) await button('Ella König').tap();
      else await button('Ella König').press('Enter');
      await expect(details.getByText('Ohne Abo', { exact: true })).toBeVisible();
      const addresses = details.getByRole('region', { name: 'Proxy-IPs' });
      await expect(addresses.getByRole('alert')).toHaveText('Ladefehler');
      await expect(details.getByText('192.0.2.23')).toHaveCount(0);
      await addresses.getByRole('button', { name: 'Erneut laden' }).click();
      await expect(addresses).toContainText('1 von 2 aktiv');
      const shared = addresses.getByRole('listitem').filter({ hasText: '192.0.2.21' });
      await expect(shared).toContainText('Store A');
      await expect(shared).toContainText('Store B');
      await expect(addresses.getByText('Ausgemustert')).toBeVisible();
      await expect(addresses.getByText('Gesperrt')).toBeVisible();
      await expect(details.getByText('192.0.2.23')).toHaveCount(0);
      // Während der Einblendung misst AXE noch die gemischten Farben des Dialogs.
      await details.evaluate(async (element) => {
        await Promise.allSettled(
          element
            .getAnimations({ subtree: true })
            .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
            .map((animation) => animation.finished),
        );
      });
      await checkAccessibility(page);
      if (process.env['RESPONSIVE_SCREENSHOT_DIR'])
        await page.screenshot({ path: testInfo.outputPath('cloud.png'), animations: 'disabled' });
      if (width === 1440) await button('Kundendetails schließen').click();
      else await page.keyboard.press('Escape');
      await button('Abonnenten').click();
      await expect(headers).toHaveCount(2);
      await button('Ansicht zurücksetzen').click();
      await expect(headers).toHaveCount(3);
      await expect(cells.first()).toContainText('Elisa Brandt');
      online(false);
      await page.goto('/admin/partners');
      await expect(button('Erneut laden')).toBeVisible();
      online(true);
      await button('Erneut laden').click();
      await expect(page.getByText('Anna Mode', { exact: true })).toBeVisible();
      await checkTabs('Partnerverwaltung');

      await hideColumn('Wartefrist', 6);
      await button('Rabattcodes').click();
      await hideColumn('Tarife', 6);
      await button('Auszahlungen').click();
      await hideColumn('Korrekturen', 5);
      await button('Empfehlungen').click();
      await hideColumn('Provision', 7);
      await expect(cells.nth(1)).toContainText('ANNA10');
      await button('Ansicht zurücksetzen').click();
      await expect(headers).toHaveCount(7);
      await expect(view).toContainText('Alle Partner');
      await expect(filters).toContainText('Alle Monate');
      await expect(page.locator('[data-data-table-filters]')).toContainText('CSV exportieren');
      await checkAccessibility(page);
    });
  });
}
