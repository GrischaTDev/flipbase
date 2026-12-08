import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { accountIds, mockMarketplace, workspaceId } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

for (const width of [1440, 390]) {
  test.describe(`Vinted-Beta ${width}px`, () => {
    test.use({ viewport: { width, height: 1000 }, hasTouch: width < 640 });
    for (const theme of ['light', 'dark']) {
      test(`erlaubt lokale Konten und sperrt Cloud für Beta in ${theme} @marketplace-preview`, async ({
        page,
      }, testInfo) => {
        const calls = await mockMarketplace(page, false, false, false, false, [], undefined, true);
        await page.route('**/rest/v1/rpc/is_platform_operator', (route) =>
          route.fulfill({ json: false }),
        );
        await page.route('**/marketplace-browser/cloud-setups/availability', (route) =>
          route.fulfill({ json: { canSetup: false } }),
        );
        await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
        await page.goto('/marketplaces/overview');
        await page
          .locator('app-marketplace-overview')
          .getByRole('button', { name: 'Inserat erstellen', exact: true })
          .click();
        const platformPicker = page.getByRole('dialog', { name: 'Inserat erstellen', exact: true });
        await expect(
          platformPicker.getByRole('heading', { name: 'Vinted – Konto wählen' }),
        ).toBeVisible();
        await expect(
          platformPicker.getByRole('button', { name: 'Testkonto A', exact: true }),
        ).toBeVisible();
        await platformPicker.getByRole('button', { name: 'Zurück', exact: true }).click();
        await expect(
          platformPicker.getByRole('button', { name: 'Vinted', exact: true }),
        ).toBeVisible();
        await page.keyboard.press('Escape');
        await page.goto('/marketplaces/vinted/accounts');
        const grid = page.locator('app-vinted-account-grid');
        await expect(grid).toBeVisible();
        for (const kind of ['favorite', 'feedback', 'message'])
          await expect
            .poll(() =>
              calls.some((call) => call.name === `marketplace_read_${kind}_notifications`),
            )
            .toBe(true);
        await expect(
          grid.getByRole('link', { name: 'Tarife ansehen', exact: true }).first(),
        ).toBeVisible();
        await expect(
          grid.getByRole('button', { name: 'Neues Konto registrieren', exact: true }),
        ).toHaveCount(0);
        for (const button of await grid
          .getByRole('button', { name: 'Auf Cloud wechseln', exact: true })
          .all())
          await expect(button).toBeDisabled();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.evaluate(axe.source);
        expect(
          await page.evaluate(
            async () =>
              (
                await (window as unknown as { axe: typeof axe }).axe.run(
                  'app-vinted-account-grid',
                  { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } },
                )
              ).violations,
          ),
        ).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath('beta-accounts.png'), fullPage: true });
        const add = grid.getByRole('button', { name: 'Konto hinzufügen', exact: true });
        if (width < 640) await add.tap();
        else await add.click();
        const dialog = page.getByRole('dialog', { name: 'Vinted-Konto hinzufügen', exact: true });
        await dialog.getByRole('combobox', { name: 'Verbindung', exact: true }).click();
        await expect(page.getByRole('option', { name: 'Cloudbrowser', exact: true })).toHaveCount(
          0,
        );
        await page.getByRole('option', { name: 'Lokale Erweiterung', exact: true }).click();
        await dialog.getByRole('textbox', { name: 'Interner Name in Flipbase' }).fill('Beta lokal');
        await dialog
          .getByRole('button', { name: 'Weiter zur lokalen Verbindung', exact: true })
          .click();
        await expect
          .poll(() => calls.filter((call) => call.name === 'marketplace_create_connection').length)
          .toBe(1);
        await expect(page).toHaveURL(
          /\/marketplaces\/vinted\/local-connect\/25000000-0000-4000-8000-000000000024$/,
        );
        await expect(page.locator('app-vinted-local-connect')).toBeVisible();
        expect(calls.some((call) => call.name === 'browser_cloud_setup_begin')).toBe(false);
      });
    }
  });
}

