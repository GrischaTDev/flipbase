import { chromium, devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mockMarketplace, workspaceId } from './support/marketplace-account-fixture';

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
test('a push target without current workspace access stays closed', async ({ page }) => {
  await backend(page);
  await page.goto(
    `/push/open?context=${encodeURIComponent(JSON.stringify({ ...payload, workspaceId: '75000000-0000-4000-8000-000000000001' }))}`,
  );
  await expect(page.locator('app-push-entry [role="status"]')).toContainText(
    'keinen aktuellen Zugang',
  );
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
  'a real second build receives push while waiting and after the last app window closes @worker',
  async ({ pushContext: context, request, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const page = context.pages()[0]!;
    const monitor = await context.newPage();
    const cdp = await context.newCDPSession(monitor);
    const activatedVersions = new Set<string>();
    const displayed = new Map<string, string>();
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      for (const version of versions)
        if (version.status === 'activated' && version.scriptURL === `${origin}/sw.js`)
          activatedVersions.add(version.versionId);
    });
    cdp.on(
      'BackgroundService.backgroundServiceEventReceived',
      ({ backgroundServiceEvent: event }) => {
        if (
          event.eventName === 'Notification displayed' &&
          new URL(event.origin).origin === origin
        ) {
          const title = event.eventMetadata.find((field) => field.key === 'Title')?.value;
          if (title) displayed.set(event.instanceId, title);
        }
      },
    );
    await cdp.send('BackgroundService.startObserving', { service: 'notifications' });
    await cdp.send('BackgroundService.setRecording', {
      service: 'notifications',
      shouldRecord: true,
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
    const deliver = async (eventId: string, category: string, target: object, title: string) => {
      await cdp.send('ServiceWorker.deliverPushMessage', {
        origin,
        registrationId: registrationId!,
        data: JSON.stringify({ ...payload, eventId, category, target }),
      });
      await expect.poll(() => displayed.get(`flipbase-event-${eventId}`)).toBe(title);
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
  'a background sync retries a rotated push subscription after a network failure @worker',
  async ({ pushContext: context }) => {
    const page = context.pages()[0]!;
    await page.goto('/auth/login');
    await expect(page.locator('#app-startup')).toHaveCount(0);
    expect(await page.evaluate(() => Notification.permission)).toBe('granted');
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
    const worker = context.serviceWorkers()[0]!;
    const result = await worker.evaluate(async () => {
      const scope = globalThis as unknown as {
        registration: ServiceWorkerRegistration & {
          sync: { register(tag: string): Promise<void> };
        };
      };
      const old = {
        endpoint: 'https://fcm.googleapis.com/old',
        options: { applicationServerKey: new Uint8Array(65) },
        toJSON: () => ({ keys: { auth: 'a'.repeat(22) } }),
      };
      const next = {
        toJSON: () => ({
          endpoint: 'https://fcm.googleapis.com/new',
          keys: { auth: 'b'.repeat(22), p256dh: 'c'.repeat(87) },
        }),
      };
      const messages: unknown[] = [];
      const tags: string[] = [];
      const network = globalThis.fetch;
      Object.defineProperty(scope.registration.pushManager, 'getSubscription', {
        configurable: true,
        value: async () => next,
      });
      Object.defineProperty(scope.registration.sync, 'register', {
        configurable: true,
        value: async (tag: string) => {
          tags.push(tag);
        },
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
        await dispatch('sync', { tag: tags[0] });
        await dispatch('sync', { tag: tags[0] });
        return { messages, tags };
      } finally {
        globalThis.fetch = network;
        Reflect.deleteProperty(scope.registration.pushManager, 'getSubscription');
        Reflect.deleteProperty(scope.registration.sync, 'register');
      }
    });
    expect(result.tags).toEqual(['flipbase-push-renewal']);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[1]).toEqual(result.messages[0]);
    expect(result.messages[1]).toMatchObject({
      oldAuth: 'a'.repeat(22),
      subscription: { endpoint: 'https://fcm.googleapis.com/new' },
    });
  },
);
