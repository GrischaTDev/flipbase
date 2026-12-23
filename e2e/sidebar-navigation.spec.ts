import { mockActionOverview } from './support/action-overview-fixture';
import { useNewDesign } from './support/new-design';
import axe from 'axe-core';
import { expect, test, type Page } from '@playwright/test';
import { mockMarketplace } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
test('wechselt im Header ohne Seitenwechsel und merkt sich die Auswahl', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockMarketplace(page);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/dashboard?range=month');
  const header = page.locator('app-header');
  const classic = page.locator('app-sidebar[classic]');
  const modern = page.locator('app-sidebar[workspace]');
  const button = (name: string) => header.getByRole('button', { name, exact: true });
  await expect(classic).toHaveCount(1);
  await expect(page.locator('app-dashboard-marketplaces')).toHaveCount(0);
  const dashboard = await page.locator('app-dashboard').elementHandle();
  await button('Dunkles Design aktivieren').click();
  await button('Neues Design').click();
  await expect(modern).toHaveCount(1);
  await expect(classic).toHaveCount(0);
  await expect(page.locator('app-dashboard-marketplaces')).toHaveCount(1);
  expect(await dashboard.evaluate((node) => node.isConnected)).toBe(true);
  await expect(button('Helles Design aktivieren')).toBeVisible();
  await expect(page).toHaveURL(/dashboard\?range=month$/);
  await page.reload();
  await expect(modern).toHaveCount(1);
  await button('Altes Design').click();
  await expect(classic).toHaveCount(1);
  await expect(modern).toHaveCount(0);
  await expect(button('Dunkles Design aktivieren')).toBeVisible();
  await page.reload();
  await expect(button('Neues Design')).toBeVisible();
});
async function openDashboard(page: Page) {
  await useNewDesign({ page });
  await mockMarketplace(page);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/dashboard');
  await expect(page.locator('main h1')).toBeVisible();
}

