import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CloudSetupView } from '../models/marketplace-cloud-setup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { createMarketplaceFixtures } from '../testing/marketplace-fixtures';
import { MarketplaceAccountStore } from './marketplace-account.store';
import {
  BrowserTestInputDeniedError,
  BrowserTestSessionEndedError,
  BrowserPresenceUnavailableError,
  CloudSetupPresenceRequiredError,
  MarketplaceBrowserTestApiService,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedInteractionRequiredError,
  VintedVerificationRequiredError,
} from './marketplace-browser-test-api.service';
import {
  MarketplaceBrowserTestStore,
  frameReloadDelaysAfterInputMs,
} from './marketplace-browser-test.store';

const [accountA, accountB] = createMarketplaceFixtures().connections;
const id = '25600000-0000-4000-8000-000000000031';
const jpeg = new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
let selectedId: ReturnType<typeof signal<string>>;
let selectionVersion: ReturnType<typeof signal<number>>;
let workspace: ReturnType<typeof signal<{ id: string } | null>>;
let session: ReturnType<typeof signal<{ access_token: string } | null>>;
let api: {
  available: ReturnType<typeof vi.fn>;
  open: ReturnType<typeof vi.fn>;
  openCloud: ReturnType<typeof vi.fn>;
  listenCloudSetup: ReturnType<typeof vi.fn>;
  listenBrowserSessionPresence: ReturnType<typeof vi.fn>;
  frame: ReturnType<typeof vi.fn>;
  input: ReturnType<typeof vi.fn>;
  identify: ReturnType<typeof vi.fn>;
  login: ReturnType<typeof vi.fn>;
  register: ReturnType<typeof vi.fn>;
  verify: ReturnType<typeof vi.fn>;
  registrationStep: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  completeCloud: ReturnType<typeof vi.fn>;
};
let reloadConnections: ReturnType<typeof vi.fn>;
let mutationError: ReturnType<typeof signal<string | null>>;
let store: MarketplaceBrowserTestStore;

afterEach(() => vi.unstubAllGlobals());

beforeEach(async () => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:test'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  selectedId = signal(accountA.connectionId);
  selectionVersion = signal(0);
  workspace = signal<{ id: string } | null>({ id: accountA.workspaceId });
  session = signal<{ access_token: string } | null>({ access_token: 'token-a' });
  api = {
    available: vi.fn().mockResolvedValue({ available: true, readOnly: false }),
    open: vi.fn().mockResolvedValue(id),
    listenBrowserSessionPresence: vi.fn(
      async (
        _scope: unknown,
        _dialogId: string,
        _token: string,
        ready: () => void,
        signal: AbortSignal,
      ) => {
        ready();
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    ),
    openCloud: vi.fn().mockResolvedValue({
      workspaceId: accountA.workspaceId,
      connectionId: accountA.connectionId,
      setupId: id,
      state: 'login',
      sessionId: id,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'running',
      waitReason: null,
      version: 2,
    }),
    listenCloudSetup: vi.fn(
      async (
        _scope: unknown,
        _dialogId: string,
        _token: string,
        changed: (setup: unknown) => void,
        signal: AbortSignal,
      ) => {
        changed({
          workspaceId: accountA.workspaceId,
          connectionId: accountA.connectionId,
          setupId: id,
          state: 'reserved',
          sessionId: null,
          startActionId: '70000000-0000-4000-8000-000000000001',
          startState: 'idle',
          waitReason: null,
          version: 1,
        });
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    ),
    frame: vi.fn().mockResolvedValue(jpeg),
    input: vi.fn().mockResolvedValue(undefined),
    identify: vi.fn().mockResolvedValue({ externalAccountId: '12345', username: 'my-vinted' }),
    login: vi.fn().mockResolvedValue('submitted'),
    register: vi.fn().mockResolvedValue('submitted'),
    verify: vi.fn().mockResolvedValue('submitted'),
    registrationStep: vi.fn().mockResolvedValue('submitted'),
    close: vi.fn().mockResolvedValue(undefined),
    completeCloud: vi.fn().mockResolvedValue({ state: 'completed' }),
  };
  reloadConnections = vi.fn().mockResolvedValue(undefined);
  mutationError = signal<string | null>(null);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: {} },
      MarketplaceBrowserTestStore,
      {
        provide: MarketplaceAccountStore,
        useValue: {
          selectedConnection: computed(
            () =>
              [accountA, accountB].find((account) => account.connectionId === selectedId()) ?? null,
          ),
          selectionVersion,
          canManage: signal(true),
          reloadConnections,
          busy: signal(false),
          syncSelectedConnection: vi.fn().mockResolvedValue(true),
          clearMutationError: () => mutationError.set(null),
        },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      {
        provide: AuthService,
        useValue: { currentUser: signal({ id: 'operator-a' }), session },
      },
      { provide: MarketplaceBrowserTestApiService, useValue: api },
    ],
  });
  store = TestBed.inject(MarketplaceBrowserTestStore);
  TestBed.tick();
  await store.checkAvailability();
});

