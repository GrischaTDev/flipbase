import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VintedLocalExtensionBridge,
  VintedLocalExtensionBusyError,
} from './vinted-local-extension-bridge';

describe('Lokale Vinted-Erweiterungsbrücke', () => {
  it('nimmt die Erreichbarkeitsmeldung bei verlorenem Hintergrunddienst zurück', () => {
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    accountStatus(null, true);
    expect(bridge.installed()).toBe(true);
    expect(bridge.sellerOffersAvailable()).toBe(true);
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: location.origin,
        source: window,
        data: { type: 'FLIPBASE_EXTENSION_STATUS', installed: false, vintedLocal: false },
      }),
    );
    expect(bridge.installed()).toBe(false);
    expect(bridge.localAccount()).toBeUndefined();
    expect(bridge.sellerOffersAvailable()).toBe(false);
  });
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [VintedLocalExtensionBridge] });
    vi.useFakeTimers();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  function response(requestId: string, origin = location.origin, source: Window | null = window) {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin,
        source,
        data: {
          type: 'FLIPBASE_VINTED_LOCAL_RESULT',
          requestId,
          success: true,
          result: { identity: 'confirmed' },
        },
      }),
    );
  }
  function accountStatus(
    localAccount?: unknown,
    sellerOffers?: boolean,
    bindingMessages?: boolean,
  ): void {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: location.origin,
        source: window,
        data: {
          type: 'FLIPBASE_EXTENSION_STATUS',
          installed: true,
          vintedLocal: true,
          ...(sellerOffers === undefined ? {} : { vintedSellerOffers: sellerOffers }),
          ...(bindingMessages === undefined
            ? {}
            : { vintedConnectionMessageSend: bindingMessages }),
          ...(localAccount === undefined ? {} : { localAccount }),
        },
      }),
    );
  }
  it('gibt Verkäuferangebote nur mit ausdrücklich gemeldeter aktueller Fähigkeit frei', () => {
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    accountStatus(null);
    expect(bridge.sellerOffersAvailable()).toBe(false);
    accountStatus(null, true);
    expect(bridge.sellerOffersAvailable()).toBe(true);
    accountStatus(null);
    expect(bridge.sellerOffersAvailable()).toBe(false);
    accountStatus(null, true);
    bridge.checkInstallation();
    vi.advanceTimersByTime(3_000);
    expect(bridge.sellerOffersAvailable()).toBe(false);
  });
  it('erkennt verbindungsgebundenen Versand nur mit ausdrücklich gemeldeter Erweiterungsfähigkeit', () => {
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    accountStatus(null);
    expect(bridge.connectionMessageSendAvailable()).toBe(false);
    accountStatus(null, false, true);
    expect(bridge.connectionMessageSendAvailable()).toBe(true);
    accountStatus(null);
    expect(bridge.connectionMessageSendAvailable()).toBe(false);
    accountStatus(null, false, true);
    bridge.checkInstallation();
    vi.advanceTimersByTime(3_000);
    expect(bridge.connectionMessageSendAvailable()).toBe(false);
  });

  it('unterscheidet unbekannte und freie Browserprofile', () => {
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    expect(bridge.localAccount()).toBeUndefined();
    accountStatus();
    expect(bridge.installed()).toBe(true);
    expect(bridge.localAccount()).toBeUndefined();
    accountStatus(null);
    expect(bridge.localAccount()).toBeNull();
    accountStatus();
    expect(bridge.localAccount()).toBeUndefined();
  });
  it.each(['linked', 'expired', 'paused', 'revoked'] as const)(
    'übernimmt öffentliche Profilbindung im Zustand %s',
    (state) => {
      const bridge = TestBed.inject(VintedLocalExtensionBridge);
      const binding = {
        boundUsername: 'my-vinted-account',
        boundConnectionId: '35000000-0000-4000-8000-000000000021',
        expiresAt: '2026-10-07T10:00:00.000Z',
        state,
      };
      accountStatus(binding);
      expect(bridge.localAccount()).toEqual(binding);
      expect(Object.isFrozen(bridge.localAccount())).toBe(true);
    },
  );
  it.each([
    {
      boundUsername: '',
      boundConnectionId: '35000000-0000-4000-8000-000000000021',
      expiresAt: '2026-10-07T10:00:00.000Z',
      state: 'linked',
    },
    {
      boundUsername: 'konto',
      boundConnectionId: 'other',
      expiresAt: '2026-10-07T10:00:00.000Z',
      state: 'linked',
    },
    {
      boundUsername: null,
      boundConnectionId: '35000000-0000-4000-8000-000000000021',
      expiresAt: 'later',
      state: 'linked',
    },
    {
      boundUsername: null,
      boundConnectionId: '35000000-0000-4000-8000-000000000021',
      expiresAt: '2026-10-07T10:00:00.000Z',
      state: 'unknown',
    },
    {
      boundUsername: null,
      boundConnectionId: '35000000-0000-4000-8000-000000000021',
      expiresAt: '2026-10-07T10:00:00.000Z',
      state: 'linked',
      token: 'private',
    },
  ])('ignoriert ungültige öffentliche Profilbindungen', (binding) => {
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    accountStatus(binding);
    expect(bridge.localAccount()).toBeUndefined();
    expect(bridge.installed()).toBe(false);
  });
  it('verwirft Profilbindung nach ausbleibender neuer Installationsantwort', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    accountStatus({
      boundUsername: null,
      boundConnectionId: '35000000-0000-4000-8000-000000000021',
      expiresAt: '2026-10-07T10:00:00.000Z',
      state: 'linked',
    });
    bridge.checkInstallation();
    vi.advanceTimersByTime(3_000);
    expect(bridge.localAccount()).toBeUndefined();
  });
  it('erkennt nur die lokale Vinted-Erweiterung aus dem eigenen Fenster und Origin', () => {
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    const status = (origin: string, source: Window | null, vintedLocal: boolean) =>
      window.dispatchEvent(
        new MessageEvent('message', {
          origin,
          source,
          data: { type: 'FLIPBASE_EXTENSION_STATUS', installed: true, vintedLocal },
        }),
      );
    status('https://foreign.example', window, true);
    status(location.origin, null, true);
    status(location.origin, window, false);
    expect(bridge.installed()).toBe(false);
    status(location.origin, window, true);
    expect(bridge.installed()).toBe(true);
  });
  it('beendet beim Kontowechsel nur Kontovorgänge und lässt die Statusabfrage weiterlaufen', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    const status = bridge.request('FLIPBASE_VINTED_LOCAL_READINESS');
    const statusRequestId = (post.mock.calls[0]![0] as { requestId: string }).requestId;
    const sync = expect(bridge.request('FLIPBASE_VINTED_LOCAL_SYNC')).rejects.toThrow('gewechselt');
    bridge.cancel();
    await sync;
    response(statusRequestId);
    await expect(status).resolves.toEqual({ identity: 'confirmed' });
  });
  it('ignoriert fremde Quellen, Origins und Anfragekennungen', async () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    const pending = bridge.request('FLIPBASE_VINTED_LOCAL_PREPARE');
    const request = post.mock.calls[0][0] as { requestId: string };
    response(request.requestId, 'https://foreign.example');
    response(request.requestId, location.origin, null);
    response('wrong-request');
    let resolved = false;
    void pending.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    response(request.requestId);
    expect(await pending).toEqual({ identity: 'confirmed' });
    expect(post.mock.calls[0][1]).toBe(location.origin);
  });
  it('zeigt eine fehlende Installationsantwort und kann danach erneut prüfen', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    bridge.checkInstallation();
    expect(bridge.checkingInstallation()).toBe(true);
    vi.advanceTimersByTime(3_000);
    expect(bridge.checkingInstallation()).toBe(false);
    expect(bridge.installationCheckFailed()).toBe(true);
    bridge.checkInstallation();
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: location.origin,
        source: window,
        data: { type: 'FLIPBASE_EXTENSION_STATUS', installed: true, vintedLocal: true },
      }),
    );
    expect(bridge.installed()).toBe(true);
    expect(bridge.checkingInstallation()).toBe(false);
    expect(bridge.installationCheckFailed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('behält eine erkannte Installation während der erneuten Prüfung bei', () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const bridge = TestBed.inject(VintedLocalExtensionBridge);
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: location.origin,
        source: window,
        data: { type: 'FLIPBASE_EXTENSION_STATUS', installed: true, vintedLocal: true },
      }),
    );
    bridge.checkInstallation();
    expect(bridge.installed()).toBe(true);
    TestBed.resetTestingModule();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('beendet eine fehlende Erweiterungsantwort nach einer Minute', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const pending = TestBed.inject(VintedLocalExtensionBridge).request(
      'FLIPBASE_VINTED_LOCAL_PREPARE',
    );
    const assertion = expect(pending).rejects.toThrow('Erweiterung');
    await vi.advanceTimersByTimeAsync(60_000);
    await assertion;
  });
  it('beendet auch eine fehlende Synchronisierungsantwort nach einer Minute', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const pending = TestBed.inject(VintedLocalExtensionBridge).request(
      'FLIPBASE_VINTED_LOCAL_SYNC',
      { workspaceId: 'workspace', connectionId: 'account' },
    );
    const assertion = expect(pending).rejects.toThrow('Erweiterung');
    await vi.advanceTimersByTimeAsync(60_000);
    await assertion;
  });
  it.each([
    [{ error: 'Erweiterung beschäftigt', code: 'local_busy' }, true],
    [{ error: 'Ein lokaler Vorgang läuft bereits. Warte bis er beendet ist.' }, true],
    [{ error: 'Vinted-Anmeldung fehlt', code: 'login_required' }, false],
  ])('kennzeichnet nur eine belegte Erweiterung als wiederholbar', async (failure, busy) => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const pending = TestBed.inject(VintedLocalExtensionBridge).request(
      'FLIPBASE_VINTED_LOCAL_INBOX_DETAIL',
    );
    const request = post.mock.calls[0][0] as { requestId: string };
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: location.origin,
        source: window,
        data: {
          type: 'FLIPBASE_VINTED_LOCAL_RESULT',
          requestId: request.requestId,
          success: false,
          ...failure,
        },
      }),
    );
    const error = await pending.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof VintedLocalExtensionBusyError).toBe(busy);
    expect((error as Error).message).toBe(failure.error);
  });
  it('verwirft offene Anfragen beim Verlassen der Ansicht', async () => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const pending = TestBed.inject(VintedLocalExtensionBridge).request(
      'FLIPBASE_VINTED_LOCAL_PREPARE',
    );
    const assertion = expect(pending).rejects.toThrow('geschlossen');
    TestBed.resetTestingModule();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('leitet vollständige Quelldetails nicht aus Versionsnummer oder allgemeiner Vinted-Erkennung ab', () => {
  TestBed.configureTestingModule({ providers: [VintedLocalExtensionBridge] });
  const bridge = TestBed.inject(VintedLocalExtensionBridge);
  for (const data of [
    { type: 'FLIPBASE_EXTENSION_STATUS', installed: true, vintedLocal: true, version: '9.0.0' },
    {
      type: 'FLIPBASE_EXTENSION_STATUS',
      installed: true,
      vintedLocal: true,
      vintedSourceDetails: true,
    },
    { type: 'FLIPBASE_EXTENSION_STATUS', installed: false, vintedLocal: false },
  ]) {
    window.dispatchEvent(
      new MessageEvent('message', { source: window, origin: location.origin, data }),
    );
    expect(bridge.sourceDetailsAvailable()).toBe(data['vintedSourceDetails'] === true);
  }
  TestBed.resetTestingModule();
});
