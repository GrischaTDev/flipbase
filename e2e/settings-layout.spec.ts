import { expect, test, type Locator, type Page } from '@playwright/test';
import axe from 'axe-core';
import { waitForThemeTransition } from './support/theme-transition';
import { accountIds, workspaceId } from './support/marketplace-account-fixture';
import { settingsBackend } from './support/settings-backend-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

async function wheelInside(page: Page, region: Locator, delta: number): Promise<void> {
  const box = await region.boundingBox();
  expect(box).not.toBeNull();
  const middle = Math.min(box!.y + box!.height / 2, page.viewportSize()!.height / 2);
  await page.mouse.move(box!.x + box!.width / 2, middle);
  await page.mouse.wheel(0, delta);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

const scrollTop = (region: Locator) => region.evaluate((element) => element.scrollTop);
const pageScrollTop = (page: Page) => page.evaluate(() => window.scrollY);
const remainingPageScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollHeight - innerHeight - window.scrollY);
const remainingScroll = (region: Locator) =>
  region.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);

async function expectPageInsideViewport(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => ({
      top: window.scrollY,
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      verticalOverflow: Math.max(0, document.documentElement.scrollHeight - innerHeight),
    })),
  ).toEqual({ top: 0, horizontalOverflow: 0, verticalOverflow: 0 });
}