describe('Kontogebundener Browser-Testbereich', () => {
  it('öffnet eine erneute Anmeldung erst nach Bestätigung des verbundenen Dialogs', async () => {
    let confirm: (() => void) | null = null;
    api.listenBrowserSessionPresence.mockImplementationOnce(
      async (_scope, _id, _token, ready: () => void, signal: AbortSignal) => {
        confirm = ready;
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    const starting = store.startManualLogin();
    expect(api.open).not.toHaveBeenCalled();
    const ready = confirm as (() => void) | null;
    if (!ready) throw new Error('Dialogverbindung fehlt.');
    ready();
    await starting;
    expect(api.open).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      'token-a',
      expect.any(String),
      expect.any(Function),
    );
  });
  it('öffnet den Geldbeutel direkt auf der Auszahlseite und liest ihn nach Fertig neu ein', async () => {
    await store.startAccountPage('wallet_payout');
    expect(api.open).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      'token-a',
      expect.any(String),
      expect.any(Function),
      'wallet_payout',
    );
    expect(store.accountPage()).toBe('wallet_payout');
    expect(store.manualLogin()).toBe(false);
    const accounts = TestBed.inject(MarketplaceAccountStore) as unknown as {
      syncSelectedConnection: ReturnType<typeof vi.fn>;
    };
    expect(await store.finishAccountPage()).toBe(true);
    expect(api.close).toHaveBeenCalledTimes(1);
    expect(store.session()).toBeNull();
    expect(accounts.syncSelectedConnection).toHaveBeenCalledTimes(1);
    expect(await store.finishAccountPage()).toBe(false);
  });

  it('meldet eine normale Anmeldung nie als Auszahlung', async () => {
    await store.startManualLogin();
    expect(api.open.mock.calls[0]).toHaveLength(4);
    expect(store.accountPage()).toBeNull();
    expect(await store.finishAccountPage()).toBe(false);
    expect(api.close).not.toHaveBeenCalled();
  });

  it('öffnet nach Schließen vor der Dialogbestätigung keine verspätete Sitzung', async () => {
    api.listenBrowserSessionPresence.mockImplementationOnce(
      async (_scope, _id, _token, _ready, signal: AbortSignal) => {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    const starting = store.startManualLogin();
    await store.close();
    await starting;
    expect(api.open).not.toHaveBeenCalled();
    expect(api.login).not.toHaveBeenCalled();
  });
  it('wartet bei der Einrichtung auf einen freien Platz und startet keine Browserinteraktion vor running', async () => {
    let changed: ((setup: CloudSetupView) => void) | null = null;
    const queued: CloudSetupView = {
      workspaceId: accountA.workspaceId,
      connectionId: accountA.connectionId,
      setupId: id,
      state: 'reserved',
      sessionId: null,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'queued',
      waitReason: 'pool_busy',
      version: 2,
    };
    api.listenCloudSetup.mockImplementationOnce(
      async (
        _scope,
        _dialogId,
        _token,
        update: (setup: CloudSetupView) => void,
        signal: AbortSignal,
      ) => {
        changed = update;
        update({
          ...queued,
          startActionId: '70000000-0000-4000-8000-000000000001',
          startState: 'idle',
          waitReason: null,
          version: 1,
        });
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    api.openCloud.mockResolvedValueOnce(queued);
    store.configureCloudSetup(id);
    const starting = store.startManualLogin();
    for (let attempt = 0; attempt < 10; attempt++) await Promise.resolve();
    expect(store.progress()).toContain('Alle Browserplätze sind belegt');
    expect(api.frame).not.toHaveBeenCalled();
    expect(api.login).not.toHaveBeenCalled();
    const update = changed as ((setup: CloudSetupView) => void) | null;
    if (!update) throw new Error('Einrichtungsverbindung fehlt.');
    update({
      ...queued,
      startActionId: '70000000-0000-4000-8000-000000000099',
      startState: 'running',
      sessionId: id,
      version: 99,
    });
    await Promise.resolve();
    expect(api.frame).not.toHaveBeenCalled();
    update({
      ...queued,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'starting',
      sessionId: id,
      version: 3,
    });
    await Promise.resolve();
    expect(api.frame).not.toHaveBeenCalled();
    update({
      ...queued,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'running',
      state: 'login',
      sessionId: id,
      waitReason: null,
      version: 4,
    });
    await starting;
    expect(api.frame).toHaveBeenCalledOnce();
  });
  it('widerruft die verbundene Einrichtung bei Schließen auch ohne gestartete Sitzung', async () => {
    let streamSignal: AbortSignal | null = null;
    api.listenCloudSetup.mockImplementationOnce(
      async (
        _scope,
        _dialogId,
        _token,
        changed: (setup: CloudSetupView) => void,
        signal: AbortSignal,
      ) => {
        streamSignal = signal;
        changed({
          workspaceId: accountA.workspaceId,
          connectionId: accountA.connectionId,
          setupId: id,
          state: 'reserved',
          sessionId: null,
          startActionId: '70000000-0000-4000-8000-000000000001',
          startState: 'idle',
          waitReason: null,
          version: 1,
        });
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('geschlossen')), { once: true }),
        );
      },
    );
    api.openCloud.mockResolvedValueOnce({
      workspaceId: accountA.workspaceId,
      connectionId: accountA.connectionId,
      setupId: id,
      state: 'reserved',
      sessionId: null,
      startActionId: '70000000-0000-4000-8000-000000000001',
      startState: 'queued',
      waitReason: 'pool_busy',
      version: 2,
    });
    store.configureCloudSetup(id);
    const starting = store.startManualLogin();
    for (let attempt = 0; attempt < 10; attempt++) await Promise.resolve();
    await store.close();
    await starting;
    const connected = streamSignal as AbortSignal | null;
    expect(connected?.aborted).toBe(true);
    expect(api.frame).not.toHaveBeenCalled();
    expect(api.login).not.toHaveBeenCalled();
  });
  it('activates a newly created Cloud account immediately after verified login', async () => {
    store.configureCloudSetup(id, true);
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    expect(api.completeCloud).toHaveBeenCalledOnce();
    expect(store.cloudCompleted()).toBe(true);
    expect(api.close).not.toHaveBeenCalled();
    expect(TestBed.inject(MarketplaceAccountStore).syncSelectedConnection).toHaveBeenCalledOnce();
  });

  it('returns from a solved human check to the SMS input without keeping the browser preview', async () => {
    api.login.mockResolvedValueOnce('interaction_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    await store.checkLogin();
    expect(store.awaitingVerification()).toBe(true);
    expect(store.interactionRequired()).toBe(false);
    expect(store.session()?.frameUrl).toBeNull();
    expect(api.login).toHaveBeenCalledOnce();
    await store.verifyCode('123456');
    expect(api.verify).toHaveBeenCalledOnce();
  });

  it('keeps a failed automatic Cloud completion retryable without referring to local actions', async () => {
    store.configureCloudSetup(id, true);
    api.completeCloud.mockRejectedValueOnce(new Error('internal secret'));
    await store.startManualLogin();
    await store.confirmAccount();
    expect(store.cloudVerified()).toBe(true);
    expect(store.session()).not.toBeNull();
    expect(store.error()).toBe(
      'Die Cloud-Einrichtung ist noch ausstehend. Versuche den Abschluss erneut.',
    );
    expect(api.close).not.toHaveBeenCalled();
    await store.completeCloud();
    expect(store.cloudCompleted()).toBe(true);
    expect(api.completeCloud).toHaveBeenCalledTimes(2);
  });
  it('startet nach bestätigter Anmeldung genau einen Erstabruf nach dem Browserstopp', async () => {
    const accounts = TestBed.inject(MarketplaceAccountStore);
    await store.startManualLogin();
    expect(accounts.syncSelectedConnection).not.toHaveBeenCalled();
    await store.confirmAccount();
    expect(accounts.syncSelectedConnection).toHaveBeenCalledOnce();
    expect(api.close.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(accounts.syncSelectedConnection).mock.invocationCallOrder[0],
    );
    expect(store.synchronizationOpen()).toBe(true);
    await store.confirmAccount();
    expect(accounts.syncSelectedConnection).toHaveBeenCalledOnce();
    store.closeSynchronization();
    expect(store.synchronizationOpen()).toBe(false);
  });

  it('startet bei unbestätigtem Browserstopp keinen Erstabruf', async () => {
    api.close.mockRejectedValueOnce(new Error('stop unconfirmed'));
    await store.startManualLogin();
    await store.confirmAccount();
    expect(TestBed.inject(MarketplaceAccountStore).syncSelectedConnection).not.toHaveBeenCalled();
    expect(store.synchronizationOpen()).toBe(false);
  });

  it('aktualisiert nach einem Kontowechsel während des Abschlusses nicht das andere Konto', async () => {
    reloadConnections.mockImplementationOnce(async () => {
      selectedId.set(accountB.connectionId);
    });
    await store.startManualLogin();
    await store.confirmAccount();
    expect(TestBed.inject(MarketplaceAccountStore).syncSelectedConnection).not.toHaveBeenCalled();
    expect(store.synchronizationOpen()).toBe(false);
  });

  it('zeigt nach bestätigter Anmeldung keinen Fehler eines vorherigen Datenabrufs', async () => {
    mutationError.set('Die Aktualisierung ist beim Lesen des Profils fehlgeschlagen.');

    await store.startManualLogin();
    await store.confirmAccount();

    expect(mutationError()).toBeNull();
    expect(store.error()).toBeNull();
    expect(api.identify).toHaveBeenCalledOnce();
    expect(api.close).toHaveBeenCalledOnce();
  });

  it('erhält einen aktuellen Fehler des neuen Anmeldeversuchs', async () => {
    mutationError.set('Die Aktualisierung ist beim Lesen des Profils fehlgeschlagen.');
    api.open.mockRejectedValueOnce(new Error('Browser unavailable'));

    await store.startManualLogin();

    expect(mutationError()).toBeNull();
    expect(store.error()).toBe('Die Browsersitzung konnte nicht bestätigt werden.');
    expect(api.identify).not.toHaveBeenCalled();
  });

  it.each([
    [
      'browser_session_busy',
      'Der Browser ist gerade durch eine andere Aktion belegt oder wird beendet. Versuche es gleich erneut.',
    ],
    [
      'cloud_network_unavailable',
      'Die Cloud-Verbindung dieses Kontos ist nicht verfügbar. Bitte wende dich an den Support.',
    ],
  ])('erklärt %s und lässt einen späteren Anmeldeversuch zu', async (code, message) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ code, error: 'secret-server-detail' }, { status: 409 }),
      );
    vi.stubGlobal('fetch', request);
    api.open.mockImplementationOnce((scope, token) =>
      TestBed.runInInjectionContext(() => new MarketplaceBrowserTestApiService()).open(
        scope,
        token,
      ),
    );

    await store.startManualLogin();

    expect(store.error()).toBe(message);
    expect(store.session()).toBeNull();
    expect(store.canStart()).toBe(true);
    expect(request).toHaveBeenCalledOnce();
    expect(api.frame).not.toHaveBeenCalled();
    expect(api.login).not.toHaveBeenCalled();
    expect(api.identify).not.toHaveBeenCalled();
    expect(api.close).not.toHaveBeenCalled();

    await store.startManualLogin();

    expect(store.error()).toBeNull();
    expect(store.session()?.id).toBe(id);
    expect(store.manualLogin()).toBe(true);
    expect(api.open).toHaveBeenCalledTimes(2);
  });

  it('aktiviert Cloud erst nach gesondertem Abschluss und erhält die Konto-ID', async () => {
    store.configureCloudSetup(id);
    await store.startManualLogin();
    await store.confirmAccount();
    expect(store.cloudVerified()).toBe(true);
    expect(store.canAct()).toBe(false);
    expect(api.completeCloud).not.toHaveBeenCalled();
    expect(api.close).not.toHaveBeenCalled();
    expect(TestBed.inject(MarketplaceAccountStore).syncSelectedConnection).not.toHaveBeenCalled();
    await store.completeCloud();
    expect(api.completeCloud).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId, cloudSetupId: id },
      'token-a',
    );
    expect(reloadConnections).toHaveBeenCalledWith(accountA.connectionId);
    expect(store.cloudCompleted()).toBe(true);
    expect(TestBed.inject(MarketplaceAccountStore).syncSelectedConnection).toHaveBeenCalledOnce();
  });
  it('hält einen unbestätigten Cloud-Abschluss reserviert und wiederholbar', async () => {
    store.configureCloudSetup(id);
    await store.startManualLogin();
    await store.confirmAccount();
    api.completeCloud.mockRejectedValueOnce(new Error('internal secret'));
    await store.completeCloud();
    expect(store.cloudVerified()).toBe(true);
    expect(store.canAct()).toBe(false);
    expect(store.session()).not.toBeNull();
    expect(store.error()).toContain('ausstehend');
    expect(api.close).not.toHaveBeenCalled();
    await store.completeCloud();
    expect(store.cloudCompleted()).toBe(true);
  });
  it('öffnet eine manuelle Anmeldung ohne automatische Anmeldung, Codes oder Kontoprüfung', async () => {
    await store.startManualLogin();
    expect(store.manualLogin()).toBe(true);
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(store.canLogin()).toBe(false);
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.verifyCode('123456');
    await store.checkLogin();
    await store.confirmAccount(true);
    expect(api.open).toHaveBeenCalledOnce();
    expect(api.login).not.toHaveBeenCalled();
    expect(api.verify).not.toHaveBeenCalled();
    expect(api.identify).not.toHaveBeenCalled();
    expect(api.close).not.toHaveBeenCalled();
    await store.input({ kind: 'press', key: 'Tab' });
    expect(api.input).toHaveBeenCalledOnce();
    await store.confirmAccount();
    expect(api.identify).toHaveBeenCalledExactlyOnceWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      'token-a',
    );
    expect(api.close).toHaveBeenCalledOnce();
    expect(reloadConnections).toHaveBeenCalledWith(accountA.connectionId);
    expect(store.manualLogin()).toBe(false);
  });
  it('belässt eine noch offene SMS-Prüfung ausschließlich im manuellen Browser', async () => {
    await store.startManualLogin();
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    await store.confirmAccount();
    expect(store.manualLogin()).toBe(true);
    expect(store.awaitingVerification()).toBe(false);
    expect(store.error()).toContain('direkt in der Browseransicht');
    await store.checkLogin();
    await store.verifyCode('123456');
    expect(api.identify).toHaveBeenCalledOnce();
    expect(api.verify).not.toHaveBeenCalled();
    expect(api.close).not.toHaveBeenCalled();
    await store.confirmAccount();
    expect(api.identify).toHaveBeenCalledTimes(2);
    expect(api.close).toHaveBeenCalledOnce();
  });
  it('beendet eine manuelle Anmeldung bei zu frühem Prüfen nicht und erlaubt ihre Fortsetzung', async () => {
    await store.startManualLogin();
    api.identify.mockRejectedValueOnce(new VintedLoginPendingError());
    await store.confirmAccount();
    expect(store.manualLogin()).toBe(true);
    expect(store.canAct()).toBe(true);
    expect(store.error()).toContain('noch nicht abgeschlossen');
    expect(api.close).not.toHaveBeenCalled();
    await store.confirmAccount();
    expect(api.close).toHaveBeenCalledOnce();
  });
  it('startet auch bei fehlendem Browserbild keine automatische Anmeldung oder Prüfung', async () => {
    api.frame.mockRejectedValueOnce(new Error('synthetic frame failure'));
    await store.startManualLogin();
    expect(store.manualLogin()).toBe(true);
    expect(store.session()?.frameUrl).toBeNull();
    await store.checkLogin();
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(api.identify).not.toHaveBeenCalled();
    expect(api.login).not.toHaveBeenCalled();
    await store.refresh();
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(store.manualLogin()).toBe(true);
  });
  it('überträgt den manuellen Modus nicht auf ein anderes Konto oder eine neue Anmeldung', async () => {
    await store.startManualLogin();
    selectedId.set(accountB.connectionId);
    TestBed.tick();
    expect(store.manualLogin()).toBe(false);
    await store.start();
    expect(store.manualLogin()).toBe(false);
    expect(store.canLogin()).toBe(true);
  });
  it('ermöglicht nach bestätigtem Ende wieder eine automatische Anmeldung', async () => {
    await store.startManualLogin();
    await store.close();
    expect(store.manualLogin()).toBe(false);
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(api.login).toHaveBeenCalledOnce();
    expect(store.manualLogin()).toBe(false);
  });
  it('öffnet bei einer Mensch-Prüfung die Vorschau und pausiert ohne erneute Anmeldung', async () => {
    api.login.mockResolvedValueOnce('interaction_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(store.interactionRequired()).toBe(true);
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(store.awaitingLogin()).toBe(false);
    expect(store.error()).toBeNull();
    expect(store.canLogin()).toBe(false);
    api.identify.mockRejectedValueOnce(new VintedInteractionRequiredError());
    await store.checkLogin();
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(api.login).toHaveBeenCalledOnce();
    expect(api.identify).toHaveBeenCalledOnce();
    expect(api.close).not.toHaveBeenCalled();
    await store.confirmAccount();
    expect(store.interactionRequired()).toBe(false);
    expect(api.close).toHaveBeenCalledOnce();
  });
  it('lässt nach der Registrierung die Browseransicht offen und verbindet erst ein angemeldetes Konto', async () => {
    const registration = {
      username: 'neuesKonto1',
      email: 'neu@example.com',
      password: 'geheim12',
      termsAccepted: true as const,
    };
    api.identify.mockResolvedValueOnce(null);
    await store.register(registration);
    expect(api.register).toHaveBeenCalledOnce();
    expect(api.login).not.toHaveBeenCalled();
    expect(store.registration()).toBe(true);
    expect(store.interactionRequired()).toBe(true);
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(store.error()).toBeNull();
    await store.checkLogin();
    expect(api.close).not.toHaveBeenCalled();
    expect(store.registration()).toBe(true);
    await store.register(registration);
    expect(api.register).toHaveBeenCalledOnce();
    await store.checkLogin();
    expect(store.interactionRequired()).toBe(false);
    expect(store.registration()).toBe(false);
    expect(api.close).toHaveBeenCalledOnce();
  });
  it('sendet eine nicht bestätigte Registrierung nicht erneut', async () => {
    api.register.mockResolvedValueOnce('submission_unconfirmed');
    await store.register({
      username: 'neuesKonto1',
      email: 'neu@example.com',
      password: 'geheim12',
      termsAccepted: true,
    });
    expect(store.error()).toContain('nicht automatisch erneut gesendet');
    expect(store.registration()).toBe(false);
    expect(store.canLogin()).toBe(false);
  });
  it('lässt nach einem nicht ausgefüllten Formular einen neuen Versuch im selben Fenster zu', async () => {
    const registration = {
      username: 'neuesKonto1',
      email: 'neu@example.com',
      password: 'geheim12',
      termsAccepted: true,
    } as const;
    api.register.mockResolvedValueOnce('form_unavailable');
    await store.register(registration);
    expect(store.error()).toContain('Es wurde nichts an Vinted gesendet');
    expect(store.canLogin()).toBe(true);
    expect(api.close).not.toHaveBeenCalled();
    api.register.mockResolvedValueOnce('submitted');
    await store.register(registration);
    expect(api.register).toHaveBeenCalledTimes(2);
    expect(api.open).toHaveBeenCalledOnce();
    expect(store.registration()).toBe(true);
    expect(store.error()).toBeNull();
  });
  it('öffnet auch eine erst bei der Kontoprüfung erkannte Mensch-Prüfung automatisch', async () => {
    api.identify.mockRejectedValueOnce(new VintedInteractionRequiredError());
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    expect(store.interactionRequired()).toBe(true);
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(store.error()).toBeNull();
    api.identify.mockRejectedValueOnce(new VintedInteractionRequiredError());
    await store.checkLogin();
    expect(api.identify).toHaveBeenCalledTimes(2);
    expect(api.close).not.toHaveBeenCalled();
  });
  it('ersetzt eine Codeanforderung durch die nach dem Code sichtbare Mensch-Prüfung', async () => {
    api.login.mockResolvedValueOnce('verification_required');
    api.verify.mockResolvedValueOnce('interaction_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.verifyCode('123456');
    expect(store.interactionRequired()).toBe(true);
    expect(store.awaitingVerification()).toBe(false);
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(api.verify).toHaveBeenCalledOnce();
    expect(api.close).not.toHaveBeenCalled();
  });
  it('zeigt nach einer manuell gelösten Mensch-Prüfung eine anschließende SMS-Anforderung', async () => {
    api.login.mockResolvedValueOnce('interaction_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    await store.confirmAccount();
    expect(store.interactionRequired()).toBe(false);
    expect(store.awaitingVerification()).toBe(true);
    await store.verifyCode('123456');
    expect(api.verify).toHaveBeenCalledOnce();
    expect(api.close).not.toHaveBeenCalled();
  });
  it('zeigt einen Bildladefehler an, behält aber die manuell fortsetzbare Prüfung', async () => {
    api.login.mockResolvedValueOnce('interaction_required');
    api.frame.mockRejectedValueOnce(new Error('offline'));
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(store.interactionRequired()).toBe(true);
    expect(store.error()).toContain('Browserbild');
    expect(store.canAct()).toBe(true);
    await store.refresh();
    expect(store.session()?.frameUrl).toBe('blob:test');
    expect(store.error()).toBeNull();
    await store.close();
    expect(store.interactionRequired()).toBe(false);
  });
  it('öffnet eine verspätete Mensch-Prüfung nicht im inzwischen ausgewählten Konto', async () => {
    let resolveLogin: (result: string) => void = () => undefined;
    api.login.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    await store.start(false);
    const login = store.login({ username: 'synthetic', password: 'synthetic' });
    selectedId.set(accountB.connectionId);
    selectionVersion.update((version) => version + 1);
    TestBed.tick();
    resolveLogin('interaction_required');
    await login;
    expect(store.interactionRequired()).toBe(false);
    expect(store.session()).toBeNull();
    expect(api.frame).not.toHaveBeenCalled();
  });
  it('behandelt einen gewöhnlichen Verbindungsfehler nicht als Mensch-Prüfung', async () => {
    api.login.mockRejectedValueOnce(new Error('offline'));
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(store.interactionRequired()).toBe(false);
    expect(api.frame).not.toHaveBeenCalled();
    expect(store.error()).not.toBeNull();
  });
  it('erklärt in einer bereits geöffneten Vorschau die manuelle Kontobestätigung', async () => {
    await store.start();
    await store.login({ username: 'synthetic', password: 'synthetic' });
    expect(store.progress()).toContain('Anmeldung prüfen & verbinden');
    expect(store.progress()).not.toContain('automatisch');
  });
  it('sperrt Ziehbewegungen ohne ausdrückliche Unterstützung und lädt nach bestätigter Eingabe ein neues Bild', async () => {
    await store.start();
    const input = {
      kind: 'drag' as const,
      points: [
        { x: 0.1, y: 0.2, elapsedMs: 0 },
        { x: 0.8, y: 0.2, elapsedMs: 100 },
      ],
    };
    await store.input(input);
    expect(api.input).not.toHaveBeenCalled();
    api.available.mockResolvedValue({ available: true, readOnly: false, dragSupported: true });
    await store.checkAvailability();
    api.frame.mockClear();
    await store.input(input);
    expect(api.input).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      input,
      'token-a',
    );
    expect(api.frame).toHaveBeenCalledOnce();
  });
  it('lädt das Browserbild nach einer Eingabe kurz danach erneut, bis eine neue Aktion beginnt', async () => {
    await store.start();
    vi.useFakeTimers();
    try {
      api.frame.mockClear();
      await store.input({ kind: 'type', value: 'synthetic' });
      expect(api.frame).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(frameReloadDelaysAfterInputMs[1]);
      expect(api.frame).toHaveBeenCalledTimes(3);
      api.frame.mockClear();
      await store.input({ kind: 'press', key: 'Tab' });
      await store.refresh();
      expect(api.frame).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(frameReloadDelaysAfterInputMs[1]);
      expect(api.frame).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('trägt Registrierungscodes und Handynummer nur gültig ein und meldet das Ergebnis', async () => {
    await store.start();
    expect(await store.submitRegistrationStep('code', '12ab')).toBe(false);
    expect(await store.submitRegistrationStep('phone_number', '0170')).toBe(false);
    expect(api.registrationStep).not.toHaveBeenCalled();
    api.frame.mockClear();
    expect(await store.submitRegistrationStep('code', '123456')).toBe(true);
    expect(api.registrationStep).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      'code',
      '123456',
      'token-a',
    );
    expect(api.frame).toHaveBeenCalledOnce();
    expect(store.registrationStepStatus()).toBe('Der Code wurde an Vinted gesendet.');
    api.registrationStep.mockResolvedValueOnce('filled');
    expect(await store.submitRegistrationStep('phone_number', '1701234567')).toBe(true);
    expect(store.registrationStepStatus()).toContain('Bestätige sie im Browserbild');
    api.registrationStep.mockResolvedValueOnce('form_unavailable');
    expect(await store.submitRegistrationStep('code', '1234')).toBe(false);
    expect(store.error()).toContain('kein Codefeld');
    api.registrationStep.mockRejectedValueOnce(new Error('private provider detail'));
    expect(await store.submitRegistrationStep('code', '1234')).toBe(false);
    expect(store.error()).toContain('nicht sicher bestätigt');
    expect(store.error()).not.toContain('private provider detail');
  });
  it('zeigt eine Vinted-Codeanforderung an und sendet den Code nur für die aktive Verbindung', async () => {
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    expect(store.awaitingVerification()).toBe(true);
    expect(store.error()).toBeNull();
    await store.verifyCode('123456');
    expect(api.verify).toHaveBeenCalledOnce();
    expect(api.verify).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      '123456',
      'token-a',
    );
    expect(store.awaitingVerification()).toBe(false);
  });
  it.each(['normal', 'setup'])(
    'sperrt nach verlorener %s-Präsenz den SMS-Code trotz späterer Aktionsrevision',
    async (kind) => {
      let disconnect!: () => void;
      const stream = new Promise<void>((_resolve, reject) => {
        disconnect = () => reject(new Error('stream disconnected'));
      });
      if (kind === 'setup') {
        store.configureCloudSetup(id, true);
        api.listenCloudSetup.mockImplementationOnce((_scope, _dialog, _token, changed) => {
          changed({ state: 'reserved', startState: 'idle', version: 1 });
          return stream;
        });
      } else {
        api.listenBrowserSessionPresence.mockImplementationOnce(
          (_scope, _dialog, _token, ready) => {
            ready();
            return stream;
          },
        );
      }
      api.login.mockResolvedValueOnce('verification_required');
      await store.login({ username: 'synthetic', password: 'synthetic' });
      expect(store.awaitingVerification()).toBe(true);
      disconnect();
      await vi.waitFor(() => expect(store.error()).toContain('unterbrochen'));
      expect(store.presenceLost()).toBe(true);
      expect(store.canAct()).toBe(false);
      await store.verifyCode('123456');
      expect(api.verify).not.toHaveBeenCalled();
      expect(api.login).toHaveBeenCalledOnce();
    },
  );
  it('verbindet nach kurzem SMS-Appwechsel denselben Cloud-Dialog ohne erneuten Browserstart oder Passwortversand', async () => {
    let disconnect!: () => void;
    let confirmPresence!: (setup: CloudSetupView) => void;
    api.listenCloudSetup
      .mockImplementationOnce((_scope, _dialog, _token, changed) => {
        changed({ state: 'reserved', startState: 'idle', version: 1 });
        return new Promise<void>((_resolve, reject) => {
          disconnect = () => reject(new Error('mobile connection lost'));
        });
      })
      .mockImplementationOnce((_scope, _dialog, _token, changed, signal: AbortSignal) => {
        confirmPresence = changed;
        return new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      });
    store.configureCloudSetup(id, true);
    api.login.mockResolvedValueOnce('verification_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    session.set({ access_token: 'token-a-renewed' });
    disconnect();
    await vi.waitFor(() => expect(api.listenCloudSetup).toHaveBeenCalledTimes(2));
    expect(store.presenceLost()).toBe(true);
    await store.verifyCode('123456');
    expect(api.verify).not.toHaveBeenCalled();
    const first = api.listenCloudSetup.mock.calls[0];
    const resumed = api.listenCloudSetup.mock.calls[1];
    expect(resumed.slice(0, 2)).toEqual(first.slice(0, 2));
    expect(resumed[2]).toBe('token-a-renewed');
    confirmPresence(await api.openCloud.mock.results[0].value);
    await vi.waitFor(() => expect(store.presenceLost()).toBe(false));
    expect(store.session()?.id).toBe(id);
    expect(store.awaitingVerification()).toBe(true);
    expect(store.error()).toBeNull();
    await store.verifyCode('123456');
    expect(api.verify).toHaveBeenCalledExactlyOnceWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId, cloudSetupId: id },
      id,
      '123456',
      'token-a-renewed',
    );
    expect(api.openCloud).toHaveBeenCalledOnce();
    expect(api.open).not.toHaveBeenCalled();
    expect(api.login).toHaveBeenCalledOnce();
  });
  it.each(['foreign_session', 'ended', 'permission'])(
    'übernimmt beim SMS-Reconnect keine unzulässige Sitzung: %s',
    async (failure) => {
      let disconnect!: () => void;
      api.listenCloudSetup.mockImplementationOnce((_scope, _dialog, _token, changed) => {
        changed({ state: 'reserved', startState: 'idle', version: 1 });
        return new Promise<void>((_resolve, reject) => {
          disconnect = () => reject(new Error('lost'));
        });
      });
      store.configureCloudSetup(id, true);
      api.login.mockResolvedValueOnce('verification_required');
      await store.login({ username: 'synthetic', password: 'synthetic' });
      const running = await api.openCloud.mock.results[0].value;
      api.listenCloudSetup.mockImplementationOnce(
        (_scope, _dialog, _token, changed, signal: AbortSignal) => {
          if (failure === 'permission')
            return Promise.reject(new BrowserPresenceUnavailableError());
          changed({
            ...running,
            sessionId: failure === 'foreign_session' ? 'other-session' : null,
            state: failure === 'ended' ? 'cancelled' : 'login',
          });
          return new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        },
      );
      disconnect();
      await vi.waitFor(() => expect(store.error()).toContain('unterbrochen'));
      expect(store.presenceLost()).toBe(true);
      await store.verifyCode('123456');
      expect(api.verify).not.toHaveBeenCalled();
      expect(api.listenCloudSetup).toHaveBeenCalledTimes(2);
      expect(api.openCloud).toHaveBeenCalledOnce();
      expect(api.login).toHaveBeenCalledOnce();
    },
  );
  it('wartet für den SMS-Reconnect auf die sichtbare App und bewahrt die laufende Sitzung', async () => {
    let disconnect!: () => void;
    api.listenCloudSetup.mockImplementationOnce((_scope, _dialog, _token, changed) => {
      changed({ state: 'reserved', startState: 'idle', version: 1 });
      return new Promise<void>((_resolve, reject) => {
        disconnect = () => reject(new Error('lost'));
      });
    });
    store.configureCloudSetup(id, true);
    api.login.mockResolvedValueOnce('verification_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    const running = await api.openCloud.mock.results[0].value;
    api.listenCloudSetup.mockImplementationOnce(
      (_scope, _dialog, _token, changed, signal: AbortSignal) => {
        changed(running);
        return new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      disconnect();
      await Promise.resolve();
      await Promise.resolve();
      expect(api.listenCloudSetup).toHaveBeenCalledOnce();
      expect(store.presenceLost()).toBe(true);
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => expect(store.presenceLost()).toBe(false));
      expect(store.session()?.id).toBe(id);
      expect(api.listenCloudSetup).toHaveBeenCalledTimes(2);
      expect(api.openCloud).toHaveBeenCalledOnce();
      expect(api.login).toHaveBeenCalledOnce();
    } finally {
      visibility.mockRestore();
    }
  });
  it('verwirft eine verspätete SMS-Reconnect-Bestätigung nach ausdrücklichem Beenden', async () => {
    let disconnect!: () => void;
    let confirmPresence!: (setup: CloudSetupView) => void;
    api.listenCloudSetup
      .mockImplementationOnce((_scope, _dialog, _token, changed) => {
        changed({ state: 'reserved', startState: 'idle', version: 1 });
        return new Promise<void>((_resolve, reject) => {
          disconnect = () => reject(new Error('lost'));
        });
      })
      .mockImplementationOnce((_scope, _dialog, _token, changed, signal: AbortSignal) => {
        confirmPresence = changed;
        return new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      });
    store.configureCloudSetup(id, true);
    api.login.mockResolvedValueOnce('verification_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    disconnect();
    await vi.waitFor(() => expect(api.listenCloudSetup).toHaveBeenCalledTimes(2));
    await store.close();
    confirmPresence(await api.openCloud.mock.results[0].value);
    expect(store.session()).toBeNull();
    expect(store.cloudCancelled()).toBe(true);
    expect(api.listenCloudSetup.mock.calls[1][4].aborted).toBe(true);
    expect(api.close).toHaveBeenCalledOnce();
    expect(api.verify).not.toHaveBeenCalled();
    expect(api.openCloud).toHaveBeenCalledOnce();
  });
  it.each([
    { elapsed: 0, remaining: 90_000 },
    { elapsed: 119_000, remaining: 1_000 },
  ])(
    'begrenzt den SMS-Reconnect nach $elapsed ms auf weitere $remaining ms',
    async ({ elapsed, remaining }) => {
      vi.useFakeTimers();
      try {
        let disconnect!: () => void;
        let confirmPresence!: (setup: CloudSetupView) => void;
        api.listenCloudSetup
          .mockImplementation((_scope, _dialog, _token, changed, signal: AbortSignal) => {
            confirmPresence = changed;
            return new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          })
          .mockImplementationOnce((_scope, _dialog, _token, changed) => {
            changed({ state: 'reserved', startState: 'idle', version: 1 });
            return new Promise<void>((_resolve, reject) => {
              disconnect = () => reject(new Error('lost'));
            });
          });
        store.configureCloudSetup(id, true);
        api.login.mockResolvedValueOnce('verification_required');
        await store.login({ username: 'synthetic', password: 'synthetic' });
        await vi.advanceTimersByTimeAsync(elapsed);
        disconnect();
        await vi.advanceTimersByTimeAsync(0);
        expect(api.listenCloudSetup).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(remaining - 1);
        expect(store.error()).toBeNull();
        await vi.advanceTimersByTimeAsync(2);
        confirmPresence(await api.openCloud.mock.results[0].value);
        expect(store.presenceLost()).toBe(true);
        expect(store.error()).toContain('unterbrochen');
        await store.verifyCode('123456');
        expect(api.verify).not.toHaveBeenCalled();
        expect(api.openCloud).toHaveBeenCalledOnce();
        expect(api.login).toHaveBeenCalledOnce();
      } finally {
        await store.close();
        vi.useRealTimers();
      }
    },
  );
  it('wiederholt bei serverseitig fehlender SMS-Präsenz den bereits eingegebenen Code nicht', async () => {
    store.configureCloudSetup(id, true);
    api.login.mockResolvedValueOnce('verification_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    const running = await api.openCloud.mock.results[0].value;
    api.listenCloudSetup.mockImplementationOnce(
      (_scope, _dialog, _token, changed, signal: AbortSignal) => {
        changed(running);
        return new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    api.verify.mockRejectedValueOnce(new CloudSetupPresenceRequiredError());
    await store.verifyCode('123456');
    await vi.waitFor(() => expect(store.presenceLost()).toBe(false));
    expect(store.awaitingVerification()).toBe(true);
    expect(api.verify).toHaveBeenCalledOnce();
    expect(api.listenCloudSetup).toHaveBeenCalledTimes(2);
    expect(api.openCloud).toHaveBeenCalledOnce();
    expect(api.login).toHaveBeenCalledOnce();
    await store.verifyCode('123456');
    expect(api.verify).toHaveBeenCalledTimes(2);
  });
  it.each(['submitted', 'submission_unconfirmed'])(
    'prüft nach Codeergebnis %s und Presenceverlust nur die Identität statt den Code erneut zu senden',
    async (result) => {
      let disconnect!: () => void;
      api.listenCloudSetup.mockImplementationOnce((_scope, _dialog, _token, changed) => {
        changed({ state: 'reserved', startState: 'idle', version: 1 });
        return new Promise<void>((_resolve, reject) => {
          disconnect = () => reject(new Error('lost after code'));
        });
      });
      store.configureCloudSetup(id, true);
      api.login.mockResolvedValueOnce('verification_required');
      await store.login({ username: 'synthetic', password: 'synthetic' });
      api.verify.mockResolvedValueOnce(result);
      await store.verifyCode('123456');
      const running = await api.openCloud.mock.results[0].value;
      api.listenCloudSetup.mockImplementationOnce(
        (_scope, _dialog, _token, changed, signal: AbortSignal) => {
          changed(running);
          return new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        },
      );
      disconnect();
      await vi.waitFor(() => expect(api.listenCloudSetup).toHaveBeenCalledTimes(2));
      expect(store.awaitingVerification()).toBe(false);
      expect(store.awaitingLogin()).toBe(true);
      expect(store.presenceLost()).toBe(false);
      await store.checkLogin();
      expect(api.identify).toHaveBeenCalledOnce();
      expect(api.completeCloud).toHaveBeenCalledOnce();
      expect(api.verify).toHaveBeenCalledOnce();
      expect(api.login).toHaveBeenCalledOnce();
      expect(api.openCloud).toHaveBeenCalledOnce();
    },
  );
  it('behauptet bei fehlendem Codeformular nicht, der SMS-Code sei abgelaufen', async () => {
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    api.verify.mockResolvedValueOnce('form_unavailable');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    await store.verifyCode('1234');
    expect(store.error()).toContain('Codeformular');
    expect(store.error()).not.toContain('gültig');
    expect(store.awaitingVerification()).toBe(true);
  });
  it('stellt SMS-Präsenz nach identify409 vor dem SSE-Abbruch wieder her und prüft nur die Identität', async () => {
    store.configureCloudSetup(id, true);
    api.login.mockResolvedValueOnce('verification_required');
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.verifyCode('123456');
    const running = await api.openCloud.mock.results[0].value;
    api.listenCloudSetup.mockImplementationOnce(
      (_scope, _dialog, _token, changed, signal: AbortSignal) => {
        changed(running);
        return new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    api.identify.mockRejectedValueOnce(new CloudSetupPresenceRequiredError());
    await store.checkLogin();
    await vi.waitFor(() => expect(api.listenCloudSetup).toHaveBeenCalledTimes(2));
    expect(store.awaitingLogin()).toBe(true);
    expect(store.awaitingVerification()).toBe(false);
    expect(store.error()).toBeNull();
    await store.checkLogin();
    expect(api.identify).toHaveBeenCalledTimes(2);
    expect(api.completeCloud).toHaveBeenCalledOnce();
    expect(api.verify).toHaveBeenCalledOnce();
    expect(api.login).toHaveBeenCalledOnce();
    expect(api.openCloud).toHaveBeenCalledOnce();
  });
  it('schickt nach einem Kontowechsel keinen Code an die alte Sitzung', async () => {
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    selectedId.set(accountB.connectionId);
    selectionVersion.update((value) => value + 1);
    TestBed.tick();
    await store.verifyCode('123456');
    expect(api.verify).not.toHaveBeenCalled();
  });
  it('sendet keinen Code nach Ablauf der Bestätigungsfrist', async () => {
    api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 121_000);
    try {
      await store.verifyCode('123456');
      expect(api.verify).not.toHaveBeenCalled();
      expect(store.error()).toContain('nicht rechtzeitig');
    } finally {
      clock.mockRestore();
    }
  });
  it('behält die Sitzung nach Token-Erneuerung und prüft mit dem neuen Token', async () => {
    await store.start();
    session.set({ access_token: 'token-a-renewed' });
    await store.refresh();
    expect(store.session()?.id).toBe(id);
    expect(api.frame).toHaveBeenLastCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      'token-a-renewed',
    );
  });

  it('verbirgt die alte Sitzung beim Kontowechsel und beendet sie', async () => {
    await store.start();
    selectedId.set(accountB.connectionId);
    selectionVersion.update((value) => value + 1);
    expect(store.session()).toBeNull();
    TestBed.tick();
    expect(api.close).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      'token-a',
    );
  });

  it('lädt das verbundene Konto nach bestätigter Anmeldung neu', async () => {
    await store.start();
    await store.confirmAccount();
    expect(api.identify).toHaveBeenCalledWith(
      { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
      id,
      'token-a',
    );
    expect(api.close).toHaveBeenCalledOnce();
    expect(reloadConnections).toHaveBeenCalledWith(accountA.connectionId);
    expect(store.session()).toBeNull();
  });

  it('übernimmt einen fehlgeschlagenen Identitätsabruf nicht als Verbindung', async () => {
    await store.start();
    api.identify.mockRejectedValueOnce(new Error('private provider detail'));
    await store.confirmAccount();
    expect(api.close).not.toHaveBeenCalled();
    expect(reloadConnections).not.toHaveBeenCalled();
    expect(store.session()?.id).toBe(id);
    expect(store.error()).toContain('nicht sicher bestätigt');
  });

  it('wiederholt unklare Eingaben nicht automatisch', async () => {
    await store.start();
    api.input.mockRejectedValue(new Error('private provider detail'));
    await store.input({ kind: 'press', key: 'Enter' });
    expect(api.input).toHaveBeenCalledTimes(1);
    expect(api.frame).toHaveBeenCalledTimes(1);
    expect(store.error()).toContain('nicht sicher bestätigt');
  });

  it('erklärt gesperrte Browser-Eingaben klar und lädt das Browserbild nach', async () => {
    await store.start();
    api.input.mockRejectedValueOnce(new BrowserTestInputDeniedError());
    await store.input({ kind: 'click', x: 0.5, y: 0.5 });
    expect(api.input).toHaveBeenCalledTimes(1);
    expect(api.frame).toHaveBeenCalledTimes(2);
    expect(store.error()).toContain('Anmeldung prüfen');
  });

  it('sperrt Eingaben im lesenden Testmodus auch bei direktem Store-Aufruf', async () => {
    api.available.mockResolvedValue({ available: true, readOnly: true });
    await store.checkAvailability();
    await store.start();
    await store.input({ kind: 'click', x: 0.5, y: 0.5 });
    expect(api.input).not.toHaveBeenCalled();
    expect(store.session()?.id).toBe(id);
  });

  it('blendet ein altes Browserbild nach fehlgeschlagener Aktualisierung aus', async () => {
    await store.start();
    expect(store.session()?.frameUrl).toBe('blob:test');
    api.frame.mockRejectedValueOnce(new Error('session expired'));
    await store.refresh();
    expect(store.session()?.frameUrl).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
    expect(store.canAct()).toBe(true);
    expect(store.canStart()).toBe(false);
    expect(store.error()).toContain('nicht bestätigt');
  });

  it('zeigt den Verbindungsabbruch des Cloud-Dialogs auch nach einer Eingabe und einem späteren Sitzungsende', async () => {
    let disconnect!: () => void;
    api.listenCloudSetup.mockImplementationOnce((_scope, _dialogId, _token, changed) => {
      changed({ state: 'reserved', startState: 'idle', version: 1 });
      return new Promise<void>((_, reject) => {
        disconnect = () => reject(new Error('stream disconnected'));
      });
    });
    store.configureCloudSetup(id, true);
    await store.startManualLogin();
    await store.input({ kind: 'click', x: 0.5, y: 0.5 });
    disconnect();
    await Promise.resolve();
    expect(store.error()).toContain('Verbindung zur Cloud-Einrichtung wurde unterbrochen');
    api.frame.mockRejectedValueOnce(new BrowserTestSessionEndedError());
    await store.refresh();
    expect(store.session()).toBeNull();
    expect(store.error()).toContain('Verbindung zur Cloud-Einrichtung wurde unterbrochen');
    expect(api.openCloud).toHaveBeenCalledOnce();
  });

  it('gibt einen bestätigten Ablauf für einen neuen Start frei', async () => {
    await store.start();
    api.frame.mockRejectedValueOnce(new BrowserTestSessionEndedError());
    await store.refresh();
    expect(store.session()).toBeNull();
    expect(store.canStart()).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });

  it('lässt nach einem bestätigten Abbruch beim ersten Bild erneut starten', async () => {
    api.frame.mockRejectedValueOnce(new BrowserTestSessionEndedError());
    await store.start();
    expect(store.session()).toBeNull();
    expect(store.canStart()).toBe(true);
  });

  it('verbirgt die Sitzung sofort bei Workspacewechsel', async () => {
    await store.start();
    workspace.set({ id: 'other-workspace' });
    expect(store.session()).toBeNull();
  });
});

it('startet die Anmeldung einmalig im ausgewählten Konto und wartet auf Bestätigung', async () => {
  api.login = vi.fn().mockResolvedValue('submitted');
  await store.login({ username: 'test-user', password: 'synthetic' });
  expect(api.open).toHaveBeenCalledOnce();
  expect(api.login).toHaveBeenCalledWith(
    { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
    id,
    { username: 'test-user', password: 'synthetic' },
    'token-a',
  );
  expect(store.awaitingLogin()).toBe(true);
  await store.checkLogin();
  expect(reloadConnections).toHaveBeenCalledWith(accountA.connectionId);
  expect(store.session()).toBeNull();
});

it('übernimmt eine bereits bestätigte Sitzung ohne erneute Passwortübermittlung', async () => {
  api.login.mockResolvedValueOnce('already_authenticated');
  await store.login({ username: 'unused-user', password: 'unused-password' });
  expect(api.login).toHaveBeenCalledOnce();
  expect(api.close).toHaveBeenCalledWith(
    { workspaceId: accountA.workspaceId, connectionId: accountA.connectionId },
    id,
    'token-a',
  );
  expect(reloadConnections).toHaveBeenCalledWith(accountA.connectionId);
  expect(store.session()).toBeNull();
  expect(store.awaitingLogin()).toBe(false);
});

it('meldet einen unsicheren Browserstopp nach bestehender Anmeldung wahrheitsgemäß', async () => {
  api.login.mockResolvedValueOnce('already_authenticated');
  api.close.mockRejectedValueOnce(new Error('uncertain stop'));
  await store.login({ username: 'unused-user', password: 'unused-password' });
  expect(store.error()).toContain('Vinted-Konto wurde bestätigt');
  expect(store.canLogin()).toBe(false);
  expect(reloadConnections).not.toHaveBeenCalled();
});

it('behält eine bestätigte Verbindung bei fehlgeschlagener Listenaktualisierung', async () => {
  api.login.mockResolvedValueOnce('already_authenticated');
  reloadConnections.mockRejectedValueOnce(new Error('network error'));
  await store.login({ username: 'unused-user', password: 'unused-password' });
  expect(store.session()).toBeNull();
  expect(store.canLogin()).toBe(true);
  expect(store.error()).toContain('Kontoliste');
});

it('zeigt eine bestehende Codeanforderung ohne erneute Passwortprüfung', async () => {
  api.login.mockResolvedValueOnce('verification_required');
  await store.login({ username: 'unused-user', password: 'unused-password' });
  expect(store.awaitingVerification()).toBe(true);
  expect(api.identify).not.toHaveBeenCalled();
  expect(reloadConnections).not.toHaveBeenCalled();
});

it('meldet im Hintergrund an, auch wenn keine Browserbilder verfügbar sind', async () => {
  api.frame.mockRejectedValue(new Error('frame unavailable'));
  api.identify.mockResolvedValueOnce(null);
  await store.login({ username: 'synthetic', password: 'synthetic' });
  await store.checkLogin();
  expect(store.awaitingLogin()).toBe(true);
  expect(store.error()).toBeNull();
  expect(api.frame).not.toHaveBeenCalled();
  await store.checkLogin();
  expect(reloadConnections).toHaveBeenCalledOnce();
});

it('prüft nach unklarem Absenden nur das Ergebnis und sendet keine Zugangsdaten erneut', async () => {
  api.login.mockResolvedValue('submission_unconfirmed');
  await store.login({ username: 'synthetic', password: 'synthetic' });
  expect(api.frame).toHaveBeenCalledOnce();
  await store.login({ username: 'duplicate', password: 'duplicate' });
  await store.checkLogin();
  expect(api.login).toHaveBeenCalledOnce();
  expect(reloadConnections).toHaveBeenCalledOnce();
});

it('sperrt einen neuen Versuch nach Transportfehler bis zum bestätigten Beenden', async () => {
  api.login.mockRejectedValueOnce(new Error('network error'));
  await store.login({ username: 'synthetic', password: 'synthetic' });
  expect(store.awaitingLogin()).toBe(false);
  expect(store.canLogin()).toBe(false);
  await store.login({ username: 'duplicate', password: 'duplicate' });
  expect(api.login).toHaveBeenCalledOnce();
  api.close.mockRejectedValueOnce(new Error('uncertain close'));
  await store.close();
  expect(store.canLogin()).toBe(false);
  await store.close();
  expect(store.canLogin()).toBe(true);
});

it('stoppt bei einem nicht bedienbaren Formular ohne ein Passwort erneut zu senden', async () => {
  api.login.mockResolvedValue('form_unavailable');
  await store.login({ username: 'synthetic', password: 'synthetic' });
  await store.checkLogin();
  expect(store.awaitingLogin()).toBe(false);
  expect(store.error()).toContain('Anmeldeformular');
  expect(api.identify).not.toHaveBeenCalled();
  expect(api.login).toHaveBeenCalledOnce();
});

it('begrenzt eine unbestätigte Anmeldung ohne automatischen Passwort-Neuversuch', async () => {
  api.identify.mockResolvedValue(null);
  await store.login({ username: 'synthetic', password: 'synthetic' });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  try {
    await store.checkLogin();
    expect(store.awaitingLogin()).toBe(false);
    expect(store.error()).toContain('nicht bestätigt');
    expect(api.login).toHaveBeenCalledOnce();
    expect(reloadConnections).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('erklärt beim Zeitlimit ein weiterhin sichtbares Vinted-Anmeldeformular', async () => {
  api.identify.mockRejectedValue(new VintedLoginPendingError());
  await store.login({ username: 'synthetic', password: 'synthetic' });
  await store.checkLogin();
  expect(store.awaitingLogin()).toBe(true);
  expect(store.progress()).toContain('Vinted zeigt noch das Anmeldeformular');
  expect(store.error()).toBeNull();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  try {
    await store.checkLogin();
    expect(store.awaitingLogin()).toBe(false);
    expect(store.error()).toContain('Anmeldeformular');
    expect(store.error()).toContain('Dein Passwort');
    expect(store.error()).not.toContain('abgelehnt');
    expect(api.login).toHaveBeenCalledOnce();
    expect(reloadConnections).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('sendet Zugangsdaten nach einem Kontowechsel während des Starts nicht weiter', async () => {
  api.login = vi.fn();
  let resolveOpen!: (value: string) => void;
  api.open.mockReturnValue(
    new Promise<string>((resolve) => {
      resolveOpen = resolve;
    }),
  );
  const pending = store.login({ username: 'test-user', password: 'synthetic' });
  selectedId.set(accountB.connectionId);
  selectionVersion.update((value) => value + 1);
  resolveOpen(id);
  await pending;
  expect(api.login).not.toHaveBeenCalled();
});

it('keeps a human challenge open without repeating credentials or browser input', async () => {
  api.login = vi.fn().mockResolvedValue('interaction_required');
  api.identify.mockResolvedValue(null);
  await store.login({ username: 'test-user', password: 'synthetic' });
  await store.checkLogin();
  await store.checkLogin();
  expect(api.login).toHaveBeenCalledOnce();
  expect(api.close).not.toHaveBeenCalled();
  expect(store.session()?.id).toBe(id);
  expect(store.awaitingLogin()).toBe(false);
  expect(store.interactionRequired()).toBe(true);
  expect(store.error()).toBeNull();
  expect(api.identify).toHaveBeenCalledTimes(2);
  expect(api.frame).toHaveBeenCalledOnce();
  expect(api.input).not.toHaveBeenCalled();
});

it('verwirft eine verspätete Anmeldebestätigung nach Workspacewechsel', async () => {
  await store.login({ username: 'synthetic', password: 'synthetic' });
  let resolveIdentity!: (value: unknown) => void;
  api.identify.mockReturnValue(
    new Promise((resolve) => {
      resolveIdentity = resolve;
    }),
  );
  const checking = store.checkLogin();
  workspace.set({ id: 'other-workspace' });
  resolveIdentity({ externalAccountId: '12345', username: 'synthetic' });
  await checking;
  expect(reloadConnections).not.toHaveBeenCalled();
  expect(store.session()).toBeNull();
});

it('beendet die automatische Anmeldung nach Ablauf und behält unklare Stopps sichtbar', async () => {
  api.login.mockRejectedValueOnce(new BrowserTestSessionEndedError());
  await store.login({ username: 'synthetic', password: 'synthetic' });
  expect(store.session()).toBeNull();
  expect(store.awaitingLogin()).toBe(false);
  await store.login({ username: 'synthetic', password: 'synthetic' });
  api.close.mockRejectedValueOnce(new Error('unconfirmed-stop'));
  await store.checkLogin();
  expect(store.session()?.id).toBe(id);
  expect(store.error()).toContain('nicht sicher bestätigt');
  expect(reloadConnections).not.toHaveBeenCalled();
});

it('erlaubt Beenden während einer laufenden Anmeldung und verwirft deren späte Antwort', async () => {
  await store.start();
  let finishLogin!: (value: string) => void;
  api.login.mockReturnValue(
    new Promise<string>((resolve) => {
      finishLogin = resolve;
    }),
  );
  const pending = store.login({ username: 'synthetic', password: 'synthetic' });
  await store.close();
  finishLogin('submitted');
  await pending;
  expect(api.close).toHaveBeenCalledOnce();
  expect(store.session()).toBeNull();
  expect(api.frame).toHaveBeenCalledTimes(1);
});

it.each(['login', 'identify', 'interaction'] as const)(
  'erlaubt nach abgelehnten Zugangsdaten bei %s eine ausdrückliche Korrektur',
  async (step) => {
    if (step === 'interaction') api.login.mockResolvedValueOnce('interaction_required');
    if (step === 'login') api.login.mockRejectedValueOnce(new VintedLoginRejectedError());
    else api.identify.mockRejectedValueOnce(new VintedLoginRejectedError());
    await store.login({ username: 'synthetic', password: 'synthetic' });
    await store.checkLogin();
    expect(store.awaitingLogin()).toBe(false);
    expect(store.error()).toContain('Passwort passt nicht');
    expect(store.interactionRequired()).toBe(false);
    expect(store.canLogin()).toBe(true);
    await store.checkLogin();
    expect(api.identify).toHaveBeenCalledTimes(step === 'login' ? 0 : 1);
    expect(api.login).toHaveBeenCalledOnce();
    await store.login({ username: 'corrected', password: 'synthetic-corrected' });
    expect(api.open).toHaveBeenCalledOnce();
    expect(api.login).toHaveBeenCalledTimes(2);
    expect(store.awaitingLogin()).toBe(true);
    expect(store.error()).toBeNull();
  },
);

it('pausiert Hintergrundabfragen bei unveränderter Sperr- oder Prüfseite bis zur nächsten Nutzereingabe', async () => {
  api.login.mockResolvedValueOnce('interaction_required');
  await store.login({ username: 'synthetic', password: 'synthetic' });
  expect(store.interactionRequired()).toBe(true);
  api.identify.mockRejectedValueOnce(new VintedInteractionRequiredError());
  await store.checkLogin();
  expect(api.identify).toHaveBeenCalledTimes(1);

  // Ohne Nutzereingabe lösen weitere 3-Sekunden-Takte keine weiteren identify-Abfragen aus.
  await store.checkLogin();
  await store.checkLogin();
  expect(api.identify).toHaveBeenCalledTimes(1);
  expect(api.login).toHaveBeenCalledOnce();

  // Nach einer Nutzereingabe in der Vorschau prüft der nächste Takt wieder auf SMS oder Abschluss.
  await store.input({ kind: 'click', x: 0.5, y: 0.5 });
  api.identify.mockRejectedValueOnce(new VintedVerificationRequiredError());
  await store.checkLogin();
  expect(api.identify).toHaveBeenCalledTimes(2);
  expect(store.interactionRequired()).toBe(false);
  expect(store.awaitingVerification()).toBe(true);
});

it('trennt Dialogabbruch vor Eingabe, Benutzerabbruch und reguläres Sitzungsende ohne unbestätigte Cloud-Aktivierung', async () => {
  let disconnect!: () => void;
  api.listenCloudSetup.mockImplementationOnce((_scope, _dialogId, _token, changed) => {
    changed({ state: 'reserved', startState: 'idle', version: 1 });
    return new Promise<void>((_, reject) => {
      disconnect = () => reject(new Error('stream disconnected'));
    });
  });
  store.configureCloudSetup(id, true);
  await store.startManualLogin();
  expect(api.login).not.toHaveBeenCalled();

  // Unterbrechung der Dialogverbindung noch vor der ersten manuellen Eingabe.
  disconnect();
  await Promise.resolve();
  expect(store.error()).toContain('Verbindung zur Cloud-Einrichtung wurde unterbrochen');
  expect(store.cloudVerified()).toBe(false);
  expect(store.cloudCompleted()).toBe(false);
  expect(store.cloudCancelled()).toBe(false);
  expect(api.completeCloud).not.toHaveBeenCalled();

  // Benutzerabbruch markiert die Cloud-Einrichtung ausdrücklich als abgebrochen.
  await store.close();
  expect(store.cloudCancelled()).toBe(true);
  expect(store.cloudVerified()).toBe(false);
  expect(store.cloudCompleted()).toBe(false);

  // Neues Setup: reguläres Sitzungsende ohne Dialog-Streamabbruch bleibt sauber unterscheidbar.
  const secondSetupId = '00000000-0000-4000-8000-000000000099';
  store.configureCloudSetup(secondSetupId, true);
  await store.startManualLogin();
  api.frame.mockRejectedValueOnce(new BrowserTestSessionEndedError());
  await store.refresh();
  expect(store.session()).toBeNull();
  expect(store.cloudCancelled()).toBe(false);
  expect(store.cloudVerified()).toBe(false);
  expect(store.cloudCompleted()).toBe(false);
  expect(store.error()).not.toContain('Verbindung zur Cloud-Einrichtung wurde unterbrochen');
  expect(api.login).not.toHaveBeenCalled();
  expect(api.completeCloud).not.toHaveBeenCalled();
});
