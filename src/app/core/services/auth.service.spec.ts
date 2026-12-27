import '@angular/compiler';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Injector, runInInjectionContext, type Provider } from '@angular/core';
import { Router } from '@angular/router';
import type { AuthChangeEvent, AuthSession } from '@supabase/supabase-js';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { LandingHintService } from './landing-hint.service';
import { SyncStatusService } from './sync-status.service';
import { SessionChannelService } from './session-channel.service';
import { OfflinePurchaseDraftStore } from '../../features/purchases/services/offline-purchase-draft.store';
import { ConfirmDialogService } from '../../shared/components/confirm-dialog/confirm-dialog.service';

/**
 * Verhaltenstest des AuthService mit gefaelschtem Supabase-Client.
 *
 * Anlass: Endete die Sitzung, waehrend die App offen war, loeschte der Dienst
 * zwar seine Signale, leitete aber nicht weiter. Das Dashboard blieb stehen,
 * jede weitere Abfrage lief ohne Token und schlug mit "permission denied"
 * (42501) fehl - der Nutzer sah Rechte-Fehler statt der Anmeldeseite.
 */

/** Faengt den Rueckruf ab, den der Dienst bei Supabase registriert. */
interface TestEnvironment {
  service: AuthService;
  /** Loest ein Sitzungsereignis aus, so wie Supabase es melden wuerde. */
  report: (event: AuthChangeEvent, session: AuthSession | null) => void;
  /** Alle Ziele, zu denen der Dienst navigiert hat. */
  targets: unknown[][];
  /** Der Fehlerkanal, ueber den die Feature-Dienste ihre Fehlschlaege melden. */
  syncStatus: SyncStatusService;
  /** Protokoll der Aufrufe am Merk-Cookie der Landingpage. */
  cookie: string[];
  /** Protokoll der Aufrufe am Sitzungskanal. */
  channel: string[];
  /** Re-Authentifizierungen vor sensiblen Kontoaenderungen. */
  signInCalls: { email: string; password: string }[];
  /** Passwortaenderungen an Supabase Auth. */
  updateUserCalls: { password: string }[];
  /** Loest das Signal aus, das ein anderes Fenster gesendet haette. */
  signalSignOut: () => void;
  /** Welcher Bereich beim Abmelden an Supabase uebergeben wurde. */
  scopes: string[];
  betaActivations: string[];
}

function session(betaRegistrationCompleted = false): AuthSession {
  return {
    access_token: 'token',
    refresh_token: 'refresh',
    expires_in: 900,
    token_type: 'bearer',
    user: {
      id: 'nutzer-1',
      email: 'test@test.de',
      user_metadata: { beta_registration_completed: betaRegistrationCompleted },
    },
  } as unknown as AuthSession;
}

