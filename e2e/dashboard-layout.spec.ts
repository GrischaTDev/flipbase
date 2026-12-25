import { expect, openDashboard, test } from './support/fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`zeigt die vereinfachte Übersicht ohne Überlauf im ${theme}-Theme`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('flipbase_theme', value), theme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1664, height: 1100 });
    await openDashboard(page);
    const dashboard = page.locator('app-dashboard');
    await expect(dashboard.locator('[data-kpi]')).toHaveCount(4);
    await expect(dashboard.getByRole('heading', { name: 'Heute im Fokus' })).toBeVisible();
    for (const width of [1664, 1440, 1200, 900, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1100 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
          message: `Überlauf bei ${width}px`,
        })
        .toBeLessThanOrEqual(0);
      expect(
        await dashboard.locator('[data-kpi="sales"]').evaluate((element) => {
          const container = element.closest('[aria-label="Kennzahlen"]')!.getBoundingClientRect();
          return element.getBoundingClientRect().right <= container.right + 1;
        }),
      ).toBe(true);
    }
    const create = dashboard.getByRole('button', { name: 'Erstellen', exact: true });
    await create.click();
    const actions = page.getByRole('dialog', { name: 'Schnellaktionen' });
    for (const [name, href] of [
      ['Einkauf erfassen', '/purchases/new'],
      ['Verkauf erfassen', '/sales/new'],
    ])
      await expect(actions.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
    await actions.getByRole('button', { name: 'Inserat erstellen', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Inserat erstellen' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Vinted' })).toHaveAttribute(
      'href',
      '/marketplaces/vinted/listings/new',
    );
    await expect(dialog.getByRole('link', { name: 'eBay', exact: true })).toHaveAttribute(
      'href',
      '/marketplaces/ebay/listings/new',
    );
    await expect(dialog.getByText('Geplant', { exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(create).toBeFocused();
  });
}
