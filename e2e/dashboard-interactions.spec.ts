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