function buildEnvironment(
  getUserError: unknown = null,
  betaActivationErrors: readonly unknown[] = [],
  reauthError: unknown = null,
  passwordUpdateError: unknown = null,
  additionalProviders: Provider[] = [],
  signOutFailure: 'response' | 'throw' | null = null,
): TestEnvironment {
  const targets: unknown[][] = [];
  const cookie: string[] = [];
  const scopes: string[] = [];
  const betaActivations: string[] = [];
  const signInCalls: { email: string; password: string }[] = [];
  const updateUserCalls: { password: string }[] = [];
  const remainingBetaActivationErrors = [...betaActivationErrors];
  let callback: ((event: AuthChangeEvent, session: AuthSession | null) => void) | null = null;

  const supabase = {
    client: {
      from: () => ({
        select: () => ({
          eq: (_field: string, id: string) => ({
            single: async () => ({ data: { id, full_name: 'Profil ' + id }, error: null }),
          }),
        }),
      }),
      auth: {
        getSession: async () => ({ data: { session: null } }),
        getUser: async () => ({ data: { user: null }, error: getUserError }),
        signOut: async (options?: { scope?: string }) => {
          scopes.push(options?.scope ?? '(ohne Angabe)');
          if (options?.scope === 'global' && signOutFailure) {
            if (signOutFailure === 'throw') throw new Error('Auth server unavailable');
            return { error: new Error('Auth server unavailable') };
          }
          return { error: null };
        },
        signInWithPassword: async (credentials: { email: string; password: string }) => {
          signInCalls.push(credentials);
          return reauthError
            ? { data: { session: null, user: null }, error: reauthError }
            : { data: { session: session(), user: session().user }, error: null };
        },
        updateUser: async (payload: { password: string }) => {
          updateUserCalls.push(payload);
          return passwordUpdateError
            ? { data: { user: null }, error: passwordUpdateError }
            : { data: { user: session().user }, error: null };
        },
        onAuthStateChange: (cb: (e: AuthChangeEvent, s: AuthSession | null) => void) => {
          callback = cb;
          return { data: { subscription: { unsubscribe: () => undefined } } };
        },
      },
      rpc: async (name: string) => {
        betaActivations.push(name);
        return { data: [], error: remainingBetaActivationErrors.shift() ?? null };
      },
    },
  } as unknown as SupabaseService;

  const channel: string[] = [];
  let onSignedOut: (() => void) | null = null;
  const sessionChannel = {
    connect: (userId: string, _token: string, handler: () => void) => {
      channel.push(`verbinde:${userId}`);
      onSignedOut = handler;
    },
    broadcastSignOut: async (userId: string) => {
      channel.push(`sende:${userId}`);
    },
    disconnect: () => channel.push('trenne'),
  } as unknown as SessionChannelService;

  const syncStatus = new SyncStatusService();

  const injector = Injector.create({
    providers: [
      { provide: SupabaseService, useValue: supabase },
      { provide: SyncStatusService, useValue: syncStatus },
      { provide: SessionChannelService, useValue: sessionChannel },
      { provide: Router, useValue: { navigate: (commands: unknown[]) => targets.push(commands) } },
      {
        provide: LandingHintService,
        useValue: {
          setSignedInHint: () => cookie.push('anmelden'),
          clearSignedInHint: () => cookie.push('abmelden'),
        },
      },
      ...additionalProviders,
    ],
  });

  const service = runInInjectionContext(injector, () => new AuthService());

  return {
    service,
    targets,
    cookie,
    channel,
    signInCalls,
    updateUserCalls,
    scopes,
    betaActivations,
    syncStatus,
    report: (event, s) => callback?.(event, s),
    signalSignOut: () => onSignedOut?.(),
  };
}

describe('AuthService: Beta-Aktivierung', () => {
  it('übernimmt beim Teambeitritt das neue Profil und startet keine eigene Beta', async () => {
    const { service, report, betaActivations } = buildEnvironment();
    await service.sessionReady;
    report('SIGNED_IN', session());
    await Promise.resolve();
    expect(service.userName()).toBe('Profil nutzer-1');
    const teamSession = session(true);
    teamSession.user.id = 'team-member';
    teamSession.user.user_metadata['team_invitation'] = 'true';
    report('SIGNED_IN', teamSession);
    expect(service.profile()).toBeNull();
    await Promise.resolve();
    expect(service.userName()).toBe('Profil team-member');
    expect(betaActivations).toEqual([]);
  });

  it('verwirft eine verspätete Profilantwort nach der Abmeldung', async () => {
    const { service, report } = buildEnvironment();
    await service.sessionReady;
    report('SIGNED_IN', session());
    report('SIGNED_OUT', null);
    await Promise.resolve();
    expect(service.profile()).toBeNull();
  });

  it('startet einen ausstehenden Beta-Zugang ueber die Datenbankfunktion', async () => {
    const environment = buildEnvironment();

    await environment.service.activatePendingBetaAccess();

    expect(environment.betaActivations).toEqual(['activate_beta_access']);
  });

  it('versucht die Aktivierung nach abgeschlossener Registrierung je App-Start nur einmal', async () => {
    const environment = buildEnvironment();
    const registeredSession = session(true);

    environment.report('SIGNED_IN', registeredSession);
    environment.report('TOKEN_REFRESHED', registeredSession);
    await Promise.resolve();

    expect(environment.betaActivations).toEqual(['activate_beta_access']);
  });

  it('versucht eine fehlgeschlagene Aktivierung bei einem spaeteren Sitzungsereignis erneut', async () => {
    const environment = buildEnvironment(null, [{ message: 'Netzwerkfehler' }]);
    const registeredSession = session(true);

    environment.report('SIGNED_IN', registeredSession);
    await Promise.resolve();
    await Promise.resolve();
    environment.report('TOKEN_REFRESHED', registeredSession);
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.betaActivations).toEqual(['activate_beta_access', 'activate_beta_access']);
  });

  it('startet die Beta nicht allein durch das Oeffnen des Einladungslinks', async () => {
    const environment = buildEnvironment();

    environment.report('SIGNED_IN', session(false));
    await Promise.resolve();

    expect(environment.betaActivations).toEqual([]);
  });
});

