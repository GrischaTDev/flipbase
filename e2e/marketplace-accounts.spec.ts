import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { waitForThemeTransition } from './support/theme-transition';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { accountIds, mockMarketplace, workspaceId } from './support/marketplace-account-fixture';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

for (const width of [1440, 390]) {
  test(`Kontenkacheln sortieren und lokale Einstellungen öffnen bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 950 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const calls = await mockMarketplace(page, false, false, false, false, [], undefined, true);
    await page.goto('/marketplaces/vinted/accounts');
    await expect(page.getByText('2 von 10 belegt', { exact: true })).toBeVisible();
    await expect(
      page.locator('app-vinted-account-grid').getByText('Lokal', { exact: true }),
    ).toHaveCount(2);
    await expect(page.getByRole('link', { name: 'Konten verwalten', exact: true })).toHaveCount(0);
    await expect(page.locator('app-vinted-account-grid [cdkDragHandle]')).toHaveCount(0);
    const accountLink = page.getByRole('link', { name: 'Testkonto A öffnen', exact: true });
    await accountLink.focus();
    await accountLink.press('Alt+ArrowRight');
    const names = page.locator('app-vinted-account-grid h3');
    await expect(names).toHaveText(['Testkonto B', 'Testkonto A']);
    await page.reload();
    await expect(names).toHaveText(['Testkonto B', 'Testkonto A']);
    const card = page.locator('app-vinted-account-grid [cdkDrag]').last();
    const first = page.locator('app-vinted-account-grid [cdkDrag]').first();
    await expect(card).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await first.scrollIntoViewIfNeeded();
    const start = await card.boundingBox();
    const end = await first.boundingBox();
    if (!start || !end) throw new Error('Kontenkarte fehlt');
    const touch = width === 390 ? await page.context().newCDPSession(page) : null;
    const pickup = { x: start.x + 80, y: start.y + 30 };
    if (touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pickup] });
      await page.waitForTimeout(300);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: pickup.x + 24, y: pickup.y + 24 }],
      });
    } else {
      await page.mouse.move(pickup.x, pickup.y);
      await page.mouse.down();
      await page.mouse.move(pickup.x + 8, pickup.y + 8, { steps: 5 });
    }
    await expect(page.locator('.cdk-drag-placeholder')).toContainText('Hier ablegen');
    const target = { x: end.x + end.width / 2, y: end.y + 50 };
    if (touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [target] });
    } else {
      await page.mouse.move(target.x, target.y, { steps: 16 });
    }
    await evidence(page, `vinted-account-drag-${width}`);
    if (touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await touch.detach();
    } else {
      await page.mouse.up();
    }
    await expect
      .poll(() => calls.filter((call) => call.name === 'marketplace_reorder_connections').length)
      .toBe(2);
    await expect(page.getByText('Kontenreihenfolge gespeichert.', { exact: true })).toBeVisible();
    await expect(names).toHaveText(['Testkonto A', 'Testkonto B']);
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/accounts$/);
    await page.reload();
    await expect(names).toHaveText(['Testkonto A', 'Testkonto B']);
    if (width === 1440) {
      await page.getByRole('button', { name: 'Dunkles Design aktivieren', exact: true }).click();
      await expect(page.locator('html')).toHaveClass(/dark/u);
      await expect(
        page.getByRole('button', { name: 'Helles Design aktivieren', exact: true }),
      ).toBeVisible();
      await evidence(page, 'vinted-account-grid-dark-1440');
    }
    await page.getByRole('button', { name: 'Testkonto A einstellen', exact: true }).click();
    await expect(
      page.getByRole('dialog').getByRole('switch', { name: 'Neue Favoriten', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('dialog').getByRole('switch', { name: 'Neue Nachrichten', exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('dialog')).toContainText('Anmeldung & Verbindung');
    await expect(page.getByRole('dialog')).toContainText('Betrieb');
    await expect(page.getByRole('dialog')).not.toContainText('Benachrichtigungen');
    await expect(page.getByRole('dialog')).not.toContainText('Zu Vinted-Einstellungen');
    await expect(page.getByRole('button', { name: 'Konto entfernen', exact: true })).toBeVisible();
    if (width === 390) {
      await test.step('Der Kontostatus überdeckt die Aktion Umbenennen nicht', async () => {
        const dialog = page.getByRole('dialog');
        const rename = dialog.getByRole('button', { name: 'Umbenennen', exact: true });
        const bottom = await rename.evaluate((button) => button.getBoundingClientRect().bottom);
        const top = await dialog
          .locator('app-badge')
          .evaluate((badge) => badge.getBoundingClientRect().top);
        expect(top).toBeGreaterThanOrEqual(bottom);
      });
    }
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
    await evidence(page, `vinted-account-settings-${width}`);
    const phone = page.getByRole('button', { name: /Telefonnummer hinzufügen für Testkonto A/ });
    await phone.click();
    const phoneDialog = page.getByRole('dialog', { name: 'Telefonnummer hinzufügen' });
    await expect(phoneDialog.getByRole('textbox', { name: 'Telefonnummer' })).toBeFocused();
    await phoneDialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(phone).toBeFocused();
    await page.getByRole('button', { name: 'Dialog schließen', exact: true }).click();
    await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Browserprofil');
    await expect(page.getByRole('dialog')).toContainText('Chrome');
    await expect(page.locator('a[href*="chromewebstore"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await evidence(page, `vinted-account-add-${width}`);
    if (width === 390) {
      await test.step('Beide Dialogaktionen bleiben bei 320 px vollständig sichtbar', async () => {
        await page.setViewportSize({ width: 320, height: 640 });
        const footer = page.getByRole('dialog').locator('footer');
        await expect(footer.getByRole('button', { name: 'Abbrechen' })).toBeInViewport({
          ratio: 1,
        });
        await expect(footer.getByRole('button', { name: /^Weiter zur/ })).toBeInViewport({
          ratio: 1,
        });
      });
    }
  });
}

async function expectAccessibleDialog(page: Page): Promise<void> {
  await page.evaluate(axe.source);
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
}

/**
 * Spielt Store, Server und Erweiterung für einen Nutzer ohne Vinted-Konto nach.
 * Die Erweiterung antwortet erst ab `e2e-extension-installed`. Liefert die angelegten Konten.
 */
async function mockInstallableExtension(page: Page): Promise<Record<string, unknown>[]> {
  const externalAccountId = '100';
  const expiresAt = '2099-01-01T00:00:00Z';
  const observedAt = '2026-10-04T19:00:00Z';
  const accounts: Record<string, unknown>[] = [];
  let approved = false;
  await page.route('**/rpc/marketplace_list_connections', (route) =>
    route.fulfill({ json: { canManage: true, connections: accounts } }),
  );
  await page.route('**/rpc/marketplace_create_connection', (route) => {
    const account = {
      workspaceId,
      connectionId: accountIds[0],
      marketplace: 'vinted',
      executionMode: 'local',
      displayName: (route.request().postDataJSON() as Record<string, string>)['p_display_name'],
      externalAccountId: null,
      status: 'needs_login',
      capabilities: {},
      allowedActions: [],
      lastSyncedAt: null,
    };
    accounts.push(account);
    return route.fulfill({ json: account });
  });
  await page
    .context()
    .route('https://chromewebstore.google.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: 'Store' }),
    );
  await page.route('**/rpc/marketplace_approve_local_extension', (route) => {
    approved = true;
    Object.assign(accounts[0]!, {
      externalAccountId,
      status: 'connected',
      lastSyncedAt: observedAt,
    });
    const body = route.request().postDataJSON() as Record<string, string>;
    return route.fulfill({
      json: {
        workspaceId: body['p_workspace_id'],
        connectionId: body['p_connection_id'],
        externalAccountId,
        expiresAt,
      },
    });
  });
  await page.route('**/rpc/marketplace_read_local_extension', (route) =>
    route.fulfill({
      json: {
        binding: approved
          ? { externalAccountId, expiresAt, lastSeenAt: null, revoked: false }
          : null,
      },
    }),
  );
  await page.addInitScript(
    ({ externalAccountId, expiresAt, observedAt }) => {
      if (sessionStorage.getItem('e2e-extension-installed') !== 'yes') return;
      let localAccount: unknown = null;
      const report = () =>
        window.postMessage(
          { type: 'FLIPBASE_EXTENSION_STATUS', installed: true, vintedLocal: true, localAccount },
          location.origin,
        );
      setInterval(report, 1_000);
      const results: Record<string, (payload: Record<string, string>) => unknown> = {
        FLIPBASE_VINTED_LOCAL_PREPARE: () => ({
          tokenHash: 'a'.repeat(64),
          identity: { id: externalAccountId, username: 'testkonto' },
        }),
        FLIPBASE_VINTED_LOCAL_BIND: ({ workspaceId, connectionId }) => {
          localAccount = {
            state: 'linked',
            boundConnectionId: connectionId,
            boundUsername: 'testkonto',
            expiresAt,
          };
          return { workspaceId, connectionId, externalAccountId, expiresAt };
        },
        FLIPBASE_VINTED_LOCAL_SYNC: ({ workspaceId, connectionId }) => ({
          workspaceId,
          connectionId,
          externalAccountId,
          expiresAt,
          counts: { profile: 1, publication: 11 },
          observedAt,
          publicationsComplete: true,
        }),
      };
      window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== location.origin) return;
        const { type, requestId, payload } = event.data ?? {};
        if (type === 'FLIPBASE_CHECK_EXTENSION') report();
        const answer = results[type];
        if (answer)
          window.postMessage(
            {
              type: 'FLIPBASE_VINTED_LOCAL_RESULT',
              requestId,
              success: true,
              result: answer(payload ?? {}),
            },
            location.origin,
          );
      });
    },
    { externalAccountId, expiresAt, observedAt },
  );
  return accounts;
}

async function chooseCloudConnection(page: Page): Promise<void> {
  await page.getByRole('radio', { name: /Cloudbrowser/ }).click();
  await page.getByRole('button', { name: 'Weiter zur Cloud-Anmeldung', exact: true }).click();
}

async function openVintedSection(page: Page, label: string, width: number): Promise<void> {
  const target = label === 'Inserate' ? 'Kleiderschrank' : label;
  if (width < 768)
    await page.locator('app-header').getByRole('button', { name: 'Menü', exact: true }).click();
  await page.locator('app-sidebar').getByRole('link', { name: target, exact: true }).click();
}

for (const width of [1440, 390]) {
  test(`Cloud-Einrichtung ohne freie IP bleibt lokal nutzbar bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const calls = await mockMarketplace(page, true, false, false, false, [], undefined, true);
    await page.route('**/marketplace-browser/cloud-setups/begin', (route) =>
      route.fulfill({ json: { status: 'no_capacity' } }),
    );
    await page.goto('/marketplaces/vinted/accounts');
    const existingAccount = page.locator('app-vinted-account-grid .account-row').first();
    await existingAccount.getByRole('button', { name: 'Testkonto A einstellen' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Auf Cloud wechseln', exact: true })
      .click();
    await expect(
      page.getByText('Aktuell ist keine weitere Cloud-Verbindung verfügbar.', { exact: true }),
    ).toBeVisible();
    await expect(existingAccount.getByText('Lokal', { exact: true })).toBeVisible();
    await expect(page.locator('app-vinted-account-grid .account-row')).toHaveCount(2);
    await expect(page.locator('app-vinted-cloud-browser')).toHaveCount(0);
    await page.reload();
    await expect(existingAccount.getByText('Lokal', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
    await page.getByRole('textbox', { name: 'Interner Name in Flipbase' }).fill('Cloudtest');
    await chooseCloudConnection(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Aktuell ist keine weitere Cloud-Verbindung verfügbar.');
    await expect(page.locator('app-vinted-cloud-browser')).toHaveCount(0);
    expect(calls.filter((call) => call.name === 'marketplace_create_connection')).toHaveLength(0);
    // Den fertigen Dialog prüfen, nachdem seine Einblendung abgeschlossen ist.
    await dialog.evaluate(async (element) =>
      Promise.allSettled(
        element
          .getAnimations({ subtree: true })
          .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
          .map((animation) => animation.finished),
      ),
    );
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
    await evidence(page, `vinted-cloud-no-capacity-${width}`);
    await page.getByRole('radio', { name: /Lokale Erweiterung/ }).click();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(dialog.locator('app-vinted-local-setup')).toBeVisible();
  });

  test(`Lokale Einrichtung läuft vollständig im Dialog bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockMarketplace(page, false, false, false, false, undefined, undefined, true);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const accounts = await mockInstallableExtension(page);
    await page.goto('/marketplaces/vinted/setup');
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/accounts$/);
    await page
      .locator('app-vinted-first-account')
      .getByRole('link', { name: 'Konto hinzufügen', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Vinted-Konto hinzufügen', exact: true });
    await dialog.getByRole('textbox', { name: 'Interner Name in Flipbase' }).fill('Mein Shop');
    await dialog.getByRole('radio', { name: /Lokale Erweiterung/ }).click();
    await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();

    await test.step('Erweiterung installieren', async () => {
      await expect(dialog.getByRole('heading', { name: 'Erweiterung installieren' })).toBeVisible();
      await expect(dialog).toContainText('Noch keine Erweiterung erkannt.');
      await expect(
        dialog.locator('footer').getByRole('link', { name: 'Erweiterung installieren' }),
      ).toBeInViewport({ ratio: 1 });
      await expectAccessibleDialog(page);
      await evidence(page, `vinted-local-setup-extension-${width}`);
      const opened = page.waitForEvent('popup');
      await dialog.getByRole('link', { name: 'Erweiterung installieren' }).click();
      await (await opened).close();
    });

    await test.step('Nach der Rückkehr automatisch erkennen und weitermachen', async () => {
      await page.evaluate(() => sessionStorage.setItem('e2e-extension-installed', 'yes'));
      const reloaded = page.waitForEvent('load');
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      await reloaded;
      await expect(dialog.getByRole('heading', { name: 'Vinted-Konto verbinden' })).toBeVisible();
      await expect(dialog).toContainText('Erweiterung erkannt');
      expect(accounts).toHaveLength(0);
      await expectAccessibleDialog(page);
      await evidence(page, `vinted-local-setup-account-${width}`);
    });

    await test.step('Mit einem Klick verbinden und Inserate übernehmen', async () => {
      await dialog.getByRole('button', { name: 'Konto verbinden', exact: true }).click();
      await expect(dialog.getByRole('heading', { name: '@testkonto ist verbunden' })).toBeVisible();
      await expect(dialog).toContainText('11 Inserate übernommen.');
      expect(accounts).toHaveLength(1);
      await expect(page.getByText(/geschlossen oder gewechselt/)).toHaveCount(0);
      await expectAccessibleDialog(page);
      await evidence(page, `vinted-local-setup-done-${width}`);
    });
    await dialog.getByRole('button', { name: 'Fertig', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('app-vinted-account-grid')).toContainText('Mein Shop');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });
}

for (const width of [1440, 390]) {
  test(`Aktualisiert ein lokal verbundenes Konto direkt bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockMarketplace(page);
    const account = {
      workspaceId,
      connectionId: accountIds[0],
      marketplace: 'vinted',
      executionMode: 'local',
      displayName: 'Lokales Testkonto',
      externalAccountId: '100',
      status: 'connected',
      capabilities: {},
      allowedActions: [],
      lastSyncedAt: '2026-10-04T19:00:00Z',
    };
    const binding = {
      externalAccountId: '100',
      expiresAt: '2099-01-01T00:00:00Z',
      lastSeenAt: null,
      revoked: false,
    };
    await page.route('**/rpc/marketplace_list_connections', (route) =>
      route.fulfill({ json: { canManage: true, connections: [account] } }),
    );
    await page.route('**/rpc/marketplace_read_local_extension', (route) =>
      route.fulfill({ json: { binding } }),
    );
    await page.addInitScript(
      ({ account, binding }) => {
        window.addEventListener('message', (event) => {
          if (event.source !== window || event.origin !== location.origin) return;
          const request = event.data;
          if (request?.type === 'FLIPBASE_CHECK_EXTENSION') {
            window.postMessage(
              {
                type: 'FLIPBASE_EXTENSION_STATUS',
                installed: true,
                vintedLocal: true,
                localAccount: {
                  state: 'linked',
                  boundConnectionId: account.connectionId,
                  boundUsername: 'testkonto',
                  expiresAt: binding.expiresAt,
                },
              },
              location.origin,
            );
          }
          if (
            ['FLIPBASE_VINTED_LOCAL_READINESS', 'FLIPBASE_VINTED_LOCAL_RECHECK'].includes(
              request?.type,
            )
          ) {
            window.postMessage(
              {
                type: 'FLIPBASE_VINTED_LOCAL_RESULT',
                requestId: request.requestId,
                success: true,
                result: {
                  state: 'ready',
                  workspaceId: account.workspaceId,
                  connectionId: account.connectionId,
                  externalAccountId: account.externalAccountId,
                  checkedAt: account.lastSyncedAt,
                  version: '1.0.0',
                },
              },
              location.origin,
            );
          }
          if (request?.type === 'FLIPBASE_VINTED_LOCAL_SYNC') {
            window.postMessage(
              {
                type: 'FLIPBASE_VINTED_LOCAL_RESULT',
                requestId: request.requestId,
                success: true,
                result: {
                  workspaceId: account.workspaceId,
                  connectionId: account.connectionId,
                  externalAccountId: account.externalAccountId,
                  expiresAt: binding.expiresAt,
                  counts: { profile: 1, publication: 11 },
                  observedAt: account.lastSyncedAt,
                  publicationsComplete: true,
                },
              },
              location.origin,
            );
          }
        });
      },
      { account, binding },
    );
    await page.goto(`/marketplaces/vinted/local-connect/${account.connectionId}`);
    const connection = page.locator('app-vinted-local-connect');
    await expect(
      connection.getByRole('button', { name: 'Jetzt synchronisieren', exact: true }),
    ).toBeEnabled();
    await expect(connection.getByRole('heading', { name: '2. Bei Vinted anmelden' })).toHaveCount(
      0,
    );
    await expect(connection).toContainText(
      'Die Erweiterung öffnet ihren reservierten Vinted-Arbeitstab automatisch',
    );
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-local-connect') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    await evidence(page, `vinted-local-connected-${width}`);
    await openVintedSection(page, 'Übersicht', width);
    await page.getByRole('button', { name: 'Kontodaten aktualisieren', exact: true }).click();
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/overview$/);
    await expect(
      page.getByText('Profil und Inserate wurden übernommen und die lokale Verbindung bestätigt.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator('app-vinted-local-connect')).toHaveCount(0);
    await evidence(page, `vinted-local-updated-${width}`);
  });
}

for (const width of [1440, 390]) {
  test(`Gibt das lokale Postfach frei und erhält das Gespräch bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockMarketplace(page);
    const observedAt = '2026-10-04T19:30:00Z';
    const account = {
      workspaceId,
      connectionId: accountIds[0],
      marketplace: 'vinted',
      executionMode: 'local',
      displayName: 'Lokales Testkonto',
      externalAccountId: '100',
      status: 'connected',
      capabilities: {},
      allowedActions: [],
      lastSyncedAt: '2026-10-04T19:00:00Z',
    };
    const binding = {
      externalAccountId: '100',
      expiresAt: '2099-01-01T00:00:00Z',
      lastSeenAt: null,
      revoked: false,
      messagesRead: false,
    };
    let imported = false;
    const errors: string[] = [];
    const bridgeCalls: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/rpc/marketplace_list_connections', (route) =>
      route.fulfill({
        json: {
          canManage: true,
          connections: [
            {
              ...account,
              capabilities: imported ? { 'conversations.read': 'verified' } : {},
              allowedActions: imported ? ['conversations.read'] : [],
              lastSyncedAt: imported ? observedAt : account.lastSyncedAt,
            },
          ],
        },
      }),
    );
    await page.route('**/rpc/marketplace_read_local_extension', (route) =>
      route.fulfill({ json: { binding } }),
    );
    await page.route('**/rpc/marketplace_approve_local_inbox', (route) => {
      expect(route.request().postDataJSON()).toEqual({
        p_workspace_id: workspaceId,
        p_connection_id: accountIds[0],
        p_token_hash: 'a'.repeat(64),
        p_expected_external_account_id: '100',
      });
      binding.messagesRead = true;
      return route.fulfill({
        json: {
          workspaceId,
          connectionId: accountIds[0],
          externalAccountId: '100',
          expiresAt: binding.expiresAt,
          messagesRead: true,
        },
      });
    });
    await page.exposeFunction('recordLocalInboxFixture', (type: string) => {
      bridgeCalls.push(type);
      if (type === 'FLIPBASE_VINTED_LOCAL_INBOX_SYNC') imported = true;
    });
    await page.addInitScript(
      ({ account, binding, observedAt }) => {
        window.addEventListener('message', async (event) => {
          if (event.source !== window || event.origin !== location.origin) return;
          const request = event.data;
          if (request?.type === 'FLIPBASE_CHECK_EXTENSION')
            window.postMessage(
              {
                type: 'FLIPBASE_EXTENSION_STATUS',
                installed: true,
                vintedLocal: true,
                localAccount: {
                  state: 'linked',
                  boundConnectionId: account.connectionId,
                  boundUsername: 'testkonto',
                  expiresAt: binding.expiresAt,
                },
              },
              location.origin,
            );
          if (
            ['FLIPBASE_VINTED_LOCAL_READINESS', 'FLIPBASE_VINTED_LOCAL_RECHECK'].includes(
              request?.type,
            )
          ) {
            window.postMessage(
              {
                type: 'FLIPBASE_VINTED_LOCAL_RESULT',
                requestId: request.requestId,
                success: true,
                result: {
                  state: 'ready',
                  workspaceId: account.workspaceId,
                  connectionId: account.connectionId,
                  externalAccountId: account.externalAccountId,
                  checkedAt: observedAt,
                  version: '1.0.0',
                },
              },
              location.origin,
            );
          }
          if (
            !['FLIPBASE_VINTED_LOCAL_PREPARE', 'FLIPBASE_VINTED_LOCAL_INBOX_SYNC'].includes(
              request?.type,
            )
          )
            return;
          await (
            window as unknown as { recordLocalInboxFixture: (type: string) => Promise<void> }
          ).recordLocalInboxFixture(request.type);
          const result =
            request.type === 'FLIPBASE_VINTED_LOCAL_PREPARE'
              ? { tokenHash: 'a'.repeat(64), identity: { id: '100', username: 'testkonto' } }
              : {
                  workspaceId: account.workspaceId,
                  connectionId: account.connectionId,
                  externalAccountId: '100',
                  expiresAt: binding.expiresAt,
                  observedAt,
                  counts: { conversation: 1, message: 1 },
                  conversationsComplete: true,
                  nextPage: 1,
                };
          window.postMessage(
            {
              type: 'FLIPBASE_VINTED_LOCAL_RESULT',
              requestId: request.requestId,
              success: true,
              result,
            },
            location.origin,
          );
        });
      },
      { account, binding, observedAt },
    );
    await page.goto('/marketplaces/vinted/messages');
    const inbox = page.locator('app-vinted-messages');
    await expect(
      inbox.getByRole('button', { name: 'Nachrichtenzugriff erlauben', exact: true }),
    ).toBeEnabled();
    await inbox.getByRole('button', { name: 'Nachrichtenzugriff erlauben', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Automatische Abrufe öffnen keine ungelesenen Verläufe');
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    expect(binding.messagesRead).toBe(false);
    expect(bridgeCalls).toEqual([]);
    await inbox.getByRole('button', { name: 'Nachrichtenzugriff erlauben', exact: true }).click();
    await dialog.getByRole('button', { name: 'Nachrichtenzugriff erlauben', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Nachrichten aktualisieren', exact: true }),
    ).toBeEnabled();
    await inbox.locator('[data-conversation-row] button').first().click();
    await expect(inbox.getByRole('log')).toBeVisible();
    const heading = await inbox.locator('[data-conversation-heading]').textContent();
    await page.getByRole('button', { name: 'Nachrichten aktualisieren', exact: true }).click();
    await expect(
      page.locator('app-vinted-account-controls time[datetime="' + observedAt + '"]'),
    ).toBeAttached();
    await expect(
      page.locator('app-vinted-account-controls').getByText('Synchronisiert', { exact: true }),
    ).toBeVisible();
    await expect(inbox.locator('[data-conversation-heading]')).toHaveText(heading ?? '');
    await expect(
      page.getByText('1 Gespräch und 1 Nachricht übernommen.', { exact: false }),
    ).not.toBeVisible();
    expect(bridgeCalls).toEqual([
      'FLIPBASE_VINTED_LOCAL_PREPARE',
      'FLIPBASE_VINTED_LOCAL_INBOX_SYNC',
    ]);
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-messages') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    expect(await page.locator('body').evaluate((body) => body.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
    await evidence(page, `vinted-local-inbox-${width}`);
  });
}

for (const challengeStage of ['login', 'identify', 'verify'] as const) {
  test(`öffnet eine Mensch-Prüfung bei ${challengeStage} automatisch @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await mockMarketplace(page, true);
    const jpeg = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 800;
        return canvas.toDataURL('image/jpeg').split(',')[1];
      }),
      'base64',
    );
    await page.route('**/marketplace-browser/healthz', (route) =>
      route.fulfill({
        json: {
          ok: true,
          readOnly: false,
          apiVersion: 2,
          dragSupported: true,
          accountActionsEnabled: true,
        },
      }),
    );
    const calls: string[] = [];
    let dialogId: string | null = null;
    await page.route('**/marketplace-browser/sessions**', (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body['workspaceId']).toBe(workspaceId);
      expect(body['connectionId']).toBe(accountIds[0]);
      const action = path.split('/').at(-1) ?? '';
      calls.push(action);
      if (action === 'presence') {
        expect(body['dialogId']).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
        dialogId = String(body['dialogId']);
        return route.fallback();
      }
      if (action === 'sessions') {
        expect(dialogId).not.toBeNull();
        expect(body['dialogId']).toBe(dialogId);
        expect(body['requestId']).toBe(dialogId);
        return route.fallback();
      }
      if (action === 'login')
        return route.fulfill({
          json: {
            status:
              challengeStage === 'login'
                ? 'interaction_required'
                : challengeStage === 'verify'
                  ? 'verification_required'
                  : 'submitted',
          },
        });
      if (action === 'identify')
        return route.fulfill({ status: 422, json: { code: 'vinted_interaction_required' } });
      if (action === 'verify') return route.fulfill({ json: { status: 'interaction_required' } });
      if (action === 'frame') return route.fulfill({ contentType: 'image/jpeg', body: jpeg });
      if (action === 'close') return route.fulfill({ status: 204 });
      throw new Error(`Unerwarteter Browseraufruf: ${path}`);
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/marketplaces/vinted/accounts');
    await page
      .locator('app-vinted-account-grid [cdkDrag]')
      .first()
      .getByRole('button', { name: 'Cloud verbinden', exact: true })
      .click();
    await page.getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' }).fill('synthetic');
    await page.getByLabel('Vinted-Passwort').fill('synthetic');
    await page.getByRole('button', { name: 'Anmelden und Konto verbinden' }).click();
    if (challengeStage === 'verify') {
      await page.getByLabel('Vinted-Bestätigungscode').fill('123456');
      await page.getByRole('button', { name: 'Code bestätigen', exact: true }).click();
    }
    const preview = page.locator('[aria-label="Vinted-Browseransicht"]');
    await expect(preview).toBeVisible();
    await expect(preview).toBeFocused();
    await expect(
      preview.getByText('Wenn Deine Sitzung blockiert ist, beende die Anmeldung.', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(page.locator('app-vinted-cloud-browser .animate-spin')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Browserbild anklicken oder mit Maus oder Finger ziehen' }),
    ).toBeEnabled();
    await expect(
      page.getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' }),
    ).toHaveCount(0);
    const count = calls.length;
    await page.clock.install();
    await page.clock.fastForward(120_000);
    await expect.poll(() => calls.slice(count).length).toBeGreaterThan(0);
    expect(calls.slice(count).every((action) => action === 'identify')).toBe(true);
    expect(calls.filter((action) => action === 'login')).toHaveLength(1);
    expect(calls.slice(0, 2)).toEqual(['presence', 'sessions']);
    expect(calls.filter((action) => action === 'frame')).toHaveLength(1);
    expect(calls).not.toContain('input');
    expect(calls).not.toContain('close');
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-cloud-browser') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('überträgt manuelles Ziehen im Browserbild mit Maus und Touch genau einmal @marketplace-preview @core-smoke', async ({
  page,
}) => {
  await mockMarketplace(page, true);
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 800;
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }),
    'base64',
  );
  await page.route('**/marketplace-browser/healthz', (route) =>
    route.fulfill({
      json: {
        ok: true,
        readOnly: false,
        apiVersion: 2,
        dragSupported: true,
        accountActionsEnabled: true,
      },
    }),
  );
  const inputs: { kind: string; points?: { x: number; y: number; elapsedMs: number }[] }[] = [];
  let frames = 0;
  let identityChecks = 0;
  let dialogId: string | null = null;
  await page.route('**/marketplace-browser/sessions**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON() as Record<string, unknown>;
    expect(body['workspaceId']).toBe(workspaceId);
    expect(body['connectionId']).toBe(accountIds[0]);
    if (path.endsWith('/presence')) {
      expect(body['dialogId']).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
      dialogId = String(body['dialogId']);
      return route.fallback();
    }
    if (path.endsWith('/sessions')) {
      expect(dialogId).not.toBeNull();
      expect(body['dialogId']).toBe(dialogId);
      expect(body['requestId']).toBe(dialogId);
      return route.fallback();
    }
    if (path.endsWith('/frame')) {
      frames++;
      return route.fulfill({ contentType: 'image/jpeg', body: jpeg });
    }
    if (path.endsWith('/input')) {
      inputs.push(body['input'] as (typeof inputs)[number]);
      return route.fulfill({ json: { accepted: true } });
    }
    if (path.endsWith('/identify')) {
      identityChecks++;
      return route.fulfill({
        status: 422,
        json: {
          code: identityChecks === 1 ? 'vinted_login_pending' : 'vinted_verification_required',
        },
      });
    }
    if (path.endsWith('/close')) return route.fulfill({ status: 204 });
    throw new Error(`Unerwarteter Browseraufruf: ${path}`);
  });
  await page.goto('/marketplaces/vinted/accounts');
  await page
    .locator('app-vinted-account-grid [cdkDrag]')
    .first()
    .getByRole('button', { name: 'Cloud verbinden', exact: true })
    .click();
  await page.getByRole('button', { name: 'Direkt im Browser anmelden' }).click();
  await expect(page.locator('[aria-label="Vinted-Browseransicht"]')).toBeFocused();
  const preview = page.getByRole('button', {
    name: 'Browserbild anklicken oder mit Maus oder Finger ziehen',
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const touch of [false, true]) {
    await page.emulateMedia({ colorScheme: touch ? 'dark' : 'light' });
    if (touch) await page.setViewportSize({ width: 390, height: 1000 });
    await preview.scrollIntoViewIfNeeded();
    const rectangle = await preview.boundingBox();
    if (!rectangle) throw new Error('Browserbild fehlt');
    const start = {
      x: rectangle.x + rectangle.width * 0.1,
      y: rectangle.y + rectangle.height * 0.3,
    };
    const end = { x: rectangle.x + rectangle.width * 0.8, y: rectangle.y + rectangle.height * 0.3 };
    const count = inputs.length;
    const outside = { x: start.x, y: rectangle.y - 6 };
    if (touch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [outside] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(outside.x, outside.y, { steps: 4 });
      await page.mouse.up();
    }
    await expect(
      page.getByText('Bewegung abgebrochen. Ziehe bitte innerhalb des Browserbilds.'),
    ).toBeVisible();
    expect(inputs).toHaveLength(count);
    expect((await preview.boundingBox())?.y).toBe(rectangle.y);
    if (touch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
      expect(inputs).toHaveLength(count);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 8 });
      expect(inputs).toHaveLength(count);
      await page.mouse.up();
    }
    await expect.poll(() => inputs.length).toBe(count + 1);
    const input = inputs[count];
    expect(input.kind).toBe('drag');
    expect(input.points?.[0]?.x).toBeCloseTo(0.1, 2);
    expect(input.points?.at(-1)?.x).toBeCloseTo(0.8, 2);
    await expect.poll(() => frames).toBe(count + 2);
    await expect(preview).toBeEnabled();
  }
  const frameBeforeClick = await preview.locator('img').getAttribute('src');
  if (!frameBeforeClick) throw new Error('Browserbild fehlt');
  await preview.click({ position: { x: 10, y: 10 } });
  await expect.poll(() => inputs.length).toBe(3);
  expect(inputs[2].kind).toBe('click');
  await expect(preview.locator('img')).not.toHaveAttribute('src', frameBeforeClick);
  await expect(preview).toBeEnabled();
  await preview.focus();
  await expect(preview).toBeFocused();
  await preview.press('Enter');
  await expect.poll(() => inputs.length).toBe(4);
  expect(inputs[3]).toEqual({ kind: 'click', x: 0.5, y: 0.5 });
  await expect(preview).toBeEnabled();
  await page.clock.install();
  await expect(page.getByLabel('Vinted-Mitgliedsname oder E-Mail')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Anmelden und Konto verbinden' })).toHaveCount(0);
  const manualText = page.getByLabel('Text in aktives Feld senden', { exact: true });
  await expect(manualText).toHaveAttribute('type', 'password');
  await manualText.fill('synthetic');
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
  await expect(manualText).toHaveValue('');
  await expect.poll(() => inputs.length).toBe(5);
  expect(inputs[4]).toEqual({ kind: 'type', value: 'synthetic' });
  await expect(preview).toBeEnabled();
  await page.clock.fastForward(120_000);
  expect(identityChecks).toBe(0);
  const confirmAccount = page.getByRole('button', { name: 'Anmeldung prüfen & verbinden' });
  await confirmAccount.click();
  await expect(
    page.getByText('Die Anmeldung ist noch nicht abgeschlossen.', { exact: false }),
  ).toBeVisible();
  await expect(preview).toBeEnabled();
  await confirmAccount.click();
  await expect(
    page.getByText('Vinted benötigt noch Deinen Bestätigungscode.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel('Vinted-Bestätigungscode')).toHaveCount(0);
  await page.clock.fastForward(120_000);
  expect(identityChecks).toBe(2);
  await expect(preview).toBeEnabled();
  await expect(page.locator('app-vinted-cloud-browser .animate-spin')).toHaveCount(0);
  expect(await preview.evaluate((element) => getComputedStyle(element).cursor)).toBe('pointer');
  await expect(preview.locator('img')).toHaveAttribute('draggable', 'false');
  await page.addScriptTag({ content: axe.source });
  expect(
    await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('app-vinted-cloud-browser') as HTMLElement,
          )
        ).violations,
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});
test('aktiviert und pausiert automatische Vinted-Abrufe je Konto zugänglich @marketplace-preview @core-smoke', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const importedOverview = { publicationsTotal: 1 };
  const calls = await mockMarketplace(page, true, false, false, false, [], importedOverview);
  await page.clock.install();
  let delayedScheduleRead: { started: () => void; released: Promise<void> } | null = null;
  let completedScheduleReads = 0;
  let scheduledSyncAvailable = true;
  const schedules = new Map(
    accountIds.map((connectionId) => [
      connectionId,
      {
        workspaceId,
        connectionId,
        enabled: false,
        intervalMinutes: 15,
        nextDueAt: null as string | null,
        lastAttemptAt: null,
        lastSuccessAt: null as string | null,
        pausedReason: null,
        retryAfter: null,
        authorizationVersion: 0,
      },
    ]),
  );
  // Spezifische Antworten werden nach dem allgemeinen Mock registriert (Playwright LIFO).
  await page.route('**/marketplace-browser/healthz', (route) =>
    route.fulfill({
      json: {
        ok: true,
        readOnly: false,
        apiVersion: 2,
        accountActionsEnabled: true,
        ...(scheduledSyncAvailable
          ? {
              scheduledSync: {
                enabled: true,
                authorizationVersion: 2,
                allowedIntervals: [3, 5, 10, 15, 30, 60],
              },
            }
          : {}),
      },
    }),
  );
  for (const name of ['marketplace_read_sync_schedule', 'marketplace_set_sync_schedule']) {
    await page.route(`**/rest/v1/rpc/${name}`, async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      calls.push({ name, body });
      expect(body['p_workspace_id']).toBe(workspaceId);
      const schedule = schedules.get(String(body['p_connection_id']));
      expect(schedule, 'Jede Antwort und Änderung bleibt beim angefragten Konto').toBeDefined();
      if (!schedule) return route.fulfill({ status: 403 });
      if (name === 'marketplace_read_sync_schedule' && delayedScheduleRead) {
        const delayed = delayedScheduleRead;
        delayedScheduleRead = null;
        delayed.started();
        await delayed.released;
      }
      if (name === 'marketplace_set_sync_schedule') {
        expect(body).toEqual({
          p_workspace_id: workspaceId,
          p_connection_id: schedule.connectionId,
          p_enabled: expect.any(Boolean),
          p_interval_minutes: expect.any(Number),
          p_authorization_version: schedule.authorizationVersion,
        });
        schedule.enabled = body['p_enabled'] === true;
        expect([3, 5, 10, 15, 30, 60]).toContain(body['p_interval_minutes']);
        schedule.intervalMinutes = Number(body['p_interval_minutes']);
        schedule.authorizationVersion++;
        schedule.nextDueAt = schedule.enabled ? '2026-10-01T12:15:00Z' : null;
      }
      await route.fulfill({ json: schedule });
      if (name === 'marketplace_read_sync_schedule') completedScheduleReads++;
    });
  }
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const writes = () => calls.filter((call) => call.name === 'marketplace_set_sync_schedule');
  for (const width of [1440, 390]) {
    for (const schedule of schedules.values()) {
      schedule.enabled = false;
      schedule.nextDueAt = null;
      schedule.lastSuccessAt = null;
      schedule.intervalMinutes = 15;
      schedule.authorizationVersion = schedule.connectionId === accountIds[0] ? 0 : 1;
    }
    scheduledSyncAvailable = true;
    importedOverview.publicationsTotal = 1;
    const previousWrites = writes().length;
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/marketplaces/vinted/overview');
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/overview$/);
    await expect(
      page.getByRole('heading', { name: 'Profil Testkonto A', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Automatische Vinted-Aktualisierung' }),
    ).toHaveCount(0);
    const accountSelect = page.getByRole('combobox', {
      name: 'Vinted-Konto auswählen',
      exact: true,
    });
    const settings = page.getByRole('button', { name: 'Vinted-Kontoeinstellungen', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Vinted-Kontoeinstellungen', exact: true });
    const activate = dialog.getByRole('button', {
      name: 'Starten',
      exact: true,
    });
    await expect(accountSelect).toContainText('Testkonto A');
    await settings.focus();
    await settings.press('Enter');
    await expect(dialog).toBeVisible();
    const pause = dialog.getByRole('button', {
      name: 'Pausieren',
      exact: true,
    });
    await expect(pause).toBeEnabled();
    const interval = dialog.getByRole('combobox', { name: 'Abrufabstand', exact: true });
    await expect(interval).toContainText('Alle 15 Minuten');
    await expect(dialog.getByText('Abrufdetails', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('Nachrichtenversand', { exact: true })).toHaveCount(0);
    expect(writes()).toHaveLength(previousWrites + 1);
    expect(writes().at(-1)?.body).toMatchObject({ p_enabled: true, p_interval_minutes: 15 });
    await interval.press('Enter');
    await page.getByRole('option', { name: 'Alle 3 Minuten', exact: true }).click();
    await expect(interval).toContainText('Alle 3 Minuten');
    await expect(pause).toBeEnabled();
    await expect(dialog.getByText('Gespeichert:', { exact: false })).toHaveCount(0);
    expect(writes()).toHaveLength(previousWrites + 2);
    expect(writes().at(-1)?.body['p_enabled']).toBe(true);
    const favoriteSwitch = dialog.getByRole('switch', { name: 'Neue Favoriten', exact: true });
    const messageSwitch = dialog.getByRole('switch', { name: 'Neue Nachrichten', exact: true });
    await expect(favoriteSwitch).toBeEnabled();
    await expect(messageSwitch).toBeEnabled();
    await interval.focus();
    await page.evaluate(() => document.fonts.ready);
    const dialogBounds = await dialog.boundingBox();
    expect(dialogBounds).not.toBeNull();
    const stability = await dialog.evaluateHandle((element) => {
      const controls = Array.from(
        element.querySelectorAll('[role="combobox"], [role="switch"], app-button button'),
      );
      const changes: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'attributes' && controls.includes(record.target as Element))
            changes.push(record.attributeName ?? 'attribute');
          if (
            record.type === 'childList' &&
            Array.from(record.removedNodes).some((node) =>
              controls.some((control) => node === control || node.contains(control)),
            )
          )
            changes.push('control removed');
        }
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['disabled', 'aria-disabled'],
      });
      return { element, controls, changes, observer };
    });
    let signalPollStarted: () => void = () => undefined;
    let releasePoll: () => void = () => undefined;
    const pollStarted = new Promise<void>((resolve) => {
      signalPollStarted = resolve;
    });
    const pollReleased = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    delayedScheduleRead = { started: signalPollStarted, released: pollReleased };
    const readsBeforePoll = completedScheduleReads;
    await page.clock.runFor(30_000);
    await pollStarted;
    for (const phase of ['laufender Abruf', 'bestätigter Abruf']) {
      if (phase === 'bestätigter Abruf') {
        releasePoll();
        await expect.poll(() => completedScheduleReads).toBeGreaterThan(readsBeforePoll);
      }
      await expect(dialog, phase).toBeVisible();
      await expect(interval, phase).toBeEnabled();
      await expect(pause, phase).toBeEnabled();
      await expect(favoriteSwitch, phase).toBeEnabled();
      await expect(messageSwitch, phase).toBeEnabled();
      await expect(interval, phase).toBeFocused();
      await expect(
        dialog.getByText('Einstellungen werden geladen …', { exact: true }),
        phase,
      ).toHaveCount(0);
      expect(await dialog.boundingBox(), phase).toEqual(dialogBounds);
      expect(
        await stability.evaluate((state) => ({
          connected:
            state.element.isConnected &&
            state.controls.every(
              (control) => control.isConnected && state.element.contains(control),
            ),
          changes: state.changes,
        })),
        phase,
      ).toEqual({ connected: true, changes: [] });
    }
    await stability.evaluate((state) => state.observer.disconnect());
    await stability.dispose();
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-modal-shell') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await evidence(page, `vinted-schedule-settings-${width}`);
    await dialog.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(settings).toBeFocused();
    await expect(page.getByRole('button', { name: 'Pausieren', exact: true })).toHaveCount(0);
    await evidence(page, `vinted-schedule-active-${width}`);

    importedOverview.publicationsTotal = 2;
    schedules.get(accountIds[0])!.lastSuccessAt = '2026-10-01T12:15:00Z';
    await page.clock.runFor(30_000);
    const publicationsCard = page.locator('app-card').filter({
      has: page.getByRole('heading', { name: 'Inserate', exact: true }),
    });
    await expect(publicationsCard.getByText('2', { exact: true })).toBeVisible();
    await expect(accountSelect).toContainText('Testkonto A');
    expect(writes()).toHaveLength(previousWrites + 2);

    await page.reload();
    await expect(accountSelect).toContainText('Testkonto A');
    await settings.click();
    await expect(dialog).toBeVisible();
    await expect(pause).toBeEnabled();
    await expect(interval).toContainText('Alle 3 Minuten');
    expect(writes()).toHaveLength(previousWrites + 2);
    await dialog.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(settings).toBeFocused();
    await accountSelect.press('Enter');
    await page.getByRole('option', { name: /Testkonto B/ }).click();
    await expect(accountSelect).toContainText('Testkonto B');
    await settings.click();
    await expect(dialog).toBeVisible();
    await expect(activate).toBeEnabled();
    expect(schedules.get(accountIds[0])?.enabled).toBe(true);
    expect(schedules.get(accountIds[1])?.enabled).toBe(false);
    expect(writes()).toHaveLength(previousWrites + 2);
    await dialog.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(settings).toBeFocused();

    scheduledSyncAvailable = false;
    await accountSelect.press('Enter');
    await expect(page.getByRole('option', { name: /Testkonto A/ })).toBeVisible();
    await page.getByRole('option', { name: /Testkonto A/ }).click();
    await expect(accountSelect).toContainText('Testkonto A');
    await settings.click();
    await expect(dialog).toBeVisible();
    await expect(interval).toBeDisabled();
    await expect(pause).toBeEnabled();
    await pause.focus();
    await expect(pause).toBeFocused();
    await pause.press('Enter');
    await expect(activate).toBeDisabled();
    expect(schedules.get(accountIds[0])?.enabled).toBe(false);
    expect(schedules.get(accountIds[0])?.nextDueAt).toBeNull();
    expect(
      writes()
        .slice(previousWrites)
        .map((call) => call.body['p_connection_id']),
    ).toEqual([accountIds[0], accountIds[0], accountIds[0]]);
    expect(schedules.get(accountIds[1])?.authorizationVersion).toBe(1);
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-modal-shell') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `Kein horizontaler Überlauf bei ${width}px`,
    ).toBe(true);
    await evidence(page, `vinted-schedule-paused-${width}`);
  }
  expect(errors).toEqual([]);
  expect(calls.some((call) => call.name.startsWith('browser_'))).toBe(false);
});

