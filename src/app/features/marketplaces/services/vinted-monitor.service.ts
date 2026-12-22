import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';

@Injectable({ providedIn: 'root' })
export class VintedMonitorService {
  private readonly client = inject(SupabaseService).client;

  async market(workspaceId: string, days: number, signal: AbortSignal) {
    const { data, error } = await this.client
      .rpc('vinted_monitor_market', { p_workspace_id: workspaceId, p_days: days })
      .abortSignal(signal);
    if (error) throw error;
    return data;
  }

  async feedback(workspaceId: string, category?: string, signal?: AbortSignal) {
    const query = this.client.rpc('vinted_monitor_feedback', {
      p_workspace_id: workspaceId,
      p_category: category,
    });
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    return data;
  }

  async archive(signal: AbortSignal) {
    const { data, error } = await this.client
      .from('vinted_dsa_days')
      .select('*')
      .order('day', { ascending: false })
      .limit(30)
      .abortSignal(signal);
    if (error) throw error;
    return data;
  }
}
