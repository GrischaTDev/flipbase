import { expect, test, type Locator, type Page } from '@playwright/test';
import axe from 'axe-core';
import { accountIds, mockMarketplace, workspaceId } from './support/marketplace-account-fixture';
import { defaultNumberSeries } from '../src/app/features/settings/models/numbering.models';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

async function settingsBackend(page: Page) {
  await mockMarketplace(
    page,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      origin: process.env['PWA_TEST_BACKEND_ORIGIN'] ?? 'http://127.0.0.1:54351',
      userId: '25000000-0000-4000-8000-000000000001',
    },
  );
  await page.route('**/rest/v1/rpc/get_workspace_company_settings', (route) =>
    route.fulfill({
      json: {
        can_edit: true,
        tax_mode: 'diff_25a',
        profile: {
          workspace_id: workspaceId,
          company_name: 'Testladen',
          legal_name: 'Anna Beispiel',
          street: 'Testweg',
          house_number: '1',
          postal_code: '12345',
          city: 'Bonn',
          country_code: 'DE',
          created_at: '2026-10-01T12:00:00Z',
          updated_at: '2026-10-01T12:00:00Z',
        },
      },
    }),
  );
  await page.route('**/rest/v1/rpc/get_number_settings', (route) =>
    route.fulfill({
      json: {
        can_edit: true,
        timezone: 'Europe/Berlin',
        series: [defaultNumberSeries('purchase'), defaultNumberSeries('sale')],
      },
    }),
  );
  await page.route('**/functions/v1/push-settings', (route) =>
    route.fulfill({
      json: {
        enabled: false,
        publicKey: Buffer.alloc(65, 4).toString('base64url'),
        keyId: 'key1',
        binding: null,
        preferences: [],
        allowedCategories: ['message', 'order', 'favorite', 'connection'],
      },
    }),
  );
}

async function wheelInside(page: Page, region: Locator, delta: number): Promise<void> {
  const box = await region.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(0, delta);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

const scrollTop = (region: Locator) => region.evaluate((element) => element.scrollTop);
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

test('Einstellungsmenü und Inhalt scrollen unabhängig bei geringer Fensterhöhe @pwa-layout', async ({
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
  const navigation = page.getByRole('navigation', { name: 'Einstellungsbereiche', exact: true });
  const content = page.locator('[data-settings-content]');
  await expect(navigation).toBeVisible();
  await expect(content.getByRole('heading', { name: 'Profil', exact: true })).toBeVisible();
  await expect.poll(() => remainingScroll(navigation)).toBeGreaterThan(0);
  await expect.poll(() => remainingScroll(content)).toBeGreaterThan(0);
  const navigationTop = (await navigation.boundingBox())!.y;

  await wheelInside(page, content, 240);
  await expect.poll(() => scrollTop(content)).toBeGreaterThan(0);
  const contentPosition = await scrollTop(content);
  expect(await scrollTop(navigation)).toBe(0);
  expect((await navigation.boundingBox())!.y).toBe(navigationTop);

  await wheelInside(page, navigation, 220);
  await expect.poll(() => scrollTop(navigation)).toBeGreaterThan(0);
  expect(await scrollTop(content)).toBe(contentPosition);
  await wheelInside(page, navigation, 10_000);
  await expect.poll(() => remainingScroll(navigation)).toBeLessThan(2);
  await wheelInside(page, navigation, 240);
  expect(await scrollTop(content)).toBe(contentPosition);
  const navigationPosition = await scrollTop(navigation);

  await wheelInside(page, content, 10_000);
  await expect.poll(() => remainingScroll(content)).toBeLessThan(2);
  await wheelInside(page, content, 240);
  expect(await scrollTop(navigation)).toBe(navigationPosition);
  expect((await navigation.boundingBox())!.y).toBe(navigationTop);
  await expectPageInsideViewport(page);

  await navigation.getByRole('link', { name: 'App Persönliche Darstellung', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/app$/);
  expect(await scrollTop(content)).toBe(0);
  expect(await scrollTop(navigation)).toBe(navigationPosition);

  const sidebar = page.locator('app-sidebar');
  await sidebar.locator('a[href="/marketplaces/vinted"]').click();
  await sidebar.getByRole('link', { name: 'Feed', exact: true }).click();
  await expect(page).toHaveURL(/\/marketplaces\/vinted\/feed$/);
  await expect(page.getByRole('heading', { name: 'Vinted Feed', exact: true })).toBeVisible();
  await expectPageInsideViewport(page);
  await sidebar.getByRole('link', { name: 'Allgemeine Einstellungen', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(navigation).toBeVisible();
  await expect.poll(() => remainingScroll(content)).toBeGreaterThan(0);
  await expectPageInsideViewport(page);
});

test.describe('Mobile Einstellungsnavigation', () => {
  test.use({ viewport: { width: 390, height: 650 }, hasTouch: true, isMobile: true });

  test('Bereichsauswahl bleibt beim Scrollen erreichbar und ein Bereichswechsel beginnt oben @pwa-layout', async ({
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
    const selectionTop = (await selection.boundingBox())!.y;

    await wheelInside(page, content, 10_000);
    await expect.poll(() => remainingScroll(content)).toBeLessThan(2);
    const signOut = content.getByRole('button', {
      name: 'Von allen Geräten abmelden',
      exact: true,
    });
    await expect(signOut).toBeInViewport();
    expect((await selection.boundingBox())!.y).toBe(selectionTop);
    const bottomNavigation = await page.locator('[data-shell-bottom-nav] nav').boundingBox();
    const contentBox = (await content.boundingBox())!;
    expect(contentBox.y + contentBox.height).toBeLessThanOrEqual(bottomNavigation!.y);
    await wheelInside(page, content, 240);
    await expectPageInsideViewport(page);

    await selection.click();
    await page.getByRole('option', { name: 'App', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/app$/);
    await expect(page.locator('app-settings-shell > div > header h1')).toHaveText('App');
    expect(await scrollTop(content)).toBe(0);
    await expect(selection).toBeInViewport();
    await expectPageInsideViewport(page);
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
    await expectPageInsideViewport(page);
  });
});

test('Prüfprotokoll bleibt nach dem Wechsel aus den Einstellungen vollständig druckbar @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  await page.route('**/rest/v1/workspace_members**', (route) =>
    route.fulfill({
      json: [
        {
          id: '25000000-0000-4000-8000-000000000051',
          workspace_id: workspaceId,
          user_id: '25000000-0000-4000-8000-000000000001',
          role: 'owner',
          created_at: '2026-10-01T12:00:00Z',
          profile: { email: 'marketplace@example.test', full_name: 'Marktplatz-Test' },
        },
      ],
    }),
  );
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

for (const width of [1280, 390, 1024]) {
  test(`AI connection access can be edited without reconnecting at ${width}px @pwa-layout`, async ({
    page,
  }, testInfo) => {
    await settingsBackend(page);
    const account = { id: accountIds[0], display_name: 'Freigegebenes Konto' };
    const grant = {
      id: '25000000-0000-4000-8000-000000000081',
      client_id: '25000000-0000-4000-8000-000000000082',
      client_name: 'ChatGPT',
      access_mode: 'read',
      connected: true,
      revoked_at: null,
      accounts: [account],
    };
    const changes: Record<string, unknown>[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.route('**/rest/v1/rpc/ai_connection_settings', (route) =>
      route.fulfill({ json: [grant] }),
    );
    await page.route('**/rest/v1/marketplace_connections**', (route) =>
      route.fulfill({ json: [account] }),
    );
    await page.route('**/rest/v1/rpc/ai_connection_update', (route) => {
      const input = route.request().postDataJSON();
      changes.push(input);
      expect(input.p_id).toBe(grant.id);
      expect(input.p_workspace_id).toBe(workspaceId);
      expect(input.p_expected_access_mode).toBe(grant.access_mode);
      expect(input.p_expected_connection_ids).toEqual(grant.accounts.map((item) => item.id));
      grant.access_mode = input.p_access_mode;
      grant.accounts = input.p_connection_ids.length ? [account] : [];
      return route.fulfill({ json: null });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/settings/ai-connections');
    const region = page.getByRole('region', { name: 'KI-Verbindungen', exact: true });
    await expect(region.getByRole('heading', { name: 'ChatGPT', exact: true })).toBeVisible();
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => {
        document.documentElement.classList.toggle('dark', value === 'dark');
        document.documentElement.setAttribute('data-theme', value);
      }, theme);
      await region.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'ChatGPT bearbeiten', exact: true });
      await expect(dialog).toBeVisible();
      const mode = dialog.getByRole('combobox', { name: 'Zugriff auf die Anwendung', exact: true });
      await mode.click();
      const target = theme === 'light' ? 'Lesen und bearbeiten' : 'Nur lesen';
      await page.getByRole('option', { name: target, exact: true }).click();
      const accountChoice = dialog.getByRole('checkbox', {
        name: account.display_name,
        exact: true,
      });
      await accountChoice.click();
      if (theme === 'dark') await expect(accountChoice).toBeChecked();
      else await expect(accountChoice).not.toBeChecked();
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
    expect(pageErrors).toEqual([]);
  });
}

for (const width of [1280, 390, 1024]) {
  // Seiten getrennt prüfen; Hell/Dunkel und alle Controls bleiben je Seite zusammen.
  for (const [path, heading, selector] of [
    ['account', 'Konto', 'app-account-settings'],
    ['company', 'Unternehmen', 'app-company-settings'],
    ['workspace', 'Workspace', 'app-workspace-settings'],
    ['numbering', 'Nummernkreise', 'app-numbering-settings'],
    ['team', 'Team & Rollen', 'app-team-settings'],
    ['marketplaces', 'Marktplätze', 'app-marketplaces-settings'],
    ['notifications', 'Benachrichtigungen', 'app-notification-settings'],
    ['store', 'Shop & Zahlungen', 'app-store-settings'],
    ['shipping', 'Versand', 'app-shipping-settings'],
    ['app', 'App', 'app-app-settings'],
  ]) {
    test(`settings/${path} uses clear sections and accessible controls at ${width}px @pwa-layout`, async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.setViewportSize({ width, height: 900 });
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
        await page.evaluate(async () =>
          Promise.allSettled(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
              .map((animation) => animation.finished),
          ),
        );
        await page.evaluate(axe.source);
        const violations = await feature.evaluate(
          async (element) =>
            (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
        );
        expect(violations, `${path}, ${theme}, ${width}px`).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          path,
        ).toBe(true);
      }
      if (width === 1280 && ['marketplaces', 'numbering', 'team'].includes(path))
        await page.screenshot({ path: testInfo.outputPath(`${path}.png`), animations: 'disabled' });
      if (path === 'app') {
        await page.goto('/settings/app');
        await expect(page).toHaveURL(/\/settings\/app$/);
        await expect(
          page.getByRole('checkbox', { name: 'Aktionsübersicht anzeigen' }),
        ).not.toBeChecked();
        await expect(page.getByRole('link', { name: 'App & Geräte' })).toHaveCount(0);
      }
      expect(pageErrors).toEqual([]);
    });
  }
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

for (const hasTouch of [false, true]) {
  for (const theme of ['light', 'dark'] as const) {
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
        const finances = sidebar.getByRole('button', { name: 'Finanzen', exact: true });
        const tools = sidebar.getByRole('button', { name: 'Tools', exact: true });
        await expect(finances).toHaveAttribute('aria-expanded', 'false');
        await expect(tools).toHaveAttribute('aria-expanded', 'false');
        await expect(sidebar.getByRole('link', { name: 'Ausgaben', exact: true })).toBeHidden();
        if (hasTouch) await finances.tap();
        else await finances.press('Enter');
        await expect(sidebar.getByRole('link', { name: 'Ausgaben', exact: true })).toBeVisible();
        if (hasTouch) await tools.tap();
        else await tools.press('Space');
        await expect(
          sidebar.getByRole('link', { name: 'Deal-Rechner', exact: true }),
        ).toBeVisible();
        await expect(finances).toHaveAttribute('aria-expanded', 'true');
        await expect(sidebar.getByRole('button', { name: 'Ideen', exact: true })).toHaveAttribute(
          'aria-expanded',
          'false',
        );
        await tools.click();
        await finances.click();
        const purchases = sidebar.locator('a[href="/purchases"]');
        const dashboard = sidebar.locator('a[href="/dashboard"]');
        const iconColor = theme === 'light' ? 'rgb(95, 95, 102)' : 'rgb(170, 170, 178)';
        await expect(purchases).toHaveAttribute('aria-current', 'page');
        await expect(purchases).toHaveCSS(
          'background-color',
          theme === 'light' ? 'rgb(226, 228, 233)' : 'rgb(58, 59, 67)',
        );
        await expect(purchases.locator('svg')).toHaveCSS('color', iconColor);
        if (!hasTouch) {
          await dashboard.hover();
          await expect(dashboard).toHaveCSS(
            'background-color',
            theme === 'light' ? 'rgb(238, 239, 242)' : 'rgb(46, 46, 51)',
          );
          await expect(dashboard.locator('svg')).toHaveCSS('color', iconColor);
        }
        expect((await filter.boundingBox())!.width).toBeLessThanOrEqual(224);
        const primary = page
          .locator('app-page-header')
          .getByRole('button', { name: 'Neuer Einkauf', exact: true });
        for (const control of [filter, primary]) {
          if (hasTouch) {
            // Der Außenradius berücksichtigt den transparenten Rand um die 6px gerundete Füllung.
            await expect(control).toHaveCSS('border-radius', '7px / 11px');
            await expect(control).toHaveCSS('border-width', '5px 1px');
            await expect(control).toHaveCSS('background-clip', 'padding-box');
            await expect(control).toHaveCSS('height', '44px');
          } else {
            await expect(control).toHaveCSS('border-radius', '6px');
          }
        }
        await filter.click();
        const filterMenu = page.getByRole('listbox', {
          name: 'Nach Verkäufer filtern',
          exact: true,
        });
        await expect(filterMenu).toBeVisible();
        await expect(page.locator('.custom-select-menu').filter({ has: filterMenu })).toHaveCSS(
          'border-color',
          theme === 'light' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.12)',
        );
        await filter.press('Escape');
        await expect(filter).toBeFocused();
        await page.goto('/purchases/new');
        const seller = page.getByRole('combobox', { name: 'Verkäufer auswählen', exact: true });
        await expect(seller).toBeVisible();
        expect(await readShell()).toEqual(shell);
        await expect(seller).toHaveCSS(
          'background-color',
          theme === 'light' ? 'rgb(232, 232, 237)' : 'rgb(57, 57, 61)',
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
          theme === 'light' ? 'rgb(232, 232, 237)' : 'rgb(57, 57, 61)',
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
              (
                await (window as unknown as { axe: typeof axe }).axe.run(
                  'app-purchase-seller-dialog',
                )
              ).violations,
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
          theme === 'light' ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.2)',
        );
        expect(
          await dialog
            .locator('[data-modal-surface]')
            .evaluate((e) => getComputedStyle(e).boxShadow),
        ).toContain('18px 27px');
        await expect(dialog.locator('[data-modal-surface]')).toHaveCSS(
          'background-color',
          theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(30, 30, 30)',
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
        await expect(name).toHaveCSS(
          'border-color',
          theme === 'light' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.12)',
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
            async () =>
              (await (window as unknown as { axe: typeof axe }).axe.run('main')).violations,
          ),
        ).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath('apple-form-focus.png') });
        await page.goto('/auth/set-password');
        const terms = page.getByRole('button', { name: 'AGB', exact: true });
        await terms.click();
        const publicDialog = page.getByRole('dialog');
        await expect(page.locator('app-shell')).toHaveCount(0);
        await expect(publicDialog).toHaveCSS(
          'background-color',
          theme === 'light' ? 'rgba(0, 0, 0, 0.28)' : 'rgba(0, 0, 0, 0.45)',
        );
        await expect(publicDialog.locator('[data-modal-surface]')).toHaveCSS(
          'border-radius',
          '16px',
        );
        await expect(
          publicDialog.getByRole('link', { name: 'Vollständige AGB öffnen' }),
        ).toHaveAttribute('href', 'https://flipbase.de/agb/');
        const publicClose = publicDialog.getByRole('button', { name: 'Dialog schließen' });
        await expect
          .poll(async () => (await publicClose.boundingBox())?.height)
          .toBe(hasTouch ? 44 : 28);
        await page.keyboard.press('Escape');
        await expect(publicDialog).toHaveCount(0);
        await expect(terms).toBeFocused();
        await page.getByRole('button', { name: 'Datenschutzerklärung', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Dialog schließen' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
      });
    });
  }
}