test('zeigt unbekannte Bewertungen und gespeicherte Teilfehler zugänglich @marketplace-preview @core-smoke', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  for (const width of [1440, 390]) {
    for (const theme of ['light', 'dark'] as const) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        hasTouch: width === 390,
        storageState: { cookies: [], origins: [] },
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme });
      await mockMarketplace(page, true, false, false, false, [
        {
          id: 'feedback-unknown',
          authorName: null,
          rating: null,
          isAutomatic: null,
          text: 'Danke',
        },
      ]);
      const operationId = '25000000-0000-4000-8000-000000000041';
      let completed = false;
      let failed = false;
      await page.route('**/marketplace-browser/connections/sync/start', (route) =>
        route.fulfill({
          status: 202,
          json: { id: operationId },
        }),
      );
      await page.route('**/marketplace-browser/connections/sync/status', (route) =>
        route.fulfill({
          json: failed
            ? { id: operationId, state: 'failed', stage: 'sales', errorCode: 'sales' }
            : completed
              ? {
                  id: operationId,
                  state: 'succeeded',
                  stage: 'cleanup',
                  errorCode: null,
                  sourceResults: {
                    profile: { status: 'complete' },
                    publications: { status: 'complete' },
                    conversations: { status: 'complete' },
                    messages: { status: 'partial' },
                    sales: { status: 'partial' },
                    feedback: { status: 'failed', failure: 'network' },
                  },
                }
              : { id: operationId, state: 'running', stage: 'sales', errorCode: null },
        }),
      );
      await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
      await page.goto('/marketplaces/vinted/feedback');
      await expect(page).toHaveURL(/\/marketplaces\/vinted\/profile#reviews$/);
      await expect(page.locator('#reviews')).toBeFocused();
      const feedback = page.locator('app-vinted-feedback-list');
      await expect(feedback.getByText('Autor unbekannt', { exact: true })).toBeVisible();
      await expect(feedback.getByText('Herkunft unbekannt', { exact: true })).toBeVisible();
      await expect(feedback.getByText('Sternebewertung unbekannt', { exact: true })).toBeVisible();
      await page.addScriptTag({ content: axe.source });
      expect(
        await page.evaluate(
          async () =>
            (
              await (window as unknown as { axe: typeof axe }).axe.run(
                document.querySelector('app-vinted-profile') as HTMLElement,
              )
            ).violations,
        ),
      ).toEqual([]);
      await page.getByRole('button', { name: 'Kontodaten aktualisieren', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Kontodaten aktualisieren' });
      await expect(dialog.getByRole('img', { name: 'Läuft', exact: true })).toBeVisible();
      completed = true;
      await expect(dialog.getByText('Bewertungen', { exact: true })).toBeVisible();
      await expect(
        dialog.getByText('Die erfolgreichen Bereiche wurden gespeichert.', { exact: false }),
      ).toBeVisible();
      const rows = dialog
        .getByRole('list', { name: 'Schritte der Aktualisierung' })
        .getByRole('listitem');
      await expect(rows).toHaveCount(7);
      await expect(rows.nth(1)).toContainText('Abgeschlossen');
      await expect(rows.nth(3)).toContainText('Abgeschlossen');
      await expect(rows.nth(4)).toContainText('Nicht vollständig');
      await expect(rows.nth(5)).toContainText('Abgeschlossen');
      await expect(dialog.getByRole('img', { name: 'Läuft', exact: true })).toHaveCount(0);
      const surface = dialog.locator('[data-modal-surface]');
      const bounds = await surface.boundingBox();
      expect(bounds?.width).toBeLessThanOrEqual(448);
      expect(bounds?.height).toBeLessThan(650);
      expect(await surface.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      await evidence(page, `vinted-account-refresh-${width}-${theme}`);
      const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
      if (directory) {
        await surface.screenshot({
          path: join(directory, `vinted-account-refresh-modal-${width}-${theme}.png`),
        });
      }
      // Die bisherige Schließfrist ist verstrichen: Teilfehler müssen weiterhin sichtbar sein.
      await page.waitForTimeout(1_600);
      await expect(dialog).toBeVisible();
      expect(
        await page.evaluate(
          async () =>
            (
              await (window as unknown as { axe: typeof axe }).axe.run(
                document.querySelector('app-marketplace-sync-progress') as HTMLElement,
              )
            ).violations,
        ),
      ).toEqual([]);
      await dialog.getByRole('button', { name: 'Dialog schließen', exact: true }).focus();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Kontodaten aktualisieren', exact: true }),
      ).toBeFocused();
      failed = true;
      await page.getByRole('button', { name: 'Kontodaten aktualisieren', exact: true }).click();
      await expect(rows.nth(4)).toContainText('Fehlgeschlagen');
      await expect(rows.nth(5)).toContainText('Nicht ausgeführt');
      await dialog.getByRole('button', { name: 'Diagnose-Details anzeigen', exact: true }).click();
      await expect(dialog.getByRole('region', { name: 'Diagnose-Details' })).toContainText(
        operationId,
      );
      expect(await surface.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      expect(
        await dialog.evaluate(
          async (element) =>
            (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
        ),
      ).toEqual([]);
      await evidence(page, `vinted-account-refresh-error-${width}-${theme}`);
      await dialog.getByRole('button', { name: 'Dialog schließen', exact: true }).click();
      expect(errors).toEqual([]);
      await context.close();
    }
  }
});

test('erklärt eine fehlende Cloud-Verbindung ohne Vinted-Anmeldeversuch @marketplace-preview', async ({
  page,
}) => {
  const calls = await mockMarketplace(page, true, false, false, true);
  await page.goto('/marketplaces/vinted/accounts');
  await page
    .locator('app-vinted-account-grid [cdkDrag]')
    .first()
    .getByRole('button', { name: 'Cloud verbinden', exact: true })
    .click();
  await page.getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' }).fill('synthetic');
  await page.getByLabel('Vinted-Passwort').fill('synthetic');
  const opening = page.waitForRequest(
    (request) => new URL(request.url()).pathname === '/marketplace-browser/sessions',
  );
  await page.getByRole('button', { name: 'Anmelden und Konto verbinden' }).click();
  const body = (await opening).postDataJSON() as Record<string, unknown>;
  await expect(page.getByText(/Cloud-Verbindung dieses Kontos ist nicht verfügbar/)).toBeVisible();
  expect(body['dialogId']).toEqual(expect.any(String));
  expect(body['requestId']).toBe(body['dialogId']);
  expect(calls.filter((call) => call.name === 'browser_session_presence')).toHaveLength(1);
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_begin')).toHaveLength(0);
  expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(0);
});

test('sperrt die Anmeldung bei einem veralteten Browserdienst @marketplace-preview', async ({
  page,
}) => {
  await mockMarketplace(page, true);
  await page.route('**/marketplace-browser/healthz', (route) =>
    route.fulfill({ json: { ok: true, readOnly: false } }),
  );
  await page.goto('/marketplaces/vinted/accounts');
  await page
    .locator('app-vinted-account-grid [cdkDrag]')
    .first()
    .getByRole('button', { name: 'Cloud verbinden', exact: true })
    .click();
  await expect(page.getByText(/Browserdienst.*aktualisiert/)).toBeVisible();
  await expect(page.getByLabel('Vinted-Passwort')).toHaveCount(0);
});

test('zeigt unbestätigte Konten getrennt von verbundenen Konten @marketplace-preview', async ({
  page,
}) => {
  await mockMarketplace(page);
  await page.goto('/marketplaces/vinted/accounts');
  await expect(
    page.locator('app-vinted-account-grid').getByText('Anmeldung ausstehend', { exact: true }),
  ).toHaveCount(2);
  await expect(page.locator('app-data-table').getByText('Testkonto A')).toHaveCount(0);
  await expect(page.getByText('Testkonto A')).toBeVisible();
});

async function evidence(page: Page, name: string) {
  const directory = process.env['MARKETPLACE_SCREENSHOT_DIR'];
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
}
for (const width of [1440, 390]) {
  test(`Vinted-Konten wechseln, anlegen, umbenennen und pausieren bei ${width}px @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const calls = await mockMarketplace(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/marketplaces/vinted/overview');
    await expect(
      page.getByRole('heading', { name: 'Profil Testkonto A', exact: true }),
    ).toBeVisible();
    await expect(page.locator('app-sidebar a[href="/dashboard"]')).toHaveAttribute(
      'aria-label',
      'Zurück zu Flipbase',
    );
    const select = page.getByRole('combobox', { name: 'Vinted-Konto auswählen', exact: true });
    await expect(select).toContainText('Testkonto A');
    await select.focus();
    await select.press('Enter');
    await page.getByRole('option', { name: /Testkonto B/ }).click();
    await page
      .getByRole('navigation', { name: 'Kontobereiche' })
      .getByRole('link', { name: /Bewertungen/ })
      .click();
    await expect(page.locator('app-vinted-account-header')).toContainText('Profil Testkonto B');
    await expect(page.locator('app-vinted-profile')).toBeVisible();
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-profile') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    await evidence(page, `vinted-profile-${width}`);
    await openVintedSection(page, 'Verkäufe', width);
    await expect(page.locator('app-vinted-account-content')).toContainText('Verkauftes Hemd');
    await expect(page.locator('app-vinted-account-content')).not.toContainText(
      'Hier erscheinen Bestellungen',
    );
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-account-content') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    await evidence(page, `vinted-sales-${width}`);
    await openVintedSection(page, 'Kleiderschrank', width);
    await expect(page.locator('[data-views]')).toHaveText('0');
    await expect(page.locator('[data-favorites]')).toHaveText('—');
    await evidence(page, `vinted-listings-${width}`);
    await openVintedSection(page, 'Postfach', width);
    await page.getByRole('button', { name: /Frage zum Schal/ }).click();
    await expect(page.getByRole('log')).toContainText('Welche Maße hat der Schal?');
    await evidence(page, `vinted-messages-${width}`);
    await page.getByRole('button', { name: 'Vinted-Kontoeinstellungen', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Vinted-Kontoeinstellungen', exact: true })
      .getByRole('link', { name: 'Kontenübersicht', exact: true })
      .click();
    const accountsHeading = page.getByRole('heading', { name: 'Vinted-Konten', exact: true });
    await expect(accountsHeading).toBeVisible();
    expect(
      await accountsHeading.evaluate((element) => element.scrollWidth <= element.clientWidth),
      'Die Kontenüberschrift darf auf kleinen Bildschirmen nicht von den Aktionen verdrängt werden.',
    ).toBe(true);
    await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Interner Name in Flipbase', exact: true })
      .fill('Neues Testkonto');
    await chooseCloudConnection(page);
    const accounts = page.locator('app-vinted-account-grid');
    await expect(page.getByRole('textbox', { name: 'Interner Name in Flipbase' })).toHaveValue(
      'Neues Testkonto',
    );
    await expect(page.getByRole('dialog')).toContainText(
      'Aktuell ist keine weitere Cloud-Verbindung verfügbar.',
    );
    await page.getByRole('button', { name: 'Dialog schließen' }).click();
    await expect(accounts.getByText('Neues Testkonto')).toHaveCount(0);
    expect(calls.filter((call) => call.name === 'marketplace_create_connection')).toHaveLength(0);
    await page.getByRole('button', { name: 'Testkonto A einstellen', exact: true }).click();
    await page.getByRole('button', { name: 'Umbenennen', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Interner Name in Flipbase', exact: true })
      .fill('Umbenanntes Testkonto');
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(accounts.getByText('Umbenanntes Testkonto')).toBeVisible();
    await page
      .getByRole('button', { name: 'Umbenanntes Testkonto einstellen', exact: true })
      .click();
    await page.getByRole('button', { name: 'Pausieren', exact: true }).click();
    await expect(
      accounts.locator('[cdkDrag]').getByText('Pausiert', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Fortsetzen', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pausieren', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Konto entfernen', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Flipbase');
    await page.getByRole('button', { name: 'Verknüpfung entfernen', exact: true }).click();
    await expect(accounts.getByText('Umbenanntes Testkonto')).toHaveCount(0);
    await evidence(page, `vinted-accounts-${width}`);
    expect(
      calls
        .filter((call) =>
          [
            'marketplace_create_connection',
            'marketplace_set_paused',
            'marketplace_rename_connection',
          ].includes(call.name),
        )
        .every((call) => call.body['p_workspace_id'] === workspaceId),
    ).toBe(true);
    await waitForThemeTransition(page);
    const violations = await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('app-vinted-account-grid') as HTMLElement,
          )
        ).violations,
    );
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

test('Konto hinzufügen erklärt abgelehnte Anmeldedaten im Cloud-Dialog @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockMarketplace(page, true, true);
  await page.goto('/marketplaces/vinted/accounts');
  await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
  await page.getByLabel('Interner Name in Flipbase').fill('Testkonto');
  await chooseCloudConnection(page);
  const dialog = page.getByRole('dialog');
  const password = dialog.getByLabel('Vinted-Passwort');
  const submit = dialog.getByRole('button', { name: 'Anmelden und Konto verbinden' });
  const username = dialog.getByLabel('Vinted-Mitgliedsname oder E-Mail');
  await username.fill('synthetic-user');
  await password.fill('synthetic-invalid');
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Das Passwort passt nicht zum Mitgliedsnamen oder zur E-Mail-Adresse.',
  );
  await expect(password).toHaveValue('');
  await expect(submit).toBeDisabled();
  expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(1);
  await username.fill('synthetic-user');
  await password.fill('synthetic-corrected');
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
  expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(2);
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_complete')).toHaveLength(1);
});

for (const width of [1440, 390]) {
  test(`Konto hinzufügen reserviert eine IP und aktiviert Cloud automatisch bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const calls = await mockMarketplace(page, true);
    const preparations: unknown[] = [];
    await page.route('**/marketplace-browser/cloud-setups/begin', async (route) => {
      preparations.push(route.request().postDataJSON());
      if (preparations.length === 1) return route.fulfill({ json: { status: 'purchase_pending' } });
      return route.fallback();
    });
    await page.goto('/marketplaces/vinted/accounts');
    await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Interner Name in Flipbase', exact: true })
      .fill('Mein Testkonto');
    await chooseCloudConnection(page);
    await expect(page.getByRole('dialog')).toContainText('Cloud-Anmeldung wird vorbereitet');
    await expect(page.locator('app-vinted-cloud-browser')).toBeVisible();
    expect(preparations).toHaveLength(2);
    expect(preparations[1]).toEqual(preparations[0]);
    await expect(page).toHaveURL(/\/marketplaces\/vinted\/accounts$/);
    await expect(page.getByRole('dialog')).toContainText('Anmeldung');
    expect(calls.filter((call) => call.name === 'marketplace_create_connection')).toHaveLength(0);
    await expect(page.locator('app-data-table').getByText('Mein Testkonto')).toHaveCount(0);
    const loginForm = page.locator('app-vinted-cloud-browser form').first();
    const passwordInput = page.getByLabel('Vinted-Passwort');
    await expect(loginForm).toHaveAttribute('autocomplete', 'off');
    await expect(passwordInput).toHaveAttribute('autocomplete', 'new-password');
    await expect(passwordInput).toHaveValue('');
    await page
      .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail', exact: true })
      .fill('synthetic-user');
    await passwordInput.fill('synthetic-password');
    await page.getByRole('button', { name: 'Passwort anzeigen' }).click();
    await expect(passwordInput).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Passwort verbergen' }).click();
    await expect(passwordInput).toHaveAttribute('type', 'password');
    await evidence(page, `vinted-login-form-${width}`);
    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('[role="dialog"]') as HTMLElement,
          )
        ).violations,
    );
    expect(violations).toEqual([]);
    await page.getByRole('button', { name: 'Anmelden und Konto verbinden', exact: true }).click();
    await expect(page.getByText(/Anmeldung wird geprüft/)).toBeVisible();
    await expect(
      page.locator('app-vinted-cloud-browser img:not([aria-hidden="true"])'),
    ).toHaveCount(0);
    await expect(page.getByText('Andere Anmeldemöglichkeit')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Bild aktualisieren' })).toHaveCount(0);
    await evidence(page, `vinted-background-login-${width}`);
    // Die Anmeldung prüft die Bestätigung alle drei Sekunden; die Fixture wartet einmal bewusst.
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Cloud aktivieren', exact: true })).toHaveCount(
      0,
    );
    expect(calls.filter((call) => call.name === 'browser_cloud_setup_complete')).toHaveLength(1);
    await expect(dialog).toContainText('Die Kontodaten wurden aktualisiert.');
    expect(calls.filter((call) => call.name === 'browser_sync_start')).toEqual([
      {
        name: 'browser_sync_start',
        body: { workspaceId, connectionId: '25000000-0000-4000-8000-000000000024' },
      },
    ]);
    await dialog.getByRole('button', { name: 'Jetzt loslegen', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Konto hinzufügen', exact: true })).toBeVisible();
    expect(calls.filter((call) => call.name === 'unexpected_frame')).toHaveLength(0);
    const logins = calls.filter((call) => call.name === 'browser_login');
    expect(logins).toHaveLength(1);
    expect(logins[0].body).toEqual({
      workspaceId,
      connectionId: '25000000-0000-4000-8000-000000000024',
      credentials: { username: 'synthetic-user', password: 'synthetic-password' },
    });
    await expect(page.getByLabel('Vinted-Passwort')).toHaveCount(0);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
      'synthetic-password',
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await evidence(page, `vinted-connected-${width}`);
  });
}