/** Der Inhalt darf keinen eigenen Scrollbereich haben; nur die Seite scrollt. */
async function expectOnlyPageScrolls(page: Page): Promise<void> {
  expect(
    await page.locator('app-settings-shell').evaluate((shell) => {
      const nested: string[] = [];
      for (let element: Element | null = shell; element; element = element.parentElement)
        if (element !== document.documentElement && element !== document.body)
          if (/auto|scroll/.test(getComputedStyle(element).overflowY)) nested.push(element.tagName);
      const content = shell.querySelector('[data-settings-content]')!;
      if (/auto|scroll/.test(getComputedStyle(content).overflowY))
        nested.push('Einstellungsinhalt');
      return nested;
    }),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('Einstellungen scrollen mit der Seite und das Menü bleibt unabhängig stehen @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  await page.route('**/rest/v1/rpc/sniper_feed_access_status', (route) =>
    route.fulfill({ json: 'allowed' }),
  );
  await page.route('**/rest/v1/vinted_listing_categories**', (route) =>
    route.fulfill({
      json: [{ id: 1, parent_id: null, title: 'Damen', path: null, tree_observed_at: null }],
    }),
  );
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/settings/account');
  const selection = page.getByRole('combobox', { name: 'Einstellungsbereich auswählen' });
  await expect(page.locator('app-sidebar .heading')).toContainText('Einstellungen');
  await expect(selection).toBeHidden();
  await page.getByRole('button', { name: 'Untermenü ausblenden' }).click();
  await expect(selection).toBeVisible();
  await page.locator('app-sidebar [data-area=settings]').click();
  await expect(selection).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 600 });
  const navigation = page.getByRole('navigation', { name: 'Einstellungsbereiche', exact: true });
  const content = page.locator('[data-settings-content]');
  await expect(navigation).toBeVisible();
  await expect(page.locator('app-sidebar .menu [aria-current=page]')).toHaveAttribute(
    'href',
    '/settings/account',
  );
  await expect(page.locator('app-sidebar [data-area=master-data]')).toHaveCount(0);
  await expect(content.getByRole('heading', { name: 'Profil', exact: true })).toBeVisible();
  for (const name of ['Verkauf & Versand', 'App & Verbindungen', 'Daten & Rechtliches']) {
    await expect(navigation.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await navigation.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect.poll(() => remainingScroll(navigation)).toBeGreaterThan(0);
  await expect.poll(() => remainingPageScroll(page)).toBeGreaterThan(0);
  const navigationTop = (await navigation.boundingBox())!.y;

  await wheelInside(page, content, 240);
  await expect.poll(() => pageScrollTop(page)).toBeGreaterThan(0);
  const contentPosition = await pageScrollTop(page);
  expect(await scrollTop(navigation)).toBe(0);
  expect((await navigation.boundingBox())!.y).toBe(navigationTop);

  await wheelInside(page, navigation, 220);
  await expect.poll(() => scrollTop(navigation)).toBeGreaterThan(0);
  expect(await pageScrollTop(page)).toBe(contentPosition);
  await wheelInside(page, navigation, 10_000);
  await expect.poll(() => remainingScroll(navigation)).toBeLessThan(2);
  await wheelInside(page, navigation, 240);
  expect(await pageScrollTop(page)).toBe(contentPosition);
  const navigationPosition = await scrollTop(navigation);

  await wheelInside(page, content, 10_000);
  await expect.poll(() => remainingPageScroll(page)).toBeLessThan(2);
  await wheelInside(page, content, 240);
  expect(await scrollTop(navigation)).toBe(navigationPosition);
  expect((await navigation.boundingBox())!.y).toBe(navigationTop);
  await expectOnlyPageScrolls(page);

  await navigation.getByRole('link', { name: 'App Persönliche Darstellung', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/app$/);
  expect(await pageScrollTop(page)).toBe(0);
  expect(await scrollTop(navigation)).toBe(navigationPosition);

  const sidebar = page.locator('app-sidebar');
  await sidebar.locator('[data-area="vinted"]').click();
  await expect(sidebar.locator('#sidebar-group-feed')).toBeVisible();
  await sidebar.getByRole('link', { name: 'Live-Feeds', exact: true }).click();
  await expect(page).toHaveURL(/\/marketplaces\/vinted\/feed$/);
  await expect(
    page.getByRole('heading', { name: 'Vinted Sniper', level: 1, exact: true }),
  ).toBeVisible();
  await expectPageInsideViewport(page);
  await sidebar.locator('[data-area=settings]').click();
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(navigation).toBeVisible();
  await expect.poll(() => remainingPageScroll(page)).toBeGreaterThan(0);
  await expectOnlyPageScrolls(page);
});

test.describe('Mobile Einstellungsnavigation', () => {
  test.use({ viewport: { width: 390, height: 650 }, hasTouch: true, isMobile: true });

  test('Einstellungen scrollen mit der Seite und ein Bereichswechsel beginnt oben @pwa-layout', async ({
    page,
  }) => {
    await settingsBackend(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/settings/account');
    const selection = page.getByRole('combobox', { name: 'Einstellungsbereich auswählen' });
    const content = page.locator('[data-settings-content]');
    await expect(selection).toBeVisible();
    await expect(content.getByRole('heading', { name: 'Profil', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Einstellungsbereiche' })).toBeHidden();

    await wheelInside(page, content, 10_000);
    await expect.poll(() => remainingPageScroll(page)).toBeLessThan(2);
    const signOut = content.getByRole('button', {
      name: 'Von allen Geräten abmelden',
      exact: true,
    });
    await expect(signOut).toBeInViewport();
    const bottomNavigation = await page.locator('[data-shell-bottom-nav] nav').boundingBox();
    const contentBox = (await content.boundingBox())!;
    expect(contentBox.y + contentBox.height).toBeLessThanOrEqual(bottomNavigation!.y);
    await expectOnlyPageScrolls(page);

    await selection.click();
    await page.getByRole('option', { name: 'App', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/app$/);
    await expect(page.locator('app-settings-shell > div > header h1')).toHaveText('App');
    expect(await pageScrollTop(page)).toBe(0);
    await expect(selection).toBeInViewport();
    await expectOnlyPageScrolls(page);
  });

  test('Profilbild wird über den Stift ausgewählt und erst beim Speichern dauerhaft übernommen @pwa-layout', async ({
    page,
  }) => {
    await settingsBackend(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const userId = '25000000-0000-4000-8000-000000000001';
    let profile = {
      id: userId,
      email: 'marketplace@example.test',
      full_name: 'Marktplatz-Test',
      avatar_url: null as string | null,
    };
    const writes: string[] = [];
    const uploaded = new Map<string, Buffer>();
    let downloads = 0;
    await page.route('**/rest/v1/profiles**', (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON();
        expect(new URL(route.request().url()).searchParams.get('id')).toBe(`eq.${userId}`);
        expect(uploaded.has(body.avatar_url)).toBe(true);
        writes.push('profile');
        profile = { ...profile, full_name: body.full_name, avatar_url: body.avatar_url };
      }
      return route.fulfill({ json: profile });
    });
    await page.route('**/storage/v1/object/profile-avatars/**', (route) => {
      const path = new URL(route.request().url()).pathname.split('/profile-avatars/')[1];
      expect(route.request().headers()['authorization']).toMatch(/^Bearer /u);
      if (route.request().method() === 'GET') {
        const bytes = uploaded.get(path);
        expect(bytes).toBeDefined();
        downloads++;
        return route.fulfill({ contentType: 'image/png', body: bytes! });
      }
      expect(route.request().method()).toBe('POST');
      expect(path).toMatch(new RegExp(`^${userId}/[0-9a-f-]+\\.png$`));
      expect(route.request().postDataBuffer()?.includes(image)).toBe(true);
      uploaded.set(path, image);
      writes.push('upload');
      return route.fulfill({ json: { Id: path, Key: `profile-avatars/${path}` } });
    });

    await page.goto('/settings/account');
    const settings = page.locator('app-account-settings');
    const edit = settings.getByRole('button', { name: 'Profilbild ändern', exact: true });
    const avatar = settings.locator('[data-account-avatar] img');
    const headerAvatar = page.locator('app-header button[aria-controls="header-user-menu"] img');
    await expect(edit).toBeInViewport();
    await expect(avatar).toHaveCount(0);
    await expect(headerAvatar).toHaveCount(0);
    const image = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#fcc601';
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png').split(',')[1];
      }),
      'base64',
    );

    const chooserPromise = page.waitForEvent('filechooser');
    await edit.click();
    await (
      await chooserPromise
    ).setFiles({ name: 'profil.png', mimeType: 'image/png', buffer: image });
    await expect(avatar).toHaveAttribute('src', /^blob:/u);
    await expect
      .poll(() => avatar.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBe(32);
    expect(writes).toEqual([]);
    await expect(headerAvatar).toHaveCount(0);
    await settings.getByRole('button', { name: 'Änderungen speichern', exact: true }).click();
    await expect(headerAvatar).toHaveAttribute('src', /^blob:/u);
    expect(writes).toEqual(['upload', 'profile']);
    const savedPath = profile.avatar_url;
    expect(savedPath).not.toBeNull();
    const downloadsBeforeReload = downloads;

    await page.reload();
    await expect(avatar).toHaveAttribute('src', /^blob:/u);
    await expect(headerAvatar).toHaveAttribute('src', /^blob:/u);
    await expect
      .poll(() => avatar.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBe(32);
    await expect
      .poll(() => headerAvatar.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBe(32);
    expect(downloads).toBeGreaterThan(downloadsBeforeReload);
    expect(profile.avatar_url).toBe(savedPath);
    expect(writes).toEqual(['upload', 'profile']);
    await expectOnlyPageScrolls(page);
  });
});

test('Prüfprotokoll bleibt nach dem Wechsel aus den Einstellungen vollständig druckbar @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  const events = Array.from({ length: 16 }, (_, index) => ({
    id: `25000000-0000-4000-8000-${String(100 + index).padStart(12, '0')}`,
    workspace_id: workspaceId,
    entity_type: 'purchase',
    entity_id: '25000000-0000-4000-8000-000000000071',
    event_type: 'purchase_corrected',
    actor_id: null,
    reason: `Druckereignis ${index + 1}`,
    changes: { before: { total: index }, after: { total: index + 1 } },
    correlation_id: null,
    created_at: '2026-10-01T12:00:00Z',
  }));
  await page.route('**/rest/v1/rpc/list_business_events', (route) =>
    route.fulfill({ json: events }),
  );
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/settings/data');
  await page.getByRole('button', { name: 'Weitere Exporte', exact: true }).click();
  await page.getByRole('button', { name: 'Druckansicht / PDF', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/data\/print$/);
  const document = page.locator('app-audit-print');
  await expect(document.locator('ol > li')).toHaveCount(events.length);
  await expect(document.getByText('Druckereignis 16', { exact: true })).toBeVisible();

  await page.emulateMedia({ media: 'print' });
  expect(
    await document.evaluate((element) => {
      const clipped: string[] = [];
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(ancestor).overflowY))
          clipped.push(ancestor.tagName);
      }
      return clipped;
    }),
  ).toEqual([]);
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.load(await page.pdf({ format: 'A4' }));
  expect(pdf.getPageCount()).toBeGreaterThan(1);
});