describe('AuthService: Passwort ändern', () => {
  it('bestätigt zuerst das aktuelle Passwort und ändert danach das Passwort', async () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());

    const result = await environment.service.changePassword('alt-passwort', 'neues-passwort-123');

    expect(environment.signInCalls).toEqual([{ email: 'test@test.de', password: 'alt-passwort' }]);
    expect(environment.updateUserCalls).toEqual([
      { password: 'neues-passwort-123', current_password: 'alt-passwort' },
    ]);
    expect(result.error).toBeNull();
  });

  it('ändert bei falschem aktuellen Passwort nichts', async () => {
    const environment = buildEnvironment(null, [], { message: 'Invalid login credentials' });
    environment.report('SIGNED_IN', session());

    const result = await environment.service.changePassword('falsch', 'neues-passwort-123');

    expect(environment.updateUserCalls).toEqual([]);
    expect(result.error?.message).toBe('Das aktuelle Passwort ist nicht korrekt.');
  });

  it('weist zu kurze neue Passwörter vor einem Supabase-Aufruf zurück', async () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());

    const result = await environment.service.changePassword('alt-passwort', 'zu-kurz');

    expect(environment.signInCalls).toEqual([]);
    expect(environment.updateUserCalls).toEqual([]);
    expect(result.error?.message).toContain('mindestens 10 Zeichen');
  });

  it('weist Passwortänderungen ohne angemeldeten Nutzer zurück', async () => {
    const environment = buildEnvironment();

    const result = await environment.service.changePassword('alt-passwort', 'neues-passwort-123');

    expect(environment.signInCalls).toEqual([]);
    expect(result.error?.message).toBe('Nicht angemeldet');
  });

  it('meldet einen Fehler beim Setzen des neuen Passworts ohne Erfolg zurück', async () => {
    const environment = buildEnvironment(null, [], null, { message: 'Password update failed' });
    environment.report('SIGNED_IN', session());

    const result = await environment.service.changePassword('alt-passwort', 'neues-passwort-123');

    expect(environment.signInCalls).toHaveLength(1);
    expect(environment.updateUserCalls).toEqual([
      { password: 'neues-passwort-123', current_password: 'alt-passwort' },
    ]);
    expect(result.error?.message).toBe('Password update failed');
  });
});