for (const width of [1440, 390]) {
  test(`Neues Konto registrieren reserviert eine Cloud-IP und verbindet nach Vinteds Bestätigung bei ${width}px @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const calls = await mockMarketplace(page, true);
    const jpeg = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 800;
        return canvas.toDataURL('image/jpeg').split(',')[1];
      }),
      'base64',
    );
    await page.route('**/marketplace-browser/cloud-setups/*/frame', (route) =>
      route.fulfill({ contentType: 'image/jpeg', body: jpeg }),
    );
    await page.goto('/marketplaces/vinted/accounts');
    await page.getByRole('button', { name: 'Neues Konto registrieren', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Neues Vinted-Konto registrieren' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radiogroup', { name: 'Verbindung' })).toHaveCount(0);
    await dialog
      .getByRole('textbox', { name: 'Interner Name in Flipbase', exact: true })
      .fill('Konto Mama');
    await dialog.getByRole('button', { name: 'Weiter zur Registrierung', exact: true }).click();
    const form = page.getByRole('form', { name: 'Neues Vinted-Konto' });
    await expect(form).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel('Vinted-Passwort')).toHaveCount(0);
    await form.getByRole('textbox', { name: 'Mitgliedsname', exact: true }).fill('kontomama1');
    await form
      .getByRole('textbox', { name: 'E-Mail-Adresse', exact: true })
      .fill('mama@example.com');
    await form.locator('input[type="password"]').fill('geheim12');
    await form.getByRole('button', { name: 'Registrieren und Konto verbinden' }).click();
    await expect(form).toContainText('Bestätige die Vinted-AGB, um Dich zu registrieren.');
    expect(calls.filter((call) => call.name === 'browser_register')).toHaveLength(0);
    await form.getByRole('checkbox', { name: 'Vinted-AGB akzeptieren' }).click();
    await evidence(page, `vinted-registration-form-${width}`);
    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('[role="dialog"]') as HTMLElement,
          )
        ).violations,
    );
    expect(violations).toEqual([]);
    await form.getByRole('button', { name: 'Registrieren und Konto verbinden' }).click();
    await expect(page.locator('app-vinted-cloud-browser img')).toHaveCount(1, {
      timeout: 15_000,
    });
    await expect(page.getByText('Schließe die Registrierung hier im Browser ab.')).toBeVisible();
    await evidence(page, `vinted-registration-browser-${width}`);
    await expect(dialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
    await expect(dialog).toContainText('Die Kontodaten wurden aktualisiert.');
    const registrations = calls.filter((call) => call.name === 'browser_register');
    expect(registrations).toHaveLength(1);
    expect(registrations[0].body).toEqual({
      workspaceId,
      connectionId: '25000000-0000-4000-8000-000000000024',
      registration: {
        username: 'kontomama1',
        email: 'mama@example.com',
        password: 'geheim12',
        termsAccepted: true,
      },
    });
    expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(0);
    expect(calls.filter((call) => call.name === 'browser_cloud_setup_complete')).toHaveLength(1);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('geheim12');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

test('schließt nach manueller Cloud-Anmeldung mit erfolgreichem Abruf beide Dialoge @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const calls = await mockMarketplace(page, true);
  const cancelled: string[] = [];
  await page.route('**/marketplace-browser/cloud-setups/*/cancel', (route) => {
    cancelled.push('cancel');
    return route.fallback();
  });
  const jpeg = Buffer.from(
    await page.evaluate(
      () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1],
    ),
    'base64',
  );
  await page.route('**/marketplace-browser/cloud-setups/*/frame', (route) =>
    route.fulfill({ contentType: 'image/jpeg', body: jpeg }),
  );
  await page.route('**/marketplace-browser/cloud-setups/*/identify', (route) =>
    route.fulfill({
      json: {
        workspaceId,
        connectionId: '25000000-0000-4000-8000-000000000024',
        externalAccountId: '12345',
        username: 'synthetic-user',
      },
    }),
  );
  await page.goto('/marketplaces/vinted/accounts');
  await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Interner Name in Flipbase' })
    .fill('Manuelles Testkonto');
  await chooseCloudConnection(page);
  await page.getByRole('button', { name: 'Direkt im Browser', exact: true }).click();
  await page.getByRole('button', { name: 'Browser-Sitzung starten', exact: true }).click();
  await page.getByRole('button', { name: 'Anmeldung prüfen & verbinden' }).click();
  const doneDialog = page.getByRole('dialog');
  await expect(doneDialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
  await expect(doneDialog).toContainText('Die Kontodaten wurden aktualisiert.');
  await doneDialog.getByRole('button', { name: 'Jetzt loslegen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Konto hinzufügen', exact: true })).toBeVisible();
  expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(0);
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_complete')).toHaveLength(1);
  expect(cancelled).toHaveLength(0);
});

test('new Cloud account returns from a human check to SMS and completes automatically @marketplace-preview @core-smoke', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  const calls = await mockMarketplace(page, true, false, true);
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 800;
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }),
    'base64',
  );
  let checks = 0;
  await page.route('**/marketplace-browser/cloud-setups/*/identify', async (route) => {
    if (++checks === 1)
      return route.fulfill({ status: 422, json: { code: 'vinted_interaction_required' } });
    return route.fallback();
  });
  await page.route('**/marketplace-browser/cloud-setups/*/frame', (route) =>
    route.fulfill({ contentType: 'image/jpeg', body: jpeg }),
  );
  await page.goto('/marketplaces/vinted/accounts');
  await page.getByRole('button', { name: 'Konto hinzufügen', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Interner Name in Flipbase', exact: true })
    .fill('Neues Cloudkonto');
  await chooseCloudConnection(page);
  await page
    .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' })
    .fill('synthetic-user');
  await page.getByLabel('Vinted-Passwort').fill('synthetic-password');
  await page.getByRole('button', { name: 'Anmelden und Konto verbinden', exact: true }).click();
  await expect(page.locator('app-vinted-cloud-browser img')).toHaveCount(1, {
    timeout: 15_000,
  });
  await expect(page.getByLabel('Vinted-Bestätigungscode')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('app-vinted-cloud-browser img')).toHaveCount(0);
  await page.getByLabel('Vinted-Bestätigungscode').fill('123456');
  await page.getByRole('button', { name: 'Code bestätigen', exact: true }).click();
  const doneDialog = page.getByRole('dialog');
  await expect(doneDialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
  await expect(doneDialog).toContainText('Die Kontodaten wurden aktualisiert.');
  expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(1);
  expect(calls.filter((call) => call.name === 'browser_verify')).toHaveLength(1);
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_complete')).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Cloud aktivieren', exact: true })).toHaveCount(0);
});

test('nimmt eine abgebrochene Cloud-Einrichtung nach SMS-Appwechsel bei 390px ohne neue Verbindung wieder auf @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  const calls = await mockMarketplace(
    page,
    true,
    false,
    true,
    false,
    undefined,
    undefined,
    false,
    2,
    {
      origin: process.env['PWA_TEST_BACKEND_ORIGIN'] ?? 'http://127.0.0.1:54351',
      userId: '25000000-0000-4000-8000-000000000001',
      cancelledCloudSetupConnectionId: accountIds[0],
    },
  );
  await page.goto('/marketplaces/vinted/accounts');
  await page
    .locator('app-vinted-account-grid [cdkDrag]')
    .first()
    .getByRole('button', { name: 'Cloud verbinden', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Vinted-Anmeldung – Testkonto A', exact: true });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' })
    .fill('synthetic-user');
  await dialog.getByLabel('Vinted-Passwort').fill('synthetic-password');
  await dialog.getByRole('button', { name: 'Anmelden und Konto verbinden', exact: true }).click();
  const code = dialog.getByLabel('Vinted-Bestätigungscode');
  await expect(code).toBeVisible({ timeout: 15_000 });
  await code.fill('123456');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    window.dispatchEvent(new Event('marketplace-fixture-presence-disconnect'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const submit = dialog.getByRole('button', { name: 'Code bestätigen', exact: true });
  await expect(submit).toBeDisabled();
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_presence')).toHaveLength(1);
  expect(calls.filter((call) => call.name === 'browser_verify')).toHaveLength(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(submit).toBeEnabled();
  await expect(code).toHaveValue('123456');
  const presences = calls.filter((call) => call.name === 'browser_cloud_setup_presence');
  expect(presences).toHaveLength(2);
  expect(presences[1].body).toEqual(presences[0].body);
  await submit.click();
  await expect(dialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
  await expect(dialog).toContainText('Die Kontodaten wurden aktualisiert.');
  await dialog.getByRole('button', { name: 'Jetzt loslegen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('app-vinted-account-grid .account-row')).toHaveCount(2);
  for (const name of [
    'browser_cloud_setup_resume',
    'browser_cloud_setup_open',
    'browser_login',
    'browser_verify',
    'browser_cloud_setup_complete',
    'browser_sync_start',
  ])
    expect(
      calls.filter((call) => call.name === name),
      name,
    ).toHaveLength(1);
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_begin')).toHaveLength(0);
  expect(calls.filter((call) => call.name === 'marketplace_create_connection')).toHaveLength(0);
  expect(calls.filter((call) => call.name === 'browser_cloud_setup_cancel')).toHaveLength(0);
  expect(calls.find((call) => call.name === 'browser_verify')?.body).toEqual({
    workspaceId,
    connectionId: accountIds[0],
    code: '123456',
  });
  const persisted = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(persisted).not.toContain('synthetic-password');
  expect(persisted).not.toContain('123456');
});

for (const width of [1440, 390]) {
  test(`Anmeldebuttons zeigen Text und Icon in einer Zeile bei ${width}px @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockMarketplace(page, true);
    await page.goto(`/marketplaces/vinted/connect/${accountIds[0]}`);
    await expect(page.locator('app-vinted-account-grid .account-row')).toHaveCount(2);
    await expect(page.locator('app-vinted-account-grid')).toContainText('Testkonto A');
    await expect(page.locator('app-vinted-account-grid')).toContainText('Testkonto B');
    expect(
      await page
        .locator('app-vinted-account-grid')
        .evaluate((element) => element.closest('[role="dialog"]')),
    ).toBeNull();

    for (const buttonName of ['Anmelden und Konto verbinden', 'Browser-Sitzung starten']) {
      if (buttonName === 'Browser-Sitzung starten')
        await page.getByRole('button', { name: 'Direkt im Browser', exact: true }).click();
      const button = page.getByRole('button', { name: buttonName, exact: true });
      await expect(button).toBeVisible();
      const centerDifference = await button.evaluate((element) => {
        const label = element.querySelector(':scope > span')?.getBoundingClientRect();
        const icon = element.querySelector('svg')?.getBoundingClientRect();
        if (!label || !icon) throw new Error('Button label or icon is missing');
        return Math.abs(label.y + label.height / 2 - (icon.y + icon.height / 2));
      });
      expect(centerDifference).toBeLessThanOrEqual(2);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test(`Abgelehnte Zugangsdaten direkt korrigieren bei ${width}px @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const calls = await mockMarketplace(page, true, true);
    await page.goto(`/marketplaces/vinted/connect/${accountIds[0]}`);
    await expect(
      page.getByRole('button', { name: 'Browser für manuelle Anmeldung öffnen', exact: true }),
    ).not.toBeVisible();
    await page
      .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail', exact: true })
      .fill('synthetic-user');
    await page.getByLabel('Vinted-Passwort').fill('synthetic-invalid');
    await page.getByRole('button', { name: 'Anmelden und Konto verbinden', exact: true }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Vinted hat die Zugangsdaten abgelehnt' }),
    ).toContainText('Das Passwort passt nicht zum Mitgliedsnamen oder zur E-Mail-Adresse.');
    await expect(page.getByText(/Anmeldung wird geprüft/)).toHaveCount(0);
    await expect(page.getByLabel('Vinted-Passwort')).toHaveValue('');
    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(
      async () =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector('app-marketplace-connect') as HTMLElement,
          )
        ).violations,
    );
    expect(violations).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await evidence(page, `vinted-login-rejected-${width}`);
    await page
      .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail', exact: true })
      .fill('synthetic-user');
    await page.getByLabel('Vinted-Passwort').fill('synthetic-corrected');
    await page.getByRole('button', { name: 'Anmelden und Konto verbinden', exact: true }).click();
    const loginDialog = page.getByRole('dialog');
    await expect(loginDialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
    await expect(loginDialog).toContainText('Die Kontodaten wurden aktualisiert.');
    expect(calls.filter((call) => call.name === 'browser_sync_start')).toEqual([
      { name: 'browser_sync_start', body: { workspaceId, connectionId: accountIds[0] } },
    ]);
    await loginDialog.getByRole('button', { name: 'Jetzt loslegen', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('app-vinted-account-grid .account-row')).toHaveCount(2);
    expect(calls.filter((call) => call.name === 'browser_login')).toHaveLength(2);
  });
}

test('zeigt den SMS-Code im Kontodialog und bindet ihn an das gewählte Konto @marketplace-preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1000 });
  const calls = await mockMarketplace(page, true, false, true);
  await page.goto('/marketplaces/vinted/accounts');
  await page
    .locator('app-vinted-account-grid [cdkDrag]')
    .first()
    .getByRole('button', { name: 'Cloud verbinden', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Testkonto A');
  await dialog
    .getByRole('textbox', { name: 'Vinted-Mitgliedsname oder E-Mail' })
    .fill('synthetic-user');
  await dialog.getByLabel('Vinted-Passwort').fill('synthetic-password');
  await dialog.getByRole('button', { name: 'Anmelden und Konto verbinden' }).click();
  await expect(dialog.getByRole('heading', { name: 'Bestätigungscode eingeben' })).toBeVisible();
  await expect(dialog.getByLabel('Vinted-Bestätigungscode')).toBeVisible();
  await evidence(page, 'vinted-code-390');
  await dialog.getByLabel('Vinted-Bestätigungscode').fill('123456');
  await dialog.getByRole('button', { name: 'Code bestätigen' }).click();
  await expect(dialog).toContainText('Konto erfolgreich verbunden!', { timeout: 15_000 });
  await expect(dialog).toContainText('Die Kontodaten wurden aktualisiert.');
  expect(calls.filter((call) => call.name === 'browser_sync_start')).toHaveLength(1);
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(
    async () =>
      (
        await (window as unknown as { axe: typeof axe }).axe.run(
          document.querySelector('[role="dialog"]') as HTMLElement,
        )
      ).violations,
  );
  expect(violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Jetzt loslegen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls.filter((call) => call.name === 'browser_verify')).toEqual([
    {
      name: 'browser_verify',
      body: { workspaceId, connectionId: accountIds[0], code: '123456' },
    },
  ]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('123456');
});

test('speichert Favoriten- und Nachrichtenmeldungen ohne zusätzlichen Versandblock in den Kontoeinstellungen @marketplace-preview', async ({
  page,
}) => {
  await mockMarketplace(page, false, false, false, false, []);
  const permissionCalls: string[] = [];
  for (const name of [
    'marketplace_read_message_permission',
    'marketplace_approve_cloud_messages',
    'marketplace_revoke_cloud_messages',
  ]) {
    await page.route(`**/rest/v1/rpc/${name}`, (route) => {
      permissionCalls.push(name);
      return route.fulfill({
        json: { executionMode: 'cloud', allowed: false, authorizationVersion: 0 },
      });
    });
  }
  const favorites = { workspaceId, connectionId: accountIds[0], enabled: true, version: 3 };
  const messages = {
    workspaceId,
    connectionId: accountIds[0],
    enabled: false,
    version: 5,
    categories: {
      messages: false,
      offers: true,
      orders: true,
      shipping: true,
      ready_for_pickup: true,
      delivered: true,
      order_completed: true,
      payments: true,
      feedback: true,
      other: true,
    },
  };
  const writes: { name: string; body: Record<string, unknown> }[] = [];
  for (const [kind, settings] of [
    ['favorite', favorites],
    ['message', messages],
  ] as const) {
    await page.route(`**/rest/v1/rpc/marketplace_read_${kind}_notification_settings`, (route) =>
      route.fulfill({ json: settings }),
    );
    const name =
      kind === 'message'
        ? 'marketplace_set_notification_category_settings'
        : 'marketplace_set_favorite_notification_settings';
    await page.route(`**/rest/v1/rpc/${name}`, (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body).toEqual({
        p_workspace_id: workspaceId,
        p_connection_id: accountIds[0],
        p_enabled: expect.any(Boolean),
        p_expected_version: settings.version,
        ...(kind === 'message' ? { p_category: 'messages' } : {}),
      });
      writes.push({ name, body });
      settings.enabled = body['p_enabled'] === true;
      if (kind === 'message') messages.categories.messages = messages.enabled;
      settings.version++;
      return route.fulfill({ json: settings });
    });
  }
  await page.goto('/marketplaces/vinted/overview');
  await expect(
    page.getByRole('button', { name: 'Cloud-Versandfreigabe widerrufen', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Vinted-Kontoeinstellungen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Vinted-Kontoeinstellungen', exact: true });
  const favoriteSwitch = dialog.getByRole('switch', { name: 'Neue Favoriten', exact: true });
  const messageSwitch = dialog.getByRole('switch', { name: 'Neue Nachrichten', exact: true });
  await expect(favoriteSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(messageSwitch).toHaveAttribute('aria-checked', 'false');
  const paymentSwitch = dialog.getByRole('switch', {
    name: 'Zahlungen und Rückerstattungen',
    exact: true,
  });
  await expect(paymentSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByText('Nachrichtenversand', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText('Abrufdetails', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText('Gespeichert:', { exact: false })).toHaveCount(0);
  expect(permissionCalls).toEqual([]);
  expect(writes).toEqual([]);
  await favoriteSwitch.click();
  await expect(favoriteSwitch).toBeEnabled();
  await messageSwitch.click();
  await expect(messageSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(messageSwitch).toBeEnabled();
  await expect(paymentSwitch).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => writes.length).toBe(2);
  expect(writes).toEqual([
    {
      name: 'marketplace_set_favorite_notification_settings',
      body: {
        p_workspace_id: workspaceId,
        p_connection_id: accountIds[0],
        p_enabled: false,
        p_expected_version: 3,
      },
    },
    {
      name: 'marketplace_set_notification_category_settings',
      body: {
        p_workspace_id: workspaceId,
        p_connection_id: accountIds[0],
        p_enabled: true,
        p_expected_version: 5,
        p_category: 'messages',
      },
    },
  ]);
  await dialog.press('Escape');
  await page.getByRole('button', { name: 'Vinted-Kontoeinstellungen', exact: true }).click();
  await expect(favoriteSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(messageSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(paymentSwitch).toHaveAttribute('aria-checked', 'true');
  expect(permissionCalls).toEqual([]);
  await page.addScriptTag({ content: axe.source });
  expect(
    await dialog.evaluate(
      async (element) =>
        (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
    ),
  ).toEqual([]);
});
