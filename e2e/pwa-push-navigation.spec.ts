import {
  chromium,
  devices,
  expect,
  test,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { accountIds, mockMarketplace, workspaceId } from './support/marketplace-account-fixture';

const userId = '25000000-0000-4000-8000-000000000001';
const payload = {
  version: 1,
  eventId: '65000000-0000-4000-8000-000000000001',
  workspaceId,
  category: 'test',
  title: 'Flipbase',
  body: 'Eine Benachrichtigung ist verfügbar.',
  target: { kind: 'settings' },
};
async function backend(page: Page) {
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
    { origin: 'https://api.flipbase.de', userId },
  );
}
test('a valid closed-app entry opens its authorized settings target', async ({ page }) => {
  await backend(page);
  await page.goto(`/push/open?context=${encodeURIComponent(JSON.stringify(payload))}`);
  await expect(page).toHaveURL(/\/settings\/notifications$/);
  await expect(
    page.getByRole('heading', { name: 'Webhooks & Benachrichtigungen', exact: true }),
  ).toBeVisible();
});
test('a favorite notification leads straight to its chat without any intermediate card', async ({
  page,
}) => {
  await backend(page);
  const favoriteId = '85000000-0000-4000-8000-000000000001';
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = false;
  await page.route('**/rest/v1/marketplace_connections?*', (route) =>
    route.fulfill({ json: [{ id: accountIds[0], marketplace: 'vinted' }] }),
  );
  await page.route('**/rpc/marketplace_read_favorite_push_target', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      p_workspace_id: workspaceId,
      p_event_id: payload.eventId,
    });
    asked = true;
    await held;
    await route.fulfill({ json: favoriteId });
  });
  const favorite = {
    ...payload,
    category: 'favorite',
    target: { kind: 'vinted_favorites', connectionId: accountIds[0] },
  };
  await page.goto(`/push/open?context=${encodeURIComponent(JSON.stringify(favorite))}`);
  await expect.poll(() => asked).toBe(true);
  // Während der Prüfung: nur die Ladeanzeige, keine Karte und kein Hinweis zum Bestätigen.
  await expect(page.locator('app-push-entry')).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Benachrichtigungsziel' })).toHaveCount(0);
  release();
  await expect(page).toHaveURL(
    new RegExp(`/marketplaces/vinted/messages\\?.*favoriteId=${favoriteId}`),
  );
  await expect(page.locator('app-push-entry')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Benachrichtigungsziel' })).toHaveCount(0);
});
test('a push target without current workspace access stays closed', async ({ page }) => {
  await backend(page);
  await page.goto(
    `/push/open?context=${encodeURIComponent(JSON.stringify({ ...payload, workspaceId: '75000000-0000-4000-8000-000000000001' }))}`,
  );
  await expect(page.locator('app-push-entry [role="status"]')).toContainText(
    'keinen aktuellen Zugang',
  );
  await expect(page.getByRole('region', { name: 'Benachrichtigungsziel' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/push\/open/);
});
test('an arbitrary URL is rejected instead of becoming a notification destination', async ({
  page,
}) => {
  await backend(page);
  await page.goto(
    `/push/open?context=${encodeURIComponent(JSON.stringify({ ...payload, target: { kind: 'settings', url: 'https://example.com' } }))}`,
  );
  await expect(page.locator('app-push-entry [role="status"]')).toContainText('kein gültiges Ziel');
  await expect(
    page.locator('app-push-entry').getByRole('button', { name: 'Erneut prüfen' }),
  ).toBeDisabled();
});
test('a controller message preserves an open unsaved purchase @worker', async ({ page }) => {
  await backend(page);
  await page.goto('/purchases/new');
  await page.getByRole('button', { name: 'Eigenbeleg', exact: true }).click();
  await page.getByLabel('Verkäuferangabe, falls bekannt').fill('Offene Eingabe');
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await page.evaluate(
    (payload) =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', {
          source: navigator.serviceWorker.controller,
          data: { type: 'PWA_PUSH_OPEN', payload },
        }),
      ),
    payload,
  );
  await expect(page.getByRole('region', { name: 'Benachrichtigungsziel' })).toContainText(
    'offene Erfassung',
  );
  await expect(page).toHaveURL(/\/purchases\/new$/);
  await expect(page.getByLabel('Verkäuferangabe, falls bekannt')).toHaveValue('Offene Eingabe');
});

