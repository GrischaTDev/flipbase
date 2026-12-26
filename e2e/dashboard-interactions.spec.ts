import { expect, openDashboard, test } from './support/fixtures';

test.use({ timezoneId: 'Europe/Berlin' });

test('erkundet die Diagrammdaten vollstaendig mit der Tastatur @pr-smoke', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-30T12:00:00+02:00'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDashboard(page);
  const chooseRange = async (name: string) => {
    await page.getByRole('combobox', { name: 'Zeitraum wählen' }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await chooseRange('Dieser Monat');
  const chart = page.getByRole('slider', { name: 'Umsatz im Verlauf' });
  const tooltip = chart.getByRole('tooltip');
  await expect(chart).toHaveAttribute('aria-valuemax', '30');
  await chart.focus();
  await expect(chart).toBeFocused();

  await chart.press('Home');
  await expect(chart).toHaveAttribute('aria-valuenow', '1');
  await expect(chart).toHaveAttribute('aria-valuetext', /01\.08\. · 0,00\s€/);
  await expect(tooltip).toContainText('01.08.');
  await chart.press('ArrowRight');
  await expect(chart).toHaveAttribute('aria-valuenow', '2');
  await expect(tooltip).toContainText('02.08.');
  await chart.press('End');
  await expect(chart).toHaveAttribute('aria-valuenow', '30');
  await expect(tooltip).toContainText('30.08.');
  await chart.press('Escape');
  await expect(tooltip).toHaveCount(0);

  for (const [label, count, last] of [
    ['Dieses Jahr', '8', 'Aug'],
    ['Heute', '1', '30.08.'],
    ['7 Tage', '7', '30.08.'],
  ] as const) {
    await chooseRange(label);
    await expect(chart).toHaveAttribute('aria-valuemax', count);
    await chart.press('End');
    await expect(chart).toHaveAttribute('aria-valuenow', count);
    await expect(tooltip).toContainText(last);
  }
});

test('zeigt nach dem Neuladen gesperrt den letzten Stand, bis der Zugang bestätigt ist', async ({
  page,
}) => {
  await openDashboard(page);
  const stored = () =>
    page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith('flipbase_last_overview:')),
    );
  await expect.poll(stored).toBe(true);

  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/rest/v1/rpc/list_my_workspace_access', async (route) => {
    await released;
    await route.continue();
  });
  await page.reload();
  const content = page.locator('app-shell > [inert]');
  await expect(content.getByText(/Stand \d{2}\.\d{2}\., \d{2}:\d{2}/)).toBeVisible();
  await expect(page.locator('#app-startup')).toBeHidden();

  release();
  await expect(content).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Übersicht', exact: true })).toBeVisible();
  await expect(page.getByText(/Stand \d{2}\.\d{2}\./)).toHaveCount(0);

  // Ohne gültigen Zugang verschwinden die Werte und bleiben auch auf dem Gerät gelöscht.
  await page.unroute('**/rest/v1/rpc/list_my_workspace_access');
  await page.route('**/rest/v1/rpc/list_my_workspace_access', (route) =>
    route.fulfill({ json: [] }),
  );
  await page.reload();
  await expect(page).toHaveURL(/\/beta-ended$/);
  expect(await stored()).toBe(false);
});
