import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import {
  parseConversationOfferContext,
  type ConversationOfferScope,
  type ConversationOfferTarget,
} from '../models/vinted-conversation-offer';
import { parseNegotiationReceipt } from '../models/vinted-negotiation';

export class ConversationOfferApiError extends Error {
  constructor(readonly code: string) {
    super(
      code === '42501'
        ? 'Für dieses Konto fehlt die Freigabe zum Senden von Angeboten.'
        : code === 'P0002'
          ? 'Dieser Artikel ist nicht mehr verfügbar.'
          : code === '40001'
            ? 'Der Artikel oder der Angebotsstatus hat sich geändert. Prüfe die laufenden Aktionen und öffne das Angebot erneut.'
            : code === '23505'
              ? 'Für dieses Gespräch läuft bereits ein Angebot. Prüfe die laufenden Aktionen.'
              : code === '22023'
                ? 'Prüfe den Angebotspreis. Der Artikel ist möglicherweise nicht mehr verfügbar.'
                : code === 'PGRST202'
                  ? 'Angebote sind auf diesem Server noch nicht verfügbar. Aktualisiere die Seite.'
                  : 'Die Anfrage konnte nicht bestätigt werden. Versuche dasselbe Angebot erneut.',
    );
  }

  get definitive(): boolean {
    return ['42501', 'P0002', '40001', '23505', '22023', 'PGRST202'].includes(this.code);
  }
}

@Injectable({ providedIn: 'root' })
export class VintedConversationOfferApiService {
  private readonly client = inject(SupabaseService).client;

  async read(scope: ConversationOfferScope) {
    return parseConversationOfferContext(
      this.unwrap(
        await this.client.rpc('marketplace_read_conversation_offer', {
          p_workspace_id: scope.workspaceId,
          p_connection_id: scope.connectionId,
          p_conversation_id: scope.conversationId,
        }),
      ),
      scope,
    );
  }

  async enqueue(target: ConversationOfferTarget, requestId: string, priceCents: number) {
    return parseNegotiationReceipt(
      this.unwrap(
        await this.client.rpc('marketplace_enqueue_conversation_offer', {
          p_workspace_id: target.workspaceId,
          p_connection_id: target.connectionId,
          p_conversation_id: target.conversationId,
          p_request_id: requestId,
          p_item_id: target.itemId,
          p_original_price_cents: target.originalPriceCents,
          p_price_cents: priceCents,
        }),
      ),
    );
  }

  private unwrap(result: { data: unknown; error: { code?: string } | null }): unknown {
    if (result.error) throw new ConversationOfferApiError(result.error.code ?? 'request_failed');
    return result.data;
  }
}