describe('AuthService: Sitzungsende bei offener App', () => {
  let environment: TestEnvironment;

  beforeEach(() => {
    environment = buildEnvironment();
  });

  it('leitet auf die Anmeldeseite, wenn eine bestehende Sitzung endet', () => {
    environment.report('SIGNED_IN', session());
    expect(environment.service.isAuthenticated()).toBe(true);

    environment.report('SIGNED_OUT', null);

    expect(environment.service.isAuthenticated()).toBe(false);
    expect(environment.targets).toEqual([['/auth/login']]);
  });

  it('löscht den gespeicherten Stand der Übersicht, wenn eine Sitzung endet', () => {
    const removed: string[] = [];
    vi.stubGlobal('localStorage', {
      length: 1,
      key: () => 'flipbase_last_overview:nutzer-1:default',
      removeItem: (key: string) => removed.push(key),
    });
    try {
      environment.report('SIGNED_IN', session());
      expect(removed).toEqual([]);
      environment.report('SIGNED_OUT', null);
      expect(removed).toEqual(['flipbase_last_overview:nutzer-1:default']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leitet nicht weiter, wenn beim Start ohnehin niemand angemeldet ist', () => {
    // Supabase meldet direkt nach dem Start INITIAL_SESSION mit null. Wer die
    // Anmeldeseite offen hat, darf davon nicht erneut dorthin geworfen werden.
    environment.report('INITIAL_SESSION', null);

    expect(environment.targets).toEqual([]);
  });

  it('leitet nicht weiter, solange die Sitzung erneuert wird', () => {
    environment.report('SIGNED_IN', session());
    environment.report('TOKEN_REFRESHED', session());

    expect(environment.service.isAuthenticated()).toBe(true);
    expect(environment.targets).toEqual([]);
  });

  it('setzt und entfernt dabei das Merk-Cookie der Landingpage', () => {
    environment.report('SIGNED_IN', session());
    expect(environment.cookie).toEqual(['anmelden']);

    environment.report('SIGNED_OUT', null);
    expect(environment.cookie).toEqual(['anmelden', 'abmelden']);
  });
});

/**
 * Scheitern Datenabfragen mit 42501, weil gar kein Token mehr mitgeht, merkt
 * supabase-js davon nichts - es erfaehrt erst bei der naechsten Token-
 * Erneuerung, dass die Sitzung weg ist. Bis dahin blieb die App stehen und
 * sammelte Rechte-Fehler. Deshalb fragt sie bei solchen Codes nach.
 *
 * 42501 kann aber auch ein echter Rechte-Fehler sein. Abgemeldet wird darum
 * nur, wenn die Nachfrage die Sitzung tatsaechlich als widerrufen meldet.
 */
describe('AuthService: Rechte-Fehler als Hinweis auf eine tote Sitzung', () => {
  it('meldet ab, wenn die Nachfrage die Sitzung als widerrufen meldet', async () => {
    const environment = buildEnvironment({ status: 403, message: 'Session not found' });
    environment.report('SIGNED_IN', session());

    environment.syncStatus.report('Laden des Profils', { code: '42501' });
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.targets).toEqual([['/auth/login']]);
  });

  it('laesst die Anmeldung in Ruhe, wenn es ein echter Rechte-Fehler war', async () => {
    const environment = buildEnvironment(null);
    environment.report('SIGNED_IN', session());

    environment.syncStatus.report('Laden eines fremden Workspace', { code: '42501' });
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.service.isAuthenticated()).toBe(true);
    expect(environment.targets).toEqual([]);
  });

  it('fragt bei einem abgelaufenen Token ebenfalls nach', async () => {
    const environment = buildEnvironment({ status: 403, message: 'Session not found' });
    environment.report('SIGNED_IN', session());

    environment.syncStatus.report('Laden des Kontos', { code: 'PGRST303' });
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.targets).toEqual([['/auth/login']]);
  });

  it('fragt bei harmlosen Fehlern gar nicht erst nach', async () => {
    const environment = buildEnvironment({ status: 403, message: 'Session not found' });
    environment.report('SIGNED_IN', session());

    environment.syncStatus.report('Einkauf speichern', { code: '23505' });
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.targets).toEqual([]);
  });
});

/**
 * Wird eine Sitzung anderswo beendet, kann ein offenes Fenster das von sich
 * aus nicht bemerken: Sein Token ist gueltig, die Datenbank antwortet ihm
 * normal. Deshalb sagt die abmeldende Instanz es ueber einen privaten Kanal -
 * dasselbe Prinzip wie ein Server-Push.
 */
describe('AuthService: Sitzungskanal', () => {
  it('hoert nach dem Anmelden auf dem eigenen Kanal mit', () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());

    expect(environment.channel).toContain('verbinde:nutzer-1');
  });

  it('schliesst den Kanal, wenn die Sitzung endet', () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());
    environment.report('SIGNED_OUT', null);

    expect(environment.channel).toContain('trenne');
  });

  it('sagt beim Abmelden auf allen Geraeten Bescheid, bevor es die Sitzung beendet', async () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());
    environment.channel.length = 0;

    await environment.service.signOutEverywhere();

    // Erst senden, dann trennen - danach duerfte nicht mehr gesendet werden.
    expect(environment.channel[0]).toBe('sende:nutzer-1');
    expect(environment.channel).toContain('trenne');
  });

  it('meldet sich ab, wenn das Signal kommt und die Nachfrage es bestaetigt', async () => {
    const environment = buildEnvironment({ status: 403, message: 'Session not found' });
    environment.report('SIGNED_IN', session());

    environment.signalSignOut();
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.targets).toEqual([['/auth/login']]);
  });

  it('bleibt angemeldet, wenn das Signal kommt, die Sitzung aber noch gilt', async () => {
    const environment = buildEnvironment(null);
    environment.report('SIGNED_IN', session());

    environment.signalSignOut();
    await Promise.resolve();
    await Promise.resolve();

    expect(environment.service.isAuthenticated()).toBe(true);
    expect(environment.targets).toEqual([]);
  });
});

