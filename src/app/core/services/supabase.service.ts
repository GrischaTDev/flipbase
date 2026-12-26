import { Injectable } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';
import { Database } from '../models/supabase.types';
import { createWakeUpFetch } from './supabase-wake-up-fetch';

@Injectable({
  providedIn: 'root',
})
export class SupabaseService {
  public readonly client: SupabaseClient<Database>;
  /** Bleibt bei einer nur vorübergehend gescheiterten Token-Erneuerung bestehen. */
  private signedIn = false;

  constructor() {
    this.client = createClient<Database>(environment.supabaseUrl, environment.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: {
        fetch: createWakeUpFetch({
          supabaseUrl: environment.supabaseUrl,
          anonKey: environment.supabaseAnonKey,
          hasSignedInUser: () => this.signedIn,
          freshAccessToken: () => this.freshAccessToken(),
        }),
      },
    });
    this.client.auth.onAuthStateChange((event, session) => {
      this.signedIn = event !== 'SIGNED_OUT' && session !== null;
    });
  }

  /**
   * Sofortige Auskunft ohne Netz, ob dieses Gerät eine Anmeldung gespeichert hat.
   * Sie entscheidet nur über das Vorladen von Programmdateien, nie über Zugriff.
   */
  hasStoredSession(): boolean {
    try {
      return Object.keys(localStorage).some((key) => /^sb-.+-auth-token$/.test(key));
    } catch {
      return false;
    }
  }

  /**
   * Person der gespeicherten Anmeldung, ohne Netz und ungeprüft. Wählt nur den Stand aus,
   * den dieses Gerät schon gezeigt hat, und ersetzt nie eine Zugangsprüfung.
   */
  storedUserId(): string | null {
    try {
      const key = Object.keys(localStorage).find((name) => /^sb-.+-auth-token$/.test(name));
      const session: unknown = JSON.parse((key && localStorage.getItem(key)) || 'null');
      const id = (session as { user?: { id?: unknown } } | null)?.user?.id;
      return typeof id === 'string' ? id : null;
    } catch {
      return null;
    }
  }

  private async freshAccessToken(): Promise<string | null> {
    const { data } = await this.client.auth.getSession();
    const session = data.session;
    if (session && (session.expires_at ?? 0) * 1000 > Date.now() + 10_000)
      return session.access_token;
    const refreshed = await this.client.auth.refreshSession();
    return refreshed.data.session?.access_token ?? null;
  }
}