for (const width of [1280, 390]) {
  test(`AI connection access can be edited without reconnecting at ${width}px @pwa-layout`, async ({
    page,
  }, testInfo) => {
    await settingsBackend(page);
    const account = { id: accountIds[0], display_name: 'Freigegebenes Konto' };
    const grant = {
      id: '25000000-0000-4000-8000-000000000081',
      client_id: '25000000-0000-4000-8000-000000000082',
      client_name: 'ChatGPT',
      permissions: { workspace: { sales: 'allow' }, vinted: { listings: 'allow' } },
      access_mode: 'read',
      connected: true,
      last_used_at: '2026-12-15T09:54:00Z',
      revoked_at: null,
      accounts: [account],
    };
    const changes: Record<string, unknown>[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.route('**/rest/v1/rpc/ai_connection_settings', (route) =>
      route.fulfill({ json: [grant] }),
    );
    await page.route('**/rest/v1/rpc/ai_connection_configure', (route) => {
      const input = route.request().postDataJSON();
      changes.push(input);
      expect(input.p_id).toBe(grant.id);
      expect(input.p_workspace_id).toBe(workspaceId);
      expect(input.p_expected_access_mode).toBe(grant.access_mode);
      expect(input.p_expected_connection_ids).toEqual(grant.accounts.map((item) => item.id));
      expect(input.p_permissions.workspace.bank).toBeUndefined();
      expect(input.p_permissions.workspace.sales).toBe('allow');
      expect(input.p_connection_ids).toEqual([]);
      expect(input.p_permissions.accounts).toBeUndefined();
      grant.permissions = input.p_permissions;
      grant.access_mode = input.p_access_mode;
      grant.accounts = input.p_connection_ids.length ? [account] : [];
      return route.fulfill({ json: null });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/settings/ai-connections');
    const region = page.getByRole('region', { name: 'KI-Apps', exact: true });
    await expect(region.getByRole('heading', { name: 'ChatGPT', exact: true })).toBeVisible();
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => {
        document.documentElement.classList.toggle('dark', value === 'dark');
        document.documentElement.setAttribute('data-theme', value);
      }, theme);
      await region.getByRole('button', { name: 'Rechte ändern', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Rechte für ChatGPT', exact: true });
      await expect(dialog).toBeVisible();
      const mode = dialog.getByRole('combobox', { name: 'Zugriff auf die Anwendung', exact: true });
      await mode.click();
      const target = theme === 'light' ? 'Individuell' : 'Nur lesen';
      await page.getByRole('option', { name: target, exact: true }).click();
      await expect(dialog.getByText(account.display_name)).toHaveCount(0);
      if (theme === 'light') {
        await dialog.locator('summary').filter({ hasText: 'Vinted' }).click();
        const publish = dialog.getByRole('checkbox', { name: 'Inserate veröffentlichen' });
        await publish.click();
        await expect(publish).toBeChecked();
      }
      await page.evaluate(axe.source);
      const violations = await page.evaluate(
        async () =>
          (
            await window.axe.run(
              { include: ['[role="dialog"]'] },
              { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } },
            )
          ).violations,
      );
      expect(violations, `${theme}, ${width}px`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (theme === 'light')
        await page.screenshot({
          path: testInfo.outputPath('ai-connection-editor.png'),
          animations: 'disabled',
        });
      await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(region.getByText(target, { exact: true })).toBeVisible();
      await expect(region.getByText('Verbunden', { exact: true })).toBeVisible();
    }
    expect(changes).toHaveLength(2);
    expect(changes[0]['p_permissions']).toMatchObject({ vinted: { publish: 'allow' } });
    await expect(region.getByText('Wartet auf Deine Freigabe')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('ai-apps.png'), animations: 'disabled' });
    const sheet = page.getByRole('dialog');
    await region.getByRole('button', { name: 'App verbinden' }).click();
    await page.screenshot({
      path: testInfo.outputPath('ai-app-picker.png'),
      animations: 'disabled',
    });
    for (const app of ['ChatGPT', 'Claude', 'Gemini', 'Andere KI-App']) {
      await sheet.getByRole('button', { name: new RegExp(app) }).click();
      await expect(sheet.getByRole('listitem')).toHaveCount(4);
      if (app === 'Gemini')
        await page.screenshot({
          path: testInfo.outputPath('ai-gemini.png'),
          animations: 'disabled',
        });
      await expect(sheet.getByRole('button', { name: 'MCP-Serveradresse kopieren' })).toBeVisible();
      await sheet.getByRole('button', { name: 'Zurück' }).click();
    }
    await sheet.getByRole('button', { name: 'So funktioniert’s' }).click();
    await expect(sheet.getByRole('listitem')).toHaveCount(3);
    await sheet.getByRole('button', { name: 'Schließen', exact: true }).click();
    expect(pageErrors).toEqual([]);
  });
}

// Die geöffnete Seite bleibt für den schmalen Überlauftest geladen.
// Struktur und AXE prüfen wir auf dem Desktop in beiden Farbschemata.
for (const [path, heading, selector] of [
  ['account', 'Konto', 'app-account-settings'],
  ['company', 'Unternehmen', 'app-company-settings'],
  ['numbering', 'Nummernkreise', 'app-numbering-settings'],
  ['team', 'Team & Rollen', 'app-team-settings'],
  ['marketplaces', 'Marktplätze', 'app-marketplaces-settings'],
  ['notifications', 'Benachrichtigungen', 'app-notification-settings'],
  ['store', 'Shop & Zahlungen', 'app-store-settings'],
  ['shipping', 'Versand', 'app-shipping-settings'],
  ['app', 'App', 'app-app-settings'],
]) {
  test(`settings/${path} uses accessible controls at 1280px and fits at 390px @pwa-layout`, async ({
    page,
  }, testInfo) => {
    await settingsBackend(page);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/settings/${path}`);
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    const feature = page.locator(selector);
    await expect(feature.locator('app-card').first()).toBeVisible();
    if (path === 'marketplaces') {
      await expect(
        feature.getByRole('link', { name: 'Konten und Inserate verwalten', exact: true }),
      ).toHaveAttribute('href', '/marketplaces/overview');
      await expect(feature.getByRole('link')).toHaveCount(1);
      for (const platform of ['Vinted', 'eBay', 'Kleinanzeigen']) {
        await expect(
          feature.getByRole('button', { name: `${platform} Sichtbar`, exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');
      }
    }
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (theme) => document.documentElement.classList.toggle('dark', theme === 'dark'),
        theme,
      );
      await waitForThemeTransition(page);
      await page.evaluate(axe.source);
      const violations = await feature.evaluate(
        async (element) =>
          (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
      );
      expect(violations, `${path}, ${theme}, 1280px`).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        path,
      ).toBe(true);
    }
    if (['marketplaces', 'numbering', 'team'].includes(path))
      await page.screenshot({ path: testInfo.outputPath(`${path}.png`), animations: 'disabled' });
    if (path === 'app') {
      await page.goto('/settings/app');
      await expect(page).toHaveURL(/\/settings\/app$/);
      await expect(
        page.getByRole('checkbox', { name: 'Aktionsübersicht anzeigen' }),
      ).not.toBeChecked();
      await expect(page.getByRole('link', { name: 'App & Geräte' })).toHaveCount(0);
    }
    await page.setViewportSize({ width: 390, height: 1000 });
    await expect(feature.locator('app-card').first()).toBeVisible();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        { message: `/settings/${path} bei 390px` },
      )
      .toBe(0);
    expect(pageErrors).toEqual([]);
  });
}

test('eBay uses compact account cards and opens connection management in a dialog @pwa-layout', async ({
  page,
}, testInfo) => {
  await settingsBackend(page);
  let connected = false;
  let connectRequests = 0;
  await page.route('**/functions/v1/ebay-account', (route) => {
    const action = route.request().postDataJSON().action as string;
    if (action === 'connect') {
      connectRequests++;
      return route.fulfill({
        json: { authorizationUrl: 'https://auth.ebay.com/oauth2/authorize?client_id=fixture' },
      });
    }
    return route.fulfill({
      json: {
        configured: true,
        connection: connected
          ? {
              workspaceId,
              connectionId: '65000000-0000-4000-8000-000000000001',
              status: 'connected',
              environment: 'production',
              username: 'Testkonto',
              lastReadAt: null,
            }
          : null,
      },
    });
  });
  await page.route('https://auth.ebay.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html lang="de"><title>eBay-Testanmeldung</title><body>eBay-Testanmeldung</body></html>',
    }),
  );
  await page.goto('/marketplaces/ebay/connection');
  await expect(page).toHaveURL(/\/marketplaces\/ebay\/connection$/);
  await expect(page.getByRole('heading', { name: 'Noch kein eBay-Konto verbunden' })).toBeVisible();
  await page.evaluate(axe.source);
  expect(
    await page.evaluate(
      async () =>
        (await (window as unknown as { axe: typeof axe }).axe.run('app-ebay-account')).violations,
    ),
  ).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('ebay-connect.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
  const connectDialog = page.getByRole('dialog', { name: 'eBay-Konto hinzufügen', exact: true });
  await expect(connectDialog).toBeVisible();
  await expect(
    connectDialog.getByText('Melde Dich bei eBay an und verbinde Dein Konto mit Flipbase.'),
  ).toBeVisible();
  await connectDialog.getByRole('button', { name: 'Mit eBay verbinden', exact: true }).click();
  await expect(page).toHaveURL(/auth\.ebay\.com\/oauth2\/authorize/);
  expect(connectRequests).toBe(1);
  connected = true;
  await page.goto(`/marketplaces/ebay/connection?ebay_result=connected&workspace=${workspaceId}`);
  await expect(page.getByRole('heading', { name: 'eBay-Konten', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Konto hinzufügen', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Erneut mit eBay verbinden', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText('Testkonto', { exact: true })).toBeVisible();
  for (const width of [1280, 390, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath(`ebay-connected-${width}.png`),
      animations: 'disabled',
    });
    await page.getByRole('button', { name: 'Testkonto einstellen', exact: true }).click();
    const settingsDialog = page.getByRole('dialog', {
      name: 'eBay-Konto – Einstellungen',
      exact: true,
    });
    await expect(
      settingsDialog.getByRole('button', { name: 'Verbindung trennen', exact: true }),
    ).toBeVisible();
    await settingsDialog.evaluate(async (element) => {
      await Promise.allSettled(
        element
          .getAnimations({ subtree: true })
          .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
          .map((animation) => animation.finished),
      );
    });
    await page.evaluate(axe.source);
    expect(
      await page.evaluate(
        async () =>
          (await (window as unknown as { axe: typeof axe }).axe.run('app-ebay-account')).violations,
      ),
    ).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toBeHidden();
    await expect(
      page.getByRole('button', { name: 'Testkonto einstellen', exact: true }),
    ).toBeFocused();
  }
});

for (const { hasTouch, theme } of [
  { hasTouch: false, theme: 'dark' },
  { hasTouch: true, theme: 'light' },
] as const) {
  test.describe('Apple-Controlrollen ' + (hasTouch ? 'Touch' : 'Desktop') + ' ' + theme, () => {
    test.use({ viewport: { width: hasTouch ? 834 : 1440, height: 1000 }, hasTouch });
    test('Shell bleibt beim Seitenwechsel gleich und Controls behalten ihre Rollen', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const readShell = () =>
        page.evaluate(() => {
          const header = document.querySelector('app-header > header')!;
          const sidebar = document.querySelector('app-sidebar > aside')!;
          return {
            header: getComputedStyle(header).backgroundColor,
            sidebar: getComputedStyle(sidebar).backgroundColor,
            height: header.getBoundingClientRect().height,
          };
        });
      await page.goto('/dashboard');
      await expect(page.getByRole('heading', { name: 'Übersicht', exact: true })).toBeVisible();
      const shell = await readShell();
      await page.goto('/purchases');
      const filter = page.getByRole('combobox', { name: 'Nach Verkäufer filtern', exact: true });
      await expect(filter).toBeVisible();
      expect(await readShell()).toEqual(shell);
      const sidebar = page.locator('app-sidebar nav');
      const finances = sidebar.locator('#sidebar-group-finances');
      if (hasTouch) await page.locator('app-sidebar .reopen').tap();
      const tools = sidebar.locator('#sidebar-group-tools');
      await expect(finances).toHaveRole('heading');
      await expect(sidebar.locator('#sidebar-finances a[href="/expenses"]')).toBeVisible();
      await expect(tools).toHaveRole('heading');
      await expect(sidebar.getByRole('link', { name: 'Deal-Rechner', exact: true })).toBeVisible();
      await expect(sidebar.locator('#sidebar-group-ideas')).toHaveCount(0);
      await expect(sidebar.locator('#sidebar-tools a[href="/research"]')).toBeVisible();
      const purchases = sidebar.locator('a[href="/purchases"]');
      const dashboard = sidebar.locator('a.direct[href="/dashboard"]');
      const iconColor = theme === 'light' ? 'rgb(88, 97, 112)' : 'rgb(180, 189, 206)';
      await expect(purchases).toHaveAttribute('aria-current', 'page');
      await expect(purchases).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(236, 239, 243)' : 'rgb(56, 62, 74)',
      );
      if (!hasTouch) {
        await dashboard.hover();
        await expect(dashboard).toHaveCSS('background-color', 'rgb(40, 44, 54)');
      }
      await expect(dashboard.locator('svg')).toHaveCSS('color', iconColor);
      if (hasTouch) await page.getByRole('button', { name: 'Untermenü ausblenden' }).tap();
      expect((await filter.boundingBox())!.width).toBeLessThanOrEqual(224);
      const primary = page
        .locator('app-page-header')
        .getByRole('button', { name: 'Neuer Einkauf', exact: true });
      await expect(primary).toHaveCSS('background-color', 'rgb(252, 198, 1)');
      await expect(primary).toHaveCSS('color', 'rgb(26, 26, 26)');
      for (const control of [filter, primary]) {
        await expect(control).toHaveCSS('border-radius', '6px');
        if (hasTouch) {
          await expect(control).toHaveCSS('border-width', '2px 1px');
          await expect(control).toHaveCSS('background-clip', 'padding-box');
          await expect(control).toHaveCSS('height', '44px');
          await expect(control).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
        }
      }
      if (hasTouch) await filter.tap({ position: { x: 24, y: 1 } });
      else await filter.click();
      const filterMenu = page.getByRole('listbox', {
        name: 'Nach Verkäufer filtern',
        exact: true,
      });
      await expect(filterMenu).toBeVisible();
      await expect(page.locator('.custom-select-menu').filter({ has: filterMenu })).toHaveCSS(
        'border-color',
        theme === 'light' ? 'rgb(220, 224, 231)' : 'rgb(66, 73, 89)',
      );
      await filter.press('Escape');
      await expect(filter).toBeFocused();
      await page.goto('/purchases/new');
      const seller = page.getByRole('combobox', { name: 'Verkäufer auswählen', exact: true });
      await expect(seller).toBeVisible();
      expect(await readShell()).toEqual(shell);
      const save = page.getByRole('button', { name: 'Entwurf speichern', exact: true });
      const editCosts = page.getByRole('button', { name: 'Kosten bearbeiten', exact: true });
      const target = hasTouch ? '44px' : '28px';
      await expect(save).toHaveCSS('height', target);
      await expect(editCosts).toHaveCSS('height', target);
      await expect(editCosts).toHaveCSS('width', target);
      if (!hasTouch) {
        await expect(save).toHaveCSS('font-size', '13px');
        await expect(save).toHaveCSS('line-height', '16px');
      }
      await expect(seller).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(236, 239, 243)' : 'rgb(52, 56, 66)',
      );
      await seller.click();
      const sellerMenu = page.getByRole('listbox', { name: 'Verkäufer auswählen', exact: true });
      await expect(sellerMenu).toBeVisible();
      const createSeller = page.getByRole('button', {
        name: 'Verkäufer erstellen',
        exact: true,
      });
      await expect(createSeller.locator('svg')).toBeVisible();
      await expect(createSeller).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(236, 239, 243)' : 'rgb(52, 56, 66)',
      );
      expect(
        await createSeller.evaluate((button) => button.closest('[role="listbox"]')),
      ).toBeNull();
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () =>
            (await (window as unknown as { axe: typeof axe }).axe.run('.custom-select-menu'))
              .violations,
        ),
      ).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath('apple-seller-menu.png') });
      await createSeller.click();
      const dialog = page.getByRole('dialog', { name: /Verkäufer/ });
      await expect(dialog).toBeVisible();
      const phone = dialog.getByRole('textbox', { name: 'Telefonnummer', exact: true });
      await phone.fill('015123456789');
      await phone.press('Tab');
      await expect(phone).toHaveAttribute('aria-invalid', 'false');
      await expect(dialog.locator('.iti__selected-country')).toContainText('+49');
      await dialog.locator('.iti__selected-country').click();
      const phoneCountries = page.locator('.iti__country-selector').filter({ visible: true });
      await expect(phoneCountries).toBeVisible();
      await expect(phoneCountries).toHaveAccessibleName('Landesvorwahl auswählen');
      expect(
        await phoneCountries.evaluate(
          (element) => element.closest('app-purchase-seller-dialog') !== null,
        ),
      ).toBe(true);
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () =>
            (await (window as unknown as { axe: typeof axe }).axe.run('app-purchase-seller-dialog'))
              .violations,
        ),
      ).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(dialog.locator('.iti__selected-country')).toBeFocused();
      await dialog.locator('.iti__selected-country').click();
      await expect(phoneCountries).toHaveAccessibleName('Landesvorwahl auswählen');
      await page.keyboard.press('Escape');
      await expect(dialog.locator('.iti__selected-country')).toBeFocused();
      await expect(dialog.locator('[data-modal-surface]')).toHaveCSS('border-radius', '16px');
      await expect(dialog.locator('[data-modal-surface]')).toHaveCSS(
        'border-color',
        theme === 'light' ? 'rgb(220, 224, 231)' : 'rgb(66, 73, 89)',
      );
      expect(
        await dialog.locator('[data-modal-surface]').evaluate((e) => getComputedStyle(e).boxShadow),
      ).toContain('18px 27px');
      await expect(dialog.locator('[data-modal-surface]')).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(30, 33, 41)',
      );
      const close = dialog.getByRole('button', { name: 'Dialog schließen' });
      await expect.poll(async () => (await close.boundingBox())?.height).toBe(hasTouch ? 44 : 28);
      await close.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(dialog.locator(':focus')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(seller).toBeFocused();
      await page.goto('/catalog/new');
      const name = page.getByRole('textbox', { name: 'Name', exact: true });
      await expect(name).toBeVisible();
      expect(await readShell()).toEqual(shell);
      const fieldBorder = theme === 'light' ? 'rgb(129, 141, 160)' : 'rgb(106, 118, 137)';
      if (hasTouch) {
        await expect(name).toHaveCSS('box-shadow', `${fieldBorder} 0px 0px 0px 1px inset`);
      } else {
        await expect(name).toHaveCSS('border-color', fieldBorder);
      }
      await expect(name).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(243, 245, 248)' : 'rgb(40, 44, 54)',
      );
      await name.focus();
      await expect(name).toHaveCSS('outline-style', 'none');
      await expect(name).toHaveCSS('box-shadow', 'rgb(252, 198, 1) 0px 0px 0px 2px');
      expect((await name.boundingBox())!.height).toBe(hasTouch ? 44 : 28);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(axe.source);
      expect(
        await page.evaluate(
          async () => (await (window as unknown as { axe: typeof axe }).axe.run('main')).violations,
        ),
      ).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath('apple-form-focus.png') });
      await page.goto('/auth/set-password');
      await expect(page.locator('#auth-page-title')).toBeVisible();
      await expect(page.getByRole('button', { name: 'AGB', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Datenschutzerklärung/u })).toHaveCount(0);
      await page.goto('/privacy-requests');
      const newRequest = page.getByRole('button', { name: 'Neue Anfrage', exact: true });
      await newRequest.click();
      const publicDialog = page.getByRole('dialog');
      await expect(page.locator('app-shell')).toHaveCount(0);
      await expect(publicDialog).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgba(17, 24, 39, 0.32)' : 'rgba(10, 14, 23, 0.58)',
      );
      await expect(publicDialog.locator('[data-modal-surface]')).toHaveCSS('border-radius', '16px');
      const publicClose = publicDialog.getByRole('button', { name: 'Dialog schließen' });
      await expect
        .poll(async () => (await publicClose.boundingBox())?.height)
        .toBe(hasTouch ? 44 : 28);
      await page.keyboard.press('Escape');
      await expect(publicDialog).toHaveCount(0);
      await expect(newRequest).toBeFocused();
    });
  });
}

test.describe('Mobile Feldhöhen', () => {
  test.use({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });

  test('hält bei wenig Platz Dialogaktionen und die Speicheraktion langer Seiten erreichbar', async ({
    page,
  }) => {
    await settingsBackend(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 500 });
    await page.goto('/sellers');
    const open = page.getByRole('button', { name: 'Verkäufer anlegen', exact: true });
    await open.click();
    const surface = page.locator('[data-modal-surface]');
    await expect(surface).toBeVisible();
    await expect.poll(() => surface.boundingBox()).toEqual({ x: 0, y: 0, width: 320, height: 500 });
    const content = surface.locator('[data-modal-content]');
    await content.evaluate((el) => (el.scrollTop = el.scrollHeight));
    expect(
      await content.evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await expect(surface.getByRole('button', { name: 'Speichern' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();

    await page.goto('/master-data');
    await page.getByRole('button', { name: 'Marke anlegen' }).click();
    await expect(surface).toBeVisible();
    await expect.poll(() => surface.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(500);
    expect((await surface.boundingBox())!.y).toBeGreaterThan(0);
    await page.keyboard.press('Escape');

    for (const route of ['/purchases/new', '/marketplaces/vinted/listings/new']) {
      await page.goto(route);
      const save = page.getByRole('button', { name: 'Entwurf speichern', exact: true });
      await expect(save).toBeInViewport({ ratio: 1 });
      const initialY = (await save.boundingBox())!.y;
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect
        .poll(async () => (await save.boundingBox())?.y)
        .toBe((await page.locator('[data-shell-header]').boundingBox())!.height + 4);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(async () => (await save.boundingBox())?.y).toBe(initialY);
    }
  });

  test('behält 40 sichtbare und 44 bedienbare Pixel bei Kalender, Aktionen und Shop', async ({
    page,
  }) => {
    await settingsBackend(page);
    async function check(control: Locator) {
      await expect(control).toBeVisible();
      await expect
        .poll(() =>
          control.evaluate((element) => {
            const css = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            const inset =
              css.backgroundClip === 'padding-box'
                ? parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth)
                : 0;
            return {
              height: rect.height,
              wideEnough: rect.width >= 44,
              visible: rect.height - inset,
            };
          }),
        )
        .toEqual({ height: 44, wideEnough: true, visible: 40 });
    }

    await page.goto('/purchases');
    await check(page.getByRole('button', { name: 'Spalten und Sortierung anpassen' }));
    await page.goto('/purchases/new');
    await check(page.getByRole('button', { name: 'Zurück zu Einkäufen' }));
    const calendar = page.getByRole('button', { name: 'Kalender öffnen' });
    await check(calendar);
    await calendar.tap({ position: { x: 12, y: 1 } });
    await check(page.getByRole('gridcell').first());
    await page.keyboard.press('Escape');

    await page.goto('/marketplaces/vinted/listings');
    await check(page.getByRole('button', { name: 'Rasteransicht' }));
    await check(page.getByRole('button', { name: 'Listenansicht' }));
    await page.goto('/marketplaces/vinted/listings/new');
    const actions = page.locator('[data-ai-feature-band] button');
    await expect(actions).toHaveCount(2);
    for (const action of await actions.all()) {
      await check(action);
      expect(
        await action.evaluate(
          (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
        ),
      ).toBe(true);
    }

    await page.goto('/shop');
    await check(page.getByRole('textbox', { name: 'Artikel, Marke oder Modell suchen' }));
    await check(page.getByRole('combobox', { name: 'Zustand' }));
    await check(page.getByRole('combobox', { name: 'Sortieren' }));
    await check(page.getByRole('button', { name: 'Abonnieren' }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
});

test('Rechtliches öffnet Dokumente und Vertragsaktionen in der App @pwa-layout', async ({
  page,
}, testInfo) => {
  await settingsBackend(page);
  await page.goto('/settings/account');
  await page.getByRole('button', { name: /Benutzermenü öffnen/u }).click();
  const menu = page.locator('#header-user-menu');
  await expect(
    menu.locator('a[href="/kuendigen"], a[href="/widerrufen"], a[href^="https://flipbase.de/"]'),
  ).toHaveCount(0);
  await menu.getByRole('link', { name: 'Rechtliches' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Rechtliches', exact: true })).toBeVisible();
  const documents = page.getByRole('region', { name: 'Dokumente' });
  await expect(documents.getByRole('button')).toHaveCount(4);
  await page.screenshot({
    path: testInfo.outputPath('legal-settings.png'),
    animations: 'disabled',
  });
  await expect(documents.getByRole('link')).toHaveCount(0);
  const imprint = documents.getByRole('button', { name: 'Impressum' });
  await imprint.click();
  await expect(documents.getByRole('heading', { name: 'Anbieter gemäß § 5 DDG' })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('imprint-expanded.png'),
    animations: 'disabled',
  });
  await imprint.click();
  await expect(imprint).toHaveAttribute('aria-expanded', 'false');
  await documents.getByRole('button', { name: 'AGB' }).click();
  await documents.getByRole('link', { name: 'Datenschutzerklärung' }).click();
  await expect(documents.getByRole('button', { name: 'Datenschutzerklärung' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  const cookieLinks = documents.getByRole('link', { name: 'Cookie-Einstellungen' });
  await expect(cookieLinks).toHaveCount(2);
  await documents.getByRole('link', { name: 'Impressum', exact: true }).click();
  await expect(imprint).toHaveAttribute('aria-expanded', 'true');
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/legal\?document=datenschutz$/u);
  await expect(cookieLinks.first()).toHaveAttribute(
    'href',
    'https://flipbase.de/#analyse-einstellungen',
  );
  await documents.getByRole('link', { name: 'Daten von Käufern und Interessenten' }).click();
  await expect(documents.locator('#marketplace-data')).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/legal\?document=datenschutz$/u);
  await page.goBack();
  await expect(
    documents.getByRole('heading', { name: 'Allgemeine Geschäftsbedingungen' }),
  ).toBeVisible();
  await documents.getByRole('link', { name: /Widerrufsbelehrung/u }).click();
  const download = documents.getByRole('link', { name: /Musterformular herunterladen/u });
  await expect(
    documents.getByRole('link', { name: 'Vertrag widerrufen', exact: true }),
  ).toHaveAttribute('href', '/widerrufen');
  await expect(download).toHaveAttribute('href', '/legal/widerrufsbelehrung/musterformular.txt');
  await expect(download).toHaveAttribute('download', '');
  const contracts = page.getByRole('region', { name: 'Verträge' });
  await expect(contracts.getByRole('link', { name: 'Verträge hier kündigen' })).toHaveAttribute(
    'href',
    '/kuendigen',
  );
  await page.addScriptTag({ content: axe.source });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [width, colorScheme] of [
    [1440, 'light'],
    [390, 'dark'],
  ] as const) {
    if (colorScheme === 'dark') {
      await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(/\bdark\b/u);
    }
    await page.setViewportSize({ width, height: 900 });
    const violations = await page.locator('app-legal-settings').evaluate(async (element) =>
      (await window.axe.run(element)).violations.map(({ id, nodes }) => ({
        id,
        elements: nodes.map((node) => ({ target: node.target, reason: node.failureSummary })),
      })),
    );
    expect(violations, colorScheme).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await contracts.getByRole('link', { name: 'Vertrag widerrufen' }).click();
  await expect(page).toHaveURL(/\/widerrufen$/u);
  await expect(page.getByRole('heading', { name: 'Vertrag widerrufen' })).toBeVisible();
  await page.getByRole('link', { name: /Zurück zu „Rechtliches“/u }).click();
  await expect(page).toHaveURL(/\/settings\/legal$/u);
  await contracts.getByRole('link', { name: 'Verträge hier kündigen' }).click();
  const contract = page.getByRole('textbox', { name: 'Vertrag', exact: true });
  await contract.fill('Mein Zusatzplatz');
  await page
    .getByRole('navigation', { name: 'Rechtstexte' })
    .getByRole('link', { name: 'AGB' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Allgemeine Geschäftsbedingungen' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/kuendigen\?document=agb$/u);
  await page.goBack();
  await expect(contract).toHaveValue('Mein Zusatzplatz');
});

test('ordnet Unternehmen beim Konto ein und gruppiert Rechtliches am Ende', async ({ page }) => {
  await settingsBackend(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings/company');
  const menu = page.getByRole('navigation', { name: 'Einstellungsbereiche', exact: true });
  const groups = menu.getByRole('group');
  await expect(groups.getByRole('heading')).toHaveText([
    'Konto & Unternehmen',
    'Verkauf & Versand',
    'App & Verbindungen',
    'Daten & Rechtliches',
  ]);
  await expect(menu.locator('#sidebar-settings-account a').nth(1)).toHaveAttribute(
    'aria-current',
    'page',
  );
  const legalGroup = menu.getByRole('group', { name: 'Daten & Rechtliches', exact: true });
  await expect(legalGroup.getByRole('link', { name: /^Rechtliches/ })).toBeVisible();
  const masterData = menu.getByRole('link', { name: /^Stammdaten/ });
  await masterData.click();
  await expect(page).toHaveURL(/\/master-data\/brands$/);
  await expect(masterData).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('app-sidebar [data-area=settings]')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(page.locator('app-sidebar [data-area=master-data]')).toHaveCount(0);
  await expect(menu.locator('#sidebar-settings-data a').last()).toHaveAttribute(
    'href',
    '/settings/legal',
  );
  await menu.getByRole('link', { name: /^Rechtliches/ }).click();
  await expect(page).toHaveURL(/\/settings\/legal$/);
  await expect(menu.getByRole('link', { name: /^Rechtliches/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(legalGroup.locator('.glyph.active')).toHaveCSS('color', 'rgb(86, 98, 122)');
});
