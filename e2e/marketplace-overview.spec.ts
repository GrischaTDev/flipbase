import type { Sale } from '../src/app/core/models/flipbase.models';
import { mockSales } from './support/sales-fixture';
import { useNewDesign } from './support/new-design';
import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { mockMarketplaceOverview } from './support/marketplace-overview-fixture';
import { accountIds, workspaceId } from './support/marketplace-account-fixture';
import { mockKleinanzeigen } from './support/kleinanzeigen-fixture';

test.use({ hasTouch: true, storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
// Die bisherigen Kontotabellen gehören zum klassischen Design.

for (const { width, theme } of [
  { width: 390, theme: 'light' },
  { width: 1440, theme: 'dark' },
] as const) {
  test(
    'Marktplatzübersicht bleibt bei ' + width + 'px im ' + theme + '-Theme bedienbar @core-smoke',
    async ({ page }, testInfo) => {
      await page.clock.install({ time: new Date('2026-10-15T12:00:00Z') });
      const { publicationQueries } = await mockMarketplaceOverview(page, {
        pausedSecondAccount: true,
        publicationStates: true,
        observedAt: '2026-10-15T12:00:00Z',
      });
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/marketplaces/overview');
      await page.evaluate(
        (theme) => document.documentElement.classList.toggle('dark', theme === 'dark'),
        theme,
      );
      await expect(
        page.getByRole('heading', { name: 'Marktplatzübersicht', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('combobox', { name: /-Account auswählen$/ })).toHaveCount(0);
      await expect(
        page.locator('section[aria-labelledby^="marketplace-heading-"] > div app-badge'),
      ).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Testkonto B', exact: true })).toBeVisible();
      const vinted = page
        .locator('app-marketplace-listing-section')
        .filter({ has: page.getByRole('heading', { name: 'Testkonto A', exact: true }) });
      await expect
        .soft(vinted.getByRole('button', { name: 'Konto Testkonto A verwalten', exact: true }))
        .toBeVisible();
      await expect
        .soft(page.getByRole('link', { name: 'Konten verwalten', exact: true }))
        .toHaveCount(0);
      await expect
        .soft(page.getByRole('link', { name: 'Entwürfe verwalten', exact: true }))
        .toHaveCount(0);
      await expect(
        page
          .locator('app-marketplace-listing-section')
          .filter({ has: page.getByRole('heading', { name: 'Testkonto B', exact: true }) })
          .getByText('Pausiert', { exact: true }),
      ).toBeVisible();
      const accountBadges = await page
        .locator('app-marketplace-listing-section > app-card:first-child [data-account-status]')
        .evaluateAll((elements) =>
          elements.map((element) => {
            const bounds = element.getBoundingClientRect();
            return { left: bounds.left, height: bounds.height };
          }),
        );
      expect(accountBadges.length).toBeGreaterThanOrEqual(2);
      expect(
        Math.max(...accountBadges.map((badge) => badge.left)) -
          Math.min(...accountBadges.map((badge) => badge.left)),
      ).toBeLessThanOrEqual(1);
      expect(accountBadges.every((badge) => badge.height === 20)).toBe(true);
      if (width >= 1024) {
        const metricColumns = await page
          .locator('app-marketplace-listing-section dl')
          .evaluateAll((elements) =>
            elements.map((element) => element.getBoundingClientRect().left),
          );
        expect(metricColumns.length).toBeGreaterThanOrEqual(2);
        expect(Math.max(...metricColumns) - Math.min(...metricColumns)).toBeLessThanOrEqual(1);
      }
      const grid = vinted.getByRole('button', { name: 'Rasteransicht' });
      await grid.tap();
      await expect(grid).toHaveAttribute('aria-pressed', 'true');
      const coat = vinted.getByRole('article', { name: 'A Jacke 01', exact: true });
      await expect(coat.getByText('Sehr gut', { exact: true })).toBeVisible();
      await expect(coat.getByRole('group', { name: '0 Favoriten', exact: true })).toBeVisible();
      await expect(vinted.getByRole('article', { name: 'A Jacke 01', exact: true })).toBeVisible();
      await page.getByRole('tab', { name: 'eBay', exact: true }).click();
      await expect(page.getByRole('tabpanel', { name: 'eBay', exact: true })).toBeVisible();
      await page.getByRole('tab', { name: 'Vinted', exact: true }).click();
      await expect(grid).toHaveAttribute('aria-pressed', 'true');
      await vinted.getByRole('button', { name: 'Listenansicht' }).tap();
      const embeddedTable = vinted.locator('[data-data-table]');
      await expect(embeddedTable).not.toHaveClass(/linear-surface/);
      await expect(embeddedTable).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(embeddedTable).toHaveCSS('box-shadow', 'none');
      await expect(
        vinted.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }),
      ).toBeVisible();
      await expect(vinted.locator('app-vinted-listing-age:visible').first()).toContainText('2 T');
      const stateCases = [
        { state: 'active', title: 'A Jacke 01', label: 'Online', filter: 'Online' },
        { state: 'reserved', title: 'A Jacke 02', label: 'Reserviert', filter: 'Reserviert' },
        { state: 'hidden', title: 'A Jacke 04', label: 'Versteckt', filter: 'Versteckt' },
        {
          state: 'unknown',
          title: 'A Jacke 05',
          label: 'Status unbekannt',
          filter: 'Status unbekannt',
        },
        { state: 'ended', title: 'A Jacke 06', label: 'Beendet', filter: 'Beendet' },
      ];
      const listingRow = (title: string) =>
        width >= 768
          ? vinted
              .locator('tbody tr:visible')
              .filter({ has: page.getByText(title, { exact: true }) })
          : vinted.getByRole('article', { name: title, exact: true });
      for (const stateCase of stateCases) {
        await expect(
          listingRow(stateCase.title).getByText(stateCase.label, { exact: true }),
        ).toBeVisible();
        if (stateCase.state === 'unknown') {
          const age = listingRow(stateCase.title).locator('app-vinted-listing-age');
          await expect(age).toHaveText('2 T');
          await expect(age.locator('[aria-label]')).toHaveAttribute(
            'aria-label',
            '2 Tage · Vinted-Angabe',
          );
          await expect(age.locator('app-badge')).not.toHaveAttribute('title', /Veröffentlicht:/);
        } else if (stateCase.state !== 'active' && stateCase.state !== 'reserved')
          await expect(listingRow(stateCase.title).locator('app-vinted-listing-age')).toHaveText(
            '5 T · erstellt',
          );
      }
      await expect(listingRow('A Jacke 03')).toHaveCount(0);
      await expect(
        listingRow('A Jacke 01').locator('app-vinted-listing-age app-badge'),
      ).toHaveAttribute('title', /Erstellt:/);
      if (width >= 834) {
        const actionBounds = await vinted
          .locator('tbody tr')
          .first()
          .locator('td')
          .last()
          .locator('button, a')
          .evaluateAll((elements) =>
            elements.map((element) => {
              const bounds = element.getBoundingClientRect();
              return { top: bounds.top, height: bounds.height };
            }),
          );
        expect(actionBounds.length).toBeGreaterThanOrEqual(2);
        expect(
          Math.max(...actionBounds.map((bounds) => bounds.top)) -
            Math.min(...actionBounds.map((bounds) => bounds.top)),
        ).toBeLessThanOrEqual(2);
      }
      const checkbox = vinted.getByRole('checkbox', {
        name: 'A Jacke 01 auswählen',
        exact: true,
      });
      await checkbox.focus();
      await page.keyboard.press('Space');
      await expect(vinted.getByText('1 ausgewählt', { exact: true })).toBeVisible();
      await vinted.getByRole('button', { name: 'Weiter', exact: true }).click();
      await expect(
        vinted.getByRole('checkbox', { name: 'A Jacke 27 auswählen', exact: true }),
      ).toBeVisible();
      await expect(vinted.getByText('0 ausgewählt', { exact: true })).toBeVisible();
      await vinted.getByRole('button', { name: 'Zurück', exact: true }).click();
      await expect(
        vinted.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }),
      ).not.toBeChecked();
      const statusFilter = vinted.getByRole('combobox', {
        name: 'Inseratstatus für Testkonto A',
        exact: true,
      });
      await statusFilter.click();
      await expect(page.getByRole('option', { name: 'Entwürfe', exact: true })).toHaveCount(0);
      await page.keyboard.press('Escape');
      for (const stateCase of stateCases) {
        await statusFilter.click();
        await page.getByRole('option', { name: stateCase.filter, exact: true }).click();
        await expect(listingRow(stateCase.title)).toBeVisible();
        for (const other of stateCases.filter((candidate) => candidate.state !== stateCase.state))
          await expect(listingRow(other.title)).toHaveCount(0);
        const matchingQueries = publicationQueries.filter(
          (query) =>
            query.connectionId === accountIds[0] && query.state === `eq.${stateCase.state}`,
        );
        expect(matchingQueries.some((query) => query.method === 'GET')).toBe(true);
        expect(matchingQueries.some((query) => query.method === 'HEAD')).toBe(true);
      }
      expect(
        publicationQueries.every(
          (query) => query.legacyClosed === null && query.legacyReserved === null,
        ),
      ).toBe(true);
      await statusFilter.click();
      await page.getByRole('option', { name: 'Alle Inserate', exact: true }).click();
      await expect(listingRow('A Jacke 01')).toBeVisible();
      await vinted
        .getByRole('searchbox', { name: 'Inserate von Testkonto A durchsuchen' })
        .fill('Jacke 59');
      await expect(
        vinted.getByRole('checkbox', { name: 'A Jacke 59 auswählen', exact: true }),
      ).toBeVisible();
      await expect(vinted.getByText(/1 von 1/)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(axe.source);
      expect(
        await page
          .locator('app-marketplace-overview')
          .evaluate(
            async (element) =>
              (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
          ),
      ).toEqual([]);
      if (theme === 'light') {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath('overview.png'),
          fullPage: true,
          animations: 'disabled',
        });
      }
    },
  );
}

