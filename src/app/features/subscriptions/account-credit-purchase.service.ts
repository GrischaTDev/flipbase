import type { BookingConsent } from './models/booking-consent';
import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../core/services/supabase.service';

export interface CreditPack {
  credits: number;
  cents: number;
  available: boolean;
}

export interface CreditPurchaseStatus {
  packs: CreditPack[];
  purchaseBlockedReason: 'admin_live' | 'unavailable' | null;
  planLimit: number;
  planAvailable: number;
  personalLimit: number;
  personalAvailable: number;
  purchasedAvailable: number;
  receiptCredits: number | null;
}

interface CreditPurchaseStatusResponse extends Omit<
  CreditPurchaseStatus,
  'packs' | 'purchaseBlockedReason'
> {
  packs: (Omit<CreditPack, 'available'> & { available?: boolean })[];
  purchaseBlockedReason?: CreditPurchaseStatus['purchaseBlockedReason'];
}

@Injectable({ providedIn: 'root' })
export class AccountCreditPurchaseService {
  private readonly client = inject(SupabaseService).client;

  async status(sessionId: string | null, signal: AbortSignal): Promise<CreditPurchaseStatus> {
    const { data, error } = await this.client.functions.invoke<CreditPurchaseStatusResponse>(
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
      !data.packs.every(
        (pack) =>
          pack &&
          Number.isSafeInteger(pack.credits) &&
          pack.credits > 0 &&
          Number.isSafeInteger(pack.cents) &&
          pack.cents > 0 &&
          (pack.available === undefined || typeof pack.available === 'boolean'),
      ) ||
      ![undefined, null, 'admin_live', 'unavailable'].includes(data.purchaseBlockedReason) ||
      ![
        data.planLimit,
        data.planAvailable,
        data.personalLimit,
        data.personalAvailable,
        data.purchasedAvailable,
      ].every((value) => Number.isSafeInteger(value) && value >= 0)
    )
      throw new Error('Das KI-Guthaben konnte nicht geladen werden.');
    const purchaseBlockedReason =
      data.purchaseBlockedReason ??
      (data.packs.some((pack) => pack.available !== false) ? null : 'unavailable');
    return {
      ...data,
      purchaseBlockedReason,
      packs: data.packs.map((pack) => ({
        ...pack,
        available: purchaseBlockedReason === null && pack.available !== false,
      })),
    };
  }

  async checkout(credits: number, attempt: string, consent: BookingConsent): Promise<string> {
    const { data, error } = await this.client.functions.invoke<{ url: string }>('cloud-billing', {
      body: { action: 'credit_checkout', credits, attempt, ...consent },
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