// getNotifications() enthält nur noch offene Meldungen. Chromium protokolliert die Anzeige selbst.
async function observeNotifications(cdp: CDPSession, origin: string) {
  const displayed = new Map<string, { title?: string; body?: string }>();
  cdp.on(
    'BackgroundService.backgroundServiceEventReceived',
    ({ backgroundServiceEvent: event }) => {
      if (event.eventName !== 'Notification displayed' || new URL(event.origin).origin !== origin)
        return;
      displayed.set(event.instanceId, {
        title: event.eventMetadata.find((field) => field.key === 'Title')?.value,
        body: event.eventMetadata.find((field) => field.key === 'Body')?.value,
      });
    },
  );
  await cdp.send('BackgroundService.startObserving', { service: 'notifications' });
  await cdp.send('BackgroundService.setRecording', {
    service: 'notifications',
    shouldRecord: true,
  });
  return displayed;
}

// Chromium sperrt Systemmeldungen im Inkognitokontext. Jedes Gerät erhält ein temporäres eigenes Profil.
const pushTest = test.extend<{ pushContext: BrowserContext }>({
  pushContext: async ({ baseURL }, use, testInfo) => {
    const mobile = testInfo.project.name === 'android-pwa-updates' ? devices['Pixel 7'] : {};
    const context = await chromium.launchPersistentContext('', {
      ...mobile,
      channel: 'chromium',
      headless: true,
      baseURL,
    });
    try {
      await context.grantPermissions(['notifications'], { origin: new URL(baseURL!).origin });
      await use(context);
    } finally {
      await context.close();
    }
  },
});

pushTest(
  'a favorite push updates the bell in an open tab without a click @worker',
  async ({ pushContext: context, baseURL }) => {
    const page = context.pages()[0]!;
    await backend(page);
    const favorite = {
      ...payload,
      category: 'favorite',
      title: 'Artikel wurde favorisiert · Vinted-Testkonto',
      body: 'Schneeanzug',
      target: { kind: 'vinted_favorites', connectionId: accountIds[0] },
    };
    const listing = {
      id: '7',
      connectionId: accountIds[0],
      accountName: 'Vinted-Testkonto',
      observedAt: new Date().toISOString(),
      read: false,
      listings: [
        { entryId: payload.eventId, title: 'Schneeanzug', previousFavorites: 0, favorites: 1 },
      ],
    };
    const items = [
      {
        ...listing,
        id: '6',
        read: true,
        listings: [{ ...listing.listings[0], entryId: accountIds[1], title: 'Schal' }],
      },
    ];
    await page.route('**/rpc/marketplace_read_favorite_notifications', (route) =>
      route.fulfill({
        json: { workspaceId, items, unreadCount: items.filter((item) => !item.read).length },
      }),
    );
    await page.route('**/rpc/marketplace_mark_favorite_notifications', (route) => {
      listing.read = true;
      return route.fulfill({ json: { ok: true } });
    });
    const initialFeed = page.waitForResponse('**/rpc/marketplace_read_favorite_notifications');
    const origin = new URL(baseURL!).origin;
    const cdp = await context.newCDPSession(page);
    const displayed = await observeNotifications(cdp, origin);
    let registrationId: string | undefined;
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const registration = registrations.find((entry) => entry.scopeURL === `${origin}/`);
      if (registration) registrationId = registration.registrationId;
    });
    await cdp.send('ServiceWorker.enable');
    await page.goto('/dashboard');
    await initialFeed;
    const bell = page.getByRole('button', { name: 'Benachrichtigungen', exact: true });
    await expect(bell).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await expect.poll(() => registrationId).toBeTruthy();

    items.unshift(listing);
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId: registrationId!,
      data: JSON.stringify(favorite),
    });
    await expect
      .poll(() => displayed.get(`flipbase-event-${favorite.eventId}`))
      .toEqual({ title: favorite.title, body: favorite.body });
    await expect(page.locator('[data-notification-bell]')).toHaveText('1', { timeout: 5000 });
    await bell.click();
    const menu = page.locator('#header-notification-menu');
    const incoming = menu.getByRole('link').filter({ hasText: 'Schneeanzug' });
    const read = menu.getByRole('link').filter({ hasText: 'Schal' });
    await expect(incoming).toBeVisible();
    for (const dark of [false, true]) {
      await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), dark);
      await expect(incoming).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(read).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await menu.getByRole('button', { name: 'Gelesen', exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(page.locator('[data-notification-bell]')).toHaveText('');
    await bell.click();
    await expect(incoming).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page).toHaveURL(/\/dashboard$/);
  },
);

