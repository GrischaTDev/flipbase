import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  parseVintedRequestAccounts,
  type VintedRequestAccount,
} from '../models/vinted-request-accounts';
import {
  parseVintedRequestRuns,
  parseVintedRequestSummary,
  type VintedRequestMethod,
  type VintedRequestRun,
  type VintedRequestSummary,
} from '../models/vinted-request-runs';

export interface VintedRequestRunQuery {
  readonly hours: number;
  readonly method: VintedRequestMethod | null;
  readonly onlyProblems: boolean;
  readonly account: string;
  readonly page: number;
  readonly pageSize: number;
}

/** Liest das Messprotokoll der Vinted-Abrufe; nur für Betreiber freigegeben. */
@Injectable({ providedIn: 'root' })
export class VintedRequestRunsService {
  private readonly client = inject(SupabaseService).client;

  /** Meldet neue Läufe ohne Messwerte; gelesen wird danach mit den eigenen Rechten. */
  connect(changed: () => void, status: (online: boolean) => void): () => void {
    const channel = this.client
      .channel('platform:vinted_request_runs:all', { config: { private: true } })
      .on('broadcast', { event: 'runs_changed' }, changed)
      .subscribe((state) => status(state === 'SUBSCRIBED'));
    return () => void this.client.removeChannel(channel);
  }

  async summary(hours: number): Promise<VintedRequestSummary> {
    const { data, error } = await this.client.rpc('vinted_request_runs_summary', {
      p_hours: hours,
    });
    if (error) throw error;
    return parseVintedRequestSummary(data);
  }

  async accounts(): Promise<VintedRequestAccount[]> {
    const { data, error } = await this.client.rpc('vinted_request_accounts');
    if (error) throw error;
    return parseVintedRequestAccounts(data);
  }

  /** Ein Lauf mit seinen Einzelabrufen. */
  async run(id: number): Promise<VintedRequestRun | null> {
    const { data, error } = await this.client
      .from('vinted_request_runs')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return parseVintedRequestRuns([data])[0] ?? null;
  }

  async list(query: VintedRequestRunQuery): Promise<{ runs: VintedRequestRun[]; total: number }> {
    let request = this.client
      .from('vinted_request_runs')
      .select('*', { count: 'exact' })
      .gte('started_at', new Date(Date.now() - query.hours * 3_600_000).toISOString());
    if (query.method) request = request.eq('method', query.method);
    if (query.onlyProblems) request = request.neq('result', 'ok');
    const account = query.account.trim().replace(/[\\%_]/g, '\\$&');
    if (account) request = request.ilike('account_label', `%${account}%`);
    const first = (query.page - 1) * query.pageSize;
    const { data, count, error } = await request
      .order('started_at', { ascending: false })
      .order('id', { ascending: false })
      .range(first, first + query.pageSize - 1);
    if (error) throw error;
    return { runs: parseVintedRequestRuns(data), total: count ?? data.length };
  }
}
