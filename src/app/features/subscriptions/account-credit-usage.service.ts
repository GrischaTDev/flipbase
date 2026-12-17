import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../core/services/supabase.service';

export interface AccountCreditUsage {
  used: number;
  limit: number | null;
}

@Injectable({ providedIn: 'root' })
export class AccountCreditUsageService {
  private readonly client = inject(SupabaseService).client;

  async load(signal: AbortSignal, workspaceId?: string): Promise<AccountCreditUsage> {
    const { data, error } = await this.client.functions.invoke<AccountCreditUsage>(
      'vinted-listing-ai',
      { body: { action: 'credit_summary', workspaceId }, signal },
    );
    if (
      error ||
      !data ||
      !Number.isSafeInteger(data.used) ||
      data.used < 0 ||
      (data.limit !== null && (!Number.isSafeInteger(data.limit) || data.limit < 0))
    ) {
      throw new Error('Der KI-Verbrauch konnte nicht geladen werden.');
    }
    return data;
  }
}
