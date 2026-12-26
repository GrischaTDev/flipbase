import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthSession, User } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { LoggerService } from './logger.service';
import { UserProfile } from '../models/flipbase.models';
import { SyncStatusService } from './sync-status.service';
import { clearLastOverviews } from '../utils/last-overview-storage';
import { LandingHintService } from './landing-hint.service';
import { SessionChannelService } from './session-channel.service';
import { WebPushRevocationStoreService } from './web-push-revocation-store.service';
import { WebPushApiService } from './web-push-api.service';
import { OfflinePurchaseDraftStore } from '../../features/purchases/services/offline-purchase-draft.store';

export interface ProfileUpdateResult {
  readonly error: Error | null;
  readonly reportedBySyncStatus: boolean;
}

export interface PasswordChangeResult {
  readonly error: Error | null;
  readonly reportedBySyncStatus: boolean;
}

/**
 * Ob eine Antwort des Auth-Dienstes bedeutet: "Diese Sitzung gibt es nicht
 * mehr."
 *
 * Nur 401 und 403 zählen. Alles andere – vor allem ein nicht erreichbarer
 * Server, der ohne Statuscode zurückkommt – darf **nicht** zum Abmelden
 * führen: Sonst wirft ein kurzer Netzausfall den Nutzer aus einer gültigen
 * Sitzung.
 */
export function istSitzungWiderrufen(fehler: unknown): boolean {
  if (!fehler || typeof fehler !== 'object') return false;
  const status = (fehler as { status?: unknown }).status;
  return status === 401 || status === 403;
}

/**
 * Anmeldung und Sitzungsverwaltung.
 *
 * Wichtige Unterscheidung:
 * - `isAuthenticated` bedeutet: es gibt eine **echte** Supabase-Sitzung.
 * - `canAccessApp` ist das, worauf der Router-Guard prüft.
 *
 * Diese Begriffe waren zuvor in einer einzigen Variable vermischt, die
 * standardmässig auf "angemeldet" stand. Damit war jede Zugriffsprüfung
 * wirkungslos.
 */