test('Sichtbarkeit bleibt nach Neuladen erhalten und alle Accountlisten bleiben getrennt @core-smoke', async ({
  page,
}) => {
  const { requests } = await mockMarketplaceOverview(page, { bannedSecondAccount: true });
  await page.goto('/marketplaces/overview');

  await expect(
    page.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }),
  ).toBeVisible();
  await page.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Vinted-Account auswählen' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Testkonto A', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Testkonto B', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Inserate von Testkonto B anzeigen' }).click();
  await expect(
    page.getByRole('checkbox', { name: 'B Jacke 01 auswählen', exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }),
  ).toBeChecked();
  expect(requests.length).toBe(2);
  await expect(page.getByText('Gesperrt', { exact: true })).toBeVisible();
  await expect(page.locator('app-marketplace-platform-picker')).toHaveCount(0);
  await page.getByRole('button', { name: 'Marktplätze verwalten', exact: true }).click();
  const platforms = page.getByRole('dialog', { name: 'Marktplätze verwalten', exact: true });
  await expect(platforms.getByRole('link')).toHaveCount(0);
  await platforms.getByRole('button', { name: 'Kleinanzeigen Sichtbar', exact: true }).click();
  await platforms.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Kleinanzeigen', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Vinted', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Kleinanzeigen', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Testkonto A', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Testkonto B', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Inserat erstellen', exact: true }).click();
  const createDialog = page.getByRole('dialog', { name: 'Inserat erstellen', exact: true });
  await expect(
    createDialog.getByRole('button', { name: 'Kleinanzeigen', exact: true }),
  ).toHaveCount(0);

  await expect(createDialog.getByRole('heading', { name: 'Vinted – Konto wählen' })).toBeVisible();
  await expect(createDialog.getByRole('button', { name: 'Testkonto B', exact: true })).toHaveCount(
    0,
  );
  await expect(page).toHaveURL(/marketplaces\/overview$/);
  await createDialog.getByRole('button', { name: 'Testkonto A', exact: true }).click();
  await expect(page).toHaveURL(/\/marketplaces\/vinted\/listings\/new\?/);
  expect(new URL(page.url()).searchParams.get('connectionId')).toBe(accountIds[0]);
  expect(new URL(page.url()).searchParams.get('workspaceId')).toBe(workspaceId);
});