/**
 * `supabase.auth.signOut()` verwendet ohne Angabe den Bereich "global" - ein
 * Aufruf ohne Parameter beendet also jede Sitzung auf jedem Geraet. Genau das
 * tat der Knopf "Abmelden" im Kopfbereich, ohne es anzukuendigen.
 */
describe('AuthService: Reichweite des Abmeldens', () => {
  it('meldet online weiter ab, wenn die dauerhafte Puffersperre im lokalen Speicher scheitert', async () => {
    const offlineStore = {
      noteIdentity: vi.fn(),
      lock: vi.fn().mockRejectedValue(new Error('IndexedDB write failed')),
    };
    const environment = buildEnvironment(null, [], null, null, [
      { provide: OfflinePurchaseDraftStore, useValue: offlineStore },
    ]);
    await environment.service.sessionReady;
    environment.report('SIGNED_IN', session());

    await expect(environment.service.signOut()).resolves.toBeUndefined();

    expect(offlineStore.lock).toHaveBeenCalled();
    expect(environment.scopes).toEqual(['local']);
    expect(environment.service.currentUser()).toBeNull();
    expect(environment.service.isLoading()).toBe(false);
    expect(environment.targets).toContainEqual(['/auth/login']);
  });

  it('sperrt den Einkaufspuffer beim Abmelden ohne Exportdialog und bewahrt gespeicherte Inhalte', async () => {
    const storedDrafts = [{ id: 'pending-purchase', state: 'queued' }];
    const offlineStore = {
      list: vi.fn().mockResolvedValue(storedDrafts),
      lock: vi.fn().mockResolvedValue(undefined),
      noteIdentity: vi.fn(),
      exportCurrent: vi.fn(),
      delete: vi.fn(),
    };
    const question = vi.fn().mockResolvedValue(false);
    const environment = buildEnvironment(null, [], null, null, [
      { provide: OfflinePurchaseDraftStore, useValue: offlineStore },
      { provide: ConfirmDialogService, useValue: { ask: question } },
    ]);
    environment.report('SIGNED_IN', session());

    await environment.service.signOut();

    expect(question).not.toHaveBeenCalled();
    expect(offlineStore.exportCurrent).not.toHaveBeenCalled();
    expect(offlineStore.delete).not.toHaveBeenCalled();
    expect(offlineStore.lock).toHaveBeenCalled();
    expect(storedDrafts).toEqual([{ id: 'pending-purchase', state: 'queued' }]);
    expect(environment.scopes).toEqual(['local']);
    expect(environment.service.isAuthenticated()).toBe(false);
    expect(environment.targets).toEqual([['/auth/login']]);
  });
  it('das normale Abmelden betrifft nur diesen Browser', async () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());

    await environment.service.signOut();

    expect(environment.scopes).toEqual(['local']);
  });

  it('fuer alle Geraete gibt es einen eigenen, benannten Weg', async () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());

    await environment.service.signOutEverywhere();

    expect(environment.scopes).toEqual(['global']);
  });

  it.each(['response', 'throw'] as const)(
    'beendet die SDK-Sitzung lokal, wenn die globale Abmeldung fehlschlaegt: %s',
    async (failure) => {
      const environment = buildEnvironment(null, [], null, null, [], failure);
      environment.report('SIGNED_IN', session());

      await environment.service.signOutEverywhere();

      expect(environment.scopes).toEqual(['global', 'local']);
      expect(environment.service.session()).toBeNull();
      expect(environment.service.isAuthenticated()).toBe(false);
      expect(environment.service.isLoading()).toBe(false);
      expect(environment.targets).toContainEqual(['/auth/login']);
    },
  );

  it('meldet in beiden Faellen lokal ab und fuehrt zur Anmeldeseite', async () => {
    const environment = buildEnvironment();
    environment.report('SIGNED_IN', session());

    await environment.service.signOut();

    expect(environment.service.isAuthenticated()).toBe(false);
    expect(environment.targets).toContainEqual(['/auth/login']);
  });
});