test('findet Einstellungen und Community vom Dashboard aus ohne doppelte Ziele', async ({
  page,
}) => {
  await openDashboard(page);
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Menü durchsuchen' });
  const search = dialog.getByRole('combobox');
  for (const [term, path] of [
    ['Rechtliches', '/settings/legal'],
    ['Einstellungen Stammdaten', '/master-data'],
    ['Live-Chat', '/community/chat'],
    ['Bugs', '/community/feedback'],
    ['Shop Demo', '/shop'],
    ['Unternehmen', '/settings/company'],
  ]) {
    await search.fill(term);
    await expect(dialog.locator('a[href="' + path + '"]')).toHaveCount(1);
  }
  await search.press('Enter');
  await expect(page).toHaveURL(/\/settings\/company$/);
  await page.keyboard.press('Control+k');
  await search.fill('Unternehmen');
  await expect(dialog.locator('a[href="/settings/company"]')).toHaveCount(1);
});
test('hält die Sidebar kompakt und hebt den aktiven Bereich neutral hervor @pr-smoke', async ({
  page,
}) => {
  await openDashboard(page);
  await page.goto('/sales');

  const sidebar = page.locator('app-sidebar > aside[aria-label="Hauptnavigation"]');
  const activeLink = sidebar.locator('a[aria-current="page"]');
  const group = sidebar.getByRole('heading', { name: 'Warenwirtschaft', exact: true });
  const groupIcon = group.locator('.glyph');

  await expect(sidebar).toBeVisible();
  await expect(group).toBeVisible();
  await expect(sidebar.locator('.menu-group button, .menu-group a svg')).toHaveCount(0);
  await expect(sidebar.locator('.menu-group .glyph')).toHaveCount(3);
  await expect(sidebar.locator('.menu-group .glyph.bg-fb-primary')).toHaveCount(1);
  await expect(sidebar.locator('#sidebar-tools a[href="/research"]')).toBeVisible();
  for (const platform of ['vinted', 'ebay', 'kleinanzeigen']) {
    const mark = sidebar.locator(`[data-area="${platform}"] .platform-mark`);
    await expect(mark).toHaveCSS('mask-image', new RegExp(platform));
    await expect(mark).toHaveCSS('background-color', 'rgb(205, 210, 222)');
  }
  await expect(activeLink).toHaveText(/Verkäufe/);
  await expect(activeLink).toHaveCSS('background-color', 'rgb(236, 239, 243)');
  await expect(activeLink).toHaveCSS('color', 'rgb(25, 28, 37)');
  await expect(groupIcon).toHaveCSS('color', 'rgb(26, 26, 26)');
  await expect(groupIcon).toHaveCSS('background-color', 'rgb(252, 198, 1)');
  expect(await activeLink.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)).toBe(
    'rgb(252, 198, 1)',
  );

  const demoBadge = sidebar.locator('span', { hasText: 'Demo' });
  await expect(demoBadge).toHaveCount(1);
  for (const badge of await demoBadge.all()) {
    await expect(badge).toHaveCSS('background-color', 'rgb(252, 198, 1)');
    await expect(badge).toHaveCSS('color', 'rgb(26, 26, 26)');
  }

  const sidebarWidth = await sidebar.evaluate((element) => element.getBoundingClientRect().width);
  expect(sidebarWidth).toBe(368);

  const overflowingLinks = await sidebar
    .locator('nav a:not(.tariff-link)')
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.scrollWidth > element.clientWidth)
        .map((element) => element.textContent?.trim()),
    );
  expect(overflowingLinks).toEqual([]);

  await expect(sidebar.locator('#sidebar-group-shop')).toHaveCount(0);
  const tariffLink = sidebar.getByRole('link', { name: 'Tarife entdecken', exact: true });
  await expect(tariffLink).toHaveCSS('overflow-x', 'hidden');
  const tariffContentFits = await tariffLink.evaluate((element) => {
    // Die abgeschnittenen Orbitflächen vergrößern scrollWidth; geprüft wird
    // deshalb der vollständige sichtbare Inhalt innerhalb der Linkfläche.
    const bounds = element.getBoundingClientRect();
    const label = element.querySelector(':scope > span:not([aria-hidden])')!;
    const labelBounds = label.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(label);
    const textRects = [...range.getClientRects()];
    const icon = element.querySelector(':scope > svg')!.getBoundingClientRect();
    const navigation = element.closest('nav')!;
    return {
      label:
        textRects.length > 0 &&
        textRects.every(
          (rect) =>
            rect.left >= Math.max(bounds.left, labelBounds.left) &&
            rect.right <= Math.min(bounds.right, labelBounds.right),
        ),
      icon: icon.left >= bounds.left && icon.right <= bounds.right,
      navigation: navigation.scrollWidth <= navigation.clientWidth,
    };
  });
  expect(tariffContentFits).toEqual({ label: true, icon: true, navigation: true });

  const firstLinkHeight = await sidebar
    .locator('.menu .direct')
    .first()
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(firstLinkHeight).toBe(36);

  const firstLink = sidebar.locator('.menu .direct').first();
  await sidebar.locator('.search').press('Tab');
  await expect(firstLink).toBeFocused();
  await expect(firstLink).toHaveCSS('outline-style', 'solid');

  await page.addScriptTag({ content: axe.source });
  const accessibility = await page.evaluate(async () =>
    (window as Window & { axe: typeof axe }).axe.run(
      document.querySelector('app-sidebar > aside') ?? document.body,
      { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    ),
  );
  expect(accessibility.violations).toEqual([]);
});

