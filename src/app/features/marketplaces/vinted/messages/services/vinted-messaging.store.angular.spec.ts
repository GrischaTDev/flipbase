import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import { ConfirmDialogService } from '../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { VintedLocalExtensionStore } from '../../accounts/services/vinted-local-extension.store';
import { VintedLocalExtensionBridge } from '../../accounts/services/vinted-local-extension-bridge';
import { VintedMessagingApiService } from './vinted-messaging-api.service';
import { VintedMessagingStore } from './vinted-messaging.store';
import type { LocalQueuedMessage } from '../../../shared/models/marketplace-read.models';
const scope = { workspaceId: 'workspace', connectionId: 'account' };
const conversationId = '00000000-0000-4000-8000-000000000003';
describe('Vinted-Versandzustand', () => {
  let store: VintedMessagingStore;
  let api: {
    enqueue: ReturnType<typeof vi.fn>;
    read: ReturnType<typeof vi.fn>;
    retry: ReturnType<typeof vi.fn>;
    readPermission: ReturnType<typeof vi.fn>;
    approveCloud: ReturnType<typeof vi.fn>;
    revokeCloud: ReturnType<typeof vi.fn>;
  };
  let confirm: ReturnType<typeof vi.fn>;
  let approve: ReturnType<typeof vi.fn>;
  let binding: ReturnType<typeof signal<{ messagesSend: boolean }>>;
  let connectionSendSupported: ReturnType<typeof signal<boolean>>;
  let user: ReturnType<typeof signal<{ id: string } | null>>;
  let account: ReturnType<typeof signal<object | null>>;
  let canUseBrowserProfile: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    TestBed.resetTestingModule();
    binding = signal({ messagesSend: false });
    connectionSendSupported = signal(true);
    canUseBrowserProfile = vi.fn().mockReturnValue(true);
    user = signal<{ id: string } | null>({ id: 'user' });
    account = signal<object | null>({ ...scope, executionMode: 'local', status: 'connected' });
    api = {
      retry: vi.fn(),
      readPermission: vi
        .fn()
        .mockResolvedValue({ executionMode: 'cloud', allowed: false, authorizationVersion: 0 }),
      approveCloud: vi
        .fn()
        .mockResolvedValue({ executionMode: 'cloud', allowed: true, authorizationVersion: 1 }),
      revokeCloud: vi
        .fn()
        .mockResolvedValue({ executionMode: 'cloud', allowed: false, authorizationVersion: 2 }),
      read: vi.fn().mockResolvedValue([]),
      enqueue: vi.fn().mockImplementation(async (_scope, _conversation, id, text) => ({
        id: 'queued',
        requestId: id,
        conversationId,
        text,
        state: 'queued',
      })),
    };
    confirm = vi.fn().mockResolvedValue(true);
    approve = vi.fn().mockImplementation(async () => {
      binding.set({ messagesSend: true });
      return true;
    });
    TestBed.configureTestingModule({
      providers: [
        VintedMessagingStore,
        { provide: AuthService, useValue: { currentUser: user } },
        { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'workspace' }) } },
        {
          provide: MarketplaceAccountStore,
          useValue: {
            selectedConnection: account,
            selectedConversationId: signal(conversationId),
            canManage: signal(true),
          },
        },
        {
          provide: VintedLocalExtensionStore,
          useValue: {
            binding,
            messagesAllowed: signal(true),
            hasValidBinding: () => true,
            canUseBrowserProfile,
            connectionSendSupported,
            busy: signal(false),
            error: signal(null),
            approveSend: approve,
          },
        },
        {
          provide: VintedLocalExtensionBridge,
          useValue: { request: vi.fn().mockResolvedValue({}) },
        },
        { provide: VintedMessagingApiService, useValue: api },
        { provide: ConfirmDialogService, useValue: { frage: confirm } },
      ],
    });
    store = TestBed.inject(VintedMessagingStore);
  });
  it('erlaubt den lokalen Versand beim bewussten Senden ohne weiteren Dialog und zeigt danach nur wartend', async () => {
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(store.messages()[0].state).toBe('queued');
  });
  it('liest den gespeicherten Bildversand gleich nach Abschluss in der Erweiterung', async () => {
    const attachment = { name: 'test.png', mimeType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
    const queued = { id: 'image-send', conversationId, attachment, state: 'queued' };
    const sent = { ...queued, externalMessageId: '81', state: 'sent' };
    const request = vi.mocked(TestBed.inject(VintedLocalExtensionBridge).request);
    let finish: (result: unknown) => void = () => undefined;
    request.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    api.enqueue.mockResolvedValue(queued);
    TestBed.tick();
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, '', attachment)).toBe(true);
    expect(store.messages()).toEqual([queued]);
    api.read.mockResolvedValue([sent]);
    finish({ outcome: 'sent' });
    await vi.waitFor(() => expect(store.messages()).toEqual([sent]));
  });
  it('blendet genau einen unklaren Bildversand für denselben Nutzer auch nach dem Neuladen aus', async () => {
    const image = {
      id: 'dismissed-image',
      requestId: 'image-request',
      conversationId,
      text: null,
      state: 'outcome_unknown',
      createdAt: '2026-11-24T12:00:00Z',
      updatedAt: '2026-11-24T12:00:05Z',
      externalMessageId: null,
      errorCode: 'reply_unconfirmed',
      attachment: { name: 'test.png', mimeType: 'image/png' },
    } satisfies LocalQueuedMessage;
    const second = { ...image, id: 'second-image' };
    api.read.mockResolvedValue([image, second]);
    try {
      TestBed.tick();
      await vi.waitFor(() => expect(store.messages()).toEqual([image, second]));
      store.dismissUnconfirmedImage(image.id);
      expect(store.messages()).toEqual([second]);
      user.set({ id: 'other-user' });
      TestBed.tick();
      await vi.waitFor(() => expect(store.messages()).toEqual([image, second]));
      user.set({ id: 'user' });
      TestBed.tick();
      await vi.waitFor(() => expect(store.messages()).toEqual([second]));
      expect(api.retry).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem(
        `flipbase:vinted:dismissed-image-sends:${JSON.stringify([
          'user',
          scope.workspaceId,
          scope.connectionId,
          'local',
          null,
          conversationId,
        ])}`,
      );
    }
  });
  it('erlaubt Cloudversand beim bewussten Senden ohne weiteren Dialog und weckt keine Erweiterung', async () => {
    account.set({
      ...scope,
      executionMode: 'cloud',
      status: 'connected',
      externalAccountId: '123',
    });
    canUseBrowserProfile.mockReturnValue(false);
    await store.load(scope, conversationId);
    api.readPermission.mockResolvedValue({
      executionMode: 'cloud',
      allowed: true,
      authorizationVersion: 1,
    });
    expect(await store.send(scope, conversationId, 'Cloudnachricht', null)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(api.approveCloud).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(TestBed.inject(VintedLocalExtensionBridge).request).not.toHaveBeenCalled();
    expect(store.messages()[0].state).toBe('queued');
  });
  it('verwirft eine verspätete Cloudfreigabe nach Betriebswechsel', async () => {
    account.set({
      ...scope,
      executionMode: 'cloud',
      status: 'connected',
      externalAccountId: '123',
    });
    let finish: ((permission: object) => void) | undefined;
    await store.load(scope, conversationId);
    api.readPermission.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const readCount = api.readPermission.mock.calls.length;
    const sending = store.send(scope, conversationId, 'Hallo', null);
    await vi.waitFor(() => expect(api.readPermission).toHaveBeenCalledTimes(readCount + 1));
    account.set({
      ...scope,
      executionMode: 'local',
      status: 'connected',
      externalAccountId: '123',
    });
    finish?.({ executionMode: 'cloud', allowed: true, authorizationVersion: 1 });
    expect(await sending).toBe(false);
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  it('sendet bei einer ungültigen Cloudberechtigung nichts', async () => {
    account.set({
      ...scope,
      executionMode: 'cloud',
      status: 'connected',
      externalAccountId: '123',
    });
    api.readPermission.mockResolvedValue({
      executionMode: 'local',
      allowed: true,
      authorizationVersion: 1,
    });
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(false);
    expect(api.approveCloud).not.toHaveBeenCalled();
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  it('reiht für eine alte Erweiterung ohne früheren Versandschalter keinen steckenden Auftrag ein', async () => {
    connectionSendSupported.set(false);
    await store.load(scope, conversationId);
    expect(store.canSend()).toBe(false);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(false);
    expect(api.enqueue).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
  });

  it('lässt bestehenden Versand mit einer älteren Erweiterung und vorhandener Unterstützung weiter zu', async () => {
    connectionSendSupported.set(false);
    binding.set({ messagesSend: true });
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(true);
    expect(api.enqueue).toHaveBeenCalledOnce();
    expect(approve).not.toHaveBeenCalled();
  });

  it('reiht einen lokalen Text ohne extra Versandfreigabe ein', async () => {
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect(api.enqueue).toHaveBeenCalledOnce();
  });
  it('erteilt beim Öffnen eines Gesprächs keine Versandfreigabe', async () => {
    await store.load(scope, conversationId);
    expect(approve).not.toHaveBeenCalled();
    expect(api.approveCloud).not.toHaveBeenCalled();
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  it('reiht ein bewusst gesendetes Bild ohne separate Versandfreigabe ein', async () => {
    const attachment = { name: 'photo.png', mimeType: 'image/png' as const, base64: 'aGVsbG8=' };
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, '', attachment)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(api.enqueue).toHaveBeenCalledWith(
      scope,
      conversationId,
      expect.any(String),
      '',
      attachment,
    );
  });
  it('legt nach abgelehnter Cloudfreigabe keinen Auftrag an', async () => {
    account.set({
      ...scope,
      executionMode: 'cloud',
      status: 'connected',
      externalAccountId: '123',
    });
    api.readPermission.mockResolvedValue({
      executionMode: 'cloud',
      allowed: false,
      authorizationVersion: 1,
    });
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(false);
    expect(api.approveCloud).not.toHaveBeenCalled();
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  it('reiht mit einer fremden Profilbindung trotz gespeichertem Versandrecht nichts ein', async () => {
    binding.set({ messagesSend: true });
    canUseBrowserProfile.mockReturnValue(false);
    await store.load(scope, conversationId);
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(false);
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  it('verwendet nach verlorener Serverantwort dieselbe Anfrage-ID', async () => {
    binding.set({ messagesSend: true });
    await store.load(scope, conversationId);
    api.enqueue.mockRejectedValueOnce(new Error('network'));
    await store.send(scope, conversationId, 'Hallo', null);
    await store.send(scope, conversationId, 'Hallo', null);
    expect(api.enqueue.mock.calls[0][2]).toBe(api.enqueue.mock.calls[1][2]);
  });
  it('überschreibt einen neu eingereihten Auftrag nicht mit einem älteren Read', async () => {
    binding.set({ messagesSend: true });
    let finish: ((messages: unknown[]) => void) | undefined;
    api.read.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const reading = store.load(scope, conversationId);
    await store.send(scope, conversationId, 'Hallo', null);
    finish?.([]);
    await reading;
    expect(store.messages()).toHaveLength(1);
  });
  it('reiht den Rest nach Chatwechsel ohne doppelte Anfrage ein und meldet einen Abbruch', async () => {
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    const image = { name: 'a.png', mimeType: 'image/png' as const, base64: 'aGVsbG8=' };
    await store.load(scope, conversationId);
    api.enqueue.mockRejectedValueOnce(new Error('network'));
    expect(await store.send(scope, conversationId, '', image)).toBe(false);
    account.set({ ...scope, connectionId: 'other', executionMode: 'local', status: 'connected' });
    TestBed.tick();
    const remaining = [image, { ...image, name: 'b.png' }].map((attachment) => ({
      text: '',
      attachment,
    }));
    await store.sendRemaining(scope, conversationId, remaining);
    expect(api.enqueue).toHaveBeenCalledTimes(3);
    expect(api.enqueue.mock.calls[1][2]).toBe(api.enqueue.mock.calls[0][2]);
    expect(api.enqueue.mock.calls[2][4]).toEqual(remaining[1].attachment);
    expect(store.messages()).toEqual([]);
    expect(error).not.toHaveBeenCalled();
    api.enqueue.mockRejectedValueOnce(new Error('network'));
    await store.sendRemaining(scope, conversationId, remaining);
    expect(api.enqueue).toHaveBeenCalledTimes(4);
    expect(error).toHaveBeenCalledOnce();
  });
  it('sendet nach Kontowechsel nicht über den veralteten Chat', async () => {
    await store.load(scope, conversationId);
    account.set({ ...scope, connectionId: 'other' });
    expect(await store.send(scope, conversationId, 'Hallo', null)).toBe(false);
    expect(api.enqueue).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
  });
  it('verwirft einen verspäteten Verlauf nach Abmeldung', async () => {
    let finish: ((messages: unknown[]) => void) | undefined;
    api.read.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const loading = store.load(scope, conversationId);
    user.set(null);
    finish?.([{ state: 'queued' }]);
    await loading;
    expect(store.messages()).toEqual([]);
  });
  it('entfernt einen Ladefehler nach erfolgreicher erneuter Prüfung', async () => {
    api.read.mockRejectedValueOnce(new Error('network'));
    await store.load(scope, conversationId);
    expect(store.error()).toContain('nicht geladen');
    await store.load(scope, conversationId);
    expect(store.error()).toBeNull();
  });
  it('lädt das neue Konto während eine alte Anfrage noch läuft', async () => {
    let finish: ((messages: unknown[]) => void) | undefined;
    api.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const oldRead = store.load(scope, conversationId);
    const nextScope = { ...scope, connectionId: 'other' };
    account.set({ ...nextScope, executionMode: 'local', status: 'connected' });
    await store.load(nextScope, conversationId);
    expect(api.read).toHaveBeenCalledTimes(2);
    finish?.([{ state: 'queued' }]);
    await oldRead;
    expect(store.messages()).toEqual([]);
  });
  it('lädt die Cloud-Freigabe nach einem vor dem Kontexteffekt begonnenen Abruf', async () => {
    account.set({
      ...scope,
      executionMode: 'cloud',
      externalAccountId: '123',
      status: 'connected',
    });
    api.readPermission.mockResolvedValue({
      executionMode: 'cloud',
      allowed: true,
      authorizationVersion: 1,
    });
    let finishOld: ((messages: unknown[]) => void) | undefined;
    let finishCurrent: ((messages: unknown[]) => void) | undefined;
    api.read
      .mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (finishCurrent = resolve)));
    const oldRead = store.load(scope, conversationId);
    TestBed.tick();
    expect(api.read).toHaveBeenCalledTimes(2);
    finishOld?.([]);
    await oldRead;
    await store.load(scope, conversationId);
    expect(api.read).toHaveBeenCalledTimes(2);
    finishCurrent?.([]);
    await vi.waitFor(() => expect(store.cloudSendAllowed()).toBe(true));
    expect(store.error()).toBeNull();
    expect(api.enqueue).not.toHaveBeenCalled();
  });
  const failedMessage: LocalQueuedMessage = {
    id: 'failed-message',
    requestId: 'first-request',
    conversationId,
    text: 'Hallo',
    state: 'failed',
    createdAt: '2026-10-05T10:00:00Z',
    updatedAt: '2026-10-05T10:00:30Z',
    externalMessageId: null,
    errorCode: 'login_required',
    attachment: { name: 'photo.png', mimeType: 'image/png' },
  };
  it('ersetzt beim Wiederholen den fehlgeschlagenen Eintrag durch genau einen neuen Auftrag', async () => {
    binding.set({ messagesSend: true });
    api.read.mockResolvedValue([failedMessage]);
    api.retry.mockResolvedValue({ ...failedMessage, id: 'retry-message', state: 'queued' });
    await store.load(scope, conversationId);
    expect(await store.retry(scope, conversationId, failedMessage.id, false)).toBe(true);
    expect(api.retry).toHaveBeenCalledWith(scope, conversationId, failedMessage.id, false);
    expect(api.enqueue).not.toHaveBeenCalled();
    expect(store.messages().map((message) => message.id)).toEqual(['retry-message']);
  });
  it('wiederholt einen unklaren Versand nur nach ausdrücklicher Bestätigung', async () => {
    binding.set({ messagesSend: true });
    api.read.mockResolvedValue([{ ...failedMessage, state: 'outcome_unknown' }]);
    api.retry.mockResolvedValue({ ...failedMessage, id: 'retry-message', state: 'queued' });
    await store.load(scope, conversationId);
    expect(await store.retry(scope, conversationId, failedMessage.id, false)).toBe(false);
    expect(api.retry).not.toHaveBeenCalled();
    expect(await store.retry(scope, conversationId, failedMessage.id, true)).toBe(true);
  });
  it('erneuert eine fehlende Versandfreigabe auch beim Wiederholen', async () => {
    api.read.mockResolvedValue([failedMessage]);
    api.retry.mockResolvedValue({ ...failedMessage, id: 'retry-message', state: 'queued' });
    await store.load(scope, conversationId);
    expect(await store.retry(scope, conversationId, failedMessage.id, false)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(api.retry).toHaveBeenCalledOnce();
  });
  it('verhindert überlappende Wiederholungen und verwirft verspätete Antworten nach Kontowechsel', async () => {
    binding.set({ messagesSend: true });
    api.read.mockResolvedValue([failedMessage]);
    let finish: ((message: LocalQueuedMessage) => void) | undefined;
    api.retry.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await store.load(scope, conversationId);
    const retry = store.retry(scope, conversationId, failedMessage.id, false);
    expect(await store.retry(scope, conversationId, failedMessage.id, false)).toBe(false);
    account.set({ ...scope, connectionId: 'other' });
    finish?.({ ...failedMessage, id: 'retry-message', state: 'queued' });
    expect(await retry).toBe(false);
    expect(api.retry).toHaveBeenCalledOnce();
    expect(store.messages()).toEqual([]);
  });
});
