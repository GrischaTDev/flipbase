import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { WorkspaceService } from './workspace.service';
import { PwaService } from './pwa.service';
import { WebhookService } from './webhook.service';
import { WebPushApiService } from './web-push-api.service';
import { WebPushRevocationStoreService } from './web-push-revocation-store.service';
import { WebPushService } from './web-push.service';

const userId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const workspaceId = '33333333-3333-4333-8333-333333333333';
const token = `header.${btoa(JSON.stringify({ session_id: sessionId }))}.signature`;
let subscription: {
  toJSON: () => { endpoint: string; keys: { auth: string; p256dh: string } };
  unsubscribe: ReturnType<typeof vi.fn>;
} | null;
const settings = {
  enabled: true,
  publicKey: btoa(String.fromCharCode(...new Uint8Array(65).fill(4))),
  keyId: 'key1',
  binding: null,
  preferences: [],
  allowedCategories: ['order', 'connection'],
};
function setup() {
  const auth = {
    currentUser: signal({ id: userId }),
    session: signal({ user: { id: userId }, access_token: token }),
  };
  const workspace = { currentWorkspace: signal({ id: workspaceId }) };
  const api = {
    loadSettings: vi.fn(async () => settings),
    register: vi.fn(async (registration: { generationId: string }) => ({
      deviceId: registration.generationId,
      active: true,
    })),
    renewSubscription: vi.fn(async (): Promise<'active' | 'expired'> => 'active'),
    revokeBinding: vi.fn(async () => undefined),
    revoke: vi.fn(async () => undefined),
    savePreferences: vi.fn(async (): Promise<void> => undefined),
    sendTest: vi.fn(async () => undefined),
  };
  const subscriptionResult = {
    toJSON: () => ({
      endpoint: 'https://web.push.apple.com/test',
      keys: { auth: 'secret', p256dh: 'key' },
    }),
    unsubscribe: vi.fn(async () => true),
  };
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async () => {
      subscription = subscriptionResult;
      return subscriptionResult;
    }),
  };
  const registration = { active: {}, pushManager };
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, operation: () => Promise<unknown>) => operation() },
  });
  const sw = Object.assign(new EventTarget(), { getRegistration: vi.fn(async () => registration) });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  const requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
  vi.stubGlobal('Notification', { permission: 'default', requestPermission });
  Object.defineProperty(window, 'Notification', { configurable: true, value: Notification });
  TestBed.configureTestingModule({
    providers: [
      WebPushService,
      WebPushRevocationStoreService,
      { provide: WebPushApiService, useValue: api },
      { provide: AuthService, useValue: auth },
      { provide: WorkspaceService, useValue: workspace },
      { provide: PwaService, useValue: { swRegistered: signal(true), isStandalone: signal(true) } },
      { provide: WebhookService, useValue: { addNotification: vi.fn() } },
    ],
  });
  const service = TestBed.inject(WebPushService);
  TestBed.tick();
  return {
    service,
    api,
    auth,
    requestPermission,
    pushManager,
    workspace,
    registration,
    store: TestBed.inject(WebPushRevocationStoreService),
  };
}
beforeEach(() => {
  localStorage.clear();
  subscription = null;
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(window, 'PushManager');
  Reflect.deleteProperty(window, 'Notification');
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('Server-confirmed push devices', () => {
  it('repairs an expired address with the existing consent and category choices', async () => {
    const { service, api, store, requestPermission, pushManager } = setup();
    await service.refreshDevice();
    expect(await service.activateDevice()).toBe(true);
    const local = store.listBindings()[0]!;
    const previous = subscription!;
    const replacement = {
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/renewed',
        keys: { auth: 'new', p256dh: 'new-key' },
      }),
      unsubscribe: vi.fn(),
    };
    pushManager.subscribe.mockImplementationOnce(async () => {
      subscription = replacement;
      return replacement;
    });
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission });
    api.loadSettings.mockResolvedValue({
      ...settings,
      binding: {
        deviceId: local.generationId,
        active: false,
        subscriptionExpired: true,
        keyId: 'key1',
      },
      preferences: [{ workspaceId, categories: ['order'] }],
    } as unknown as typeof settings);
    api.renewSubscription.mockResolvedValueOnce('expired').mockResolvedValue('active');
    await service.refreshDevice();
    expect(previous.unsubscribe).toHaveBeenCalledOnce();
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(api.renewSubscription).toHaveBeenLastCalledWith(
      local.generationId,
      local.keyId,
      local.tokenHash,
      {
        endpoint: 'https://fcm.googleapis.com/renewed',
        auth: 'new',
        p256dh: 'new-key',
      },
    );
    expect(store.listBindings()[0]?.subscription.endpoint).toBe(
      'https://fcm.googleapis.com/renewed',
    );
    expect(service.categories()).toEqual(['order']);
    expect(service.isActive()).toBe(true);
    expect(api.savePreferences).toHaveBeenCalledTimes(1);
    expect(api.revoke).not.toHaveBeenCalled();
    api.loadSettings.mockResolvedValue({
      ...settings,
      binding: { deviceId: local.generationId, active: false, keyId: 'key1' },
    } as unknown as typeof settings);
    await service.refreshDevice();
    expect(service.isActive()).toBe(false);
    expect(api.renewSubscription).toHaveBeenCalledTimes(2);
  });

  describe('nach erneuter Anmeldung', () => {
    const nextSessionId = '44444444-4444-4444-8444-444444444444';
    const nextToken = `header.${btoa(JSON.stringify({ session_id: nextSessionId }))}.signature`;
    async function activateThenLogOut(categories = ['order']) {
      const context = setup();
      await context.service.refreshDevice();
      context.service.selectCategories(categories as never);
      expect(await context.service.activateDevice()).toBe(true);
      vi.stubGlobal('Notification', {
        permission: 'granted',
        requestPermission: context.requestPermission,
      });
      return context;
    }
    function logInAgain({ auth, store }: ReturnType<typeof setup>) {
      store.markForRevoke(userId);
      subscription = null;
      auth.session.set({ user: { id: userId }, access_token: nextToken });
      TestBed.tick();
    }

    it('schaltet Push mit der bisherigen Auswahl ohne Klick wieder ein', async () => {
      const context = await activateThenLogOut();
      logInAgain(context);
      await vi.waitFor(() => expect(context.service.deviceStatus()).toBe('active'));
      expect(context.requestPermission).toHaveBeenCalledOnce();
      expect(context.api.register).toHaveBeenCalledTimes(2);
      expect(context.api.savePreferences).toHaveBeenLastCalledWith(
        expect.any(String),
        workspaceId,
        ['order'],
      );
      expect(context.store.listBindings()).toMatchObject([
        { sessionId: nextSessionId, state: 'active' },
      ]);
    });

    it('lässt bewusst ausgeschaltetes Push aus', async () => {
      const context = await activateThenLogOut();
      expect(await context.service.deactivateDevice()).toBe(true);
      logInAgain(context);
      await vi.waitFor(() => expect(context.service.deviceStatus()).toBe('ready'));
      expect(context.api.register).toHaveBeenCalledOnce();
    });

    it('stellt nichts für ein anderes Konto auf demselben Gerät her', async () => {
      const context = await activateThenLogOut();
      context.auth.currentUser.set({ id: '55555555-5555-4555-8555-555555555555' });
      logInAgain(context);
      await vi.waitFor(() => expect(context.service.deviceStatus()).toBe('ready'));
      expect(context.api.register).toHaveBeenCalledOnce();
    });

    it('bleibt nach einem Fehlschlag von Hand aktivierbar', async () => {
      const context = await activateThenLogOut();
      context.pushManager.subscribe.mockRejectedValueOnce(new Error('offline'));
      logInAgain(context);
      await vi.waitFor(() => expect(context.service.deviceStatus()).toBe('ready'));
      expect(context.service.canActivate()).toBe(true);
      expect(context.service.categories()).toEqual(['order']);
      expect(context.api.register).toHaveBeenCalledOnce();
      expect(await context.service.activateDevice()).toBe(true);
    });
  });
  it('keeps a confirmed subscription across worker updates and an incomplete session restore', async () => {
    const { service, api, store, auth, requestPermission, pushManager } = setup();
    await service.refreshDevice();
    expect(await service.activateDevice()).toBe(true);
    const binding = store.listBindings()[0]!;
    api.loadSettings.mockResolvedValue({
      ...settings,
      binding: { deviceId: binding.generationId, active: true, keyId: 'key1' },
      preferences: [{ workspaceId, categories: ['order'] }],
    } as unknown as typeof settings);
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission });
    auth.session.set({ user: { id: userId }, access_token: '' });
    await service.refreshDevice();
    auth.session.set({ user: { id: userId }, access_token: token });
    navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
    await service.refreshDevice();
    expect(service.isActive()).toBe(true);
    expect(store.listBindings()[0]?.generationId).toBe(binding.generationId);
    expect(api.revokeBinding).not.toHaveBeenCalled();
    expect(api.renewSubscription).not.toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(subscription?.unsubscribe).not.toHaveBeenCalled();
  });

  it('finishes an in-flight registration when the worker or the token of the same session refreshes', async () => {
    const { service, api, store, auth } = setup();
    await service.refreshDevice();
    api.register.mockImplementationOnce(async ({ generationId }) => {
      auth.session.set({
        user: { id: userId },
        access_token: token.replace('signature', 'refreshed'),
      });
      TestBed.inject(PwaService).swRegistered.set(false);
      TestBed.tick();
      window.dispatchEvent(new StorageEvent('storage', { key: 'flipbase_push_installation' }));
      return { deviceId: generationId, active: true };
    });
    expect(await service.activateDevice()).toBe(true);
    expect(store.listBindings()[0]?.state).toBe('active');
    expect(api.revokeBinding).not.toHaveBeenCalled();
    expect(api.savePreferences).toHaveBeenCalledOnce();
  });

  it('offers the initial selection again after registration without any confirmed preferences', async () => {
    const { service, api } = setup();
    api.loadSettings.mockResolvedValue({
      ...settings,
      binding: { deviceId: '44444444-4444-4444-8444-444444444444', active: true, keyId: 'key1' },
    } as unknown as typeof settings);

    await service.refreshDevice();

    expect(service.isActive()).toBe(false);
    expect(service.categories()).toEqual(settings.allowedCategories);
  });

  it('does not enable categories automatically when a registered device changes workspace', async () => {
    const { service, api } = setup();
    api.loadSettings.mockResolvedValue({
      ...settings,
      binding: { deviceId: '44444444-4444-4444-8444-444444444444', active: true, keyId: 'key1' },
      preferences: [{ workspaceId: '55555555-5555-4555-8555-555555555555', categories: ['order'] }],
    } as unknown as typeof settings);

    await service.refreshDevice();

    expect(service.categories()).toEqual([]);
  });

  it('does not offer activation for a workspace without permitted categories', async () => {
    const { service, api, pushManager } = setup();
    api.loadSettings.mockResolvedValue({ ...settings, allowedCategories: [] });
    await service.refreshDevice();

    expect(service.canActivate()).toBe(false);
    expect(service.deviceMessage()).toContain('Konto');
    expect(await service.activateDevice()).toBe(false);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(api.register).not.toHaveBeenCalled();
  });

  it('stops activation before registration when workspace permission was withdrawn', async () => {
    const { service, api, pushManager } = setup();
    await service.refreshDevice();
    api.loadSettings.mockResolvedValue({ ...settings, allowedCategories: [] });

    expect(await service.activateDevice()).toBe(false);
    expect(service.deviceStatus()).toBe('disabled');
    expect(service.deviceMessage()).toContain('Konto');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(api.register).not.toHaveBeenCalled();
  });

  it('shows the iPad installation requirement without querying an unsupported browser subscription', async () => {
    const { service, pushManager } = setup();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPad)');
    TestBed.inject(PwaService).isStandalone.set(false);
    pushManager.getSubscription.mockRejectedValue(
      new DOMException('Push needs a home app', 'NotSupportedError'),
    );
    await service.refreshDevice();
    expect(service.deviceStatus()).toBe('home_app_required');
    expect(pushManager.getSubscription).not.toHaveBeenCalled();
    expect(service.canActivate()).toBe(false);
  });
  it('reactivates a visible edited selection after stored categories lose permission', async () => {
    const { service, api } = setup();
    api.loadSettings.mockResolvedValue({
      ...settings,
      binding: { deviceId: '44444444-4444-4444-8444-444444444444', active: false, keyId: 'key1' },
      preferences: [{ workspaceId, categories: ['order', 'favorite'] }],
    } as unknown as typeof settings);
    await service.refreshDevice();
    expect(service.categories()).toEqual(['order']);
    expect(service.deviceMessage()).toContain('geändert');
    service.selectCategories(['order', 'connection']);
    expect(service.categories()).toEqual(['order', 'connection']);
    expect(await service.activateDevice()).toBe(true);
    expect(api.savePreferences).toHaveBeenLastCalledWith(expect.any(String), workspaceId, [
      'order',
      'connection',
    ]);
  });
  it('reconciles a dirty draft on permission downgrade without selecting newly available categories', async () => {
    const { service, api } = setup();
    api.loadSettings.mockResolvedValue({
      ...settings,
      allowedCategories: ['order', 'favorite'],
    } as typeof settings);
    await service.refreshDevice();
    service.selectCategories(['favorite']);
    api.loadSettings.mockResolvedValue(settings);
    await service.refreshDevice();
    expect(service.allowedCategories()).toEqual(['order', 'connection']);
    expect(service.categories()).toEqual([]);
    service.selectCategories(['connection']);
    expect(await service.activateDevice()).toBe(true);
    expect(api.savePreferences).toHaveBeenLastCalledWith(expect.any(String), workspaceId, [
      'connection',
    ]);
  });
  it('shows permission changes during activation and requires renewed explicit confirmation', async () => {
    const { service, api, requestPermission } = setup();
    api.loadSettings.mockResolvedValue({
      ...settings,
      allowedCategories: ['order', 'favorite'],
    } as typeof settings);
    await service.refreshDevice();
    service.selectCategories(['order', 'favorite']);
    requestPermission.mockImplementationOnce(async () => {
      api.loadSettings.mockResolvedValue(settings);
      return 'granted';
    });
    expect(await service.activateDevice()).toBe(false);
    expect(api.register).not.toHaveBeenCalled();
    expect(api.savePreferences).not.toHaveBeenCalled();
    expect(service.allowedCategories()).toEqual(['order', 'connection']);
    expect(service.categories()).toEqual(['order']);
    expect(service.canActivate()).toBe(true);
    expect(await service.activateDevice()).toBe(true);
    expect(api.savePreferences).toHaveBeenLastCalledWith(expect.any(String), workspaceId, [
      'order',
    ]);
  });
  it('keeps an explicitly empty draft when permissions gain another category', async () => {
    const { service, api } = setup();
    await service.refreshDevice();
    service.selectCategories([]);
    api.loadSettings.mockResolvedValue({
      ...settings,
      allowedCategories: ['order', 'connection', 'favorite'],
    } as typeof settings);
    await service.refreshDevice();
    expect(service.categories()).toEqual([]);
    expect(await service.activateDevice()).toBe(true);
    expect(api.savePreferences).toHaveBeenLastCalledWith(expect.any(String), workspaceId, []);
  });
  it('preserves a visible draft when the initial worker registration completes', async () => {
    const { service } = setup();
    await service.refreshDevice();
    service.selectCategories(['order']);
    const pwa = TestBed.inject(PwaService);
    pwa.swRegistered.set(false);
    TestBed.tick();
    await service.refreshDevice();
    pwa.swRegistered.set(true);
    TestBed.tick();
    await service.refreshDevice();
    expect(service.categories()).toEqual(['order']);
  });
  it('reacts to first worker activation without installation or a refresh click', async () => {
    const { service, registration } = setup();
    const worker = Object.assign(new EventTarget(), { state: 'installing' });
    Object.assign(registration, { active: null, installing: worker });
    await service.refreshDevice();
    expect(service.canActivate()).toBe(false);
    Object.assign(registration, { active: worker });
    worker.state = 'activated';
    worker.dispatchEvent(new Event('statechange'));
    expect(service.canActivate()).toBe(true);
  });
  it('keeps preactivation edits through refresh, a failed preference write and retry', async () => {
    const { service, api } = setup();
    await service.refreshDevice();
    service.selectCategories(['order']);
    await service.refreshDevice();
    expect(service.categories()).toEqual(['order']);
    api.savePreferences.mockRejectedValueOnce(new Error('offline'));
    expect(await service.activateDevice()).toBe(false);
    await service.refreshDevice();
    expect(service.categories()).toEqual(['order']);
    expect(service.isActive()).toBe(false);
    expect(await service.activateDevice()).toBe(true);
    expect(api.savePreferences).toHaveBeenLastCalledWith(expect.any(String), workspaceId, [
      'order',
    ]);
  });
  it('rejects a changed session before registration even when the user stays the same', async () => {
    const { service, api, auth, requestPermission } = setup();
    await service.refreshDevice();
    requestPermission.mockImplementationOnce(async () => {
      auth.session.set({
        user: { id: userId },
        access_token: `header.${btoa(JSON.stringify({ session_id: workspaceId }))}.signature`,
      });
      return 'granted';
    });
    expect(await service.activateDevice()).toBe(false);
    expect(api.register).not.toHaveBeenCalled();
    expect(api.savePreferences).not.toHaveBeenCalled();
  });
  it.each([{ categories: [] }, { categories: ['order'] }])(
    'preserves an existing saved selection $categories without enabling new categories',
    async ({ categories }) => {
      const { service, api } = setup();
      api.loadSettings.mockResolvedValue({
        ...settings,
        preferences: [{ workspaceId, categories }],
      } as typeof settings);
      await service.refreshDevice();
      expect(service.categories()).toEqual(categories);
      expect(await service.activateDevice()).toBe(true);
      expect(api.savePreferences).toHaveBeenCalledWith(expect.any(String), workspaceId, categories);
    },
  );
  it('supports secure Windows browser push without installation', async () => {
    const { service } = setup();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows Chrome');
    const pwa = TestBed.inject(PwaService);
    pwa.isStandalone.set(false);
    await service.refreshDevice();
    expect(service.canActivate()).toBe(true);
  });
  it('requires the actual iPad home app even when installation was remembered', async () => {
    const { service } = setup();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPad Safari');
    TestBed.inject(PwaService).isStandalone.set(false);
    await service.refreshDevice();
    expect(service.deviceStatus()).toBe('home_app_required');
    expect(service.canActivate()).toBe(false);
  });
  it('shows initial available categories and confirms them before activation', async () => {
    const { service, api, store } = setup();
    await service.refreshDevice();
    expect(service.categories()).toEqual(['order', 'connection']);
    expect(await service.activateDevice()).toBe(true);
    expect(api.savePreferences).toHaveBeenCalledWith(
      store.listBindings()[0]?.generationId,
      workspaceId,
      ['order', 'connection'],
    );
  });
  it('keeps the visible choice on preference failure and retries without claiming active', async () => {
    const { service, api } = setup();
    await service.refreshDevice();
    api.savePreferences.mockRejectedValueOnce(new Error('offline'));
    expect(await service.activateDevice()).toBe(false);
    expect(service.isActive()).toBe(false);
    expect(service.categories()).toEqual(['order', 'connection']);
    expect(await service.activateDevice()).toBe(true);
    expect(service.categories()).toEqual(['order', 'connection']);
  });
  it('does not register after workspace changes during permission', async () => {
    const { service, api, workspace, requestPermission } = setup();
    await service.refreshDevice();
    requestPermission.mockImplementationOnce(async () => {
      workspace.currentWorkspace.set({ id: '55555555-5555-4555-8555-555555555555' });
      return 'granted';
    });
    expect(await service.activateDevice()).toBe(false);
    expect(api.register).not.toHaveBeenCalled();
    expect(api.savePreferences).not.toHaveBeenCalled();
  });
  it('requests permission immediately and never registers a denied subscription', async () => {
    const { service, api, requestPermission, pushManager } = setup();
    await service.refreshDevice();
    requestPermission.mockResolvedValueOnce('denied');
    const activating = service.activateDevice();
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(api.register).not.toHaveBeenCalled();
    expect(await activating).toBe(false);
    expect(service.deviceStatus()).toBe('denied');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });
  it('never sends registration when the capability cannot be persisted', async () => {
    const { service, api, store } = setup();
    await service.refreshDevice();
    vi.spyOn(store, 'prepare').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    expect(await service.activateDevice()).toBe(false);
    expect(api.register).not.toHaveBeenCalled();
    expect(subscription?.unsubscribe).toHaveBeenCalled();
    expect(service.isActive()).toBe(false);
  });
  it('retries a lost response with exactly the same persisted registration', async () => {
    const { service, api, store } = setup();
    await service.refreshDevice();
    api.register.mockRejectedValueOnce(new Error('response lost'));
    expect(await service.activateDevice()).toBe(false);
    expect(service.deviceStatus()).toBe('pending');
    expect(service.canDeactivate()).toBe(true);
    expect(store.listBindings()[0]?.state).toBe('prepared');
    expect(await service.activateDevice()).toBe(true);
    expect(api.register.mock.calls[0]).toEqual(api.register.mock.calls[1]);
    expect(service.isActive()).toBe(true);
    expect(service.categories()).toEqual(['order', 'connection']);
    expect(await service.sendTestNotification()).toBe(true);
    expect(api.sendTest).toHaveBeenCalledWith(store.listBindings()[0]?.generationId, workspaceId);
  });
  it('does not claim activation after the local confirmation fails', async () => {
    const { service, store } = setup();
    await service.refreshDevice();
    vi.spyOn(store, 'confirm').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(await service.activateDevice()).toBe(false);
    expect(service.isActive()).toBe(false);
    expect(service.deviceStatus()).toBe('pending');
  });
  it('reports unsupported when a worker exists without a PushManager', async () => {
    const { service, registration } = setup();
    Reflect.deleteProperty(window, 'PushManager');
    Reflect.deleteProperty(registration, 'pushManager');
    await service.refreshDevice();
    expect(service.deviceStatus()).toBe('unsupported');
  });
  it('loads the authenticated binding and recovers a corrupt local capability only after revocation', async () => {
    const { service, api, store } = setup();
    const generationId = '44444444-4444-4444-8444-444444444444';
    localStorage.setItem(`flipbase_push_binding:${generationId}`, '{broken');
    await service.refreshDevice();
    expect(api.loadSettings).toHaveBeenCalled();
    expect(service.canDeactivate()).toBe(true);
    api.revoke.mockRejectedValueOnce(new Error('offline'));
    await expect(service.deactivateDevice()).rejects.toThrow('offline');
    expect(store.corruptedGenerationIds()).toEqual([generationId]);
    expect(await service.deactivateDevice()).toBe(true);
    expect(store.corruptedGenerationIds()).toEqual([]);
  });
  it('refreshes the new workspace after an in-flight preference confirmation', async () => {
    const { service, api, workspace } = setup();
    await service.refreshDevice();
    expect(await service.activateDevice()).toBe(true);
    let resolveSave: (() => void) | undefined;
    api.savePreferences.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const saving = service.saveCategories(['order']);
    workspace.currentWorkspace.set({ id: '55555555-5555-4555-8555-555555555555' });
    TestBed.tick();
    expect(service.isActive()).toBe(false);
    resolveSave?.();
    expect(await saving).toBe(false);
    await service.refreshDevice();
    expect(api.loadSettings).toHaveBeenLastCalledWith(
      expect.any(String),
      workspace.currentWorkspace().id,
    );
    expect(service.serverSettings()).not.toBeNull();
  });
  it('rechecks the server under the shared lock and reuses a generation activated by another tab', async () => {
    const { service, api, store } = setup();
    await service.refreshDevice();
    const other = TestBed.runInInjectionContext(() => new WebPushService());
    TestBed.tick();
    await other.refreshDevice();
    let queue = Promise.resolve();
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, operation: () => Promise<unknown>) => {
          const result = queue.then(operation);
          queue = result.then(
            () => undefined,
            () => undefined,
          );
          return result;
        },
      },
    });
    let serverBinding: { deviceId: string; active: boolean; keyId: string } | null = null;
    api.loadSettings.mockImplementation(
      async () =>
        ({
          ...settings,
          binding: serverBinding,
          preferences: serverBinding ? [{ workspaceId, categories: ['order', 'connection'] }] : [],
        }) as typeof settings,
    );
    api.register.mockImplementation(async (registration) => {
      serverBinding = { deviceId: registration.generationId, active: true, keyId: 'key1' };
      return serverBinding;
    });
    expect(await Promise.all([service.activateDevice(), other.activateDevice()])).toEqual([
      true,
      true,
    ]);
    expect(api.register).toHaveBeenCalledOnce();
    expect(store.listBindings()).toHaveLength(1);
    window.dispatchEvent(new StorageEvent('storage', { key: 'flipbase_push_binding:changed' }));
    await service.refreshDevice();
    expect(service.isActive()).toBe(true);
  });
});