for (const width of [1440, 320]) {
  test(`zehn Konten bleiben kompakt und erreichbar bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockMarketplace(page, false, false, false, false, [], undefined, true, 10);
    await page.goto('/marketplaces/vinted/accounts');
    const grid = page.locator('app-vinted-account-grid');
    await expect(grid.locator('.account-row')).toHaveCount(10);
    await expect(grid).toContainText('10 von 10 belegt');
    await expect(
      page.getByRole('button', { name: 'Konto hinzufügen', exact: true }),
    ).toBeDisabled();
    const positions = await grid.locator('.account-row').evaluateAll((cards) =>
      cards.map((card) => {
        const bounds = card.getBoundingClientRect();
        return { top: bounds.top, left: bounds.left, right: bounds.right, width: bounds.width };
      }),
    );
    expect(positions.every((position) => position.left >= 0 && position.right <= width)).toBe(true);
    if (width === 1440) expect(positions.every((position) => position.width >= 272)).toBe(true);
    const firstRow = positions.filter((position) => Math.abs(position.top - positions[0].top) <= 1);
    expect(firstRow.length).toBe(1);
    await grid.getByRole('button', { name: 'Testkonto J einstellen', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Testkonto J');
  });
}

for (const width of [1440, 390, 320]) {
  test(`wechselt dasselbe lokale Konto über die Kachel zur Cloud bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const calls = await mockMarketplace(page, true, false, false, false, [], undefined, true);
    await page.goto('/marketplaces/vinted/accounts');
    const actions = page
      .locator('app-vinted-account-grid .account-row')
      .first()
      .locator('.row-actions button');
    await expect(actions).toHaveCount(2);
    const positions = await actions.evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect()),
    );
    expect(Math.abs(positions[0].top - positions[1].top)).toBeLessThanOrEqual(1);
    expect(positions[0].width).toBeLessThanOrEqual(48);
    await page.getByRole('button', { name: 'Testkonto A einstellen' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Auf Cloud wechseln', exact: true })
      .click();
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/accounts$/);
    await expect(
      page.getByRole('dialog', { name: 'Vinted-Anmeldung – Testkonto A', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' })
      .fill('synthetic-user');
    await page.getByLabel('Vinted-Passwort').fill('synthetic-password');
    await page.getByRole('button', { name: 'Anmelden und Konto verbinden', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cloud aktivieren', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Cloud aktivieren', exact: true }).click();
    const progress = page.getByRole('dialog', { name: 'Kontodaten aktualisieren', exact: true });
    await expect(progress).toBeVisible();
    await expect(progress).toContainText('Die Kontodaten wurden aktualisiert.');
    expect(calls.filter((call) => call.name === 'browser_sync_start')).toEqual([
      { name: 'browser_sync_start', body: { workspaceId, connectionId: accountIds[0] } },
    ]);
    await progress.getByRole('button', { name: 'Dialog schließen', exact: true }).click();
    await expect(progress).not.toBeVisible();
    // Nach dem verschachtelten Dialog die Einblendung vor der Kontrastprüfung beenden.
    await page.getByRole('dialog').evaluate(async (element) => {
      await Promise.allSettled(
        element.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
    });
    await expect(
      page.getByText('Cloud aktiv. Dein Konto ist verbunden.', { exact: true }),
    ).toBeVisible();
    expect(
      calls.filter((call) => call.name === 'browser_cloud_setup_complete').map((call) => call.body),
    ).toEqual([{ workspaceId, connectionId: accountIds[0] }]);
    expect(calls.filter((call) => call.name === 'marketplace_create_connection')).toHaveLength(0);
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('[role="dialog"]') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

for (const width of [1440, 1024, 768, 390, 320]) {
  test(`öffnet Vinted-Kontokacheln und behält die Auswahl nach Neuladen bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors: string[] = [];
    const workerRequests: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (/marketplace-browser\/(sessions|connections\/sync)/.test(request.url()))
        workerRequests.push(request.url());
    });
    await mockMarketplace(page, true, false, false, false, []);
    await page.route('**/account-avatar.svg', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#e5eeee"/><circle cx="40" cy="29" r="15" fill="#39696c"/><path d="M13 80v-10a27 27 0 0154 0v10" fill="#39696c"/></svg>',
      }),
    );
    await page.route('**/rest/v1/marketplace_*account_entries*', async (route) => {
      const url = new URL(route.request().url());
      const accountB = url.searchParams.get('connection_id') === `eq.${accountIds[1]}`;
      const kind = url.searchParams.get('kind');
      if (kind === 'eq.profile')
        return route.fulfill({
          json: [
            {
              body: {
                username: accountB ? 'vintage.studio' : 'maike.vintage',
                feedbackCount: accountB ? 54 : 128,
                feedbackReputation: accountB ? 0.96 : 1,
                itemCount: accountB ? 18 : 32,
                imageUrl: 'https://images1.vinted.net/account-avatar.svg',
              },
            },
          ],
        });
      const count = kind === 'eq.publication' ? (accountB ? 18 : 32) : accountB ? 23 : 87;
      return route.fulfill({
        status: 200,
        headers: {
          'content-range': `0-${count - 1}/${count}`,
          'access-control-expose-headers': 'content-range',
        },
        body: '',
      });
    });
    await page.goto('/marketplaces/vinted');
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/accounts$/);
    const grid = page.locator('app-vinted-account-grid');
    await expect(grid.locator('.account-row')).toHaveCount(2);
    await expect(grid).toContainText('@maike.vintage');
    await expect(grid).toContainText('@vintage.studio');
    await expect(grid.locator('.account-row dd')).toHaveCount(0);
    await expect(grid.locator('.account-row').last()).not.toContainText('Inserate');
    await expect(grid.locator('.account-row').last()).not.toContainText('Verkäufe');
    const firstCard = grid.locator('.account-row').first();
    const action = await firstCard
      .getByRole('button', { name: 'Synchronisieren', exact: true })
      .boundingBox();
    if (!action) throw new Error('Kartenaktion fehlt');
    await expect(page.getByRole('navigation', { name: 'Vinted-Bereiche' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Vinted-Konto auswählen' })).toHaveCount(0);
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-workspace')!,
              { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            )
          ).violations,
      ),
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
    if (directory) {
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: join(directory, `vinted-account-grid-${width}.png`) });
    }
    const accountLink = grid.getByRole('link', { name: 'Testkonto B öffnen', exact: true });
    await accountLink.focus();
    await expect(accountLink).toBeFocused();
    expect(
      await accountLink.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).outlineWidth),
      ),
    ).toBeGreaterThan(0);
    await accountLink.press('Enter');
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/overview$/);
    const select = page.getByRole('combobox', { name: 'Vinted-Konto auswählen', exact: true });
    await expect(select).toContainText('Testkonto B');
    await page.reload();
    await expect(select).toContainText('Testkonto B');
    await page
      .getByRole('navigation', { name: 'Kontobereiche' })
      .getByRole('link', { name: /Bewertungen/ })
      .click();
    await expect(page.locator('app-vinted-account-header')).toContainText('Profil Testkonto B');
    await page.reload();
    await expect(select).toContainText('Testkonto B');
    await select.click();
    await page.getByRole('option', { name: /Testkonto A/ }).click();
    await expect(page.locator('app-vinted-account-header')).toContainText('Profil Testkonto A');
    await page.reload();
    await expect(select).toContainText('Testkonto A');
    await expect(page.getByRole('link', { name: 'Alle Konten', exact: true })).toHaveCount(0);
    if (width < 768)
      await page
        .locator('app-bottom-nav')
        .getByRole('button', { name: 'Menü', exact: true })
        .click();
    await page.locator('app-sidebar').getByRole('link', { name: 'Konten', exact: true }).click();
    await expect(grid).toBeVisible();
    await page.reload();
    await expect(grid).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Vinted-Bereiche' })).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(workerRequests).toEqual([]);
  });
}

for (const width of [390, 320]) {
  test(`langer lokaler Profilstatus bleibt im Kontenbadge bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockMarketplace(page, false, false, false, false, [], undefined, true);
    await page.addInitScript(
      ({ workspaceId, connectionId }) => {
        window.addEventListener('message', (event) => {
          if (event.source !== window || event.origin !== location.origin) return;
          if (event.data?.type === 'FLIPBASE_CHECK_EXTENSION') {
            window.postMessage(
              {
                type: 'FLIPBASE_EXTENSION_STATUS',
                installed: true,
                vintedLocal: true,
                localAccount: null,
              },
              location.origin,
            );
          }
          if (
            event.data?.type === 'FLIPBASE_VINTED_LOCAL_READINESS' ||
            event.data?.type === 'FLIPBASE_VINTED_LOCAL_RECHECK'
          ) {
            window.postMessage(
              {
                type: 'FLIPBASE_VINTED_LOCAL_RESULT',
                requestId: event.data.requestId,
                success: true,
                result: {
                  state: 'ready',
                  workspaceId,
                  connectionId,
                  externalAccountId: '101',
                  checkedAt: new Date().toISOString(),
                  version: '1.6.0',
                },
              },
              location.origin,
            );
          }
        });
      },
      { workspaceId, connectionId: accountIds[1] },
    );
    await page.goto('/marketplaces/vinted/accounts');
    const status = page
      .locator('app-vinted-account-grid .account-row')
      .first()
      .locator('.status-label');
    await expect(status).toHaveText('In anderem Browserprofil verknüpft');
    const bounds = await status.evaluate((element) => {
      const badge = element.parentElement!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(element);
      const label = text.getBoundingClientRect();
      return {
        top: label.top - badge.top,
        bottom: badge.bottom - label.bottom,
        height: badge.height,
      };
    });
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom).toBeGreaterThanOrEqual(0);
    expect(bounds.height).toBeGreaterThanOrEqual(20);
    await page.getByRole('button', { name: 'Browserprofil prüfen', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Öffne das Browserprofil dieses Kontos');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

for (const width of [1440, 390, 320]) {
  test.describe(`Kontenliste ${width}px`, () => {
    test.use({ hasTouch: width < 640 });
    test(`vier Vinted-Konten behalten mit Cloud-Hinweisen gleiche Zeilenhöhen bei ${width}px @marketplace-preview`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await mockMarketplace(page, true, false, false, false, [], undefined, false, 4);
      const names = ['Studio Nord', 'Fundstück', 'Nebenan', 'Kleiderkreis'];
      const handles = ['studionord', 'fundstueck', 'nebenan', 'kleiderkreis'];
      const rows = names.map((displayName, i) => ({
        connectionId: `25000000-0000-4000-8000-${String(21 + i).padStart(12, '0')}`,
        workspaceId,
        displayName,
        marketplace: 'vinted',
        executionMode: i === 2 ? 'local' : 'cloud',
        externalAccountId: String(100 + i),
        status: 'connected',
        accountBanned: i === 1 || i === 3,
        lastSyncedAt: new Date(Date.now() - [2, 8, 12, 18][i] * 60_000).toISOString(),
        capabilities: {},
        allowedActions: [],
      }));
      await page.route('**/rest/v1/rpc/marketplace_list_connections', (route) =>
        route.fulfill({ json: { canManage: true, connections: rows } }),
      );
      await page.route('**/rest/v1/rpc/vinted_cloud_account_capacity', (route) =>
        route.fulfill({ json: { used_slots: 3, free_slots: 1 } }),
      );
      await page.route('**/rest/v1/marketplace_*account_entries*', (route) => {
        const q = new URL(route.request().url()).searchParams;
        const i = rows.findIndex((row) => q.get('connection_id') === 'eq.' + row.connectionId);
        return route.fulfill(
          q.get('kind') === 'eq.profile' && i >= 0
            ? { json: [{ body: { username: handles[i] } }] }
            : {
                headers: {
                  'content-range': '*/0',
                  'access-control-expose-headers': 'content-range',
                },
                body: '',
              },
        );
      });
      await page.addInitScript(
        ({ workspaceId, connectionId }) => {
          window.addEventListener('message', (event) => {
            if (event.source !== window || event.origin !== location.origin) return;
            if (event.data?.type === 'FLIPBASE_CHECK_EXTENSION')
              window.postMessage(
                {
                  type: 'FLIPBASE_EXTENSION_STATUS',
                  installed: true,
                  vintedLocal: true,
                  localAccount: null,
                },
                location.origin,
              );
            if (
              ['FLIPBASE_VINTED_LOCAL_READINESS', 'FLIPBASE_VINTED_LOCAL_RECHECK'].includes(
                event.data?.type,
              )
            )
              window.postMessage(
                {
                  type: 'FLIPBASE_VINTED_LOCAL_RESULT',
                  requestId: event.data.requestId,
                  success: true,
                  result: {
                    state: 'ready',
                    workspaceId,
                    connectionId,
                    externalAccountId: '102',
                    checkedAt: new Date().toISOString(),
                    version: '1.6.0',
                  },
                },
                location.origin,
              );
          });
        },
        { workspaceId, connectionId: rows[2].connectionId },
      );
      await page.goto('/marketplaces/vinted/accounts');
      const list = page.getByRole('list', { name: 'Vinted-Konten', exact: true });
      const accounts = list.getByRole('listitem');
      await expect(accounts).toHaveCount(4);
      await expect(page.getByText('3 von 4 belegt', { exact: true })).toBeVisible();
      await expect(page.getByText('4 von 10 belegt', { exact: true })).toBeVisible();
      await expect(list.getByText('Bei Vinted gesperrt', { exact: true })).toHaveCount(2);
      await expect(accounts.nth(2).getByRole('button', { name: 'Synchronisieren' })).toBeEnabled();
      await expect(list.getByText('@kleiderkreis')).toBeVisible();
      const heights = await accounts.evaluateAll((elements) =>
        elements.map((el) => el.getBoundingClientRect().height),
      );
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
      const controls = list.getByRole('button', { name: 'Synchronisieren', exact: true });
      await expect(controls).toHaveCount(4);
      expect((await controls.first().boundingBox())!.width).toBeLessThanOrEqual(48);
      const imagePath = testInfo.outputPath('vinted-accounts.png');
      if (width < 640) {
        const firstRow = await accounts.first().boundingBox();
        expect(firstRow!.height).toBeLessThanOrEqual(104);
        const sync = await controls.first().boundingBox();
        expect(sync!.width).toBeGreaterThanOrEqual(44);
        expect(sync!.height).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: imagePath });
      } else {
        await page.locator('app-vinted-account-grid').screenshot({ path: imagePath });
      }
      await list.getByRole('button', { name: 'Cloud-IP läuft weiter' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Cloud-IP läuft weiter' });
      await expect(dialog).toContainText('Fundstück');
      await expect(dialog).toContainText('Kosten');
      await dialog.press('Escape');
      await expect(dialog).not.toBeVisible();
    });
  });
}
