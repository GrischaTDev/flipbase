import { type Page } from '@playwright/test';
import axe from 'axe-core';
import { mockDashboardFunctions } from './support/dashboard-functions-fixture';
import { expect, openDashboard, test } from './support/fixtures';

async function startDashboard(page: Page) {
  await page.clock.setFixedTime(new Date('2026-08-30T12:00:00+02:00'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockDashboardFunctions(page);
  await openDashboard(page);
  await page.getByRole('combobox', { name: 'Zeitraum wählen' }).click();
  await page.getByRole('option', { name: 'Dieser Monat', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Umsatz im Verlauf' })).toBeVisible();
}

async function checkAxe(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(
    async () =>
      (
        await (window as unknown as { axe: typeof axe }).axe.run(
          document.querySelector('app-dashboard') as HTMLElement,
        )
      ).violations,
  );
  expect(violations).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test(`zeigt Kennzahlen und Verlauf im ${theme}-Theme mit lesbarer Typografie und AXE`, async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error')
        errors.push(message.text() + ' ' + JSON.stringify(message.location()));
    });
    await page.setViewportSize({ width: 1440, height: 1100 });
    await startDashboard(page);
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Dunkles Design aktivieren', exact: true }).click();
      await expect(page.locator('html')).toHaveClass(/dark/u);
    }
    const cards = page.locator('[aria-label="Kennzahlen"] [data-kpi]');
    await expect(cards).toHaveCount(4);
    const cardTops = await cards.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().top)),
    );
    expect(new Set(cardTops).size).toBe(1);
    const periodHeight = await page
      .getByRole('combobox', { name: 'Zeitraum wählen' })
      .evaluate((element) => element.getBoundingClientRect().height);
    const platformHeight = await page
      .getByRole('combobox', { name: 'Plattform filtern' })
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(Math.abs(periodHeight - platformHeight)).toBeLessThanOrEqual(1);
    for (const heading of await page.locator('app-dashboard h2').all()) {
      await expect(heading).toHaveCSS('text-transform', 'none');
      const typography = await heading.evaluate((element) => ({
        font: parseFloat(getComputedStyle(element).fontSize),
        spacing: getComputedStyle(element).letterSpacing,
      }));
      expect(typography.font).toBeGreaterThanOrEqual(13);
      expect(['normal', '0px']).toContain(typography.spacing);
    }
    const profit = page.locator('[data-kpi="gross-profit"]');
    await profit.click();
    await expect(profit).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-kpi="revenue"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('slider', { name: 'Gewinn im Verlauf' })).toBeVisible();
    await checkAxe(page);
    await page.screenshot({
      path: testInfo.outputPath(`dashboard-${theme}-desktop.png`),
      fullPage: true,
    });
    expect(errors).toEqual([]);
  });
}