async function expectSeatControlAlignment(container: Locator) {
  const group = container.locator('app-cloud-seat-count');
  await expect(group).toBeVisible();
  const touch = await group.evaluate(() => matchMedia('(pointer: coarse)').matches);
  const bounds = await group.evaluate((element) =>
    Array.from(element.querySelectorAll<HTMLElement>('button, input'), (control) => {
      const style = getComputedStyle(control);
      const inset = style.backgroundClip === 'padding-box';
      const top = inset ? parseFloat(style.borderTopWidth) : 0;
      const bottom = inset ? parseFloat(style.borderBottomWidth) : 0;
      const rect = control.getBoundingClientRect();
      return {
        target: control.offsetHeight,
        visible: control.offsetHeight - top - bottom,
        center: rect.top + rect.height / 2,
      };
    }),
  );
  expect(bounds).toHaveLength(3);
  const [minus, field, plus] = bounds;
  expect(field.target).toBe(touch ? 44 : 28);
  expect(field.visible).toBe(touch ? 34 : 28);
  expect(minus).toEqual(field);
  expect(plus).toEqual(field);
}

for (const width of [320, 390, 1024, 1280, 1440]) {
  test.describe(`Tarifauswahl ${width}px`, () => {
    test.use({
      viewport: { width, height: 950 },
      hasTouch: width <= 390,
      isMobile: width <= 390,
    });
    test('vergleicht Tarife und prüft den kontoweiten Monatspreis @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      const actions: string[] = [];
      let releasePlanStatus!: () => void;
      const planStatus = new Promise<void>((resolve) => {
        releasePlanStatus = resolve;
      });
      await page.route('**/functions/v1/cloud-billing', async (route) => {
        const action = route.request().postDataJSON().action;
        actions.push(action);
        if (action === 'account_status' && new URL(page.url()).pathname === '/plans')
          await planStatus;
        return route.fulfill({
          json: {
            canBook: true,
            capacity: 3,
            owner: true,
            hasCustomer: false,
            paid: false,
            availablePlans: ['beta', 'standard', 'pro', 'ultra'],
            availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
            additionalSeatPriceCents: 999,
          },
        });
      });
      await page.goto('/settings/subscription');
      await page
        .getByRole('region', { name: 'Mein Flipbase-Konto' })
        .getByRole('link', { name: 'Tarife entdecken' })
        .click();
      const grid = page.getByRole('region', { name: 'Tarife im Vergleich' });
      const cards = grid.getByRole('article');
      await expect(cards).toHaveCount(4);
      const motionButton = page.getByRole('button', { name: 'Tarifanimationen pausieren' });
      await expect(page.getByText('Tarifverfügbarkeit wird geprüft …')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const loadingPosition = await motionButton.boundingBox();
      releasePlanStatus();
      await expect(page.getByText('Wähle eine Leistung für mehr Details.')).toBeVisible();
      expect(await motionButton.boundingBox()).toEqual(loadingPosition);
      for (const name of ['Beta', 'Standard', 'Pro', 'Ultra'])
        await expect(
          grid.getByRole('button', { name: `${name} auswählen`, exact: true }),
        ).toBeEnabled();
      const rects = await cards.evaluateAll((els) =>
        els.map((el) => ({
          top: el.getBoundingClientRect().top,
          height: el.getBoundingClientRect().height,
        })),
      );
      expect(new Set(rects.map((r) => Math.round(r.top))).size).toBe(
        width <= 390 ? 4 : width === 1024 ? 2 : 1,
      );
      if (width === 1440) expect(new Set(rects.map((r) => Math.round(r.height))).size).toBe(1);
      const beta = cards.first();
      const colors = await grid.getByRole('button', { name: /auswählen$/ }).evaluateAll((buttons) =>
        buttons.map((item) => ({
          height: item.getBoundingClientRect().height,
          background: getComputedStyle(item).backgroundColor,
        })),
      );
      expect(colors).toHaveLength(4);
      expect(colors.every((item) => item.height >= 44)).toBe(true);
      expect(new Set(colors.map((item) => item.background)).size).toBe(4);
      for (const card of await cards.all()) {
        await expect(card).toContainText(/je weiteres\s*9,99\s*€\s*pro Monat/);
        await expect(card).not.toContainText(/9,99\s*€\s*separat/);
      }
      await page.screenshot({
        path: testInfo.outputPath('tarife.png'),
        animations: 'disabled',
        fullPage: true,
      });
      const studio = beta.getByRole('button', { name: 'KI-Fotostudio – in Beta enthalten' });
      await expect(studio).toHaveText('KI-Fotostudio');
      await expect(
        cards
          .nth(1)
          .getByRole('button', { name: 'Vinted-Live-Feed – im Tarif Standard nicht enthalten' }),
      ).toContainText('–');
      if (width === 1440) {
        const tariffLink = page
          .locator('app-sidebar')
          .getByRole('link', { name: 'Tarife entdecken' });
        const spark = tariffLink.locator('.tariff-spark').first();
        await expect(spark).not.toHaveCSS('animation-name', 'none');
        await expect(spark).toHaveCSS('animation-iteration-count', 'infinite');
        await expect
          .poll(() =>
            spark.evaluate(async (element) => {
              const before = getComputedStyle(element).transform;
              await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
              return getComputedStyle(element).transform !== before;
            }),
          )
          .toBe(true);
        await page.getByRole('button', { name: 'Tarifanimationen pausieren' }).click();
        await expect(beta.locator('.particle').first()).toHaveCSS('animation-play-state', 'paused');
        await expect(spark).toHaveCSS('animation-play-state', 'paused');
        await page.reload();
        await expect(
          page.getByRole('button', { name: 'Tarifanimationen abspielen' }),
        ).toBeVisible();
        const header = await beta.boundingBox();
        await studio.hover();
        await expect(page.locator('#feature-details, .bubble')).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect((await beta.boundingBox())?.height).toBe(header?.height);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(beta.locator('.particle').first()).toHaveCSS('animation-name', 'none');
        await expect(spark).toHaveCSS('animation-name', 'none');
      }
      await studio.scrollIntoViewIfNeeded();
      await expect(studio).toHaveAttribute('aria-haspopup', 'dialog');
      if (width <= 390) await studio.tap();
      else await studio.click();
      const detail = page.getByRole('dialog', {
        name: 'Aus deinem Artikelfoto ein Modelbild erstellen',
      });
      await expect(detail).toBeVisible();
      await expect(
        detail.getByText('Das Original bleibt erhalten.', { exact: false }),
      ).toBeVisible();
      await expect(detail).toContainText('Beta · inklusive');
      await page.evaluate(axe.source);
      expect(
        await detail.evaluate(async (el) =>
          (
            await window.axe.run(el, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map((v) => v.id),
        ),
      ).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('tariff-detail.png'),
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
      if (width > 390) {
        await expect(studio).toBeFocused();
        const feed = cards
          .nth(1)
          .getByRole('button', { name: 'Vinted-Live-Feed – im Tarif Standard nicht enthalten' });
        await feed.press('Enter');
        await expect(page.getByRole('dialog')).toContainText('In Beta, Pro und Ultra');
        await page.getByRole('button', { name: 'Dialog schließen' }).click();
        await expect(feed).toBeFocused();
      }
      const notes = page.locator('footer[aria-label="Hinweise zu den Tarifen"]');
      await expect(notes).toHaveCSS('text-align', 'center');
      await expect(notes).not.toContainText('Vinted');
      const methods = notes.getByRole('list', { name: 'Mögliche Zahlungsarten' });
      await methods.scrollIntoViewIfNeeded();
      for (const name of ['Apple Pay', 'PayPal', 'Visa', 'Mastercard', 'Amazon Pay', 'Klarna']) {
        const logo = methods.getByRole('img', { name, exact: true });
        await expect(logo).toBeVisible();
        await expect
          .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBeGreaterThan(0);
      }
      await expect(notes).toContainText('Zahlung über Stripe');
      await expect(notes).toContainText('Ende jedes Abrechnungsmonats');
      await expect(
        notes.getByRole('link', { name: width <= 390 ? 'Abo verwalten' : 'Abonnement verwalten' }),
      ).toHaveAttribute('href', '/settings/subscription');
      for (const [name, slug] of [
        ['AGB', 'agb'],
        ['Datenschutz', 'datenschutz'],
        ['Widerrufsbelehrung', 'widerrufsbelehrung'],
      ]) {
        await expect(notes.getByRole('link', { name })).toHaveAttribute(
          'href',
          '/settings/legal?document=' + slug,
        );
      }
      await expect(notes.getByRole('link', { name: /Credits kaufen|Impressum/ })).toHaveCount(0);
      const qty = beta.getByRole('spinbutton', { name: 'Cloud-Konten insgesamt' });
      await expectSeatControlAlignment(beta);
      await qty.fill('0');
      await expect(beta.getByRole('button', { name: 'Beta auswählen' })).toBeDisabled();
      await qty.fill('3');
      await expect(beta).toContainText(/29,97\s*€/);
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => {
          document.documentElement.classList.toggle('dark', value === 'dark');
          document.documentElement.setAttribute('data-theme', value);
        }, theme);
        // Buttons blenden Farben 160 ms über; axe darf erst die Endfarben messen.
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation instanceof CSSTransition)
              .map((animation) => animation.finished),
          ),
        );
        if (width > 390) {
          const tariffLink = page
            .locator('app-sidebar')
            .getByRole('link', { name: 'Tarife entdecken' });
          await expect(tariffLink).toHaveAttribute('aria-current', 'page');
          await expect(tariffLink).toHaveCSS('background-color', 'rgb(252, 198, 1)');
          await expect(tariffLink).toHaveCSS('color', 'rgb(26, 26, 26)');
        }
        await page.evaluate(axe.source);
        await notes.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: testInfo.outputPath('plan-notes-' + theme + '.jpg'),
          quality: 85,
          animations: 'disabled',
        });
        const issues = await page.locator('app-subscription-plan-selection').evaluate(async (el) =>
          (
            await window.axe.run(el, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
        );
        expect(issues, theme).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
      await page.evaluate(() => {
        document.documentElement.classList.remove('dark');
        document.documentElement.setAttribute('data-theme', 'light');
      });
      await beta.getByRole('button', { name: 'Beta auswählen' }).click();
      const booking = page.getByRole('dialog', { name: 'Buchung prüfen' });
      await expect(booking.getByRole('spinbutton')).toHaveValue('2');
      await expectSeatControlAlignment(booking);
      await page.screenshot({ path: testInfo.outputPath('buchung.png'), animations: 'disabled' });
      const increase = booking.getByRole('button', { name: 'Weitere Cloud-Konten erhöhen' });
      if (width <= 390) await increase.tap();
      else await increase.click();
      await expect(booking).toContainText(/39,96\s*€/);
      await page.evaluate(axe.source);
      const dialogViolations = await booking.evaluate(async (el) =>
        (
          await window.axe.run(el, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map((v) => v.id),
      );
      expect(dialogViolations).toEqual([]);
      await expect(booking.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeDisabled();
      await booking
        .getByRole('region', { name: 'Sofort starten' })
        .getByRole('checkbox')
        .scrollIntoViewIfNeeded();
      await expect(booking).not.toContainText('Vinted beschränkt');
      await expect(booking.getByRole('checkbox')).toHaveCount(1);
      await booking.getByRole('spinbutton').fill('2');
      await expect(booking.getByRole('status')).not.toContainText('Verfügbare Cloud-Konten');
      const consent = booking.getByRole('checkbox');
      const text = consent.getByText(/Ich verlange ausdrücklich/);
      const box = consent.locator(':scope > [aria-hidden="true"]');
      await text.scrollIntoViewIfNeeded();
      await expect(text).toHaveCSS('text-box-trim', 'trim-start');
      await expect(text).toHaveCSS('text-box-edge', 'cap alphabetic');
      expect(Math.abs((await box.boundingBox())!.y - (await text.boundingBox())!.y)).toBeLessThan(
        1,
      );
      if (width <= 390) await text.tap();
      else await text.click();
      await expect(consent).toBeChecked();
      await expect(booking.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeEnabled();
      await booking.getByRole('spinbutton').fill('1');
      await expect(booking.getByRole('checkbox')).not.toBeChecked();
      await expect(booking.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(beta.getByRole('button', { name: 'Beta auswählen' })).toBeFocused();
      if (width === 1440) {
        await notes.getByRole('link', { name: 'Widerrufsbelehrung' }).click();
        await expect(page.getByRole('heading', { name: 'Dein Widerrufsrecht' })).toBeVisible();
        await page.goBack();
        await expect(grid).toBeVisible();
      }
      expect(actions).not.toContain('checkout');
    });
  });
}

test('Bestehender Tester bucht die Cloud-Beta vom Arbeitsplatz und verwaltet das Abo @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  let paid = false;
  const actions: string[] = [];
  await page.route('**/functions/v1/cloud-billing', async (route) => {
    const { action, workspaceId: requestedId } = route.request().postDataJSON();
    if (action === 'credit_status') return route.fulfill({ json: { packs: [] } });
    if (action === 'account_status')
      return route.fulfill({ json: { canBook: false, capacity: 0 } });
    expect(requestedId).toBe(workspaceId);
    actions.push(action);
    if (action === 'status')
      return route.fulfill({
        json: {
          owner: true,
          eligible: true,
          canBook: true,
          capacity: true,
          paid,
          used: paid ? 1 : 0,
          accountName: paid ? 'Mein Betakonto' : null,
          status: paid ? 'active' : null,
          paidUntil: paid ? '2027-01-07T12:00:00Z' : null,
          cancelsAt: null,
          hasCustomer: paid,
        },
      });
    return route.fulfill({
      json: {
        url:
          action === 'checkout'
            ? 'https://checkout.stripe.com/c/test-beta'
            : 'https://billing.stripe.com/p/session/test-beta',
      },
    });
  });
  await page.route('https://checkout.stripe.com/c/test-beta', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Test-Checkout</h1>' }),
  );
  await page.route('https://billing.stripe.com/p/session/test-beta', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Test-Kundenportal</h1>' }),
  );
  await page.goto('/settings/subscription');
  await page.getByRole('link', { name: 'Pilotangebot ansehen' }).click();
  await expect(page.getByRole('heading', { name: 'Flipbase Cloud-Beta' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cloud-Abo buchen' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
  await page.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ }).click();
  await page.getByRole('button', { name: 'Cloud-Abo buchen' }).click();
  await expect(page.getByRole('heading', { name: 'Test-Checkout' })).toBeVisible();
  paid = true;
  await page.goto('/settings/cloud-subscription?checkout=success');
  await expect(page.getByText('1 von 1 belegt')).toBeVisible();
  await expect(page.getByText('Mein Betakonto')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abo und Rechnungen verwalten' })).toBeVisible();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: /Cloud-Beta ·/ })).toBeVisible();
  await page.getByRole('button', { name: 'Abo und Rechnungen verwalten' }).click();
  await expect(page.getByRole('heading', { name: 'Test-Kundenportal' })).toBeVisible();
  expect(actions).toContain('checkout');
  expect(actions).toContain('portal');
});

test('Tarifauswahl bucht drei kontoweite Plätze und zeigt den bestätigten Vertrag @pwa-layout', async ({
  page,
}) => {
  await settingsBackend(page);
  let paid = false;
  let attempts = 0;
  let cancelsAt: string | null = null;
  await page.route('**/functions/v1/cloud-billing', (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'credit_status') return route.fulfill({ json: { packs: [] } });
    if (body.action === 'status')
      return route.fulfill({ json: { owner: true, hasCustomer: false, canBook: false } });
    expect(body.workspaceId).toBeUndefined();
    if (body.action === 'account_status')
      return route.fulfill({
        json: {
          canBook: !paid,
          eligible: true,
          capacity: 3,
          seats: paid ? 3 : 0,
          used: paid ? 2 : 0,
          paid,
          hasCustomer: paid,
          status: paid ? 'active' : null,
          paidUntil: paid ? '2027-01-08T12:00:00Z' : null,
          cancelsAt,
          planKey: paid ? 'beta' : null,
          monthlyCredits: paid ? 250 : 0,
          includedSeats: paid ? 1 : 0,
          includedUsed: paid ? 1 : 0,
          includedFree: 0,
          addonSeats: paid ? 2 : 0,
          addonUsed: paid ? 1 : 0,
          availablePlans: ['beta', 'standard', 'pro', 'ultra'],
          availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
          additionalSeatPriceCents: 999,
          pendingChange: null,
        },
      });
    if (body.action === 'account_checkout') {
      expect(body.planKey).toBe('beta');
      expect(body).not.toHaveProperty('termsAccepted');
      expect(body).toMatchObject({
        termsNotice: 'subscription-checkout-v1',
        immediateStart: true,
        legalVersion: '2026-12-12',
      });
      expect(body.additionalSeats).toBe(2);
      if (++attempts === 1) return route.fulfill({ status: 409, json: { error: 'unavailable' } });
      return route.fulfill({ json: { url: 'https://checkout.stripe.com/c/account-test' } });
    }
    if (body.action === 'account_cancel') {
      expect(body).toEqual({ action: 'account_cancel' });
      return route.fulfill({
        json: { url: 'https://billing.stripe.com/p/session/account-cancel-test' },
      });
    }
    expect(body.action).toBe('account_portal');
    return route.fulfill({ json: { url: 'https://billing.stripe.com/p/session/account-test' } });
  });
  for (const url of [
    'https://checkout.stripe.com/c/account-test',
    'https://billing.stripe.com/p/session/account-test',
  ]) {
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Testseite</main>' }),
    );
  }
  await page.goto('/plans');
  const beta = page.getByRole('article').first();
  await beta.getByRole('spinbutton').fill('4');
  await beta.getByRole('button', { name: 'Beta auswählen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Buchung prüfen' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await expect(dialog.getByRole('link')).toHaveCount(2);
  for (const [label, url] of [
    ['AGB von Flipbase', 'agb'],
    ['Widerrufsbelehrung', 'widerrufsbelehrung'],
  ]) {
    await expect(dialog.getByRole('link', { name: label, exact: true })).toHaveAttribute(
      'href',
      `https://flipbase.de/${url}/`,
    );
  }
  await expect(dialog.getByRole('button', { name: 'Weiter zur Zahlung' })).toBeDisabled();
  await dialog.getByRole('spinbutton').fill('2');
  await expect(dialog).toContainText(/29,97\s*€/);
  await expect(
    dialog.getByRole('link', { name: /Verträge hier kündigen|Vertrag widerrufen/ }),
  ).toHaveCount(0);
  const start = dialog.getByRole('region', { name: 'Sofort starten' });
  const request = start.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ });
  const proceed = dialog.getByRole('button', { name: 'Weiter zur Zahlung' });
  await expect(start.getByRole('link', { name: 'Widerrufsbelehrung' })).toBeVisible();
  await expect(request).not.toBeChecked();
  await expect(proceed).toBeDisabled();
  await page
    .context()
    .route('https://flipbase.de/widerrufsbelehrung/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Widerrufsbelehrung</h1>' }),
    );
  const opened = page.waitForEvent('popup');
  await start.getByRole('link', { name: 'Widerrufsbelehrung' }).click();
  await (await opened).close();
  await expect(request).not.toBeChecked();
  await request.click({ position: { x: 10, y: 10 } });
  await expect(proceed).toBeEnabled();
  await request.getByText(/Ich verlange ausdrücklich/).click();
  await expect(proceed).toBeDisabled();
  await request.press('Space');
  await page.setViewportSize({ width: 390, height: 600 });
  await request.scrollIntoViewIfNeeded();
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await expect(dialog.getByRole('status')).toContainText(
    'Die Buchung konnte nicht gestartet werden.',
  );
  await expect(dialog.getByRole('status')).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: 'Weiter zur Zahlung' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.com/c/account-test');
  await page.setViewportSize({ width: 1280, height: 950 });
  await page.goto('/settings/subscription?checkout=success');
  await expect(page.getByText('Zahlungsbestätigung steht aus.', { exact: false })).toBeVisible();
  await expect(page.getByText('Kein Abonnement', { exact: true })).toBeVisible();
  paid = true;
  await page.getByRole('button', { name: 'Status aktualisieren' }).click();
  await expect(page.getByText('Cloud-Konten im Tarif · 1 von 1 genutzt · 0 frei')).toBeVisible();
  await expect(page.getByText('Dazugebucht · 1 von 2 genutzt')).toBeVisible();
  await expect(page.getByText('250 KI-Credits pro Monat')).toBeVisible();
  await page.getByRole('button', { name: 'Abonnement verwalten' }).click();
  await expect(page).toHaveURL('https://billing.stripe.com/p/session/account-test');
  await page.route('https://billing.stripe.com/p/session/account-cancel-test', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<h1>Stripe-Testkündigung</h1>',
    }),
  );
  await page.goto('/settings/subscription');
  await expect(
    page.getByText(
      'Mit deinem Abo enden automatisch alle zusätzlich gebuchten Cloud-Konten und Extras.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Abo kündigen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Stripe-Testkündigung' })).toBeVisible();
  await page.goto('/settings/subscription?cancellation=returned');
  await expect(page.getByText('Deine Kündigung wird geprüft.')).toBeVisible();
  cancelsAt = '2027-01-08T12:00:00Z';
  await expect(page.getByText('Kündigung bestätigt.', { exact: true })).toBeVisible();
  await expect(page.getByText('Läuft aus')).toBeVisible();
  await expect(page.getByText(/Nutzbar bis 08\.01\.2027/u)).toBeVisible();
  await page.goto('/plans');
  await expect(beta.getByRole('link', { name: 'Abo verwalten' })).toBeVisible();
  await page.getByRole('button', { name: 'Kündigung zurücknehmen' }).click();
  await expect(page).toHaveURL('https://billing.stripe.com/p/session/account-test');
  cancelsAt = null;
  await page.goto('/settings/subscription');
  await expect(page.getByText('Dazugebucht · 1 von 2 genutzt')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abo kündigen', exact: true })).toBeVisible();
});

