import { Injectable, inject } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';

/** Ereignisname auf dem Sitzungskanal. */
export const SIGNED_OUT_EVENT = 'abgemeldet';

/** Baut den Kanalnamen einer Nutzerkennung: `scope:entity:id`. */
export function channelName(userId: string): string {
  return `user:${userId}:sessions`;
}

/**
 * Sagt den anderen offenen Fenstern desselben Kontos Bescheid, wenn die
 * Anmeldung beendet wurde.
 *
 * Warum es das braucht: Wird eine Sitzung serverseitig beendet, merkt ein
 * anderer offener Browser davon **nichts**. Sein Zugriffstoken ist weiterhin
 * gueltig und die Datenbank antwortet ihm ganz normal - nachgemessen liefert
 * `/auth/v1/user` zwar 403, `/rest/v1/<tabelle>` aber weiterhin 200 mit
 * Daten. Es gibt also keinen Fehler, auf den die App reagieren koennte. Erst
 * wenn das Token ablaeuft, faellt es auf.
 *
 * Deshalb dieser Kanal: Wer abmeldet, sagt es aktiv. Dasselbe Prinzip wie ein
 * Server-Push.
 *
 * Was er **nicht** ist: eine Sicherheitsgarantie. Wer das Signal ignoriert,
 * behaelt sein Token bis zum Ablauf. Die harte Grenze bleibt dessen Laufzeit.
 */
@Injectable({
  providedIn: 'root',
})
export class SessionChannelService {
  private readonly supabase = inject(SupabaseService);

  private channel: RealtimeChannel | null = null;
  private connectedUserId: string | null = null;

  /**
   * Hoert auf dem Kanal dieses Nutzers mit. Der Kanal wird fuer denselben Nutzer
   * nicht neu aufgebaut; ein erneuerter Access-Token wird aber an Supabase
   * weitergereicht, damit bestehende private Kanaele nach einem Auth-Refresh
   * nicht mit einem abgelaufenen Token weiterlaufen.
   */
  connect(userId: string, accessToken: string, onSignedOut: () => void): void {
    if (this.connectedUserId === userId && this.channel) {
      try {
        this.supabase.client.realtime.setAuth(accessToken);
      } catch {
        // Der bestehende Kanal darf die restliche App nicht blockieren. Kann
        // Realtime den neuen Token nicht uebernehmen, wird beim naechsten
        // Neuaufbau wieder ein frischer Verbindungsversuch gemacht.
      }
      return;
    }

    this.disconnect();

    try {
      // Private Kanaele pruefen die Berechtigung anhand des Tokens.
      this.supabase.client.realtime.setAuth(accessToken);

      this.channel = this.supabase.client
        .channel(channelName(userId), { config: { private: true } })
        .on('broadcast', { event: SIGNED_OUT_EVENT }, () => onSignedOut())
        .subscribe();

      this.connectedUserId = userId;
    } catch {
      // Ohne Realtime bleibt die Tokenlaufzeit als Netz darunter.
      this.channel = null;
      this.connectedUserId = null;
    }
  }

  /** Sagt allen anderen Fenstern dieses Kontos, dass die Anmeldung endet. */
  async broadcastSignOut(userId: string): Promise<void> {
    try {
      const channel =
        this.connectedUserId === userId && this.channel
          ? this.channel
          : this.supabase.client.channel(channelName(userId), { config: { private: true } });

      await channel.send({
        type: 'broadcast',
        event: SIGNED_OUT_EVENT,
        payload: { occurredAt: new Date().toISOString() },
      });
    } catch {
      // Kommt das Signal nicht durch, greift weiterhin die Tokenlaufzeit.
    }
  }

  /** Schliesst den Kanal. */
  disconnect(): void {
    if (!this.channel) {
      this.connectedUserId = null;
      return;
    }

    try {
      void this.supabase.client.removeChannel(this.channel);
    } catch {
      // Verbindung schon fort - nichts zu tun.
    }

    this.channel = null;
    this.connectedUserId = null;
  }
}
