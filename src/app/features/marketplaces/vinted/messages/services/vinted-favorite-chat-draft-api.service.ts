import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  parseFavoriteChatDraft,
  type FavoriteChatDraft,
  type FavoriteChatDraftScope,
} from '../models/vinted-favorite-chat-draft';

export type FavoriteChatDraftErrorCode =
  'forbidden' | 'not_found' | 'conflict' | 'invalid' | 'unavailable' | 'request_failed';

export class FavoriteChatDraftApiError extends Error {
  constructor(readonly code: FavoriteChatDraftErrorCode) {
    super(
      code === 'forbidden'
        ? 'Für dieses Konto fehlt die Freigabe zum Senden von Nachrichten.'
        : code === 'not_found'
          ? 'Dieser Favorit oder Artikel ist nicht mehr verfügbar.'
          : code === 'conflict'
            ? 'Für diesen Favoriten läuft bereits eine Nachricht oder es gibt schon ein Gespräch.'
            : code === 'invalid'
              ? 'Nachricht oder Angebotspreis sind ungültig.'
              : code === 'unavailable'
                ? 'Der Chat-Entwurf ist auf diesem Server noch nicht verfügbar.'
                : 'Die Anfrage konnte nicht bestätigt werden. Lade die Ansicht erneut.',
    );
  }
}

function resultOf(response: { data: unknown; error: { code?: string } | null }): unknown {
  if (!response.error) return response.data;
  const code = response.error.code;
  throw new FavoriteChatDraftApiError(
    code === '42501'
      ? 'forbidden'
      : code === 'P0002'
        ? 'not_found'
        : code === '23505'
          ? 'conflict'
          : code === '22023'
            ? 'invalid'
            : code === 'PGRST202'
              ? 'unavailable'
              : 'request_failed',
  );
}

@Injectable({ providedIn: 'root' })
export class VintedFavoriteChatDraftApiService {
  private readonly client = inject(SupabaseService).client;

  async read(scope: FavoriteChatDraftScope): Promise<FavoriteChatDraft> {
    return parseFavoriteChatDraft(
      resultOf(
        await this.client.rpc('marketplace_read_favorite_chat_draft', {
          p_workspace_id: scope.workspaceId,
          p_notification_id: scope.notificationId,
        }),
      ),
      scope,
    );
  }

  /** Legt die erste Nachricht (optional mit Angebot) als Auftrag an; Vinted erhält erst dann etwas. */
  async start(
    scope: FavoriteChatDraftScope,
    requestId: string,
    text: string,
    offerPriceCents: number | null,
  ): Promise<FavoriteChatDraft> {
    return parseFavoriteChatDraft(
      resultOf(
        await this.client.rpc('marketplace_start_favorite_chat', {
          p_workspace_id: scope.workspaceId,
          p_notification_id: scope.notificationId,
          p_request_id: requestId,
          p_text: text,
          ...(offerPriceCents === null ? {} : { p_offer_price_cents: offerPriceCents }),
        }),
      ),
      scope,
    );
  }
}
