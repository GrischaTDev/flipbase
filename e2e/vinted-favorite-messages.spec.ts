import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { mockMarketplace, accountIds, workspaceId } from './support/marketplace-account-fixture';
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

test('Kleiderschrank zeigt den Artikelrabatt mit Preisvorschau nur bei aktiven Favoritennachrichten @marketplace-preview @core-smoke', async ({
  page,
}) => {
  const itemId = '91842';
  let releaseSettings!: () => void;
  const settingsReady = new Promise<void>((resolve) => (releaseSettings = resolve));
  let enabled = true;
  let discountPercent: number | null = null;
  await mockMarketplace(page, true, false, false, false, [], {
    publicationsTotal: 1,
    publicationExternalId: itemId,
  });
  const publications = accountIds.map((connectionId, index) => ({
    workspaceId,
    connectionId,
    id: 'publication-' + index,
    externalId: index === 1 ? itemId : '91841',
    title: index === 1 ? 'Vintage-Schal · Testartikel' : 'Vintage-Mütze · Testartikel',
    publicationState: 'active',
    price: 29.9,
    currency: 'EUR',
  }));
  await page.route('**/rest/v1/rpc/marketplace_read_vinted_list', (route) => {
    const body = route.request().postDataJSON();
    if (body.p_kind !== 'publication') return route.fallback();
    const items = publications.filter(
      (entry) => !body.p_connection_id || entry.connectionId === body.p_connection_id,
    );
    return route.fulfill({
      json: { items, total: items.length, nextCursor: null, filterCounts: {} },
    });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_vinted_automation', async (route) => {
    await settingsReady;
    expect(route.request().postDataJSON()).toEqual({
      p_workspace_id: workspaceId,
      p_automation: 'favorite_messages',
      p_include_history: false,
    });
    return route.fulfill({
      json: {
        workspaceId,
        enabled,
        active: false,
        legacy: false,
        legacyEnabledConnectionIds: [],
        config: null,
        version: 1,
        lastCheckedAt: null,
        events: [],
      },
    });
  });
  await page.route('**/rest/v1/rpc/marketplace_read_listing_favorite_discount', (route) => {
    const body = route.request().postDataJSON();
    return route.fulfill({
      json: {
        enabled,
        defaultOffer: { type: 'percentage', value: 10 },
        discountPercent: body.p_item_id === itemId ? discountPercent : null,
      },
    });
  });
  await page.route('**/rest/v1/rpc/marketplace_save_listing_favorite_discount', (route) => {
    const body = route.request().postDataJSON();
    expect(body.p_item_id).toBe(itemId);
    expect(body.p_connection_id).toBe(accountIds[1]);
    discountPercent = body.p_discount_percent ?? null;
    return route.fulfill({ status: 204 });
  });

  await page.goto('/marketplaces/vinted/listings');
  const remove = page.getByRole('button', { name: /Testartikel löschen/ }).first();
  await expect(remove).toBeVisible();
  const before = await remove.boundingBox();
  const discount = page.getByRole('button', { name: /Rabatt anpassen für/ }).first();
  await expect(discount).toHaveCount(0);
  releaseSettings();
  await expect(discount).toBeEnabled();
  const after = await remove.boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
  const accountView = page.getByRole('combobox', { name: 'Vinted-Konto auswählen' });
  for (const accountName of ['Testkonto A', 'Testkonto B']) {
    await accountView.click();
    await page.getByRole('option', { name: new RegExp(accountName) }).click();
    await expect(accountView).toContainText(accountName);
    await expect(
      page.getByRole('button', { name: 'Rabatt anpassen für Vintage-Schal · Testartikel' }),
    ).toBeVisible();
  }
  await accountView.click();
  await page.getByRole('option', { name: 'Alle Konten', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Rabatt anpassen für Vintage-Mütze · Testartikel' }),
  ).toBeVisible();
  const action = page.getByRole('button', {
    name: 'Rabatt anpassen für Vintage-Schal · Testartikel',
  });
  const toolbar = page.locator('[data-listing-actions]').filter({ has: action });
  // Bearbeiten öffnet sich per Klick auf die Kachel; der Aktionen-Knopf gilt nur auf dem Handy.
  await expect(toolbar.getByRole('button')).toHaveCount(5);
  for (const width of [834, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const positions = await toolbar
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      );
    expect(new Set(positions).size, `Aktionsleiste bei ${width}px`).toBe(1);
  }
  await action.click();
  const dialog = page.getByRole('dialog', { name: 'Rabatt anpassen' });
  const input = dialog.getByRole('spinbutton', { name: 'Individueller Rabatt' });
  const save = dialog.getByRole('button', { name: 'Rabatt speichern' });
  await expect(dialog).toContainText(/29,90\s€ − 2,99\s€ Rabatt \(10 %\) = 26,91\s€/);
  await input.fill('20');
  await expect(dialog).toContainText(/29,90\s€ − 5,98\s€ Rabatt \(20 %\) = 23,92\s€/);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(discountPercent).toBe(20);

  await action.click();
  await expect(input).toHaveValue('20');
  await page.addScriptTag({ content: axe.source });
  const violations = await dialog.evaluate(
    async (element) =>
      (await (window as unknown as { axe: typeof axe }).axe.run(element)).violations,
  );
  expect(violations).toEqual([]);
  await input.fill('abc');
  await expect(save).toBeDisabled();
  await input.fill('');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(discountPercent).toBeNull();

  enabled = false;
  const disabledSettings = page.waitForResponse((response) =>
    response.url().endsWith('/rpc/marketplace_read_vinted_automation'),
  );
  await page.reload();
  await disabledSettings;
  await expect(page.getByText('Vintage-Schal · Testartikel').first()).toBeVisible();
  await expect(action).toHaveCount(0);
});
// Beide Ausführungswege je einmal; einer auf dem Desktop, einer auf dem Telefon.
for (const { width, cloud } of [
  { width: 1440, cloud: false },
  { width: 390, cloud: true },
]) {
  test(`Favoritennachrichten (${cloud ? 'Cloud' : 'Extension'}) bleiben bis zum Speichern aus und aktivieren ohne Zusatzdialog bei ${width}px @marketplace-preview @core-smoke`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await mockMarketplace(page, false, false, false, false, [], undefined, !cloud);
    await page.route('**/rest/v1/rpc/marketplace_read_message_permission', (route) =>
      route.fulfill({
        json: { executionMode: cloud ? 'cloud' : 'local', allowed: false, authorizationVersion: 0 },
      }),
    );
    const approvals: Record<string, unknown>[] = [];
    await page.route('**/rest/v1/rpc/marketplace_approve_cloud_messages', (route) => {
      approvals.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        json: { executionMode: 'cloud', allowed: true, authorizationVersion: 1 },
      });
    });
    await page.route('**/rest/v1/rpc/marketplace_read_local_extension', (route) =>
      route.fulfill({
        json: {
          binding: cloud
            ? null
            : {
                externalAccountId: '100',
                expiresAt: new Date(Date.now() + 3600000).toISOString(),
                lastSeenAt: null,
                revoked: false,
                messagesRead: true,
                messagesSend: true,
              },
        },
      }),
    );
    let settings = {
      workspaceId,
      legacy: false,
      legacyEnabledConnectionIds: [],
      enabled: false,
      active: false,
      config: null as unknown,
      version: 0,
      lastCheckedAt: null,
      events: [],
    };
    const saves: Record<string, unknown>[] = [];
    await page.route('**/rest/v1/rpc/marketplace_read_vinted_automation', (route) =>
      route.fulfill({ json: settings }),
    );
    await page.route('**/rest/v1/rpc/marketplace_save_vinted_automation', (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      saves.push(body);
      settings = {
        ...settings,
        enabled: Boolean(body['p_enabled']),
        active: Boolean(body['p_enabled']),
        config: body['p_config'],
        version: settings.version + 1,
      };
      return route.fulfill({ json: settings });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/marketplaces/vinted/favorite-messages');
    const view = page.locator('app-vinted-favorite-messages');
    await expect(view.getByText('Ausgeschaltet', { exact: true })).toBeVisible();
    await expect(view.getByRole('textbox', { name: 'Text 1', exact: true })).toBeVisible();
    const offerToggle = view.getByRole('switch', { name: 'Angebot mitschicken', exact: true });
    await expect(offerToggle).toHaveAttribute('aria-checked', 'false');
    const saveButton = view.getByRole('button', { name: 'Speichern', exact: true });
    await expect(saveButton).toBeDisabled();
    await offerToggle.click();
    await expect(saveButton).toBeEnabled();
    await expect(view.locator('#favorite-offer-preview')).toContainText(/Bei 40,00\s€/);
    await expect(view.locator('#favorite-offer-preview')).toContainText(/Angebot 35,00\s€/);
    await view.getByRole('button', { name: 'Regel hinzufügen', exact: true }).click();
    await view.getByRole('textbox', { name: 'Name der Regel' }).fill('Nacht');
    await view.getByLabel('Ab Stunde', { exact: true }).fill('22');
    await view.getByLabel('Bis Stunde', { exact: true }).fill('8');
    await view
      .getByRole('textbox', { name: 'Regeltext 1' })
      .fill('Guten Abend! Danke für Dein Interesse.');
    const monday = view.getByRole('button', { name: 'Mo', exact: true });
    await monday.click();
    await expect(monday).toHaveAttribute('aria-pressed', 'true');
    await saveButton.click();
    await expect(view.getByRole('status').filter({ hasText: 'gespeichert' })).toBeVisible();
    await expect(saveButton).toBeDisabled();
    expect(saves).toHaveLength(1);
    expect(approvals).toHaveLength(0);
    expect(saves[0]['p_enabled']).toBe(false);
    expect(saves[0]['p_config']).toMatchObject({
      timezone: 'Europe/Berlin',
      offer: { type: 'amount', value: 5 },
      rules: [{ startHour: 22, endHour: 8, days: [1] }],
    });
    const activation = view.getByRole('switch', { name: 'Automatisch antworten', exact: true });
    await activation.click();
    await expect(activation).toHaveAttribute('aria-checked', 'true');
    expect(saves).toHaveLength(1);
    expect(approvals).toHaveLength(0);
    await saveButton.click();
    await expect(view.getByText('Aktiv', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(saves).toHaveLength(2);
    expect(saves[1]['p_enabled']).toBe(true);
    expect(approvals).toHaveLength(0);
    expect(saves[1]).toMatchObject({
      p_workspace_id: workspaceId,
      p_automation: 'favorite_messages',
    });
    expect(saves[1]).not.toHaveProperty('p_connection_id');
    await page.addScriptTag({ content: axe.source });
    expect(
      await page.evaluate(
        async () =>
          (
            await (window as unknown as { axe: typeof axe }).axe.run(
              document.querySelector('app-vinted-favorite-messages') as HTMLElement,
            )
          ).violations,
      ),
    ).toEqual([]);
    const overflow = await page.evaluate(() =>
      Array.from(document.querySelectorAll('app-vinted-favorite-messages *')).flatMap((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.right > innerWidth + 1 ? [element.tagName + ': ' + element.className] : [];
      }),
    );
    expect(overflow).toEqual([]);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: `test-results/vinted-favorite-messages-${cloud ? 'cloud' : 'local'}-${width}.png`,
      fullPage: true,
    });
  });
}