pushTest(
  'a real second build receives push while waiting and after the last app window closes @worker',
  async ({ pushContext: context, request, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const page = context.pages()[0]!;
    const monitor = await context.newPage();
    const cdp = await context.newCDPSession(monitor);
    const activatedVersions = new Set<string>();
    const displayed = await observeNotifications(cdp, origin);
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      for (const version of versions)
        if (version.status === 'activated' && version.scriptURL === `${origin}/sw.js`)
          activatedVersions.add(version.versionId);
    });
    let registrationId: string | undefined;
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const registration = registrations.find(
        (item) => item.scopeURL === `${origin}/` && !item.isDeleted,
      );
      if (registration) registrationId = registration.registrationId;
    });
    await cdp.send('ServiceWorker.enable');
    await page.goto('/auth/login');
    await expect(page.locator('#app-startup')).toHaveCount(0);
    expect(await page.evaluate(() => Notification.permission)).toBe('granted');
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
    await expect.poll(() => registrationId).toBeTruthy();
    const deliver = async (
      eventId: string,
      category: string,
      target: object,
      title: string,
      sourceTitle = payload.title,
    ) => {
      await cdp.send('ServiceWorker.deliverPushMessage', {
        origin,
        registrationId: registrationId!,
        data: JSON.stringify({ ...payload, eventId, category, target, title: sourceTitle }),
      });
      await expect.poll(() => displayed.get(`flipbase-event-${eventId}`)?.title).toBe(title);
    };
    await request.post('/api/__pwa_test__/build?name=b');
    try {
      await page.evaluate(async () =>
        (await navigator.serviceWorker.getRegistration('/'))?.update(),
      );
      await expect(page.getByRole('button', { name: 'Jetzt aktualisieren' })).toBeVisible();
      await deliver(
        '65000000-0000-4000-8000-000000000002',
        'order',
        { kind: 'store_orders' },
        'Neue Bestellung',
      );
      await deliver(
        '65000000-0000-4000-8000-000000000004',
        'message',
        { kind: 'vinted_message', connectionId: workspaceId, conversationId: payload.eventId },
        'Artikel verkauft',
        'Artikel verkauft',
      );
      await page.close();
      await expect.poll(() => activatedVersions.size, { timeout: 30_000 }).toBe(2);
      expect(context.pages().map((tab) => tab.url())).toEqual(['about:blank']);
      await deliver(
        '65000000-0000-4000-8000-000000000003',
        'message',
        {
          kind: 'vinted_message',
          connectionId: workspaceId,
          conversationId: payload.eventId,
        },
        'Neue Marktplatznachricht',
      );
      expect(context.pages().map((tab) => tab.url())).toEqual(['about:blank']);
    } finally {
      await request.post('/api/__pwa_test__/build');
      await cdp.detach();
    }
  },
);