test('Ein Vinted-Ausfall erhält die eBay-Inserate und bietet keine fremden Filter an @core-smoke', async ({
  page,
}) => {
  await mockMarketplaceOverview(page, { vintedFailure: true });
  await page.goto('/marketplaces/overview');
  await expect(
    page.getByRole('region', { name: 'Vinted', exact: true }).getByRole('alert'),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'eBay', exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: 'eBay Hemd 01 auswählen', exact: true }),
  ).toBeVisible();
  const account = page.locator('app-marketplace-listing-section');
  await expect(account.getByRole('searchbox')).toHaveCount(0);
  await expect(account.getByRole('combobox')).toHaveCount(0);
  await expect(account.locator('dt').getByText('Aktive Inserate', { exact: true })).toBeVisible();
  await expect(account.locator('dd').getByText('30', { exact: true })).toBeVisible();
  const first = account.getByRole('row').filter({ hasText: 'eBay Hemd 01' });
  await expect(
    first.getByRole('group', { name: '17 Aufrufe (30 Tage)', exact: true }),
  ).toBeVisible();
  await expect(
    account.getByRole('link', { name: 'eBay Hemd 01 auf eBay ansehen' }),
  ).toHaveAttribute('href', 'https://www.ebay.de/itm/2000');
  const checkbox = account.getByRole('checkbox', { name: 'eBay Hemd 01 auswählen', exact: true });
  await checkbox.click();
  await expect(account.getByText('1 ausgewählt', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Vinted', exact: true }).click();
  const retryResponse = page.waitForResponse((response) =>
    response.url().endsWith('/rpc/marketplace_list_connections'),
  );
  await page
    .getByRole('region', { name: 'Vinted', exact: true })
    .getByRole('button', { name: 'Erneut versuchen', exact: true })
    .click();
  await retryResponse;
  await page.getByRole('tab', { name: 'eBay', exact: true }).click();
  await expect(checkbox).toBeChecked();
  await expect(account.getByText('1 ausgewählt', { exact: true })).toBeVisible();
});