test('verwendet im dunklen Design eine neutrale aktive Auswahlfläche', async ({ page }) => {
  await openDashboard(page);
  await page.goto('/sales');
  await page.getByRole('button', { name: 'Dunkles Design aktivieren', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  const activeLink = page.locator('app-sidebar a[aria-current="page"]');
  const groupIcon = page.locator('#sidebar-group-merchandise .glyph');
  await expect(activeLink).toHaveCSS('background-color', 'rgb(56, 62, 74)');
  await expect(activeLink).toHaveCSS('color', 'rgb(246, 247, 251)');
  await expect(groupIcon).toHaveCSS('color', 'rgb(26, 26, 26)');
  await expect(groupIcon).toHaveCSS('background-color', 'rgb(252, 198, 1)');
  expect(await activeLink.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)).toBe(
    'rgb(252, 198, 1)',
  );

  const demoBadge = page.locator('app-sidebar span', { hasText: 'Demo' });
  await expect(demoBadge).toHaveCount(1);
  for (const badge of await demoBadge.all()) {
    await expect(badge).toHaveCSS('background-color', 'rgb(252, 198, 1)');
    await expect(badge).toHaveCSS('color', 'rgb(26, 26, 26)');
  }
});

test.describe('Mobile Navigation mit Touch', () => {
  test.use({ hasTouch: true });
  test('hält Profil und Aktionen in beiden Designs auf einer Zeile', async ({ page }) => {
    await useNewDesign({ page });
    await mockActionOverview(page);
    await page.route('**/rest/v1/rpc/is_platform_operator', (r) => r.fulfill({ json: false }));
    await page.route('**/rest/v1/rpc/community_request', (r) =>
      r.fulfill({ json: { items: [], unread: 0, permissions: ['tickets'], invited: false } }),
    );
    await page.goto('/dashboard');
    const header = page.locator('app-header header');
    await expect(header.getByRole('button', { name: /Laufende Aktionen/ })).toBeVisible();
    await expect(header.getByRole('link', { name: 'Support-Center öffnen' })).toBeVisible();
    await expect(
      header.getByRole('button', { name: /Benutzermenü öffnen/ }).locator('div.rounded-full'),
    ).toBeVisible();
    for (const target of ['Altes Design', 'Neues Design']) {
      const button = header.getByRole('button', { name: target });
      for (const width of [390, 384, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(button).toBeInViewport({ ratio: 1 });
        await expect(header.getByRole('button', { name: /Benutzermenü öffnen/ })).toBeInViewport({
          ratio: 1,
        });
        const centers = await header.locator('button:visible,a:visible').evaluateAll((elements) =>
          elements.map((e) => {
            const rect = e.getBoundingClientRect();
            return rect.y + rect.height / 2;
          }),
        );
        expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(3);
        expect(await header.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      }
      if (target === 'Neues Design') {
        const user = header.getByRole('button', { name: /Benutzermenü öffnen/ });
        await user.click();
        await expect(header.getByRole('link', { name: 'Support-Center öffnen' })).toHaveAttribute(
          'href',
          '/team/community/home',
        );
        await user.click();
      }
      await button.click();
    }
  });
  test('übernimmt den gelben aktiven Zustand auch in der mobilen Navigation', async ({ page }) => {
    await openDashboard(page);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/sales');

    const activeLink = page.locator('app-bottom-nav a[aria-current="page"]');
    await expect(activeLink).toHaveText('Verkäufe');
    const marker = activeLink.locator('.quick-icon');
    await expect(marker).toHaveCSS('background-color', 'rgb(252, 198, 1)');
    await expect(marker).toHaveCSS('color', 'rgb(26, 26, 26)');

    const sidebar = page.locator('app-sidebar > aside[aria-label="Hauptnavigation"]');
    const sidebarLinkHeight = await sidebar
      .locator('.menu .direct')
      .first()
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(sidebarLinkHeight).toBeGreaterThanOrEqual(44);
  });
  test('füllt den Bildschirm und wechselt zwischen Vinted- und Finanzzielen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    await page.goto('/marketplaces/vinted/listings');
    const vinted = page.getByRole('navigation', { name: 'Vinted-Schnellnavigation' });
    await expect(vinted.getByRole('link')).toHaveText([
      'Übersicht',
      'Postfach',
      'Kleiderschrank',
      'Verkäufe',
    ]);
    await expect(vinted.getByRole('link', { name: 'Kleiderschrank', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(vinted.getByRole('link', { name: 'Übersicht', exact: true })).toHaveAttribute(
      'href',
      '/marketplaces/vinted/overview',
    );
    await page.setViewportSize({ width: 320, height: 844 });
    const wardrobe = vinted.getByRole('link', { name: 'Kleiderschrank', exact: true });
    expect(
      await wardrobe.evaluate(
        (link) =>
          link.lastElementChild!.getBoundingClientRect().width <=
          link.getBoundingClientRect().width,
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(vinted.getByRole('button')).toHaveCount(0);
    const menuButton = page
      .locator('app-header')
      .getByRole('button', { name: 'Menü', exact: true });
    const menu = page.getByRole('dialog', { name: 'Menü', exact: true });
    await menuButton.tap();
    await expect(menu).toBeVisible();
    await expect(menu.locator('aside')).toHaveCSS('width', '390px');
    await expect(menu.locator('aside')).toHaveCSS('height', '844px');
    await expect(menu.locator('#sidebar-listings [aria-current=page]')).toBeInViewport();
    await expect(menu.getByRole('link', { name: 'Versandscheine', exact: true })).toBeVisible();
    await expect(page.locator('[data-shell-content]')).toHaveAttribute('inert', '');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(menuButton).toBeFocused();
    await menuButton.tap();
    await menu.getByRole('link', { name: 'Vinted-Einstellungen', exact: true }).tap();
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/settings$/);
    await menuButton.tap();
    await expect(menu.locator('#sidebar-account [aria-current=page]')).toBeInViewport({ ratio: 1 });
    await menu.locator('[data-area=home]').tap();
    await expect(page).toHaveURL(/\/dashboard$/);
    await menu.getByRole('link', { name: 'Ausgaben', exact: true }).tap();
    await expect(menu).toHaveCount(0);
    await expect(page).toHaveURL(/\/expenses$/);
    const finances = page.getByRole('navigation', { name: 'Finanz-Schnellnavigation' });
    await expect(finances.getByRole('link')).toHaveText([
      'Übersicht',
      'Ausgaben',
      'Steuern',
      'Auswertungen',
    ]);
    await finances.getByRole('link', { name: 'Steuern & DATEV', exact: true }).tap();
    await expect(page).toHaveURL(/\/accounting$/);
    await finances.getByRole('link', { name: 'Auswertungen', exact: true }).tap();
    await expect(page).toHaveURL(/\/analytics$/);
    await expect(finances.getByRole('button')).toHaveCount(0);
    await menuButton.tap();
    await expect(menu).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 844 });
    await expect(menu).toHaveCount(0);
    await expect(page.locator('[data-shell-content]')).not.toHaveAttribute('inert', '');
  });
});

test('stellt das Seitenmenü beim Zurückwechseln zur breiten Ansicht wieder her', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDashboard(page);
  await page.goto('/marketplaces/vinted/overview?accountView=all-accounts');
  const panel = page.locator('app-sidebar .panel');
  const header = page.locator('app-header');
  await expect(panel).toBeVisible();

  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Untermenü öffnen', exact: true }).click();
  await expect(panel).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  await header.getByRole('button', { name: 'Menü', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menü', exact: true });
  await menu.locator('a[href="/marketplaces/vinted/messages"]').click();
  await expect(page).toHaveURL((url) => url.pathname === '/marketplaces/vinted/messages');
  await expect(menu).toHaveCount(0);

  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(panel).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Untermenü ausblenden', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(panel).toBeHidden();
});

for (const [platform, userAgent, label, keys] of [
  ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Strg + K', 'Control+K'],
  ['macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', '⌘ + K', 'Meta+K'],
]) {
  test.describe(platform, () => {
    test.use({ userAgent });
    test('zeigt das passende Tastenkürzel und öffnet die Menüsuche', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openDashboard(page);
      const search = page.getByRole('button', { name: 'Menü durchsuchen', exact: true });
      await expect(search.locator('kbd')).toHaveText(label);
      await page.keyboard.press(keys);
      const dialog = page.getByRole('dialog', { name: 'Menü durchsuchen', exact: true });
      await expect(
        dialog.getByRole('combobox', { name: 'Alle Bereiche durchsuchen' }),
      ).toBeFocused();
    });
  });
}

test('bindet die Desktop-Sidebar an den Viewport und lässt die Navigation intern scrollen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await openDashboard(page);
  await page.goto('/sales');

  const sidebar = page.locator('app-sidebar > aside[aria-label="Hauptnavigation"]');
  const metrics = await sidebar.evaluate((element) => {
    const navigation = element.querySelector('.menu');
    return {
      height: element.getBoundingClientRect().height,
      navigationClientHeight: navigation?.clientHeight ?? 0,
      navigationScrollHeight: navigation?.scrollHeight ?? 0,
    };
  });

  expect(metrics.height).toBe(480);
  expect(metrics.navigationScrollHeight).toBeGreaterThan(metrics.navigationClientHeight);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const scrolledMetrics = await sidebar.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return { top: bounds.top, bottom: bounds.bottom };
  });
  expect(scrolledMetrics.top).toBe(0);
  expect(scrolledMetrics.bottom).toBe(480);
});

test('öffnet den Online-Shop als eigenen Bereich mit Verwaltung und Demo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await openDashboard(page);
  const merchandise = page.locator('#sidebar-merchandise');
  await expect(merchandise.locator('a')).toHaveText([
    'Einkäufe',
    'Verkäufe',
    'Bestand',
    'Inserate',
    'Versand',
  ]);
  const shop = page.locator('[data-area=shop]');
  await expect(shop).toHaveAttribute('href', '/store/overview');
  await shop.click();
  await expect(page).toHaveURL(/\/store\/overview$/);
  await expect(shop).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('heading', { name: 'Online-Shop', exact: true })).toBeVisible();
  await expect(page.getByText('Gestaltung', { exact: true })).toBeVisible();
  await expect(page.getByText('Eigene Domain', { exact: true })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Online-Shop', exact: true });
  await expect(menu.getByRole('link')).toHaveText([
    'Übersicht',
    'Shop & Zahlungen',
    /Shop-Vorschau\s*Demo/,
  ]);
  await expect(menu.getByRole('link', { name: /Shop-Vorschau/ })).toHaveAttribute('href', '/shop');
  await menu.getByRole('link', { name: 'Shop & Zahlungen', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/store$/);
  await expect(menu.getByRole('link', { name: 'Shop & Zahlungen', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('checkbox', { name: 'Shop-System aktivieren' })).toBeChecked();
  await page.goto('/store/settings');
  await expect(page).toHaveURL(/\/settings\/store$/);
});
