import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { PendingRead, readContext, workspaceValue } from '../../../core/services/pending-read';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { Tables } from '../../../core/models/supabase.types';

type StoreOrderSummary = Pick<
  Tables<'store_orders'>,
  'id' | 'order_number' | 'created_at' | 'total' | 'payment_status' | 'status'
>;
@Injectable({ providedIn: 'root' })
export class StoreOrderListService {
  private readonly supabase = inject(SupabaseService);
  private readonly workspace = inject(WorkspaceService);
  private readonly pending = new PendingRead<void>();
  readonly orders = workspaceValue<StoreOrderSummary[]>(this.workspace, []);
  readonly confirmed = workspaceValue(this.workspace, false);
  readonly isLoading = signal(false);
  readonly error = workspaceValue(this.workspace, '');
  loadOrders(workspaceId: string): Promise<void> {
    if (this.workspace.currentWorkspace()?.id !== workspaceId) return Promise.resolve();
    const context = readContext(this.workspace);
    return this.pending.run(context, () => this.fetchOrders(workspaceId, context));
  }

  private async fetchOrders(
    workspaceId: string,
    context: ReturnType<typeof readContext>,
  ): Promise<void> {
    this.error.set('');
    this.isLoading.set(true);
    try {
      const { data, error } = await this.supabase.client
        .from('store_orders')
        .select('id,order_number,created_at,total,payment_status,status')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      if (readContext(this.workspace) !== context) return;
      this.orders.set(data ?? []);
      this.confirmed.set(true);
    } catch {
      if (readContext(this.workspace) === context)
        this.error.set(
          'Die Shop-Bestellungen konnten nicht geladen werden. Bitte versuche es erneut.',
        );
    } finally {
      if (readContext(this.workspace) === context) this.isLoading.set(false);
    }
  }
}