test('Paketwechsel zeigt die Stripe-Verrechnung und merkt einen Downgrade erst zum Periodenende vor @pwa-layout', async ({
  page,
}) => {
  await page.clock.install();
  await settingsBackend(page);
  let upgradeId = 'expired-upgrade';
  let planKey: 'beta' | 'pro' = 'beta';
  let pendingChange: { planKey: string; effectiveAt: string } | null = null;
  let pendingChangeId: string | null = 'quote-standard';
  let pendingChangeStatus: 'pending_payment' | 'scheduled' | null = 'pending_payment';
  let cancellationAttempts = 0;
  const periodEnd = '2027-01-09T12:00:00Z';
  const actions: string[] = [];
  await page.route('**/functions/v1/cloud-billing', (route) => {
    const body = route.request().postDataJSON();
    actions.push(body.action);
    if (body.action === 'status')
      return route.fulfill({ json: { owner: true, hasCustomer: false, canBook: false } });
    if (body.action === 'credit_status')
      return route.fulfill({
        json: {
          packs: [],
          planLimit: planKey === 'beta' ? 250 : 1500,
          planAvailable: 190,
          personalLimit: 0,
          personalAvailable: 0,
          purchasedAvailable: 500,
          receiptCredits: null,
        },
      });
    if (body.action === 'account_status')
      return route.fulfill({
        json: {
          paid: true,
          canBook: false,
          eligible: true,
          capacity: 10,
          seats: planKey === 'beta' ? 3 : 5,
          used: 2,
          status: 'active',
          hasCustomer: true,
          cancelsAt: null,
          paidUntil: periodEnd,
          planKey,
          monthlyCredits: planKey === 'beta' ? 250 : 1500,
          includedSeats: planKey === 'beta' ? 1 : 3,
          includedUsed: 1,
          includedFree: planKey === 'beta' ? 0 : 2,
          addonSeats: 2,
          addonUsed: 1,
          availablePlans: ['beta', 'standard', 'pro', 'ultra'],
          availableAddonPlans: ['beta', 'standard', 'pro', 'ultra'],
          additionalSeatPriceCents: 999,
          pendingChange,
          pendingChangeKind: pendingChange ? 'downgrade' : pendingChangeId ? 'upgrade' : null,
          pendingChangeId,
          pendingChangeStatus,
          pendingPayment:
            pendingChangeStatus !== 'pending_payment'
              ? null
              : pendingChangeId === 'quote-standard'
                ? { amountDueCents: 878, targetPlanKey: 'standard' }
                : { amountDueCents: 2514, targetPlanKey: 'pro' },
        },
      });
    if (body.action === 'account_change_preview') {
      const upgrade = body.planKey === 'pro';
      return route.fulfill({
        json: {
          quote: {
            id: upgrade ? upgradeId : 'quote-downgrade',
            kind: upgrade ? 'upgrade' : 'downgrade',
            fromPlanKey: planKey,
            toPlanKey: body.planKey,
            periodStart: '2026-12-09T12:00:00Z',
            periodEnd,
            prorationDate: 1796904000,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            currency: 'eur',
            creditAmountCents: upgrade ? 965 : 0,
            chargeAmountCents: upgrade ? 3479 : 0,
            amountDueCents: upgrade ? 2514 : 0,
            nextAmountCents: upgrade ? 3599 : 999,
            creditGrant: upgrade ? 1209 : 0,
            creditsAvailableBefore: 190,
            creditsAvailableAfter: upgrade ? 1399 : 250,
            includedSeats: upgrade ? 3 : 1,
            includedUsed: 1,
            includedFree: upgrade ? 2 : 0,
            addonSeats: 2,
            addonUsed: 1,
            canConfirm: true,
            lines: [],
            effectiveAt: upgrade ? '2026-12-10T12:00:00Z' : periodEnd,
          },
        },
      });
    }
    if (body.action === 'account_change_confirm') {
      if (body.quoteId === upgradeId) {
        const resume = pendingChangeId === body.quoteId;
        pendingChangeId = body.quoteId;
        pendingChangeStatus = 'pending_payment';
        return route.fulfill({
          json: {
            status: 'pending_payment',
            effectiveAt: '2026-12-10T12:00:00Z',
            ...(resume ? { url: 'https://invoice.stripe.com/i/upgrade-test' } : {}),
          },
        });
      }
      expect(body.quoteId).toBe('quote-downgrade');
      pendingChange = { planKey: 'beta', effectiveAt: periodEnd };
      pendingChangeId = body.quoteId;
      pendingChangeStatus = 'scheduled';
      return route.fulfill({ json: { status: 'scheduled', effectiveAt: periodEnd } });
    }
    if (body.action === 'account_payment_cancel') {
      expect(body).toEqual({ action: 'account_payment_cancel', quoteId: 'quote-standard' });
      expect(pendingChangeId).toBe(body.quoteId);
      if (++cancellationAttempts === 1)
        return route.fulfill({
          status: 409,
          json: {
            error: 'subscription_change_unavailable',
            message: 'Der Zahlungsstatus wird noch geprüft.',
          },
        });
    } else {
      expect(body).toEqual({ action: 'account_change_cancel' });
      expect(pendingChangeStatus).toBe('scheduled');
    }
    pendingChange = null;
    pendingChangeId = null;
    pendingChangeStatus = null;
    return route.fulfill({ json: { status: 'cancelled' } });
  });
  await page.goto('/plans');
  const upgrade = page.getByRole('button', { name: 'Zu Pro wechseln', exact: true });
  const cancel = page.getByRole('button', { name: 'Wechsel abbrechen', exact: true });
  const confirmation = page.getByRole('dialog', { name: 'Wechsel abbrechen?' });
  const confirmCancellation = confirmation.getByRole('button', { name: 'Wechsel abbrechen' });
  await expect(page.getByText(/Wechsel zu Standard · 8,78\s*€/u)).toBeVisible();
  await expect(upgrade).toBeDisabled();
  await cancel.click();
  await expect(confirmation).toContainText(/Wechsel zu Standard · 8,78\s*€/u);
  await expect(confirmCancellation).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmation).toHaveCount(0);
  expect(cancellationAttempts).toBe(0);
  await cancel.click();
  await confirmCancellation.click();
  const failure = page
    .getByRole('alert')
    .filter({ hasText: 'Der Zahlungsstatus wird noch geprüft.' });
  await expect(failure).toBeVisible();
  await failure.getByRole('button', { name: /Meldung schließen/ }).click();
  await expect(page.getByRole('button', { name: 'Zahlung fortsetzen' })).toBeEnabled();
  await expect(upgrade).toBeDisabled();
  await cancel.click();
  await confirmCancellation.click();
  await expect(upgrade).toBeEnabled();
  await expect(cancel).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zahlung fortsetzen' })).toHaveCount(0);
  expect(cancellationAttempts).toBe(2);
  await upgrade.click();
  const dialog = page.getByRole('dialog', { name: 'Paketwechsel prüfen' });
  await expect(dialog.getByText('−9,65 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('34,79 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('25,14 €', { exact: true })).toBeVisible();
  await expect(dialog.getByText('09.01.2027', { exact: true })).toBeVisible();
  await expect(dialog.getByText('1 von 3 belegt · 2 frei')).toBeVisible();
  await expect(dialog.getByText('1 von 2 belegt', { exact: true })).toBeVisible();
  await expect(dialog.getByText('+1.209', { exact: true })).toBeVisible();
  await expect(dialog.getByText('1.399', { exact: true })).toBeVisible();
  const submitUpgrade = async () => {
    await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
    await dialog.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ }).click();
    await dialog.getByRole('button', { name: '25,14 € bezahlen und wechseln' }).click();
    await expect(dialog).toHaveCount(0);
  };
  await submitUpgrade();
  await cancel.click();
  await expect(confirmation).toBeVisible();
  // Der Server hat die Zahlung inzwischen abgebrochen. Der Tab liest nur den Status.
  pendingChangeId = null;
  pendingChangeStatus = null;
  await page.clock.fastForward(60_000);
  await expect(confirmation).toHaveCount(0);
  await expect(upgrade).toBeEnabled();
  await expect(cancel).toHaveCount(0);
  await expect(
    page.getByText(/Zahlungsbestätigung für den Paketwechsel|Deine Zahlung ist noch offen/),
  ).toHaveCount(0);
  expect(cancellationAttempts).toBe(2);
  upgradeId = 'quote-upgrade';
  await upgrade.click();
  await submitUpgrade();
  await expect(cancel).toBeEnabled();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Beta · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText(/Wechsel zu Pro · 25,14\s*€/u)).toBeVisible();
  await cancel.click();
  await confirmation.getByRole('button', { name: 'Zurück' }).click();
  await expect(confirmation).toHaveCount(0);
  await page.route('https://invoice.stripe.com/i/upgrade-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Zahlungsbestätigung</main>' }),
  );
  await page.getByRole('button', { name: 'Zahlung fortsetzen' }).click();
  await expect(page).toHaveURL('https://invoice.stripe.com/i/upgrade-test');
  expect(cancellationAttempts).toBe(2);
  planKey = 'pro';
  pendingChangeId = null;
  pendingChangeStatus = null;
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText('Cloud-Konten im Tarif · 1 von 3 genutzt · 2 frei')).toBeVisible();
  await expect(page.getByText('Dazugebucht · 1 von 2 genutzt')).toBeVisible();
  await page.goto('/plans');
  await page.getByRole('button', { name: 'Zu Beta wechseln', exact: true }).click();
  await expect(dialog.getByText('Wechsel zum nächsten Abrechnungszeitraum')).toBeVisible();
  await expect(dialog.getByText('0,00 €', { exact: true })).toBeVisible();
  await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
  await dialog.getByRole('button', { name: 'Zahlungspflichtig wechseln' }).click();
  await page.goto('/settings/subscription');
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  await expect(page.getByText('Cloud-Konten im Tarif · 1 von 3 genutzt · 2 frei')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wechsel zu Beta vorgemerkt' })).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await page.getByRole('button', { name: 'Geplanten Wechsel aufheben' }).click();
  await expect(page.getByRole('heading', { name: 'Wechsel zu Beta vorgemerkt' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Pro · Mein Flipbase-Konto' })).toBeVisible();
  expect(actions.filter((action) => action === 'account_change_confirm')).toHaveLength(4);
  expect(actions).not.toContain('account_checkout');
});

for (const { width, theme, touch } of [
  { width: 1280, theme: 'light', touch: false },
  { width: 390, theme: 'dark', touch: true },
] as const) {
  test.describe(`Credit-Pakete ${width}px ${theme}`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch });
    test('Cloud-Konten am aktiven Abo nachbuchen und Preis bestätigen @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      let active = false;
      let addons = 1;
      let confirmations = 0;
      let pendingAddonId: string | null = null;
      let blocked = false;
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const body = route.request().postDataJSON();
        if (body.action === 'account_addon_preview') {
          expect(body).toEqual({ action: 'account_addon_preview', additionalSeats: 2 });
          if (blocked)
            return route.fulfill({
              status: 409,
              json: {
                error: 'subscription_change_unavailable',
                message: 'Bitte bezahle zuerst die offene Aborechnung.',
              },
            });
          return route.fulfill({
            json: {
              quote: {
                id: 'quote-addon',
                kind: 'addon',
                fromPlanKey: 'beta',
                toPlanKey: 'beta',
                additionalSeats: 2,
                addonSeats: 3,
                includedSeats: 1,
                currency: 'eur',
                canConfirm: true,
                amountDueCents: 1998,
                nextAmountCents: 1998,
                nextBillingAt: '2027-02-07T12:00:00Z',
                periodEnd: '2027-01-08T12:00:00Z',
                expiresAt: new Date(Date.now() + 600000).toISOString(),
              },
            },
          });
        }
        if (body.action === 'account_payment_cancel') {
          expect(body).toEqual({ action: 'account_payment_cancel', quoteId: 'previous-addon' });
          expect(pendingAddonId).toBe(body.quoteId);
          pendingAddonId = null;
          return route.fulfill({ json: { status: 'cancelled' } });
        }
        if (body.action === 'account_change_confirm') {
          expect(body.quoteId).toBe('quote-addon');
          if (confirmations === 0)
            expect(body).toMatchObject({
              termsAccepted: true,
              immediateStart: true,
              legalVersion: '2026-12-12',
            });
          else expect(body).not.toHaveProperty('termsAccepted');
          confirmations++;
          if (touch && confirmations === 1) {
            pendingAddonId = body.quoteId;
            return route.fulfill({ json: { status: 'pending_payment' } });
          }
          pendingAddonId = null;
          addons += 2;
          return route.fulfill({ json: { status: 'applied' } });
        }
        if (body.action === 'account_status')
          return route.fulfill({
            json: {
              paid: active,
              canBook: !active,
              status: active ? 'active' : null,
              capacity: 5,
              planKey: active ? 'beta' : null,
              seats: active ? 1 + addons : 0,
              used: 1,
              includedSeats: 1,
              addonSeats: addons,
              cloudAccountBookings:
                addons === 3
                  ? [{ quantity: 2, paidUntil: '2027-02-07T12:00:00Z', cancelsAt: null }]
                  : [],
              hasCustomer: active,
              pendingChangeKind: pendingAddonId ? 'addon' : null,
              pendingChangeId: pendingAddonId,
              pendingChangeStatus: pendingAddonId ? 'pending_payment' : null,
              pendingPayment: pendingAddonId
                ? { amountDueCents: 1998, targetPlanKey: 'beta', additionalSeats: 2 }
                : null,
              canBuyAdditionalSeats: active && !pendingAddonId,
              additionalSeatPriceCents: 999,
              availablePlans: ['beta'],
            },
          });
        return route.fulfill({ json: { packs: [], owner: true } });
      });
      await page.goto('/plans/cloud-accounts');
      await expect(page.getByRole('link', { name: 'Tarif wählen' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Preis prüfen' })).toHaveCount(0);
      active = true;
      pendingAddonId = 'previous-addon';
      await page.goto('/plans');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      const tab = page
        .getByRole('navigation', { name: 'Tarifangebote' })
        .getByRole('link', { name: 'Cloud-Konten' });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-current', 'page');
      const area = page.getByRole('region', { name: 'Vinted-Cloud-Konten' });
      await expect(area.getByText('1 von 2')).toBeVisible();
      await expect(area).not.toContainText(/Proxy|Stripe|Zusatzplätze|Paketwechsel/);
      await expect(area.getByText('9,99 €', { exact: true })).toBeVisible();
      const count = area.getByRole('spinbutton', { name: 'Weitere Cloud-Konten' });
      const preview = area.getByRole('button', { name: 'Preis prüfen' });
      const cancel = area.getByRole('button', { name: 'Nachbuchung abbrechen' });
      await expect(area.getByText(/2 weitere Cloud-Konten · 19,98\s*€/u)).toBeVisible();
      await expect(preview).toHaveCount(0);
      await expect(area.getByRole('button', { name: 'Zahlung fortsetzen' })).toBeEnabled();
      const refresh = page.waitForResponse(
        (response) =>
          response.url().endsWith('/functions/v1/cloud-billing') &&
          response.request().method() === 'POST' &&
          response.request().postDataJSON()?.action === 'account_status',
      );
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await refresh;
      await expect(cancel).toBeEnabled();
      await expect(preview).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(axe.source);
      const accessibilityIssues = () =>
        page.locator('app-subscription-products').evaluate(async (element) =>
          (
            await window.axe.run(element, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })
          ).violations.map(({ id }) => id),
        );
      expect(await accessibilityIssues()).toEqual([]);
      if (touch) await cancel.tap();
      else await cancel.click();
      const confirmation = page.getByRole('dialog', { name: 'Nachbuchung abbrechen?' });
      await expect(confirmation).toContainText(/2 weitere Cloud-Konten · 19,98\s*€/u);
      await confirmation.getByRole('button', { name: 'Nachbuchung abbrechen' }).click();
      await expect(preview).toBeEnabled();
      await expect(cancel).toHaveCount(0);
      await expect(area.getByText('1 von 2')).toBeVisible();
      expect(confirmations).toBe(0);
      await expectSeatControlAlignment(area);
      const position = await preview.boundingBox();
      await count.fill('4');
      await expect(preview).toBeDisabled();
      await count.fill('1');
      await area.getByRole('button', { name: 'Weitere Cloud-Konten erhöhen' }).click();
      blocked = true;
      await preview.click();
      await expect(area.getByRole('status')).toContainText('offene Aborechnung');
      expect(await preview.boundingBox()).toEqual(position);
      blocked = false;
      expect(await accessibilityIssues()).toEqual([]);
      await preview.click();
      const dialog = page.getByRole('dialog', { name: 'Buchung prüfen' });
      await expect(dialog.getByText('19,98 € / Monat', { exact: true })).toBeVisible();
      await expect(dialog.locator('dl')).not.toContainText(
        /Proxy|Stripe|Zusatzplätze|Paketwechsel|anteilig|08.01.2027/,
      );
      await expect(dialog.getByText('Heute fällig')).toBeVisible();
      await expect(dialog).toContainText(
        'jederzeit zum Ende ihres laufenden Abrechnungsmonats kündigen',
      );
      await expect(dialog.locator('footer')).toContainText('hinterlegte Zahlungsmittel');
      await expect(dialog.locator('footer')).toContainText(/07\.02\.2027 monatlich 19,98\s*€/u);
      await expect(
        dialog.getByText('Voraussichtlich ab 07.02.2027', { exact: true }),
      ).toBeVisible();
      await expect(dialog.getByText('19,98 €', { exact: true })).toBeVisible();
      expect(confirmations).toBe(0);
      await page.screenshot({
        path: testInfo.outputPath('addon-dialog.png'),
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(preview).toBeFocused();
      await preview.press('Enter');
      const buy = dialog.getByRole('button', { name: 'Zahlungspflichtig buchen' });
      await expect(buy).toBeDisabled();
      await expect(dialog).toContainText('dauerhaft sperrt');
      await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
      await expect(buy).toBeDisabled();
      await dialog.getByRole('checkbox', { name: /Ich verlange ausdrücklich/ }).click();
      await buy.click();
      if (touch) {
        const resume = area.getByRole('button', { name: 'Zahlung fortsetzen' });
        await expect(resume).toBeVisible();
        await expect(area.getByRole('status')).toContainText('Deine Zahlung ist noch offen.');
        await expect(area.getByText('1 von 2')).toBeVisible();
        await expect(preview).toHaveCount(0);
        await resume.click();
      }
      await expect(area.getByText('1 von 4')).toBeVisible();
      await expect(area.getByText('Nächste Zahlung am 07.02.2027')).toBeVisible();
      await expect(count).toHaveValue('1');
      await expect(
        area.getByRole('button', { name: 'Weitere Cloud-Konten erhöhen' }),
      ).toBeDisabled();
      await expect(preview).toBeEnabled();
      expect(confirmations).toBe(touch ? 2 : 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: testInfo.outputPath('addon.png'), animations: 'disabled' });
    });

    test('Credit-Pakete zeigen den Einmalpreis und warten auf die tatsächliche Gutschrift @pwa-layout', async ({
      page,
    }) => {
      await settingsBackend(page);
      let purchased = 0;
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const body = route.request().postDataJSON();
        if (body.action === 'credit_checkout') {
          expect(body).toMatchObject({
            termsAccepted: true,
            immediateStart: false,
            legalVersion: '2026-12-12',
          });
          expect(body.credits).toBe(500);
          expect(body.attempt).toMatch(/^[a-f0-9-]{36}$/);
          return route.fulfill({ json: { url: 'https://checkout.stripe.com/c/credits-test' } });
        }
        if (body.action === 'credit_status') {
          return route.fulfill({
            json: {
              packs: [
                { credits: 500, cents: 990, available: true },
                { credits: 1200, cents: 1990, available: true },
                { credits: 3000, cents: 3990, available: true },
              ],
              purchaseBlockedReason: null,
              planLimit: 250,
              planAvailable: 160,
              personalLimit: 1000,
              personalAvailable: 1000,
              purchasedAvailable: purchased,
              receiptCredits: body.sessionId === 'cs_test_creditpurchase' && purchased ? 500 : null,
            },
          });
        }
        return route.fulfill({
          json: { canBook: false, capacity: 0, owner: true, hasCustomer: false },
        });
      });
      await page.route('https://checkout.stripe.com/c/credits-test', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<main>Stripe-Testseite</main>' }),
      );
      await page.goto('/settings/subscription');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      const credits = page.getByRole('region', { name: 'KI-Credits' });
      await expect(credits).toContainText('160 von 250 übrig');
      await expect(credits.getByRole('link', { name: 'Credits kaufen' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Benutzermenü öffnen' }).click();
      const profileMenu = page.locator('#header-user-menu');
      const buyCredits = profileMenu.getByRole('link', { name: 'Credits kaufen' });
      await expect(buyCredits).toBeVisible();
      await expect(buyCredits).toHaveAttribute('href', '/plans/credits');
      await buyCredits.press('Enter');
      await expect(page).toHaveURL(/\/plans\/credits$/);
      await expect(profileMenu).toHaveCount(0);
      const offers = page.getByRole('region', { name: 'Credit-Pakete' });
      await expect(offers.getByRole('article')).toHaveCount(3);
      await offers
        .getByRole('article', { name: '500 KI-Credits', exact: true })
        .getByRole('button', { name: 'Paket auswählen' })
        .click();
      const dialog = page.getByRole('dialog', { name: 'Credits kaufen' });
      await expect(dialog.getByRole('radio')).toHaveCount(3);
      await dialog.getByRole('radio', { name: /1\.200 KI-Credits/ }).check();
      await expect(dialog.getByRole('radio', { name: /1\.200 KI-Credits/ })).toBeChecked();
      await dialog.getByRole('radio', { name: /500 KI-Credits/ }).check();
      await expect(dialog).toContainText(/9,90\s*€/);
      await expect(dialog).toContainText('50 Tragebilder oder 25 Hintergrundwechsel');
      await page.evaluate(axe.source);
      const issues = await dialog.evaluate(async (element) =>
        (
          await window.axe.run(element, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map(({ id }) => id),
      );
      expect(issues).toEqual([]);
      await dialog.getByRole('checkbox', { name: /Ich akzeptiere die Allgemeinen/ }).click();
      await dialog.getByRole('button', { name: 'Zur Kasse' }).click();
      await expect(page).toHaveURL('https://checkout.stripe.com/c/credits-test');
      await page.goto('/plans/credits?credit_checkout=cs_test_creditpurchase');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(credits.getByRole('status')).toContainText('Zahlungsbestätigung steht aus.');
      await expect(credits.getByRole('button', { name: 'Aktualisieren' })).toBeVisible();
      // Die Seite fragt bei ausstehender Zahlung alle 2 s selbst nach. Ein Klick auf
      // „Aktualisieren“ liefe mit dieser Abfrage um die Wette, weil der Knopf mit der
      // Gutschrift verschwindet; geprüft wird deshalb die selbstständige Aktualisierung.
      purchased = 500;
      await expect(credits.getByRole('status')).toContainText('500 KI-Credits gutgeschrieben.', {
        timeout: 10_000,
      });
      await expect(credits.getByRole('button', { name: 'Aktualisieren' })).toHaveCount(0);
      await expect(credits).toContainText('500 übrig');
    });

    test('Tarifbereiche zeigen Credit-Angebote und den gesperrten Sniper-Teaser @pwa-layout', async ({
      page,
    }, testInfo) => {
      await settingsBackend(page);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const actions: string[] = [];
      await page.route('**/functions/v1/cloud-billing', (route) => {
        const { action } = route.request().postDataJSON();
        actions.push(action);
        if (action === 'credit_status')
          return route.fulfill({
            json: {
              packs: [
                { credits: 500, cents: 990, available: false },
                { credits: 1200, cents: 1990, available: false },
                { credits: 3000, cents: 3990, available: false },
              ],
              purchaseBlockedReason: 'admin_live',
              planLimit: 0,
              planAvailable: 0,
              personalLimit: 1000,
              personalAvailable: 1000,
              purchasedAvailable: 0,
              receiptCredits: null,
            },
          });
        return route.fulfill({
          json: {
            canBook: false,
            capacity: 0,
            owner: true,
            hasCustomer: false,
            availablePlans: [],
          },
        });
      });
      await page.goto('/plans/credits');
      if (theme === 'dark')
        await page.getByRole('button', { name: 'Dunkles Design aktivieren' }).click();
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      const navigation = page.getByRole('navigation', { name: 'Tarifangebote' });
      await expect(navigation.getByRole('link')).toHaveCount(4);
      await expect(navigation.getByRole('link', { name: 'KI-Credits' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      const offers = page.getByRole('region', { name: 'Credit-Pakete' });
      await expect(offers.getByRole('article')).toHaveCount(3);
      const blockedPurchases = offers.getByRole('button', { name: 'Derzeit nicht verfügbar' });
      await expect(blockedPurchases).toHaveCount(3);
      for (const button of await blockedPurchases.all()) await expect(button).toBeDisabled();
      await expect(
        page.getByText('Für Administratorkonten sind Käufe im Livebetrieb deaktiviert.'),
      ).toBeVisible();
      const headerAppearance = (element: HTMLElement) => ({
        background: getComputedStyle(element).backgroundImage,
        color: getComputedStyle(element.querySelector('h2, h3')!).color,
      });
      const creditHeaders = offers.locator('app-offer-header');
      await expect(creditHeaders).toHaveCount(3);
      const creditAppearances = await Promise.all(
        (await creditHeaders.all()).map((header) => header.evaluate(headerAppearance)),
      );
      expect(new Set(creditAppearances.map(({ background }) => background)).size).toBe(3);
      for (const [index, header] of (await creditHeaders.all()).entries()) {
        await expect(header).toHaveAttribute('data-tone', ['blue', 'green', 'purple'][index]);
        expect(creditAppearances[index].background).toContain('linear-gradient');
        await expect(header.getByRole('heading', { level: 3 })).toBeVisible();
        expect(
          await header.evaluate((element) => {
            const title = element.querySelector('h3')!.getBoundingClientRect();
            const tile = element.querySelector('.tilefront')!.getBoundingClientRect();
            return (
              title.right <= tile.left && title.bottom <= element.getBoundingClientRect().bottom
            );
          }),
        ).toBe(true);
        const particle = header.locator('.particle').first();
        await expect(particle).not.toHaveCSS('animation-name', 'none');
        await expect(particle).toHaveCSS('animation-iteration-count', 'infinite');
        await expect(particle).toHaveCSS('animation-play-state', 'running');
      }
      const creditParticle = creditHeaders.first().locator('.particle').first();
      await expect
        .poll(() =>
          creditParticle.evaluate(async (element) => {
            const before = getComputedStyle(element).transform;
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            return getComputedStyle(element).transform !== before;
          }),
        )
        .toBe(true);
      await offers.getByRole('button', { name: 'Creditanimationen pausieren' }).click();
      for (const header of await creditHeaders.all())
        await expect(header.locator('.particle').first()).toHaveCSS(
          'animation-play-state',
          'paused',
        );
      await offers.getByRole('button', { name: 'Creditanimationen abspielen' }).click();
      for (const header of await creditHeaders.all())
        await expect(header.locator('.particle').first()).toHaveCSS(
          'animation-play-state',
          'running',
        );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const header of await creditHeaders.all())
        await expect(header.locator('.particle').first()).toHaveCSS('animation-name', 'none');
      await expect(
        offers.getByRole('button', { name: 'Creditanimationen pausieren' }),
      ).toBeHidden();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(creditParticle).toHaveCSS('animation-play-state', 'running');
      await page.evaluate(axe.source);
      const creditIssues = await offers.evaluate(async (element) =>
        (
          await window.axe.run(element, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map(({ id }) => id),
      );
      expect(creditIssues).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('credit-offers.png'),
        animations: 'disabled',
        fullPage: true,
      });
      await navigation.getByRole('link', { name: 'KI-Credits' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(page).toHaveURL(/\/plans\/sniper$/);
      await expect(navigation.getByRole('link', { name: 'Vinted Sniper' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      const teaser = page.locator('app-sniper-offer');
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /\bdark\b/ : /^((?!dark).)*$/,
      );
      const preview = teaser.getByRole('figure', { name: 'Vorschau des Vinted-Feeds' });
      await expect(preview).toBeVisible();
      await expect(preview.getByText('Dein Vinted Feed', { exact: true })).toBeVisible();
      await expect(teaser.getByText('Beispieldaten', { exact: true })).toBeVisible();
      await expect(teaser).not.toContainText(/geplant|künftig|Vintage-Feed/i);
      const previewCards = preview.getByRole('article');
      await expect(previewCards).toHaveCount(3);
      const previewPositions = await previewCards.evaluateAll((elements) =>
        elements.map((element) => ({
          top: Math.round(element.getBoundingClientRect().top),
          left: Math.round(element.getBoundingClientRect().left),
        })),
      );
      expect(previewPositions[0].top).toBe(previewPositions[1].top);
      expect(previewPositions[0].left).toBeLessThan(previewPositions[1].left);
      expect(new Set(previewPositions.map(({ top }) => top)).size).toBe(width === 390 ? 2 : 1);
      for (const card of await previewCards.all()) {
        await expect(card.locator('app-product-thumbnail > span')).toHaveCSS(
          'aspect-ratio',
          '3 / 4',
        );
        await expect(
          card.getByRole('button', { name: /auf Vinted ansehen \(Beispiel\)/ }),
        ).toBeDisabled();
      }
      await expect(teaser.locator('app-card')).toHaveCount(4);
      const sniperHeader = teaser.locator('app-offer-header');
      await expect(
        sniperHeader.getByRole('heading', { name: 'Sniper-Einzelabo', level: 3 }),
      ).toBeVisible();
      const sniperAppearance = await sniperHeader.evaluate(headerAppearance);
      await expect(sniperHeader).toHaveAttribute('data-tone', 'sniper');
      expect(sniperAppearance.background).toContain('linear-gradient');
      expect(creditAppearances.map(({ background }) => background)).not.toContain(
        sniperAppearance.background,
      );
      const radar = sniperHeader.locator('.radar-sweep');
      const radarEffects = sniperHeader.locator('.radar-sweep, .radar-ping');
      await expect(radarEffects).toHaveCount(3);
      for (const effect of await radarEffects.all()) {
        await expect(effect).not.toHaveCSS('animation-name', 'none');
        await expect(effect).toHaveCSS('animation-iteration-count', 'infinite');
        await expect(effect).toHaveCSS('animation-play-state', 'running');
      }
      await expect
        .poll(() =>
          radar.evaluate(async (element) => {
            const before = getComputedStyle(element).transform;
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            return getComputedStyle(element).transform !== before;
          }),
        )
        .toBe(true);
      await teaser.getByRole('button', { name: 'Sniperanimationen pausieren' }).click();
      for (const effect of await radarEffects.all())
        await expect(effect).toHaveCSS('animation-play-state', 'paused');
      await teaser.getByRole('button', { name: 'Sniperanimationen abspielen' }).click();
      for (const effect of await radarEffects.all())
        await expect(effect).toHaveCSS('animation-play-state', 'running');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const effect of await radarEffects.all())
        await expect(effect).toHaveCSS('animation-name', 'none');
      await expect(
        teaser.getByRole('button', { name: 'Sniperanimationen pausieren' }),
      ).toBeHidden();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(radar).toHaveCSS('animation-play-state', 'running');
      await expect(teaser).toContainText(/9,99\s*€/);
      await expect(teaser.getByRole('button', { name: 'Bald einzeln buchbar' })).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(axe.source);
      const issues = await page.locator('app-subscription-products').evaluate(async (element) =>
        (
          await window.axe.run(element, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })
        ).violations.map(({ id }) => id),
      );
      expect(issues).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('sniper-teaser.png'),
        animations: 'disabled',
        fullPage: true,
      });
      await page.goBack();
      await expect(page).toHaveURL(/\/plans\/credits$/);
      await expect(navigation.getByRole('link', { name: 'KI-Credits' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await navigation.getByRole('link', { name: 'FlipBase-Tarife' }).click();
      await expect(page).toHaveURL(/\/plans$/);
      await expect(page.getByRole('region', { name: 'Tarife im Vergleich' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Tarife', exact: true })).toHaveCount(1);
      await expect(page.locator('app-plan-card app-offer-header')).toHaveCount(4);
      for (const [index, plan] of ['Standard', 'Pro', 'Ultra'].entries()) {
        expect(
          await page
            .getByRole('article', { name: plan, exact: true })
            .locator('app-offer-header')
            .evaluate(headerAppearance),
        ).toEqual(creditAppearances[index]);
      }
      await page.screenshot({
        path: testInfo.outputPath('application-plans.png'),
        animations: 'disabled',
        fullPage: true,
      });
      expect(actions).not.toContain('credit_checkout');
      expect(actions).not.toContain('account_checkout');
    });
  });
}

test('Öffentliche Kündigung funktioniert mit E-Mail und bietet einen Nachweis @pwa-layout', async ({
  page,
}) => {
  const submitted: unknown[] = [];
  await page.route('**/functions/v1/cloud-billing/cancel', (route) => {
    expect(route.request().headers()['authorization']).toBeUndefined();
    submitted.push(route.request().postDataJSON());
    return submitted.length === 1
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fulfill({
          status: 202,
          json: { receipt: 'Kündigung über „Jetzt kündigen“ eingereicht' },
        });
  });
  await page.goto('/kuendigen');
  await expect(page.getByRole('heading', { name: 'Vertrag kündigen' })).toBeVisible();
  await expect(
    page.getByText(
      'Mit deinem Abo enden automatisch alle zusätzlich gebuchten Cloud-Konten und Extras.',
    ),
  ).toBeVisible();
  const submit = page.getByRole('button', { name: 'jetzt kündigen' });
  await expect(submit).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'E-Mail-Adresse deines Flipbase-Kontos' })
    .fill('kunde@test');
  await expect(submit).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'E-Mail-Adresse deines Flipbase-Kontos' })
    .fill('kunde@example.test');
  await expect(submit).toBeEnabled();
  await submit.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const before = await submit.boundingBox();
  await submit.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Senden ist fehlgeschlagen' }),
  ).toBeVisible();
  expect(await submit.boundingBox()).toEqual(before);
  await submit.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Kündigung eingegangen.' }),
  ).toBeVisible();
  expect(submitted).toHaveLength(2);
  expect(submitted[1]).toEqual(submitted[0]);
  expect(submitted[0]).toMatchObject({
    email: 'kunde@example.test',
    kind: 'ordinary',
    fullName: '',
    contractDetails: '',
    reason: '',
    requestedEnd: '',
  });
  expect(await submit.boundingBox()).toEqual(before);
  const imprint = page
    .getByRole('navigation', { name: 'Rechtstexte' })
    .getByRole('link', { name: 'Impressum' });
  await imprint.click();
  await expect(page.getByRole('heading', { name: 'Anbieter gemäß § 5 DDG' })).toBeVisible();
  await imprint.click();
  await expect(page).toHaveURL(/\/kuendigen$/u);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Bestätigung speichern' }).click();
  expect((await download).suggestedFilename()).toBe('flipbase-kuendigung.txt');
  await page.addScriptTag({ content: axe.source });
  const result = await page.evaluate(() =>
    (
      window as unknown as {
        axe: { run: () => Promise<{ violations: { id: string }[] }> };
      }
    ).axe.run(),
  );
  expect(result.violations.map(({ id }) => id)).toEqual([]);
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
  await expect(page.getByRole('heading', { name: 'Rechtliches' })).toBeVisible();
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

test('Öffentlicher Widerruf benötigt nur Name und E-Mail und bietet einen Nachweis @pwa-layout', async ({
  page,
}) => {
  await page.route('**/functions/v1/cloud-billing/withdraw', (route) => {
    expect(route.request().headers()['authorization']).toBeUndefined();
    expect(route.request().postDataJSON()).toEqual({
      fullName: 'Anna Beispiel',
      email: 'kunde@example.test',
      contractDetails: '',
      requestId: expect.any(String),
    });
    return route.fulfill({ status: 202, json: { receipt: 'Widerruf von Anna Beispiel' } });
  });
  await page.goto('/widerrufen');
  const submit = page.getByRole('button', { name: 'Widerruf bestätigen' });
  await expect(submit).toBeDisabled();
  await page.getByRole('textbox', { name: 'E-Mail-Adresse' }).fill('kunde@example.test');
  await expect(submit).toBeDisabled();
  await page.getByRole('textbox', { name: 'Vor- und Nachname' }).fill('Anna Beispiel');
  await expect(submit).toBeEnabled();
  await submit.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const before = await submit.boundingBox();
  await submit.click();
  await expect(page.getByRole('status')).toContainText('Widerruf eingegangen.');
  expect(await submit.boundingBox()).toEqual(before);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Bestätigung speichern' }).click();
  expect((await download).suggestedFilename()).toBe('flipbase-widerruf.txt');
});
