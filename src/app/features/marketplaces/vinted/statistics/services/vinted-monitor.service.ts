import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../../../../../core/services/supabase.service';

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

  async archive(signal: AbortSignal) {
    const { data, error } = await this.client
      .from('vinted_dsa_days')
      .select('*')
      .order('day', { ascending: false })
      .limit(50) // Für den ältesten der 30 sichtbaren Tage noch 20 Vergleichstage laden.
      .abortSignal(signal);
    if (error) throw error;
    return data;
  }
}
