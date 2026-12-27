import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';
import type { Json } from '../../../../../core/models/supabase.types';
import type { AccountScope } from '../../../shared/models/marketplace.models';
import { FavoriteNotificationApiError } from './marketplace-favorite-notification-api.service';
import {
  parseFavoriteMessageSettings,
  parseListingFavoriteDiscount,
  type FavoriteMessageConfig,
  type FavoriteMessageSettings,
  type ListingFavoriteDiscount,
} from '../models/vinted-favorite-messages';

@Injectable({ providedIn: 'root' })
export class VintedFavoriteMessageApiService {
  private readonly client = inject(SupabaseService).client;
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  read(workspaceId: string, includeHistory = true): Promise<FavoriteMessageSettings> {
    return this.workspaceCache.readOnce(
      ['favoriteSettings', workspaceId, includeHistory],
      async () =>
        this.parse(
          await this.client.rpc('marketplace_read_vinted_automation', {
            p_workspace_id: workspaceId,
            p_automation: 'favorite_messages',
            p_include_history: includeHistory,
          }),
          workspaceId,
        ),
    );
  }
  async save(
    settings: FavoriteMessageSettings,
    enabled: boolean,
    config: FavoriteMessageConfig,
  ): Promise<FavoriteMessageSettings> {
    const saved = this.parse(
      await this.client.rpc('marketplace_save_vinted_automation', {
        p_workspace_id: settings.workspaceId,
        p_automation: 'favorite_messages',
        p_enabled: enabled,
        p_config: JSON.parse(JSON.stringify(config)) as Json,
        p_expected_version: settings.version,
      }),
      settings.workspaceId,
    );
    this.workspaceCache.discountSettings.clear();
    this.workspaceCache.invalidateRead(['favoriteSettings', settings.workspaceId, false]);
    this.workspaceCache.invalidateRead(['favoriteSettings', settings.workspaceId, true]);
    return saved;
  }
  async readListingDiscount(
    scope: AccountScope,
    itemId?: string,
  ): Promise<ListingFavoriteDiscount> {
    const result = await this.client.rpc('marketplace_read_listing_favorite_discount', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_item_id: itemId,
    });
    this.checkError(result.error);
    return parseListingFavoriteDiscount(result.data);
  }

  async saveListingDiscount(
    scope: AccountScope,
    itemId: string,
    discountPercent: number | null,
  ): Promise<void> {
    const result = await this.client.rpc('marketplace_save_listing_favorite_discount', {
      p_workspace_id: scope.workspaceId,
      p_connection_id: scope.connectionId,
      p_item_id: itemId,
      p_discount_percent: discountPercent ?? undefined,
    });
    this.checkError(result.error);
  }

  private parse(
    result: { data: unknown; error: { code?: string } | null },
    workspaceId: string,
  ): FavoriteMessageSettings {
    this.checkError(result.error);
    return parseFavoriteMessageSettings(result.data, workspaceId);
  }

  private checkError(error: { code?: string } | null): void {
    if (error)
      throw new FavoriteNotificationApiError(
        error.code === '42501'
          ? 'forbidden'
          : error.code === '40001'
            ? 'conflict'
            : error.code === 'PGRST202'
              ? 'unavailable'
              : 'request_failed',
      );
  }
}