pushTest(
  'a real second build can wait while the active worker retries a rotated push subscription @worker',
  async ({ pushContext: context, request }) => {
    const page = context.pages()[0]!;
    await page.goto('/auth/login');
    await expect(page.locator('#app-startup')).toHaveCount(0);
    expect(await page.evaluate(() => Notification.permission)).toBe('granted');
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
    const worker = context.serviceWorkers()[0]!;
    await request.post('/api/__pwa_test__/build?name=b');
    try {
      await page.evaluate(async () =>
        (await navigator.serviceWorker.getRegistration('/'))?.update(),
      );
      await expect(page.getByRole('button', { name: 'Jetzt aktualisieren' })).toBeVisible();
      await checkPushRenewal(worker, 'available');
      await checkPushRenewal(worker, 'unavailable');
      await checkPushRenewal(worker, 'denied');
    } finally {
      await request.post('/api/__pwa_test__/build?name=a');
    }
  },
);

async function checkPushRenewal(
  worker: import('@playwright/test').Worker,
  sync: 'available' | 'unavailable' | 'denied',
) {
  const result = await worker.evaluate(async (sync) => {
    const scope = globalThis as unknown as { registration: ServiceWorkerRegistration };
    const old = {
      endpoint: 'https://fcm.googleapis.com/old',
      options: { applicationServerKey: new Uint8Array(65) },
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/old',
        keys: { auth: 'a'.repeat(22), p256dh: 'd'.repeat(87) },
      }),
    };
    const next = {
      endpoint: 'https://fcm.googleapis.com/new',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/new',
        keys: { auth: 'b'.repeat(22), p256dh: 'c'.repeat(87) },
      }),
    };
    const messages: unknown[] = [];
    const tags: string[] = [];
    const network = globalThis.fetch;
    let current: typeof old | typeof next = old;
    Object.defineProperty(scope.registration.pushManager, 'getSubscription', {
      configurable: true,
      // Beim Wechsel kann die Browserabfrage noch die bisherige Adresse liefern.
      value: async () => current,
    });
    Object.defineProperty(scope.registration, 'sync', {
      configurable: true,
      value:
        sync !== 'unavailable'
          ? {
              register: async (tag: string) => {
                if (sync === 'denied') throw new DOMException('Denied', 'NotAllowedError');
                tags.push(tag);
              },
            }
          : undefined,
    });
    globalThis.fetch = async (_url, init) => {
      messages.push(JSON.parse(String(init?.body)));
      if (messages.length === 1) throw new TypeError('offline');
      return Response.json({ deviceId: '45000000-0000-4000-8000-000000000001' });
    };
    const dispatch = async (type: string, fields: object) => {
      const tasks: Promise<void>[] = [];
      globalThis.dispatchEvent(
        Object.assign(new Event(type), fields, {
          waitUntil: (task: Promise<void>) => tasks.push(task),
        }),
      );
      await Promise.all(tasks);
    };
    try {
      await dispatch('pushsubscriptionchange', { oldSubscription: old, newSubscription: next });
      if (sync === 'available') {
        const stale = await dispatch('sync', { tag: tags[0] }).then(
          () => false,
          () => true,
        );
        if (!stale || messages.length !== 1) throw new Error('Altes Abo als erneuert bestätigt');
        current = next;
        await dispatch('sync', { tag: tags[0] });
        await dispatch('sync', { tag: tags[0] });
      }
      return { messages, tags };
    } finally {
      globalThis.fetch = network;
      Reflect.deleteProperty(scope.registration.pushManager, 'getSubscription');
      Reflect.deleteProperty(scope.registration, 'sync');
    }
  }, sync);
  expect(result.tags).toEqual(sync === 'available' ? ['flipbase-push-renewal'] : []);
  expect(result.messages).toHaveLength(2);
  expect(result.messages[1]).toEqual(result.messages[0]);
  expect(result.messages[1]).toMatchObject({
    oldAuth: 'a'.repeat(22),
    subscription: { endpoint: 'https://fcm.googleapis.com/new' },
  });
}