@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly supabase = inject(SupabaseService);
  private readonly logger = inject(LoggerService, { optional: true });
  private readonly syncStatus = inject(SyncStatusService, { optional: true });
  private readonly router = inject(Router);
  private readonly landingHint = inject(LandingHintService);
  private readonly sessionChannel = inject(SessionChannelService);
  private readonly pushRevocations = inject(WebPushRevocationStoreService, { optional: true });
  private readonly pushApi = inject(WebPushApiService, { optional: true });
  private readonly offlineDrafts = inject(OfflinePurchaseDraftStore, { optional: true });
  private readonly betaActivationAttempts = new Set<string>();
  private profileLoad = Promise.resolve();

  readonly session = signal<AuthSession | null>(null);
  readonly currentUser = signal<User | null>(null);
  readonly profile = signal<UserProfile | null>(null);
  readonly isLoading = signal<boolean>(false);

  /** Echte Anmeldung – ausschliesslich eine gültige Supabase-Sitzung. */
  readonly isAuthenticated = computed<boolean>(() => !!this.currentUser());

  /** Zugriffsrecht auf die Anwendung: nur mit echter Supabase-Sitzung. */
  readonly canAccessApp = computed<boolean>(() => this.isAuthenticated());

  readonly userEmail = computed<string>(() => this.currentUser()?.email ?? '');

  readonly userName = computed<string>(() => {
    if (!this.isAuthenticated()) return '';
    return (
      this.profile()?.full_name ||
      this.currentUser()?.user_metadata?.['full_name'] ||
      this.userEmail().split('@')[0] ||
      'Reseller'
    );
  });

  /**
   * Wird aufgelöst, sobald die gespeicherte Sitzung geprüft wurde.
   * Der Router-Guard wartet darauf, statt eine feste Zeitspanne zu raten.
   */
  readonly sessionReady: Promise<void>;

  constructor() {
    this.sessionReady = this.initAuth();
    this.watchAuthState();

    // Scheitern Datenabfragen mit Rechte-Fehlern, kann die Anmeldung tot sein,
    // ohne dass supabase-js es merkt: Es erfaehrt davon erst bei der naechsten
    // Token-Erneuerung. Bis dahin bliebe die App stehen und sammelte Fehler.
    this.syncStatus?.beiSitzungsverdacht(() => void this.pruefeSitzungNach());
    if (typeof window !== 'undefined') {
      const flushPush = () => void this.flushPushRevocations();
      window.addEventListener('online', flushPush);
      inject(DestroyRef).onDestroy(() => window.removeEventListener('online', flushPush));
      flushPush();
    }
  }
  private async flushPushRevocations(): Promise<void> {
    try {
      if (this.pushRevocations && this.pushApi)
        await this.pushRevocations.flush((generationId, token) =>
          this.pushApi
            ? this.pushApi.revokeBinding(generationId, token)
            : Promise.reject(new Error('Push-API fehlt.')),
        );
    } catch {
      this.logger?.warn('Der gespeicherte Push-Widerruf ist noch ausstehend!');
    }
  }

  /**
   * Fragt beim Server nach, ob die Anmeldung noch gilt.
   *
   * Wird nur nach einem verdaechtigen Fehlercode aufgerufen. Ein `42501` kann
   * genauso ein echter Rechte-Fehler sein – deshalb entscheidet nicht der
   * Fehlercode ueber das Abmelden, sondern die Antwort des Auth-Dienstes.
   */
  private async pruefeSitzungNach(): Promise<void> {
    if (!this.isAuthenticated()) return;

    try {
      const { error } = await this.supabase.client.auth.getUser();
      if (istSitzungWiderrufen(error)) {
        this.verwerfeSitzung();
      }
    } catch {
      // Nicht erreichbar heisst nicht abgemeldet.
    }
  }

  /**
   * Loescht alles, was zu einer Anmeldung gehoert – ohne zu navigieren.
   *
   * Steht an einer Stelle, weil jede vergessene Zeile hier bedeutet, dass ein
   * abgemeldeter Nutzer noch Reste seiner Sitzung sieht.
   */
  private leereSitzungsdaten(): void {
    const userId = this.currentUser()?.id;
    if (userId) clearLastOverviews();
    if (userId)
      void this.offlineDrafts
        ?.lock()
        .catch(() =>
          this.logger?.warn('Der lokale Entwurfskontext konnte nicht dauerhaft gesperrt werden!'),
        );
    if (userId) {
      try {
        this.pushRevocations?.markForRevoke(userId);
      } catch {
        this.logger?.warn(
          'Der lokale Push-Widerruf konnte nicht gesichert werden! Die serverseitige Sitzungsprüfung bleibt aktiv.',
        );
      }
    }
    this.session.set(null);
    this.currentUser.set(null);
    this.profile.set(null);
    this.landingHint.abmelden();
    this.sessionChannel.trenne();
  }

  /** Raeumt die Anmeldung lokal ab und fuehrt zur Anmeldeseite. */
  private verwerfeSitzung(): void {
    this.leereSitzungsdaten();
    this.router.navigate(['/auth/login']);
  }

  /**
   * Stellt eine bestehende Sitzung wieder her. Schlägt der Aufruf fehl, gilt
   * der Nutzer als nicht angemeldet – es wird **nicht** ersatzweise Zugriff
   * gewährt.
   *
   * `getSession()` liest nur den Browser-Speicher und fragt niemanden. Wurde
   * die Sitzung inzwischen beendet – etwa über "Von allen Geräten abmelden" –
   * merkt der Browser davon nichts, solange sein Token noch nicht abgelaufen
   * ist. Deshalb einmal beim Start beim Server nachfragen.
   */
  private async initAuth(): Promise<void> {
    this.isLoading.set(true);
    try {
      const { data } = await this.supabase.client.auth.getSession();
      if (data?.session) {
        const { error } = await this.supabase.client.auth.getUser();
        if (istSitzungWiderrufen(error)) {
          clearLastOverviews();
          await this.offlineDrafts?.lock();
          // Supabase räumt die Sitzung dabei selbst weg; hier bleibt nur, den
          // Hinweis auf der Landingpage zu entfernen und abgemeldet zu bleiben.
          this.landingHint.abmelden();
          return;
        }

        this.applySession(data.session);
        await this.profileLoad;
      }
    } catch {
      // Backend nicht erreichbar: Nutzer bleibt abgemeldet.
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Hält die Sitzung aktuell – etwa bei Token-Erneuerung oder einer Abmeldung
   * in einem anderen Browser-Tab.
   */
  private watchAuthState(): void {
    try {
      this.supabase.client.auth.onAuthStateChange((_event, session) => {
        if (session) {
          this.applySession(session);
        } else {
          // Deckt den serverseitigen Ablauf und das Abmelden in einem anderen
          // Tab ab.
          //
          // Weitergeleitet wird nur, wenn zuvor wirklich jemand angemeldet war:
          // Ohne Weiterleitung bliebe die Seite stehen, auf der man gerade ist –
          // der Guard prüft nur beim Navigieren, nicht dauernd. Beim Start
          // meldet Supabase aber INITIAL_SESSION mit null, und das darf
          // niemanden von der Anmeldeseite wegschicken.
          if (this.currentUser()) {
            this.verwerfeSitzung();
          } else {
            this.leereSitzungsdaten();
          }
        }
      });
    } catch {
      // Ohne erreichbares Backend gibt es keine Sitzungsereignisse.
    }
  }

  private applySession(session: AuthSession): void {
    const userChanged = this.currentUser()?.id !== session.user.id;
    this.offlineDrafts?.noteIdentity(session.user.id);
    this.session.set(session);
    this.currentUser.set(session.user);
    // Einladungen können die Sitzung ohne vorherige Abmeldung direkt ersetzen.
    if (userChanged) {
      this.profile.set(null);
      this.profileLoad = this.loadProfile(session.user.id);
    }
    // Der Landingpage mitteilen, dass hier jemand angemeldet ist.
    this.landingHint.anmelden();

    // Auf dem eigenen Sitzungskanal mithoeren: Wird die Anmeldung anderswo
    // beendet, koennte dieses Fenster es sonst nicht bemerken - sein Token
    // bliebe gueltig und die Datenbank antwortete ihm normal weiter.
    this.sessionChannel.verbinde(session.user.id, session.access_token, () =>
      // Ein Signal allein meldet niemanden ab, erst die Nachfrage entscheidet.
      this.pruefeSitzungNach(),
    );

    // Der Einladungslink erzeugt bereits eine Sitzung, darf die Laufzeit aber
    // noch nicht starten. Erst die Passwortseite setzt dieses Merkmal. Falls
    // der erste Aktivierungsaufruf dort wegen eines Netzausfalls scheitert,
    // versucht ein spaeterer App-Start oder Login den idempotenten Aufruf
    // einmal erneut.
    if (
      session.user.user_metadata?.['beta_registration_completed'] === true &&
      session.user.user_metadata?.['team_invitation'] !== 'true' &&
      !this.betaActivationAttempts.has(session.user.id)
    ) {
      this.betaActivationAttempts.add(session.user.id);
      void this.activatePendingBetaAccess().catch((error: unknown) => {
        this.betaActivationAttempts.delete(session.user.id);
        this.syncStatus?.melde('Starten des Beta-Zugangs', error);
      });
    }
  }

  /** Startet eine angenommene Beta erst nach abgeschlossener Registrierung. */
  async activatePendingBetaAccess(): Promise<void> {
    const { error } = await this.supabase.client.rpc('activate_beta_access');
    if (error) {
      throw new Error(error.message || 'Beta-Zugang konnte nicht gestartet werden.');
    }
  }

  async loadProfile(userId: string): Promise<void> {
    try {
      const { data, error } = await this.supabase.client
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (this.currentUser()?.id !== userId) return;
      if (error) {
        // Die Anmeldung bleibt gueltig, aber Name und Rolle fehlen dann
        // ueberall - das soll man sehen und nicht raten muessen.
        this.syncStatus?.melde('Laden des Profils', error);
      } else if (data) {
        this.profile.set(data as UserProfile);
      }
    } catch {
      // Profil ist optional – die Anmeldung bleibt davon unberührt.
    }
  }

  /** Uebersetzt die englischen Meldungen von Supabase in verstaendliches Deutsch. */
  private mapAuthErrorToGerman(error: unknown): Error {
    const msg =
      error instanceof Error
        ? error.message
        : error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : String(error ?? '');
    if (msg.includes('Invalid login credentials')) {
      return new Error(
        'E-Mail-Adresse oder Passwort ist nicht korrekt oder das Konto existiert noch nicht. Bitte registriere dich zuerst neu.',
      );
    }
    if (
      msg.includes('Failed to fetch') ||
      msg.includes('fetch') ||
      msg.includes('network') ||
      msg.includes('NetworkError')
    ) {
      return new Error(
        'Verbindung zum Server fehlgeschlagen. Bitte prüfe deine Internetverbindung oder starte den Datenbank-Dienst.',
      );
    }
    if (msg.includes('User already registered') || msg.includes('already registered')) {
      return new Error(
        'Ein Konto mit dieser E-Mail-Adresse existiert bereits. Bitte melde dich an.',
      );
    }
    if (msg.includes('Password should be at least')) {
      return new Error('Das Passwort ist zu kurz. Bitte verwende mindestens 10 Zeichen.');
    }
    if (msg.includes('Email not confirmed')) {
      return new Error('Die E-Mail-Adresse wurde noch nicht bestätigt.');
    }
    if (msg.includes('rate limit') || msg.includes('you can only request this after')) {
      return new Error('Zu viele Versuche in kurzer Zeit. Bitte warte einen kurzen Moment.');
    }
    return new Error(msg || 'Anmeldung fehlgeschlagen. Bitte prüfe deine Eingaben.');
  }

  /**
   * Meldet mit E-Mail und Passwort an.
   */
  async signIn(email: string, password: string): Promise<{ error: Error | null }> {
    this.isLoading.set(true);
    try {
      const { data, error } = await this.supabase.client.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        return { error: this.mapAuthErrorToGerman(error) };
      }
      if (!data.session || !data.user) {
        return { error: new Error('Anmeldung fehlgeschlagen. Bitte erneut versuchen.') };
      }

      this.applySession(data.session);
      await this.profileLoad;
      return { error: null };
    } catch (err: unknown) {
      return {
        error: this.mapAuthErrorToGerman(err),
      };
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Schickt einen Link zum Zurücksetzen des Passworts. Der Link führt auf die
   * Passwortseite, die bereits Einladungs- und Recovery-Sitzungen annimmt.
   */
  async requestPasswordReset(email: string): Promise<{ error: Error | null }> {
    try {
      const { error } = await this.supabase.client.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/set-password`,
      });
      return { error: error ? this.mapAuthErrorToGerman(error) : null };
    } catch (err: unknown) {
      return { error: this.mapAuthErrorToGerman(err) };
    }
  }

  async signUp(
    email: string,
    password: string,
    fullName: string,
  ): Promise<{ error: Error | null }> {
    this.isLoading.set(true);
    try {
      const { data, error } = await this.supabase.client.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });

      if (error) {
        return { error: this.mapAuthErrorToGerman(error) };
      }

      // Ist die E-Mail-Bestätigung aktiv, liefert Supabase noch keine Sitzung.
      if (data.session) {
        this.applySession(data.session);
      }
      return { error: null };
    } catch (err: unknown) {
      return {
        error: this.mapAuthErrorToGerman(err),
      };
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Aendert den angezeigten Namen des eigenen Profils.
   *
   * Bis hierhin liess sich das Profil nirgends bearbeiten - der Name kam aus
   * der Registrierung und blieb, was er war. Die E-Mail-Adresse bleibt
   * bewusst aussen vor: Sie gehoert zur Anmeldung und braucht eine
   * Bestaetigung ueber den Posteingang, nicht ein Formularfeld.
   */
  async aktualisiereProfil(vollerName: string, avatarPath?: string): Promise<ProfileUpdateResult> {
    const nutzer = this.currentUser();
    if (!nutzer) {
      return { error: new Error('Nicht angemeldet'), reportedBySyncStatus: false };
    }

    const name = vollerName.trim();
    if (!name) {
      return { error: new Error('Der Name darf nicht leer sein'), reportedBySyncStatus: false };
    }

    try {
      const { data, error } = await this.supabase.client
        .from('profiles')
        .update({
          full_name: name,
          updated_at: new Date().toISOString(),
          ...(avatarPath === undefined ? {} : { avatar_url: avatarPath }),
        })
        .eq('id', nutzer.id)
        .select()
        .single();

      if (error || !data) {
        const reportedError = this.syncStatus?.melde(
          'Speichern des Profils',
          error ?? new Error('Die Datenbank hat kein Profil zurückgegeben.'),
        );
        return {
          error:
            reportedError ??
            (error
              ? new Error(error.message)
              : new Error('Das Profil konnte nicht gespeichert werden.')),
          reportedBySyncStatus: reportedError !== undefined,
        };
      }

      if (this.currentUser()?.id === nutzer.id) this.profile.set(data as UserProfile);
    } catch (e: unknown) {
      const reportedError = this.syncStatus?.melde('Speichern des Profils', e);
      return {
        error: reportedError ?? new Error(String(e)),
        reportedBySyncStatus: reportedError !== undefined,
      };
    }

    return { error: null, reportedBySyncStatus: false };
  }

  /**
   * Ändert das Passwort erst nach erneuter Bestätigung des aktuellen Passworts.
   *
   * Die Re-Authentifizierung verhindert, dass eine offen gelassene Sitzung
   * allein zum Setzen eines neuen Passworts genügt.
   */
  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<PasswordChangeResult> {
    const email = this.currentUser()?.email;
    if (!email) {
      return { error: new Error('Nicht angemeldet'), reportedBySyncStatus: false };
    }
    if (newPassword.length < 10) {
      return {
        error: new Error('Das neue Passwort muss mindestens 10 Zeichen lang sein.'),
        reportedBySyncStatus: false,
      };
    }

    try {
      const { error: reauthError } = await this.supabase.client.auth.signInWithPassword({
        email,
        password: currentPassword,
      });
      if (reauthError) {
        const message = reauthError.message?.includes('Invalid login credentials')
          ? 'Das aktuelle Passwort ist nicht korrekt.'
          : this.mapAuthErrorToGerman(reauthError).message;
        return { error: new Error(message), reportedBySyncStatus: false };
      }

      const { error: updateError } = await this.supabase.client.auth.updateUser({
        password: newPassword,
        current_password: currentPassword,
      });
      if (updateError) {
        return {
          error: this.mapAuthErrorToGerman(updateError),
          reportedBySyncStatus: false,
        };
      }

      return { error: null, reportedBySyncStatus: false };
    } catch (error: unknown) {
      return {
        error: this.mapAuthErrorToGerman(error),
        reportedBySyncStatus: false,
      };
    }
  }

  /**
   * Meldet in **diesem** Browser ab.
   *
   * Der Bereich muss ausdruecklich angegeben werden: Supabase meldet ohne
   * Angabe auf allen Geraeten ab. Wer sich am Handy abmeldet, flog damit auch
   * am Rechner raus - das erwartet niemand.
   */
  async signOut(): Promise<void> {
    await this.beendeSitzung('local');
  }

  /**
   * Beendet die Sitzung auf **allen** Geraeten.
   *
   * Die anderen Fenster werden zuerst benachrichtigt, denn danach ist die
   * eigene Sitzung fort und der Kanal nicht mehr beschickbar. Ohne dieses
   * Signal wuerden sie schlicht weiterlaufen, bis ihr Token ablaeuft: Ein
   * beendetes Konto merkt man einem gueltigen Token nicht an.
   */
  async abmeldenUeberall(): Promise<void> {
    const nutzerId = this.currentUser()?.id;
    if (nutzerId) {
      await this.sessionChannel.sendeAbmeldung(nutzerId);
    }

    await this.beendeSitzung('global');
  }

  private async beendeSitzung(bereich: 'local' | 'global'): Promise<void> {
    this.isLoading.set(true);
    try {
      const finishLogout = async () => {
        // Vor den Netzaufrufen, falls das Fenster währenddessen geschlossen wird.
        clearLastOverviews();
        try {
          await this.offlineDrafts?.lock();
        } catch {
          // Die Sperre gilt bereits im Speicher; ein IndexedDB-Fehler darf die Online-Abmeldung nicht verhindern.
          this.logger?.warn('Der lokale Einkaufspuffer konnte nicht dauerhaft gesperrt werden!');
        }
        const userId = this.currentUser()?.id;
        // Vor dem Entfernen der Sitzung sichern; die Capability braucht später kein altes JWT.
        if (userId) this.pushRevocations?.markForRevoke(userId);
        if (this.pushRevocations && this.pushApi)
          await this.pushRevocations.flush((generationId, token) =>
            this.pushApi
              ? this.pushApi.revokeBinding(generationId, token)
              : Promise.reject(new Error('Push-API fehlt.')),
          );
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          try {
            await (
              await (
                await navigator.serviceWorker.getRegistration('/')
              )?.pushManager?.getSubscription()
            )?.unsubscribe();
          } catch {
            /* Der gesicherte Serverwiderruf bleibt für die nächste Verbindung erhalten. */
          }
        }
        let shouldSignOutLocally: boolean;
        try {
          const { error } = await this.supabase.client.auth.signOut({ scope: bereich });
          shouldSignOutLocally = bereich === 'global' && !!error;
        } catch {
          shouldSignOutLocally = bereich === 'global';
        }
        if (shouldSignOutLocally) {
          // Das SDK behält die Sitzung bei fehlgeschlagener globaler Abmeldung.
          this.logger?.warn('Globale Abmeldung fehlgeschlagen; lokale Sitzung wird beendet!');
          try {
            await this.supabase.client.auth.signOut({ scope: 'local' });
          } catch {
            this.logger?.warn('Die lokale SDK-Abmeldung konnte nicht bestätigt werden!');
          }
        }
        this.leereSitzungsdaten();
        this.router.navigate(['/auth/login']);
      };
      if (this.pushRevocations) await this.pushRevocations.runExclusive(finishLogout);
      else await finishLogout();
    } finally {
      this.isLoading.set(false);
    }
  }
}