test('Marktplatzübersicht prüft Auswahl und Plattformsichtbarkeit bei 390px im light-Theme @core-smoke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await mockMarketplaceOverview(page, { multipleWorkspaces: true });
  await page.goto('/marketplaces/overview');

  await expect(
    page.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }),
  ).toBeVisible();
  await page.getByRole('checkbox', { name: 'A Jacke 01 auswählen', exact: true }).click();
  await expect(page.getByText('1 ausgewählt', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Inserat erstellen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Inserat erstellen', exact: true });
  await page.evaluate(axe.source);
  expect(
    await dialog.evaluate(
      async (element) =>
        (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).last().click();
  await page.getByRole('button', { name: 'Marktplätze verwalten', exact: true }).click();
  const platforms = page.getByRole('dialog', { name: 'Marktplätze verwalten', exact: true });
  await platforms.getByRole('button', { name: 'Kleinanzeigen Sichtbar', exact: true }).tap();
  expect(
    await platforms.evaluate(
      async (element) =>
        (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
    ),
  ).toEqual([]);
  await platforms.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Kleinanzeigen', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Inserate von Testkonto A ausblenden' }),
  ).toBeVisible();
});

test('Kontextnavigation führt aus Vinted und eBay zur Übersicht zurück @core-smoke', async ({
  page,
}) => {
  await useNewDesign({ page });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockKleinanzeigen(page);
  for (const path of ['/marketplaces/vinted/accounts', '/marketplaces/ebay/connection']) {
    await page.goto(path);
    await expect(
      page.locator('app-sidebar').getByRole('link', { name: 'Alle Marktplätze', exact: true }),
    ).toHaveCount(0);
    await page
      .locator('app-sidebar')
      .getByRole('link', { name: 'Zurück zu Flipbase', exact: true })
      .click();
    await expect(page).toHaveURL(/\/dashboard$/);
    const sidebar = page.locator('app-sidebar');
    const overview = sidebar
      .locator('#sidebar-merchandise')
      .getByRole('link', { name: 'Inserate', exact: true });
    await overview.click();
    await expect(sidebar.locator('.heading')).toContainText('Flipbase');
    await expect(overview).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.locator('[data-area=home]')).toHaveAttribute('aria-current', 'true');
    await expect(sidebar.locator('#sidebar-finances')).toBeVisible();
    await expect(page).toHaveURL(/marketplaces\/overview$/);
    await expect(page.getByRole('heading', { name: 'Alle Inserate', exact: true })).toBeVisible();
    await expect(page.getByText('A Jacke 01', { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Altes Design' }).click();
  await page.getByRole('button', { name: 'Konto Testkonto B verwalten', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: 'Konto Testkonto B verwalten', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/marketplaces\/overview$/);
  await page.evaluate(axe.source);
  expect(
    await page
      .getByRole('dialog', { name: 'Konto Testkonto B verwalten', exact: true })
      .evaluate(
        async (element) =>
          (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
      ),
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'eBay', exact: true }).click();
  await page.getByRole('button', { name: 'Konto eBay-Testkonto verwalten', exact: true }).click();
  const ebayDialog = page.getByRole('dialog', {
    name: 'Konto eBay-Testkonto verwalten',
    exact: true,
  });
  await expect(
    ebayDialog.getByRole('heading', { name: 'eBay-Testkonto', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/marketplaces\/overview$/);
  await expect(
    ebayDialog.getByRole('button', { name: 'Status aktualisieren', exact: true }),
  ).toHaveCount(1);
  expect(
    await ebayDialog.evaluate(
      async (element) =>
        (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
    ),
  ).toEqual([]);
  await ebayDialog.getByRole('button', { name: 'Dialog schließen', exact: true }).click();
  await page.getByRole('tab', { name: 'Kleinanzeigen', exact: true }).click();
  await page
    .getByRole('button', { name: 'Konto Kleinanzeigen Testkonto B verwalten', exact: true })
    .click();
  const accountDialog = page.getByRole('dialog', {
    name: 'Konto Kleinanzeigen Testkonto B verwalten',
    exact: true,
  });
  await expect(accountDialog).toBeVisible();
  await expect(
    accountDialog.getByRole('article', {
      name: 'Kleinanzeigen-Konto Kleinanzeigen Testkonto B',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    accountDialog.getByRole('article', {
      name: 'Kleinanzeigen-Konto Kleinanzeigen Testkonto A',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    accountDialog.getByRole('button', { name: 'Konto verbinden', exact: true }),
  ).toHaveCount(0);
  expect(
    await accountDialog.evaluate(
      async (element) =>
        (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
    ),
  ).toEqual([]);
  await accountDialog.getByRole('button', { name: 'Dialog schließen', exact: true }).click();
  const addButton = page.getByRole('button', { name: 'Konto hinzufügen', exact: true });
  await addButton.click();
  const addDialog = page.getByRole('dialog', { name: 'Konto hinzufügen', exact: true });
  await expect(addDialog.getByText('Ausgeblendet', { exact: true })).toHaveCount(0);
  await expect(addDialog.getByRole('button', { name: 'Schließen', exact: true })).toHaveCount(0);
  for (const platform of ['eBay', 'Kleinanzeigen']) {
    const platformButton = addDialog.getByRole('button', { name: platform, exact: true });
    await expect(platformButton).not.toHaveAttribute('aria-pressed');
    await platformButton.click();
    await expect(addDialog.getByRole('button', { name: 'Zurück', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/marketplaces\/overview$/);
    await addDialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  }
  await page.keyboard.press('Escape');
  await expect(addDialog).toHaveCount(0);
  await expect(addButton).toBeFocused();
});

test('Fehlende Vinted-Freigabe bietet keinen Erstellungseinstieg an @core-smoke', async ({
  page,
}) => {
  await mockMarketplaceOverview(page, { deniedVinted: true });
  await page.goto('/marketplaces/overview');
  await expect(
    page
      .getByRole('region', { name: 'Vinted', exact: true })
      .getByRole('heading', { name: 'Noch kein Konto verbunden', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Inserat erstellen', exact: true }).click();
  const createDialog = page.getByRole('dialog', { name: 'Inserat erstellen', exact: true });

  await expect(createDialog.getByRole('heading', { name: 'Vinted – Konto wählen' })).toBeVisible();
  await expect(
    createDialog.getByText('Kein verwendbares Zielkonto vorhanden.', { exact: true }),
  ).toBeVisible();
  await expect(
    createDialog.getByRole('button', { name: 'Konto hinzufügen', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/marketplaces\/overview$/);
  await createDialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(
    createDialog.getByRole('button', { name: 'Kleinanzeigen', exact: true }),
  ).toBeVisible();
});

test('Inserate aller Marktplätze lassen sich gemeinsam filtern und erstellen @core-smoke', async ({
  page,
}) => {
  await useNewDesign({ page });
  await mockKleinanzeigen(page);
  await page.goto('/marketplaces/overview');
  const list = page.locator('app-marketplace-listings');
  for (const title of ['A Jacke 01', 'B Jacke 01', 'eBay Hemd 01', 'KA Jacke 01'])
    await expect(list.getByText(title, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Konto hinzufügen' })).toHaveCount(0);
  const search = list.getByRole('searchbox');
  for (const title of ['A Jacke 28', 'B Jacke 60', 'eBay Hemd 30', 'KA Jacke 26']) {
    await search.fill(title);
    await expect(list.getByText(title, { exact: true })).toBeVisible();
  }
  const height = async (locator: typeof list) => (await locator.boundingBox())!.height;
  expect(await height(search)).toBe(
    await height(list.getByRole('combobox', { name: 'Konto', exact: true })),
  );
  await search.fill('');
  await list.getByRole('combobox', { name: 'Marktplatz', exact: true }).click();
  await page.getByRole('option', { name: 'eBay', exact: true }).click();
  await expect(list.getByText('eBay Hemd 01')).toBeVisible();
  await expect(list.getByText('A Jacke 01', { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await list.getByRole('button', { name: 'Zurücksetzen' }).click();
  await expect(list.getByText('A Jacke 01', { exact: true })).toBeVisible();
  expect(await list.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Inserat erstellen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Inserat erstellen' });
  await dialog.getByRole('button', { name: 'Vinted', exact: true }).click();
  await dialog.getByRole('button', { name: 'Testkonto B' }).click();
  await expect(page).toHaveURL(/marketplaces\/vinted\/listings\/new\?/);
  expect(new URL(page.url()).searchParams.get('connectionId')).toBe(accountIds[1]);
});
test('Marktplatzeinstellungen können einen fehlgeschlagenen Abruf erneut laden @core-smoke', async ({
  page,
}) => {
  await useNewDesign({ page });
  await mockMarketplaceOverview(page);
  let reads = 0,
    unavailable = true;
  await page.route('**/rest/v1/marketplace_user_settings?**', (route) => {
    reads++;
    return unavailable
      ? route.fulfill({
          status: 503,
          headers: { 'Retry-After': '0', 'Access-Control-Expose-Headers': 'Retry-After' },
          json: { message: 'offline' },
        })
      : route.fallback();
  });
  await page.goto('/settings/marketplaces');
  const settings = page.locator('app-marketplaces-settings');
  await expect(settings.getByRole('alert')).toBeVisible();
  await expect(
    settings.getByRole('button', { name: /^Kleinanzeigen (Sichtbar|Ausgeblendet)$/ }),
  ).toBeDisabled();
  const failedReads = reads;
  expect(failedReads).toBeGreaterThan(1);
  unavailable = false;
  await settings.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
  await expect(
    settings.getByRole('button', { name: /^Kleinanzeigen (Sichtbar|Ausgeblendet)$/ }),
  ).toBeEnabled();
  await expect(settings.getByRole('alert')).toHaveCount(0);
  expect(reads).toBeGreaterThan(failedReads);
});

test('Dashboard zeigt nur sichtbare Marktplätze und öffnet gefilterte Verkäufe', async ({
  page,
}) => {
  await useNewDesign({ page });
  await mockMarketplaceOverview(page);
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/dashboard');
  const markets = page.locator('[data-dashboard-marketplaces]');
  const cards = markets.getByRole('link').filter({ hasText: /Verkauf|Verkäufe/ });
  const dashboard = page.locator('app-dashboard');
  const openSettings = async () => {
    await markets.getByRole('link', { name: 'Verwalten', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/marketplaces$/);
  };
  const hidePlatform = async (name: string) => {
    const toggle = page.getByRole('button', { name: name + ' Sichtbar', exact: true });
    await toggle.click();
    await expect(
      page.getByRole('button', { name: name + ' Ausgeblendet', exact: true }),
    ).toBeVisible();
  };
  await expect(cards).toHaveCount(3);
  await openSettings();
  await hidePlatform('eBay');
  await hidePlatform('Kleinanzeigen');
  await page.goto('/dashboard');
  await expect(cards).toHaveCount(1);
  const vinted = cards.filter({ hasText: 'Vinted' });
  await expect(vinted).toBeVisible();
  await expect(page.locator('[data-area=ebay],[data-area=kleinanzeigen]')).toHaveCount(0);
  const activeCardWidth = (await vinted.boundingBox())!.width;
  expect(activeCardWidth).toBeGreaterThan((await markets.boundingBox())!.width * 0.96);
  await expect(vinted).toHaveAttribute('href', /^\/sales\?platform=vinted&range=\w+$/);
  await vinted.click();
  await expect(page).toHaveURL(/\/sales\?platform=vinted&range=\w+$/);
  await expect(page.locator('[data-sales-platform-filter]')).toContainText('Vinted');
  await page.goto('/marketplaces/overview?platform=vinted');
  for (const name of ['Testkonto A', 'Testkonto B'])
    await expect(
      page.locator('app-marketplace-listings').getByText(name, { exact: true }).first(),
    ).toBeVisible();
  await expect(page.getByText('A Jacke 01', { exact: true }).first()).toBeVisible();
  await page.goto('/dashboard');
  await openSettings();
  await hidePlatform('Vinted');
  await page.goto('/dashboard');
  await expect(dashboard.getByRole('heading', { name: 'Übersicht', exact: true })).toBeVisible();
  await expect(markets).toHaveCount(0);
  await dashboard.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Schnellaktionen', exact: true })).toBeVisible();
});

test('Dashboard zeigt alle Aufgaben und bestätigt nur vollständig geladene Daten', async ({
  page,
}) => {
  await useNewDesign({ page });
  const options = { pausedSecondAccount: false };
  await mockMarketplaceOverview(page, options);
  for (const table of ['shipping_orders', 'carrier_configs'])
    await page.route('**/rest/v1/' + table + '?**', (r) => r.fulfill({ json: [] }));
  await page.route('**/rest/v1/rpc/marketplace_list_listing_drafts', (r) =>
    r.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (r) =>
    r.fulfill({
      json: { items: [], total: 0, nextCursor: null, filterCounts: { unread: 0, negotiating: 0 } },
    }),
  );
  await page.route('**/functions/v1/ebay-account', (r) => {
    const body = r.request().postDataJSON();
    return body.action === 'inbox'
      ? r.fulfill({
          json: {
            workspaceId,
            connectionId: body.connectionId,
            conversations: [],
            total: 0,
            nextOffset: null,
          },
        })
      : r.fallback();
  });
  await page.goto('/dashboard');
  const focus = page.locator('app-dashboard-focus');
  const checks = focus.locator('svg.text-fb-success');
  await expect(focus).toContainText('Nichts offen');
  await expect(checks).toHaveCount(4);
  await page.locator('app-dashboard .recent a[href="/sales"]').click();
  await expect(page.locator('app-sales')).toBeVisible();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    '**/rest/v1/sale_drafts?**',
    async (route) => {
      await pending;
      await route.fulfill({ json: [] });
    },
    { times: 1 },
  );
  await page.goBack();
  try {
    await expect(focus).toContainText('Nichts offen');
    await expect(checks).toHaveCount(4);
    await expect(page.locator('app-dashboard-trend')).toBeVisible();
  } finally {
    release();
  }
  await page.route(
    '**/rest/v1/sale_drafts?**',
    (r) =>
      r.fulfill({
        json: [
          {
            id: '85000000-0000-4000-8000-000000000005',
            workspace_id: workspaceId,
            title: 'Hoodie',
            sale_amount: 34,
            updated_at: '2026-10-14T12:00:00Z',
            vinted_source: {
              sale_state: 'sold',
              title: 'Hoodie',
              amount: 34,
              currency: 'EUR',
              is_bundle: false,
            },
            draft: {
              version: 1,
              lines: [
                {
                  target: 'free:Hoodie',
                  quantity: 1,
                  unitSalePrice: 34,
                  purchaseId: null,
                  sourceTitle: 'Hoodie',
                },
              ],
              platform: 'vinted',
              saleDate: '2026-10-14',
              platformFee: 0,
              shippingCost: 0,
              shippingRevenue: 0,
              shippingMode: 'platform_prepaid',
              additionalCosts: [],
              externalOrderId: '7567',
              buyerNotes: '',
            },
          },
        ],
      }),
    { times: 1 },
  );
  await page.reload();
  await expect(focus.getByRole('link', { name: /Verkäufe erfassen/ })).toHaveAttribute(
    'href',
    '/sales',
  );
  await expect(focus).toContainText('1 offen');
  options.pausedSecondAccount = true;
  await page.reload();
  await expect(page.getByRole('link', { name: /Testkonto B.*Pausiert/ })).toHaveAttribute(
    'href',
    '/marketplaces/vinted/accounts',
  );
  await expect(focus).toContainText('Nicht alle Konten erreichbar');
  await expect(checks).toHaveCount(1);
  await expect(focus).not.toContainText('Nichts offen');
});

test('Übersicht vergleicht Kennzahlen und trennt offene Postfächer', async ({ page }) => {
  await useNewDesign({ page });
  await mockMarketplaceOverview(page);
  await page.route('**/rest/v1/shipping_orders?**', (r) =>
    r.fulfill({
      json: [{ id: 'p', workspace_id: workspaceId, status: 'ready_to_pack', platform: 'ebay' }],
    }),
  );
  await page.route('**/rest/v1/carrier_configs?**', (r) => r.fulfill({ json: [] }));
  await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (r) =>
    r.fulfill({
      json: { items: [], total: 2, nextCursor: null, filterCounts: { unread: 2, negotiating: 1 } },
    }),
  );
  await page.route('**/functions/v1/ebay-account', (r) => {
    const body = r.request().postDataJSON();
    return body.action === 'inbox'
      ? r.fulfill({
          json: {
            workspaceId,
            connectionId: body.connectionId,
            conversations: [],
            total: 3,
            nextOffset: null,
          },
        })
      : r.fallback();
  });
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/dashboard');
  const dashboard = page.locator('app-dashboard');
  await expect(dashboard.getByRole('link', { name: /Verhandlungen prüfen/ })).toHaveAttribute(
    'href',
    '/marketplaces/vinted/messages?accountView=all-accounts&filter=negotiating',
  );
  await dashboard.locator('[data-kpi="sales"]').click();
  const chart = dashboard.getByRole('slider', { name: 'Verkäufe im Verlauf' });
  await chart.press('Home');
  await expect(chart).toHaveAttribute('aria-valuenow', '1');
  await expect(dashboard.getByRole('link', { name: /Pakete versenden/ })).toHaveAttribute(
    'href',
    '/fulfillment',
  );
  await dashboard.getByRole('button', { name: /Nachrichten beantworten/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Nachrichten beantworten' });
  await expect(dialog.getByRole('link', { name: 'Vinted (2)' })).toHaveAttribute(
    'href',
    '/marketplaces/vinted/messages?accountView=all-accounts&filter=unread',
  );
  await expect(dialog.getByRole('link', { name: 'eBay (3)' })).toHaveAttribute(
    'href',
    '/marketplaces/ebay/messages?filter=unread',
  );
  await page.keyboard.press('Escape');
  const sales = dashboard.locator('.recent');
  const markets = dashboard
    .locator('app-card')
    .filter({ has: page.locator('app-dashboard-marketplaces') });
  const focus = dashboard.locator('app-dashboard-focus');
  const box = async (locator: typeof sales) => (await locator.boundingBox())!;
  const trend = dashboard.locator('app-dashboard-trend');
  await expect(dashboard.getByText('Bestand im Blick')).toHaveCount(0);
  expect((await box(markets)).y).toBe((await box(focus)).y);
  expect((await box(markets)).height).toBe((await box(focus)).height);
  expect((await box(sales)).width).toBeCloseTo((await box(trend)).width, -1);
  await expect(
    dashboard.getByRole('button', { name: /Fokus nach oben|Chart nach oben/ }),
  ).toHaveCount(0);
  expect((await box(focus)).y).toBeLessThan((await box(chart)).y);
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await box(markets)).y).toBeGreaterThan((await box(focus)).y);
  expect((await box(sales)).y).toBeGreaterThan((await box(chart)).y);
  expect(await dashboard.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

test('Dashboard zeigt den gesamten Vergleichszeitraum, verkaufte Plattformen und kompakte Verkaufszeilen', async ({
  page,
}) => {
  await useNewDesign({ page });
  await page.clock.install({ time: new Date('2026-10-15T12:00:00Z') });
  await mockMarketplaceOverview(page);
  const title = 'Sportschuh ' + 'Modellnummer '.repeat(15);
  const sale = {
    id: '25000000-0000-4000-8000-000000000051',
    workspace_id: workspaceId,
    platform: 'vinted',
    sale_date: '2026-10-14',
    sale_price: 80,
    platform_fee: 0,
    shipping_cost: 0,
    packaging_cost: 0,
    other_costs: 0,
    inventory_item_id: '25000000-0000-4000-8000-000000000052',
    inventory_item: {
      id: '25000000-0000-4000-8000-000000000052',
      workspace_id: workspaceId,
      title,
      status: 'sold',
      allocated_purchase_cost: 10,
      costs: [],
      media: [
        {
          storage_path: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
          mime_type: 'image/svg+xml',
          is_primary: true,
        },
      ],
    },
  };
  await mockSales(page, [
    sale,
    {
      ...sale,
      id: '25000000-0000-4000-8000-000000000053',
      sale_date: '2026-09-04',
      sale_price: 42,
      platform: 'ebay',
    },
  ] as unknown as Sale[]);
  await page.route('**/rest/v1/shipping_orders?**', (r) =>
    r.fulfill({
      json: [
        {
          id: 'p',
          workspace_id: workspaceId,
          status: 'shipped',
          sale_id: sale.id,
          platform: 'vinted',
        },
      ],
    }),
  );
  await page.route('**/rest/v1/carrier_configs?**', (r) => r.fulfill({ json: [] }));
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/dashboard');
  await page.locator('#dashboard-range').click();
  await page.getByRole('option', { name: 'Dieser Monat' }).click();
  await expect(page.locator('app-dashboard-trend')).toContainText(
    /Vorzeitraum 01.–15.09. · 42,00\s*€/,
  );
  const slider = page.getByRole('slider', { name: 'Umsatz im Verlauf' });
  const tooltip = slider.getByRole('tooltip');
  await expect(slider.getByText('Do', { exact: true }).first()).toBeVisible();
  const width = (await slider.boundingBox())!.width;
  await slider.hover({ position: { x: (width * 13) / 14, y: 90 } });
  await expect(tooltip).toContainText(/Mi 14.10. · 80,00\s*€/);
  await slider.press('Home');
  await expect(tooltip).toContainText('Do 01.10.');
  await slider.press('Escape');
  await expect(tooltip).toBeHidden();
  await page.locator('#dashboard-platform').click();
  await expect(page.getByRole('option')).toHaveCount(3);
  await expect(page.getByRole('option', { name: 'eBay' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Vinted' })).toBeVisible();
  await page.keyboard.press('Escape');
  const row = page.locator('app-dashboard-sales a').first();
  await expect(row.locator('app-product-thumbnail img')).toBeVisible();
  await expect(row).toContainText('Versendet');
  await expect(row.locator('time:visible')).toHaveText('14.10.26');
  await expect(page.getByText('Umsatz, Ausgaben und Gewinn im Detail')).toHaveCount(0);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 940 });
    expect(
      await row
        .locator('strong')
        .first()
        .evaluate((el) => el.clientWidth < el.scrollWidth),
    ).toBe(true);
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 760 });
  await page
    .locator('app-dashboard-marketplaces')
    .getByRole('link', { name: /Vinted/ })
    .click();
  await expect(page).toHaveURL(/\/sales\?platform=vinted&range=month$/);
  await expect(page.locator('app-sales h1')).toBeInViewport();
  await expect(page.locator('app-sales app-merchandise-summary')).toContainText(/80,00\s*€/);
  await expect(
    page.getByRole('button', { name: 'Zeitraum entfernen – Dieser Monat' }),
  ).toBeVisible();
});
