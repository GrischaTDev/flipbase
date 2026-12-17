import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';

// Diese Datei mockt die gesamte Supabase-API und braucht keine echte Sitzung.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

interface RpcCall {
  name: string;
  body: Record<string, unknown>;
}

/** Ausschließlich lokale HTTP-Fixtures; kein Betreiberkonto und keine echten Dienstaufträge. */
async function mockSystemPage(page: Page) {
  const workspaceId = 'a0000000-0000-4000-8000-000000000002';
  const user = {
    id: 'a0000000-0000-4000-8000-000000000001',
    email: 'admin@example.test',
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: new Date().toISOString(),
  };
  const token = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.test`;
  await page.addInitScript(
    ({ user, token }) =>
      localStorage.setItem(
        'sb-127-auth-token',
        JSON.stringify({
          access_token: token,
          refresh_token: 'local-fixture',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          expires_in: 3600,
          token_type: 'bearer',
          user,
        }),
      ),
    { user, token },
  );
  const calls: RpcCall[] = [];
  const settings = { max_category_sources: 12, category_poll_interval_seconds: 60 };
  const recent = () => new Date(Date.now() - 15_000).toISOString();
  // Auch die Sitzungsmeldungen bleiben lokal; es wird kein echter Server verbunden.
  let announce: (() => void) | undefined;
  await page.routeWebSocket(/127\.0\.0\.1:54351/, (socket) => {
    socket.onMessage((message) => {
      if (typeof message !== 'string') return;
      const [joinRef, ref, topic, event] = JSON.parse(message) as unknown[];
      if (event === 'phx_join' && topic === 'realtime:platform:errors:all') {
        announce = () =>
          socket.send(
            JSON.stringify([
              joinRef,
              null,
              topic,
              'broadcast',
              { type: 'broadcast', event: 'errors_changed', payload: {} },
            ]),
          );
      }
      if (['phx_join', 'phx_leave', 'heartbeat'].includes(String(event)))
        socket.send(
          JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]),
        );
    });
  });
  await page.route('http://127.0.0.1:54351/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const name = url.pathname.split('/').at(-1) ?? '';
    let json: unknown = [];
    if (url.pathname.includes('/rest/v1/rpc/'))
      calls.push({ name, body: (request.postDataJSON() ?? {}) as Record<string, unknown> });
    if (name === 'user') json = user;
    if (name === 'profiles') json = { id: user.id, full_name: 'Test Administration' };
    if (name === 'list_my_workspace_access')
      json = [
        {
          workspace_id: workspaceId,
          access_status: 'active',
          ends_at: null,
          server_time: new Date().toISOString(),
        },
      ];
    if (name === 'workspace_members') json = [{ workspace_id: workspaceId, role: 'owner' }];
    if (name === 'workspaces')
      json = [
        {
          id: workspaceId,
          owner_id: user.id,
          name: 'Lokaler Test',
          currency: 'EUR',
          tax_mode: 'diff_25a',
          setup_completed_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
      ];
    if (name === 'is_platform_operator') json = true;
    if (name === 'platform_error_events_summary')
      json = { openApplications: 0, openTickets: 0, hours: [], unseenIds: [] };
    if (name === 'platform_feature_switches')
      json = ['vinted', 'ebay', 'kleinanzeigen', 'vinted_feed'].map((feature_key) => ({
        feature_key,
        enabled: true,
        updated_at: recent(),
      }));
    if (name === 'platform_system_health')
      json = {
        checkedAt: new Date().toISOString(),
        marketplaceWorker: { heartbeatAt: recent(), expiresAt: recent() },
        feedBot: {
          reportedAt: recent(),
          requestsLastMinute: 3,
          rejectedLastMinute: 1,
          requestBudget: 30,
          lastCycleError: null,
          vintedLastSuccessAt: recent(),
        },
        pushWorker: null,
        storage: null,
        operationsLastHour: { queued: 0, running: 0, succeeded: 0, failed: 0 },
        cloudIps: { enabled: 0, expiringSoon: 0, expired: 0 },
      };
    if (name === 'sniper_feed_capacity')
      json = {
        ...settings,
        active_category_sources: 2,
        active_feeds: 5,
        requests_last_minute: 18,
        request_budget: 120,
        reported_at: recent(),
        sources: [
          {
            key: 'main',
            kind: 'main',
            catalog_id: null,
            category_path: null,
            feed_count: 3,
            last_success_at: recent(),
            coverage_status: 'caught_up',
            run_state: 'idle',
            last_status: 200,
          },
          {
            key: 'category:1206',
            kind: 'category',
            catalog_id: 1206,
            category_path: 'Herren > Jacken',
            feed_count: 2,
            last_success_at: recent(),
            coverage_status: 'limited',
            run_state: 'idle',
            last_status: 200,
          },
        ],
      };
    if (name === 'set_sniper_feed_settings') {
      const body = request.postDataJSON() as Record<string, number>;
      settings.max_category_sources = body['p_max_category_sources'];
      settings.category_poll_interval_seconds = body['p_category_poll_interval_seconds'];
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({ json });
  });
  return {
    calls,
    announce: () => {
      if (!announce) throw new Error('Dashboard-Kanal fehlt');
      announce();
    },
  };
}

async function checkAxe(page: Page, selector: string) {
  await page.addScriptTag({ content: axe.source });
  expect(
    await page.evaluate(
      async (target) =>
        (
          await (window as unknown as { axe: typeof axe }).axe.run(
            document.querySelector(target) as HTMLElement,
          )
        ).violations,
      selector,
    ),
  ).toEqual([]);
}

test('prüft den Vinted-Zugriff manuell und behält bei Ablehnung die Pause @core-smoke', async ({
  page,
}) => {
  await mockSystemPage(page);
  const id = '12345678-1234-1234-1234-123456789012';
  const commands: unknown[] = [];
  const authenticated: boolean[] = [];
  let opened = 0;
  let closed = 0;
  let manual = false;
  await page.route('**/sniper-browser/**', async (route) => {
    const request = route.request();
    authenticated.push(Boolean(request.headers()['authorization']?.startsWith('Bearer ')));
    expect(new URL(request.url()).search).toBe('');
    if (request.url().endsWith('/frame')) {
      // Lokales Bildfixture, keine echte Vinted-Seite.
      const screenshot = await page.screenshot({ type: 'jpeg' });
      await route.fulfill({ contentType: 'image/jpeg', body: screenshot });
      return;
    }
    if (request.url().endsWith('/input')) {
      commands.push(request.postDataJSON());
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.url().endsWith('/verify')) {
      manual = false;
      await route.fulfill({
        status: 409,
        json: { message: 'Vinted verlangt weiterhin eine manuelle Prüfung.' },
      });
      return;
    }
    if (request.method() === 'DELETE') {
      closed += 1;
      manual = false;
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.url().endsWith('/sessions')) {
      opened += 1;
      manual = true;
    }
    await route.fulfill({
      json: {
        state: manual ? 'manual' : 'interaction_required',
        sessionId: manual ? id : null,
        expiresAt: manual ? new Date(Date.now() + 600000).toISOString() : null,
        message: null,
      },
    });
  });
  await page.goto('/admin/vinted-bot/operation');
  await expect(page).toHaveURL(/\/admin\/system$/u);
  const feedService = page.locator('[data-service="feed-bot"]');
  const check = feedService.getByRole('button', { name: 'Vinted-Zugriff prüfen', exact: true });
  await expect(check).toBeEnabled();
  await check.click();
  const dialog = page.getByRole('dialog', { name: 'Vinted-Zugriff manuell prüfen', exact: true });
  await expect(dialog.getByAltText('Aktuelle Vinted-Seite im Botbrowser')).toBeVisible();
  await checkAxe(page, 'app-sniper-browser-connect [role="dialog"]');
  const viewport = dialog.getByRole('application');
  await viewport.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => commands).toContainEqual({ kind: 'key', key: 'Enter' });
  await page.keyboard.press('Shift+Tab');
  await expect(viewport).not.toBeFocused();
  await dialog.getByLabel('Text an Vinted senden', { exact: true }).fill('Test');
  await dialog.getByRole('button', { name: 'Text senden', exact: true }).click();
  await expect.poll(() => commands).toContainEqual({ kind: 'text', text: 'Test' });
  await dialog.getByRole('button', { name: 'Zugriff erneut prüfen', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('weiterhin eine manuelle Prüfung');
  await expect(dialog.getByAltText('Aktuelle Vinted-Seite im Botbrowser')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  // Die Pause bleibt bestehen: Die Prüfung wird weiterhin angeboten.
  await expect(check).toBeVisible();
  expect(opened).toBe(1);
  expect(closed).toBe(1);
  expect(authenticated.every(Boolean)).toBe(true);
});

test('speichert die Grenze für Kategoriequellen über die Systemseite', async ({ page }) => {
  const { calls } = await mockSystemPage(page);
  await page.route('**/sniper-browser/**', (route) =>
    route.fulfill({ json: { state: 'ready', sessionId: null, expiresAt: null, message: null } }),
  );
  await page.goto('/admin/system');
  const card = page.locator('[data-vinted-feed-sources]');
  await expect(card.locator('[data-metric="category-sources"]')).toHaveText('2 / 12');
  await expect(card.locator('[data-vinted-feed-sources-table] tbody tr')).toHaveCount(2);
  await expect(card).toContainText('Kommt nicht hinterher');

  const limit = card.getByLabel('Grenze für Kategorien', { exact: true });
  const save = card.getByRole('button', { name: 'Speichern', exact: true });
  await expect(save).toBeDisabled();
  await limit.fill('600');
  await expect(save).toBeDisabled();
  await expect(card.getByText('Bitte gib eine ganze Zahl von 0 bis 500 ein.')).toBeVisible();
  expect(calls.some(({ name }) => name === 'set_sniper_feed_settings')).toBe(false);

  await limit.fill('40');
  await expect(save).toBeEnabled();
  await limit.fill('12');
  await expect(save).toBeDisabled();
  await limit.fill('40');
  await card.getByLabel('Takt der Kategorien (Sekunden)', { exact: true }).fill('90');
  await card.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect
    .poll(() =>
      calls.filter(({ name }) => name === 'set_sniper_feed_settings').map(({ body }) => body),
    )
    .toEqual([{ p_max_category_sources: 40, p_category_poll_interval_seconds: 90 }]);
  await expect(card.getByText('Bitte gib eine ganze Zahl von 0 bis 500 ein.')).toHaveCount(0);
  await checkAxe(page, '[data-vinted-feed-sources]');
});

test('öffnet die Diagnose einer Meldung direkt aus der Administration', async ({ page }) => {
  await mockSystemPage(page);
  const items = [
    {
      area: 'vinted_actions',
      source: 'marketplace_listing_jobs',
      code: 'provider_unavailable',
      detail: {
        stage: 'verify_color',
        category_id: 1440,
        state: 'failed',
        execution_mode: 'cloud',
        fields: {
          color: true,
          material: false,
          photos: 2,
          description: true,
          price: true,
          title: true,
          condition: true,
          brand: true,
          package: true,
        },
      },
      accountLabel: 'Studio Nord',
    },
    {
      area: 'kleinanzeigen',
      source: 'kleinanzeigen_sync_runs',
      code: 'schema_changed',
      accountLabel: 'Second Season',
    },
    {
      area: 'vinted_sync',
      source: 'marketplace_sync_schedules',
      code: 'network',
      severity: 'warning',
      detail: { retry_after: '2026-12-13T15:00:00Z' },
      accountLabel: 'Studio Nord',
    },
    {
      area: 'vinted_actions',
      source: 'marketplace_listing_jobs',
      code: 'provider_unconfirmed_save_response',
      severity: 'warning',
      detail: { current_state: 'confirmed' },
      accountLabel: 'Modearchiv',
    },
    {
      area: 'vinted_sync',
      source: 'marketplace_operations',
      code: 'conversations',
      accountLabel: 'Modearchiv',
    },
    {
      area: 'vinted_actions',
      source: 'marketplace_favorite_message_events',
      code: 'source_partial',
      detail: { state: 'failed', execution_mode: 'cloud' },
      accountLabel: 'Second Season',
    },
  ].map((item, i) => ({
    severity: 'error',
    id: 100 - i,
    referenceId: String(482 - i),
    occurredAt: new Date(Date.UTC(2026, 11, 13, 14, 32 - i * 12)).toISOString(),
    ...item,
  }));

  await page.route('**/rpc/platform_error_events_summary', (route) =>
    route.fulfill({
      json: {
        unseenIds: [],
        hours: [],
        openTickets: 3,
        openApplications: 7,
        vinted_actions: { lastDay: 3, errorsLastDay: 2 },
        vinted_sync: { lastDay: 2, errorsLastDay: 1 },
        kleinanzeigen: { lastDay: 1, errorsLastDay: 1 },
      },
    }),
  );
  await page.route('**/rpc/platform_error_events_list', (route) => {
    const area = route.request().postDataJSON().p_area;
    return route.fulfill({ json: items.filter((item) => area === 'all' || item.area === area) });
  });
  const now = new Date().toISOString();
  await page.route('**/rpc/platform_system_health', (route) =>
    route.fulfill({
      json: {
        checkedAt: now,
        marketplaceWorker: { heartbeatAt: now },
        feedBot: { reportedAt: now },
        pushWorker: { reportedAt: now, enabled: true },
        storage: { reportedAt: now, totalBytes: 100, usedBytes: 42 },
        operationsLastHour: { succeeded: 56, failed: 1 },
        cloudIps: { enabled: 5 },
      },
    }),
  );
  await page.goto('/admin/overview');
  await expect(page.locator('[data-metric="errors"] .metric-value')).toHaveText('4');
  await expect(page.locator('[data-metric="tickets"] .metric-value')).toHaveText('3');
  await expect(page.getByText('Inzwischen bestätigt', { exact: false })).toBeVisible();
  await checkAxe(page, 'app-platform-overview');
  await page.getByText('Abweichung im Vinted-Formular bei „Farben“').click();
  const table = page.locator('app-platform-error-log app-data-table');
  await expect(table.locator('[data-event-diagnosis]:visible')).toContainText('Belegt');
  await expect(table.locator('[data-event-diagnosis]:visible')).toContainText('1440');
  await checkAxe(page, 'app-platform-error-log');
  await page.getByLabel('Meldungen durchsuchen').fill('Modearchiv');
  await expect(table.getByRole('button', { name: 'Diagnose' })).toHaveCount(1);
  await expect(table).toContainText('Inzwischen bestätigt');
});

test('zeigt neue Meldungen einmal, öffnet die Diagnose und hält die Leseposition stabil', async ({
  page,
}) => {
  const { announce } = await mockSystemPage(page);
  const items: {
    id: number;
    area: string;
    occurredAt: string;
    source: string;
    severity: string;
    code: string;
    accountLabel: string;
  }[] = [];
  const read = new Set<number>();
  const add = () => {
    items.unshift({
      id: items.length + 1,
      area: 'vinted_sync',
      source: 'marketplace_operations',
      code: 'network',
      severity: 'warning',
      accountLabel: 'Studio ' + (items.length + 1),
      occurredAt: new Date().toISOString(),
    });
    announce();
  };
  await page.route('**/rpc/platform_error_mark_seen', (route) => {
    for (const id of route.request().postDataJSON().p_ids) read.add(id);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/rpc/platform_error_events_summary', (route) =>
    route.fulfill({
      json: {
        openApplications: 2,
        openTickets: 1,
        hours: [],
        unseenIds: items.filter((i) => !read.has(i.id)).map((i) => i.id),
        vinted_sync: { lastDay: items.length, errorsLastDay: 0 },
      },
    }),
  );
  await page.route('**/rpc/platform_error_events_list', (route) => route.fulfill({ json: items }));
  await page.goto('/admin/overview');
  const header = page.locator('app-platform-dashboard-header');
  await expect(header.getByText('Live', { exact: true })).toBeVisible();
  await expect(page.getByText('Keine Meldungen', { exact: true })).toHaveCount(6);
  await header.getByRole('button', { name: 'Ton aus' }).click();
  await expect(header.getByRole('button', { name: 'Ton an' })).toBeVisible();
  add();
  const popup = header.locator('[aria-live] a');
  await expect(popup).toBeVisible();
  await expect(page.getByText('1 neu', { exact: true })).toBeVisible();
  await expect(page.getByText('Keine Meldungen', { exact: true })).toHaveCount(5);
  await popup.click();
  await expect(page.locator('[data-event-diagnosis]:visible')).toContainText('Nr. 1');
  await expect.poll(() => read.has(1)).toBe(true);
  await expect(header.getByText('Live', { exact: true })).toBeVisible();
  announce();
  await expect(header.getByRole('button', { name: 'Ton an' })).toBeVisible();
  add();
  const apply = page.getByRole('button', { name: 'Aktuelle Meldungen anzeigen' });
  await expect(apply).toBeVisible();
  await expect(page.locator('[data-event-diagnosis]:visible')).toContainText('Nr. 1');
  await apply.click();
  await expect(page.locator('[data-platform-error-table] tbody tr').first()).toContainText(
    'Studio 2',
  );
  await page.getByRole('button', { name: 'Treffer als gesehen markieren' }).click();
  await expect.poll(() => read.has(2)).toBe(true);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.locator('[data-platform-error-list]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await checkAxe(page, 'app-platform-error-log');
});
