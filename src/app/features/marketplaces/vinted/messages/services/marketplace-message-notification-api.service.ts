import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  parseMessageNotificationFeed,
  parseMessageNotificationSettings,
} from '../models/marketplace-message-notifications';
import type {
  MessageNotificationFeed,
  MessageNotificationSettings,
  VintedNotificationCategory,
} from '../models/marketplace-message-notifications';
import {
  favoriteListingImageUrl,
  type VintedNotificationScope,
} from '../models/marketplace-favorite-notifications';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
export class MessageNotificationApiError extends Error {
  constructor(readonly code: 'forbidden' | 'unavailable' | 'conflict' | 'request_failed') {
    super(
      code === 'forbidden'
        ? 'Du hast keinen Zugriff auf diese Vinted-Benachrichtigungen.'
        : code === 'unavailable'
          ? 'Vinted-Benachrichtigungen sind auf diesem Server noch nicht verfügbar.'
          : code === 'conflict'
            ? 'Diese Einstellung wurde inzwischen geändert. Lade sie erneut.'
            : 'Vinted-Benachrichtigungen konnten nicht aktualisiert werden. Versuche es erneut.',
    );
  }
}
function response(result: { data: unknown; error: { code?: string } | null }): unknown {
  if (result.error)
    throw new MessageNotificationApiError(
      result.error.code === '42501' || result.error.code === 'PGRST301'
        ? 'forbidden'
        : result.error.code === '42883' || result.error.code === 'PGRST202'
          ? 'unavailable'
          : result.error.code === '40001'
            ? 'conflict'
            : 'request_failed',
    );
  return result.data;
}
@Injectable({ providedIn: 'root' })
export class MarketplaceMessageNotificationApiService {
  private readonly client = inject(SupabaseService).client;
  async readSettings(scope: VintedNotificationScope): Promise<MessageNotificationSettings> {
    return parseMessageNotificationSettings(
      response(
        scope.connectionId
          ? await this.client.rpc('marketplace_read_message_notification_settings', {
              p_workspace_id: scope.workspaceId,
              p_connection_id: scope.connectionId,
            })
          : await this.client.rpc('marketplace_read_vinted_notification_preferences', {
              p_workspace_id: scope.workspaceId,
              p_section: 'messages',
            }),
      ),
      scope,
    );
  }
  async setSettings(
    settings: MessageNotificationSettings & { readonly connectionId: string },
    enabled: boolean,
  ): Promise<MessageNotificationSettings> {
    return parseMessageNotificationSettings(
      response(
        await this.client.rpc('marketplace_set_message_notification_settings', {
          p_workspace_id: settings.workspaceId,
          p_connection_id: settings.connectionId,
          p_enabled: enabled,
          p_expected_version: settings.version,
        }),
      ),
      settings,
    );
  }
  async setCategorySettings(
    settings: MessageNotificationSettings,
    category: VintedNotificationCategory,
    enabled: boolean,
  ): Promise<MessageNotificationSettings> {
    return parseMessageNotificationSettings(
      response(
        settings.connectionId
          ? await this.client.rpc('marketplace_set_notification_category_settings', {
              p_workspace_id: settings.workspaceId,
              p_connection_id: settings.connectionId,
              p_category: category,
              p_enabled: enabled,
              p_expected_version: settings.version,
            })
          : await this.client.rpc('marketplace_set_vinted_notification_preference', {
              p_workspace_id: settings.workspaceId,
              p_category: category,
              p_enabled: enabled,
              p_expected_version: settings.version,
            }),
      ),
      settings,
    );
  }
  async read(workspaceId: string): Promise<MessageNotificationFeed> {
    const feed = parseMessageNotificationFeed(
      response(
        await this.client.rpc('marketplace_read_message_notifications', {
          p_workspace_id: workspaceId,
        }),
      ),
      workspaceId,
    );
    const sales = feed.items.filter((item) => item.notificationKind === 'sale_sold');
    if (!sales.length) return feed;
    try {
      const { data, error } = await this.client
        .from('marketplace_account_entries')
        .select('id,connection_id,image_url:body->>itemImageUrl')
        .eq('workspace_id', workspaceId)
        .eq('kind', 'conversation')
        .in(
          'id',
          sales.map((item) => item.conversationId),
        );
      if (error || !data?.length) return feed;
      const chats = new Map(data.map((row) => [row.id, row]));
      return {
        ...feed,
        items: feed.items.map((item) => {
          if (item.notificationKind !== 'sale_sold') return item;
          const chat = chats.get(item.conversationId);
          const itemImageUrl =
            chat?.connection_id === item.connectionId && favoriteListingImageUrl(chat.image_url);
          return itemImageUrl ? { ...item, itemImageUrl } : item;
        }),
      };
    } catch {
      return feed;
    }
  }
  async mark(workspaceId: string, notificationId: string | null, clear: boolean): Promise<void> {
    const result = response(
      await this.client.rpc('marketplace_mark_message_notifications', {
        p_workspace_id: workspaceId,
        ...(notificationId === null ? {} : { p_notification_id: notificationId }),
        p_clear: clear,
      }),
    );
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true)
      throw new MarketplaceResponseError();
  }
  listen(workspaceId: string, onChange: () => void, onReconnect: () => void): () => void {
    const channel = this.client
      .channel(`workspace:${workspaceId}:marketplace_message_notifications`, {
        config: { private: true },
      })
      .on('broadcast', { event: 'message_notifications_changed' }, onChange)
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
