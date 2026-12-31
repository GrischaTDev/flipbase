import { Injectable, inject } from '@angular/core';
import { workspaceValue } from '../../../../../core/services/pending-read';
import { SupabaseService } from '../../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import type { VintedBuyerOrder } from '../../accounts/services/vinted-buyer.service';

export interface VintedPurchaseRow extends VintedBuyerOrder {
  readonly conversationId: string | null;
  readonly purchaseId: string | null;
}
interface VintedPurchaseList {
  readonly orders: readonly VintedPurchaseRow[];
  readonly nextPage: number | null;
}

@Injectable({ providedIn: 'root' })
export class VintedPurchasesService {
  private readonly supabase = inject(SupabaseService);
  readonly lists = workspaceValue(inject(WorkspaceService), new Map<string, VintedPurchaseList>());

  async linkOrders(
    account: MarketplaceConnection,
    orders: readonly VintedBuyerOrder[],
  ): Promise<VintedPurchaseRow[]> {
    if (!orders.length) return [];
    const client = this.supabase.client;
    const [chats, purchases] = await Promise.all([
      client
        .from('marketplace_account_entries')
        .select('id,messaging_id:body->>messagingId')
        .eq('workspace_id', account.workspaceId)
        .eq('connection_id', account.connectionId)
        .eq('kind', 'conversation')
        .in(
          'body->>messagingId',
          orders.map((order) => order.conversationUuid),
        ),
      client
        .from('purchases')
        .select('id,request_id')
        .eq('workspace_id', account.workspaceId)
        .in(
          'request_id',
          orders.map((order) => order.orderUuid),
        ),
    ]);
    if (chats.error || purchases.error) throw new Error('Bestellzuordnung fehlgeschlagen.');
    return orders.map((order) => {
      const matches = chats.data.filter((chat) => chat.messaging_id === order.conversationUuid);
      return {
        ...order,
        conversationId: matches.length === 1 ? matches[0].id : null,
        purchaseId:
          purchases.data.find((purchase) => purchase.request_id === order.orderUuid)?.id ?? null,
      };
    });
  }
}
