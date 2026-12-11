import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../core/services/supabase.service';

export interface CreditPack {
  credits: number;
  cents: number;
}

interface CreditPurchaseStatus {
  packs: CreditPack[];
  planLimit: number;
  planAvailable: number;
  personalLimit: number;
  personalAvailable: number;
  purchasedAvailable: number;
  receiptCredits: number | null;
}

@Injectable({ providedIn: 'root' })
export class AccountCreditPurchaseService {
  private readonly client = inject(SupabaseService).client;

  async status(sessionId: string | null, signal: AbortSignal): Promise<CreditPurchaseStatus> {
    const { data, error } = await this.client.functions.invoke<CreditPurchaseStatus>(
      'cloud-billing',
      {
        body: { action: 'credit_status', sessionId },
        signal,
      },
    );
    if (
      error ||
      !data ||
      !Array.isArray(data.packs) ||
      ![
        data.planLimit,
        data.planAvailable,
        data.personalLimit,
        data.personalAvailable,
        data.purchasedAvailable,
      ].every((value) => Number.isSafeInteger(value) && value >= 0)
    )
      throw new Error('Das KI-Guthaben konnte nicht geladen werden.');
    return data;
  }

  async checkout(credits: number, attempt: string): Promise<string> {
    const { data, error } = await this.client.functions.invoke<{ url: string }>('cloud-billing', {
      body: { action: 'credit_checkout', credits, attempt },
    });
    if (error || !data?.url) throw new Error('Die Kasse ist gerade nicht erreichbar.');
    const url = new URL(data.url);
    if (
      url.protocol !== 'https:' ||
      url.host !== 'checkout.stripe.com' ||
      url.username ||
      url.password
    )
      throw new Error('Die Kasse ist gerade nicht erreichbar.');
    return url.href;
  }
}
