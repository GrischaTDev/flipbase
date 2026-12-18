import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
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

  async summary(hours: number): Promise<VintedRequestSummary> {
    const { data, error } = await this.client.rpc('vinted_request_runs_summary', {
      p_hours: hours,
    });
    if (error) throw error;
    return parseVintedRequestSummary(data);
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
