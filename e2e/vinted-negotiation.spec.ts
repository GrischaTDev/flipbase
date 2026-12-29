import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { createDefaultNegotiationConfig } from '../supabase/functions/_shared/negotiation-config';
import {
  mockMarketplace,
  workspaceId,
  accountIds,
  conversationId,
  emptyPage,
} from './support/marketplace-account-fixture';
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });
const scope = { workspaceId, connectionId: accountIds[0] };
const negotiationJobId = '25000000-0000-4000-8000-000000000081';
async function fixture(page: Page, actionOverviewEnabled = false) {
  await mockMarketplace(page, false, false, false, false, []);
  if (actionOverviewEnabled)
    await page.route('**/auth/v1/user', (route) =>
      route.fulfill({
        json: {
          id: '25000000-0000-4000-8000-000000000001',
          email: 'marketplace@example.test',
          aud: 'authenticated',
          role: 'authenticated',
          app_metadata: {},
          user_metadata: { flipbase_action_overview: true },
          created_at: '2026-09-26T00:00:00Z',
        },
      }),
    );
  await page.route('**/rest/v1/rpc/marketplace_read_sync_schedule', (route) =>
    route.fulfill({
      json: {
        ...scope,
        enabled: false,
        intervalMinutes: 15,
        nextDueAt: null,
        lastAttemptAt: null,
        lastSuccessAt: null,
        pausedReason: null,
        retryAfter: null,
        authorizationVersion: 0,
      },
    }),
  );
  let writes = 0;
  await page.route(/https:\/\/(?:www\.)?vinted\./, (route) => {
    writes++;
    return route.abort();
  });
  let settings = {
    ok: true,
    workspaceId: scope.workspaceId,
    legacy: false,
    enabled: false,
    active: false,
    version: 0,
    config: createDefaultNegotiationConfig(),
    events: [] as Record<string, unknown>[],
  };
  const saves: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/marketplace_read_vinted_automation', (route) =>
    route.fulfill({ json: settings }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_action_overview', (route) =>
    route.fulfill({
      json: {
        ok: true,
        ...scope,
        actions: settings.events.map((event) => ({
          id: `negotiation:${event['id']}`,
          source: 'negotiation',
          sourceId: event['id'],
          isAutomated: false,
          kind: event['action'],
          state: event['state'] === 'sent' ? 'succeeded' : event['state'],
          conversationId,
          messageId:
            event['action'] === 'send_offer' ? null : '25000000-0000-4000-8000-000000000041',
          offerId: event['action'] === 'send_offer' ? null : '123',
          partnerName: 'Anna',
          itemTitle: 'Testartikel',
          priceCents: 3500,
          currency: 'EUR',
          textPreview: null,
          createdAt: event['createdAt'],
          updatedAt: event['createdAt'],
          errorCode: event['errorCode'],
        })),
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_save_vinted_automation', (route) => {
    const body = route.request().postDataJSON();
    saves.push(body);
    settings = {
      ...settings,
      enabled: body.p_enabled,
      config: body.p_config,
      version: settings.version + 1,
    };
    return route.fulfill({ json: settings });
  });
  await page.route('**/rest/v1/rpc/marketplace_list_connections', (route) =>
    route.fulfill({
      json: {
        canManage: true,
        connections: [
          {
            ...scope,
            marketplace: 'vinted',
            executionMode: 'cloud',
            displayName: 'Testkonto A',
            externalAccountId: '22',
            status: 'connected',
            capabilities: {},
            allowedActions: [],
            lastSyncedAt: null,
          },
        ],
      },
    }),
  );
  const conversation = {
    ...scope,
    id: conversationId,
    externalId: '99',
    title: 'Anna',
    text: 'Preisangebot',
    itemId: '789',
    itemTitle: 'Testartikel',
    itemPrice: 50,
    itemCurrency: 'EUR',
    partnerId: '11',
    occurredAt: '2026-10-08T10:00:00Z',
    unread: false,
    detailCheckedAt: null,
  };
  await page.route('**/rest/v1/rpc/marketplace_read_snapshot', (route) =>
    route.fulfill({
      json: {
        ...scope,
        profile: null,
        publications: emptyPage(),
        sales: emptyPage(),
        activity: emptyPage(),
        conversations: { items: [conversation], total: 1, nextCursor: null },
      },
    }),
  );
  const offer = {
    offerId: '123',
    transactionId: '456',
    itemId: '789',
    buyerId: '11',
    sellerId: '22',
    originalPriceCents: 5000,
    offeredPriceCents: 2000,
    currency: 'EUR',
    status: 'pending',
  };
  let messages: Record<string, unknown>[] = [
    {
      ...scope,
      id: '25000000-0000-4000-8000-000000000041',
      externalId: '321',
      conversationId,
      title: 'Angebot',
      direction: 'inbound',
      occurredAt: '2026-10-08T10:00:00Z',
      messageType: 'offer_request_message',
      priceLabel: '20,00 € statt 50,00 €',
      offerStatus: 'pending',
      negotiationOffer: offer,
    },
  ];
  await page.route('**/rest/v1/rpc/marketplace_read_page', (route) =>
    route.fulfill({ json: { items: messages, total: messages.length, nextCursor: null } }),
  );
  let permission = true;
  let sellerOfferAvailable = false;
  let sellerOfferPending = false;
  await page.route('**/rest/v1/rpc/marketplace_read_conversation_offer', (route) =>
    route.fulfill({
      json: {
        ok: true,
        ...scope,
        conversationId,
        available: sellerOfferAvailable,
        canSend: sellerOfferAvailable && permission,
        pending: sellerOfferAvailable && sellerOfferPending,
        itemId: sellerOfferAvailable ? '789' : null,
        originalPriceCents: sellerOfferAvailable ? 5000 : null,
        currency: sellerOfferAvailable ? 'EUR' : null,
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_message_permission', (route) =>
    route.fulfill({
      json: {
        executionMode: 'cloud',
        allowed: permission,
        authorizationVersion: permission ? 1 : 0,
      },
    }),
  );
  await page.route('**/rest/v1/rpc/marketplace_read_messages', (route) =>
    route.fulfill({ json: { ok: true, ...scope, messages: [] } }),
  );
  await page.route('**/marketplace-browser/conversations/read', (route) =>
    route.fulfill({ json: { conversationId, observedAt: new Date().toISOString() } }),
  );
  const enqueues: Record<string, unknown>[] = [];
  const sellerOfferEnqueues: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/rpc/marketplace_enqueue_conversation_offer', (route) => {
    sellerOfferEnqueues.push(route.request().postDataJSON());
    sellerOfferPending = true;
    settings.events = [
      {
        id: negotiationJobId,
        action: 'send_offer',
        state: 'queued',
        errorCode: null,
        createdAt: new Date().toISOString(),
      },
    ];
    return route.fulfill({ json: { ok: true, id: negotiationJobId, state: 'queued' } });
  });
  let unknown = false;
  await page.route('**/rest/v1/rpc/marketplace_enqueue_negotiation', (route) => {
    enqueues.push(route.request().postDataJSON());
    if (unknown) {
      unknown = false;
      return route.abort();
    }
    return route.fulfill({ json: { ok: true, id: negotiationJobId, state: 'queued' } });
  });
  return {
    saves,
    enqueues,
    sellerOfferEnqueues,
    sellerOfferAvailable: (available: boolean) => {
      sellerOfferAvailable = available;
    },
    writes: () => writes,
    changeSettings: () => {
      settings = { ...settings, version: 8, config: { ...settings.config, discountValue: 5 } };
    },
    unknown: () => {
      unknown = true;
    },
    permission: (allowed: boolean) => {
      permission = allowed;
    },
    messages: (entries: Record<string, unknown>[]) => {
      messages = entries;
    },
    confirm: () => {
      settings.events = [
        {
          id: negotiationJobId,
          action: 'counter',
          state: 'sent',
          errorCode: null,
          createdAt: '2026-10-09T10:00:00Z',
        },
      ];
    },
  };
}
async function accessibility(page: Page, selector: string) {
  await page.addScriptTag({ content: axe.source });
  expect(
    await page.evaluate(
      async (selector) =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector(selector) as HTMLElement,
          )
        ).violations,
      selector,
    ),
  ).toEqual([]);
}

for (const width of [1440, 390]) {
  test(`Angebot senden im bestehenden Chat ohne Käuferangebot bei ${width}px @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const mocked = await fixture(page, true);
    mocked.sellerOfferAvailable(true);
    mocked.messages([
      {
        ...scope,
        id: '25000000-0000-4000-8000-000000000041',
        externalId: '321',
        conversationId,
        title: 'Nachricht',
        text: 'Danke fürs Favorisieren.',
        direction: 'outbound',
        occurredAt: '2026-10-08T10:00:00Z',
        messageType: 'message',
      },
    ]);
    await page.goto(
      `/marketplaces/vinted/messages?connectionId=${scope.connectionId}&conversationId=${conversationId}`,
    );
    const row = page.locator('[data-conversation-item-row]');
    const button = row.getByRole('button', { name: 'Angebot senden', exact: true });
    await expect(button).toBeEnabled();
    await expect(page.locator('[data-offer-actions]')).toHaveCount(0);
    expect(await row.evaluate((element) => element.scrollWidth > element.clientWidth + 1)).toBe(
      false,
    );
    const item = await row.locator('[data-conversation-item]').boundingBox();
    const action = await button.boundingBox();
    expect(item).not.toBeNull();
    expect(action).not.toBeNull();
    expect(action!.x).toBeGreaterThanOrEqual(item!.x + item!.width - 1);
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Angebot senden', exact: true });
    const price = dialog.getByLabel('Dein Angebot', { exact: true });
    await expect(dialog.getByText('Artikelpreis', { exact: true })).toBeVisible();
    await expect(price).toBeVisible();
    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    await price.fill('20');
    await dialog.getByRole('button', { name: 'Senden', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(/Gib mindestens 25,00\s*€ ein\./);
    expect(mocked.sellerOfferEnqueues).toHaveLength(0);
    await price.fill('35');
    await accessibility(page, '[role="dialog"]');
    expect(
      await dialog
        .locator('[data-modal-surface]')
        .evaluate((element) => element.scrollWidth > element.clientWidth + 1),
    ).toBe(false);
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    await button.click();
    await price.fill('35');
    await price.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeDisabled();
    expect(mocked.sellerOfferEnqueues).toHaveLength(1);
    expect(mocked.sellerOfferEnqueues[0]).toMatchObject({
      p_workspace_id: workspaceId,
      p_connection_id: scope.connectionId,
      p_conversation_id: conversationId,
      p_item_id: '789',
      p_original_price_cents: 5000,
      p_price_cents: 3500,
    });
    expect(mocked.sellerOfferEnqueues[0]).not.toHaveProperty('p_message_id');
    expect(mocked.sellerOfferEnqueues[0]).not.toHaveProperty('p_text');
    await page.getByRole('button', { name: /Laufende Aktionen \(/ }).click();
    await expect(page.locator('[data-action-overview-panel]')).toContainText('Angebot senden');
    expect(mocked.writes()).toBe(0);
  });
}

test('Nicht mehr verfügbarer Artikel hat keinen Angebotsbutton im bestehenden Chat @marketplace-preview', async ({
  page,
}) => {
  const mocked = await fixture(page);
  mocked.sellerOfferAvailable(false);
  mocked.messages([]);
  await page.goto(
    `/marketplaces/vinted/messages?connectionId=${scope.connectionId}&conversationId=${conversationId}`,
  );
  await expect(page.locator('[data-conversation-item-row]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Angebot senden', exact: true })).toHaveCount(0);
  expect(mocked.sellerOfferEnqueues).toHaveLength(0);
  expect(mocked.writes()).toBe(0);
});

for (const [width, theme] of [
  [390, 'light'],
  [1440, 'dark'],
] as const) {
  test(`Verhandlungseinstellungen mit Alternativen und Folgen ${width}px ${theme} @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const mocked = await fixture(page);
    await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/marketplaces/vinted/automatic-negotiation');
    const view = page.locator('app-vinted-negotiation');
    const saveButton = view.getByRole('button', { name: 'Speichern', exact: true });
    await expect(saveButton).toBeDisabled();
    await view
      .getByRole('group', { name: 'Einheit für Nachlass', exact: true })
      .getByRole('button', { name: '€', exact: true })
      .click();
    await view.getByLabel('1. Gegenangebot, Nachlass', { exact: true }).fill('2');
    await view.getByLabel('2. Gegenangebot, Nachlass', { exact: true }).fill('4');
    await view.getByLabel('Letzter Preis, Nachlass', { exact: true }).fill('6');
    await expect(saveButton).toBeEnabled();
    await view.getByRole('combobox', { name: 'Wartezeit', exact: true }).click();
    await page.getByRole('option', { name: '1 Minute', exact: true }).click();
    await view.getByRole('combobox', { name: 'Wartezeit', exact: true }).click();
    await page.getByRole('option', { name: 'Eigene Wartezeit', exact: true }).click();
    await expect(view.getByLabel('Eigene Wartezeit', { exact: true })).toHaveValue('60');
    await view.getByRole('combobox', { name: 'Zeiteinheit der Wartezeit', exact: true }).click();
    await page.getByRole('option', { name: 'Minuten', exact: true }).click();
    await expect(view.getByLabel('Eigene Wartezeit', { exact: true })).toHaveValue('1');
    await view.getByLabel('Eigene Wartezeit', { exact: true }).fill('7');
    await expect(view.getByLabel('Eigene Wartezeit', { exact: true })).toHaveValue('7');
    await expect(view.locator('[data-negotiation-preview]')).toContainText('48,00');
    await expect(view.locator('[data-negotiation-preview]')).toContainText('46,00');
    await expect(view.locator('[data-negotiation-preview]')).toContainText('44,00');
    await expect(view.locator('[data-negotiation-preview]')).toContainText('direkt annehmen');
    await view.getByRole('tab', { name: 'Nachrichten', exact: true }).click();
    await view.getByRole('button', { name: /^Angebot angenommen/ }).click();
    const accepted = view
      .locator('app-card')
      .filter({ has: page.getByText('Angebot angenommen', { exact: true }) })
      .last();
    await accepted.getByRole('button', { name: 'Nachricht hinzufügen', exact: true }).click();
    await accepted.getByRole('textbox').fill('Danke für Dein Angebot.');
    await accepted.getByRole('button', { name: 'Weiterer Text', exact: true }).click();
    await accepted.getByRole('textbox').nth(1).fill('Vielen Dank!');
    await accepted.getByRole('button', { name: 'Weitere Nachricht', exact: true }).click();
    await accepted.getByRole('textbox').nth(2).fill('Dein Paket folgt.');
    await accepted
      .getByRole('combobox', { name: 'Zeiteinheit vor Nachricht 2', exact: true })
      .click();
    await page.getByRole('option', { name: 'Minuten', exact: true }).click();
    await accepted.getByLabel('Wartezeit vor Nachricht 2', { exact: true }).fill('3');
    mocked.changeSettings();
    await view.getByRole('tab', { name: /^Verlauf/ }).click();
    await view.getByRole('button', { name: 'Aktualisieren', exact: true }).click();
    await expect(saveButton).toBeEnabled();
    await view.getByRole('tab', { name: 'Preise', exact: true }).click();
    await expect(view.getByLabel('Letzter Preis, Nachlass', { exact: true })).toHaveValue('6');
    await expect(view.getByLabel('Eigene Wartezeit', { exact: true })).toHaveValue('7');
    await view.getByRole('tab', { name: 'Nachrichten', exact: true }).click();
    await expect(accepted.getByRole('textbox').nth(2)).toHaveValue('Dein Paket folgt.');
    await saveButton.click();
    await expect(view.getByRole('status')).toContainText('gespeichert');
    expect(mocked.saves).toHaveLength(1);
    expect(mocked.saves[0].p_enabled).toBe(false);
    expect(mocked.saves[0].p_automation).toBe('negotiation');
    expect(mocked.saves[0]).not.toHaveProperty('p_connection_id');
    expect(mocked.saves[0].p_expected_version).toBe(0);
    expect(mocked.saves[0].p_config).toMatchObject({
      discountType: 'amount',
      discountValue: 6,
      stepValues: [2, 4, 6],
      purchaseEnabled: false,
      delaySeconds: 420,
      messages: {
        accepted: [
          { templates: ['Danke für Dein Angebot.', 'Vielen Dank!'], delaySeconds: 0 },
          { templates: ['Dein Paket folgt.'], delaySeconds: 180 },
        ],
        purchased: [],
      },
    });
    await expect(saveButton).toBeDisabled();
    await expect(accepted.getByLabel('Wartezeit vor Nachricht 2', { exact: true })).toHaveValue(
      '3',
    );
    await expect(
      accepted.getByRole('textbox', {
        name: 'Angebot angenommen: Text 2 für Nachricht 1',
        exact: true,
      }),
    ).toBeVisible();
    await view.getByRole('tab', { name: 'Preise', exact: true }).click();
    await expect(view.getByLabel('Eigene Wartezeit', { exact: true })).toHaveValue('7');
    await expect(
      page.getByText(
        'Die Kontodaten konnten nicht sicher zugeordnet werden. Bitte lade die Ansicht erneut.',
        { exact: true },
      ),
    ).toHaveCount(0);
    await view.getByRole('tab', { name: /^Verlauf/ }).click();
    await expect(view.locator('app-data-table')).toBeVisible();
    await accessibility(page, 'app-vinted-negotiation');
    expect(await view.evaluate((element) => element.scrollWidth > element.clientWidth + 1)).toBe(
      false,
    );
    expect(errors).toEqual([]);
    expect(mocked.writes()).toBe(0);
    await page.screenshot({
      path: `.superpowers/sdd/2026-10-09-vinted-negotiation/task-3-settings-${width}-${theme}.png`,
      fullPage: true,
    });
  });
  test(`Manuelles Gegenangebot mit Validierung und vorgemerktem Status ${width}px ${theme} @marketplace-preview`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const mocked = await fixture(page);
    await page.addInitScript((theme) => localStorage.setItem('flipbase_theme', theme), theme);
    await page.goto(
      `/marketplaces/vinted/messages?connectionId=${scope.connectionId}&conversationId=${conversationId}`,
    );
    const actions = page.locator('[data-offer-actions]');
    await expect(actions.getByRole('button', { name: 'Annehmen', exact: true })).toBeVisible();
    expect(
      await actions
        .getByRole('button', { name: 'Gegenangebot', exact: true })
        .locator('span')
        .evaluate((label) => label.scrollWidth > label.clientWidth + 1),
    ).toBe(false);
    await page.screenshot({
      path:
        '.superpowers/sdd/2026-10-09-vinted-negotiation/task-3-chat-actions-' +
        width +
        '-' +
        theme +
        '.png',
      fullPage: true,
    });
    await actions.getByRole('button', { name: 'Gegenangebot', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const price = dialog.getByLabel('Dein Gegenangebot', { exact: true });
    await expect(dialog.getByRole('heading', { name: 'Gegenangebot', exact: true })).toBeVisible();
    await expect(dialog.getByText('Artikelpreis', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Käuferangebot', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('definition').filter({ hasText: /50,00\s*€/ })).toBeVisible();
    await expect(dialog.getByRole('definition').filter({ hasText: /20,00\s*€/ })).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await price.fill('20');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Senden', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(/Gib mehr als 20,00\s*€ ein\./);
    await expect(price).toHaveAttribute('aria-invalid', 'true');
    await expect(price).toHaveAttribute('aria-describedby', 'counter-price-error');
    expect(mocked.enqueues).toHaveLength(0);
    await price.fill('35');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(price).not.toHaveAttribute('aria-invalid', 'true');
    await expect(dialog).not.toContainText(/Zulässig|Nachlass|Vorschau|vormerken/);
    expect(
      await dialog
        .locator('[data-modal-surface]')
        .evaluate((element) => element.scrollWidth > element.clientWidth + 1),
    ).toBe(false);
    const articleLabel = await dialog.getByText('Artikelpreis', { exact: true }).boundingBox();
    const buyerLabel = await dialog.getByText('Käuferangebot', { exact: true }).boundingBox();
    expect(articleLabel).not.toBeNull();
    expect(buyerLabel).not.toBeNull();
    expect(Math.abs(articleLabel!.y - buyerLabel!.y)).toBeLessThan(1);
    expect(buyerLabel!.x).toBeGreaterThan(articleLabel!.x + articleLabel!.width);
    expect(mocked.enqueues).toHaveLength(0);
    await accessibility(page, '[role="dialog"]');
    await page.screenshot({
      path: `.superpowers/sdd/2026-10-09-vinted-negotiation/task-3-counter-dialog-${width}-${theme}.png`,
      fullPage: true,
    });
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(actions.getByRole('button', { name: 'Gegenangebot', exact: true })).toBeFocused();
    expect(mocked.enqueues).toHaveLength(0);
    await actions.getByRole('button', { name: 'Gegenangebot', exact: true }).click();
    await expect(price).toHaveValue('');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await price.fill('35');
    await price.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-offer-action-tile]')).toContainText(
      'Gegenangebot wird gesendet',
    );
    expect(mocked.enqueues).toHaveLength(1);
    expect(mocked.enqueues[0]).toMatchObject({
      p_action: 'counter',
      p_price_cents: 3500,
      p_message_id: '25000000-0000-4000-8000-000000000041',
    });
    mocked.confirm();
    await actions.getByRole('button', { name: 'Aktionsstatus aktualisieren' }).click();
    await expect(page.locator('[data-offer-action-tile]')).toContainText('Gegenangebot gesendet');
    await accessibility(page, 'app-vinted-messages');
    expect(mocked.writes()).toBe(0);
    await page.screenshot({
      path: `.superpowers/sdd/2026-10-09-vinted-negotiation/task-3-chat-${width}-${theme}.png`,
      fullPage: true,
    });
  });
}
test('Unklare Anfrage verwendet dieselbe Request-ID und darf keine alternative Aktion auslösen @marketplace-preview', async ({
  page,
}) => {
  const mocked = await fixture(page);
  await page.goto(
    `/marketplaces/vinted/messages?connectionId=${scope.connectionId}&conversationId=${conversationId}`,
  );
  const actions = page.locator('[data-offer-actions]');
  mocked.unknown();
  await actions.getByRole('button', { name: 'Annehmen', exact: true }).click();
  await expect(actions.getByRole('alert')).toBeVisible();
  await actions.getByRole('button', { name: 'Ablehnen', exact: true }).click();
  expect(mocked.enqueues).toHaveLength(1);
  await actions.getByRole('button', { name: 'Annehmen', exact: true }).click();
  await expect(page.locator('[data-offer-action-tile]')).toContainText('Preis wird angenommen');
  expect(mocked.enqueues[0].p_request_id).toBe(mocked.enqueues[1].p_request_id);
  expect(mocked.writes()).toBe(0);
});
test('Fehlende Versandfreigabe zeigt keine Angebotsaktionen @marketplace-preview', async ({
  page,
}) => {
  const mocked = await fixture(page);
  mocked.permission(false);
  await page.goto(
    `/marketplaces/vinted/messages?connectionId=${scope.connectionId}&conversationId=${conversationId}`,
  );
  await expect(page.locator('[data-message-kind="offer"]')).toBeVisible();
  await expect(page.locator('[data-offer-actions]')).toHaveCount(0);
  expect(mocked.enqueues).toHaveLength(0);
});
