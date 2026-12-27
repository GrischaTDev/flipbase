import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  favoriteListingImageUrl,
  parseFavoriteNotificationFeed,
  parseFavoriteNotificationSettings,
} from '../models/marketplace-favorite-notifications';
import type {
  FavoriteNotificationFeed,
  FavoriteNotificationSettings,
} from '../models/marketplace-favorite-notifications';
import type { VintedNotificationScope } from '../models/marketplace-favorite-notifications';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
export class FavoriteNotificationApiError extends Error {
  constructor(
    readonly code: 'forbidden' | 'unavailable' | 'conflict' | 'timeout' | 'request_failed',
  ) {
    super(
      code === 'forbidden'
        ? 'Du hast keinen Zugriff auf diese Favoritenmeldungen.'
        : code === 'unavailable'
          ? 'Favoritenmeldungen sind auf diesem Server noch nicht verfügbar.'
          : code === 'conflict'
            ? 'Diese Einstellung wurde inzwischen geändert. Lade sie erneut.'
            : code === 'timeout'
              ? 'Das Laden der Favoritenmeldungen hat zu lange gedauert. Versuche es erneut.'
              : 'Favoritenmeldungen konnten nicht aktualisiert werden. Versuche es erneut.',
    );
  }
}
function response(result: { data: unknown; error: { code?: string } | null }): unknown {
  if (result.error)
    throw new FavoriteNotificationApiError(
      result.error.code === '42501' || result.error.code === 'PGRST301'
        ? 'forbidden'
        : result.error.code === '42883' || result.error.code === 'PGRST202'
          ? 'unavailable'
          : result.error.code === '40001'
            ? 'conflict'
            : result.error.code === '57014'
              ? 'timeout'
              : 'request_failed',
    );
  return result.data;
}
@Injectable({ providedIn: 'root' })
export class MarketplaceFavoriteNotificationApiService {
  private readonly client = inject(SupabaseService).client;
  /** Abrufe in Folge, die ohne Antwort des Servers endeten. */
  private interruptedReads = 0;
  async read(workspaceId: string): Promise<FavoriteNotificationFeed> {
    const read = () =>
      this.client.rpc('marketplace_read_favorite_notifications', {
        p_workspace_id: workspaceId,
      });
    let result = await read();
    // Nur den lesenden Abruf bei einem vorübergehenden Verbindungsfehler einmal wiederholen.
    if (
      result.error &&
      (result.status === 0 ||
        [502, 503, 504].includes(result.status) ||
        result.error.code === 'PGRST003')
    ) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      result = await read();
    }
    // Beim Wechsel in den Hintergrund (z. B. mobile PWA) bricht das Betriebssystem laufende
    // Abrufe mit Status 0 ab; das ist kein Fehler für das zentrale Protokoll.
    const hiddenAbort =
      result.status === 0 &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden';
    this.interruptedReads = result.status === 0 && result.error ? this.interruptedReads + 1 : 0;
    // Ein einzelner Funkabbruch heilt mit dem nächsten Abruf und gehört nicht ins Fehlerprotokoll.
    const isSingleInterruption = result.status === 0 && this.interruptedReads < 2;
    if (
      result.error &&
      !hiddenAbort &&
      !isSingleInterruption &&
      result.error.code !== '42501' &&
      result.error.code !== 'PGRST301'
    ) {
      const timeout =
        result.error.code === '57014' || result.status === 504 || result.error.code === 'PGRST003';
      // Nur feste Fehlerklassen. Die zentrale Protokollfunktion drosselt Wiederholungen.
      void Promise.resolve(
        this.client.rpc('platform_report_app_error', {
          p_code: timeout ? 'favorite_feed_timeout' : 'favorite_feed_failed',
          p_message: timeout
            ? 'Zeitlimit beim Laden der Favoritenmeldungen erreicht.'
            : result.status === 0
              ? 'Verbindung beim Laden der Favoritenmeldungen unterbrochen.'
              : result.status >= 500
                ? 'Serverfehler beim Laden der Favoritenmeldungen.'
                : 'Abruf der Favoritenmeldungen fehlgeschlagen.',
          p_page: 'notifications',
          p_device: 'unknown',
        }),
      ).catch(() => undefined);
    }
    const feed = parseFavoriteNotificationFeed(response(result), workspaceId);
    return this.addListingThumbnails(feed);
  }
  private async addListingThumbnails(
    feed: FavoriteNotificationFeed,
  ): Promise<FavoriteNotificationFeed> {
    const entryIds = [
      ...new Set(
        feed.items.flatMap(({ listings }) =>
          listings.length === 1 && !listings[0].imageUrl ? [listings[0].entryId] : [],
        ),
      ),
    ];
    if (!entryIds.length) return feed;
    try {
      const { data, error } = await this.client
        .from('marketplace_account_entries')
        .select('id,connection_id,image_url:body->>imageUrl')
        .eq('workspace_id', feed.workspaceId)
        .eq('kind', 'publication')
        .in('id', entryIds);
      if (error || !data?.length) return feed;
      const images = new Map(
        data.flatMap(({ id, connection_id, image_url }) => {
          const imageUrl = favoriteListingImageUrl(image_url);
          return imageUrl ? [[JSON.stringify([connection_id, id]), imageUrl] as const] : [];
        }),
      );
      return {
        ...feed,
        items: feed.items.map((item) => {
          if (item.listings.length !== 1 || item.listings[0].imageUrl) return item;
          const listing = item.listings[0];
          const imageUrl = images.get(JSON.stringify([item.connectionId, listing.entryId]));
          return imageUrl ? { ...item, listings: [{ ...listing, imageUrl }] } : item;
        }),
      };
    } catch {
      return feed;
    }
  }
  async mark(workspaceId: string, notificationId: string | null, clear: boolean): Promise<void> {
    const result = response(
      await this.client.rpc('marketplace_mark_favorite_notifications', {
        p_workspace_id: workspaceId,
        ...(notificationId === null ? {} : { p_notification_id: notificationId }),
        p_clear: clear,
      }),
    );
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true)
      throw new MarketplaceResponseError();
  }
  async readSettings(scope: VintedNotificationScope): Promise<FavoriteNotificationSettings> {
    return parseFavoriteNotificationSettings(
      response(
        scope.connectionId
          ? await this.client.rpc('marketplace_read_favorite_notification_settings', {
              p_workspace_id: scope.workspaceId,
              p_connection_id: scope.connectionId,
            })
          : await this.client.rpc('marketplace_read_vinted_notification_preferences', {
              p_workspace_id: scope.workspaceId,
              p_section: 'favorites',
            }),
      ),
      scope,
    );
  }
  async setSettings(
    settings: FavoriteNotificationSettings,
    enabled: boolean,
  ): Promise<FavoriteNotificationSettings> {
    return parseFavoriteNotificationSettings(
      response(
        settings.connectionId
          ? await this.client.rpc('marketplace_set_favorite_notification_settings', {
              p_workspace_id: settings.workspaceId,
              p_connection_id: settings.connectionId,
              p_enabled: enabled,
              p_expected_version: settings.version,
            })
          : await this.client.rpc('marketplace_set_vinted_notification_preference', {
              p_workspace_id: settings.workspaceId,
              p_category: 'favorites',
              p_enabled: enabled,
              p_expected_version: settings.version,
            }),
      ),
      settings,
    );
  }
  listen(workspaceId: string, onChange: () => void, onReconnect: () => void): () => void {
    const channel = this.client
      .channel(`workspace:${workspaceId}:marketplace_notifications`, { config: { private: true } })
      .on('broadcast', { event: 'favorite_notifications_changed' }, onChange)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') onReconnect();
      });
    return () => {
      void this.client.removeChannel(channel).catch(() => undefined);
    };
  }
  authenticate(token: string): void {
    void this.client.realtime.setAuth(token).catch(() => undefined);
  }
}
