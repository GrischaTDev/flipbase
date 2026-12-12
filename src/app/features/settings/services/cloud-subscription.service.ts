import type { BookingConsent } from '../../subscriptions/models/booking-consent';
import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import {
  isSubscriptionPlanKey,
  type SubscriptionPlanKey,
} from '../../subscriptions/models/subscription-plans';

export interface CloudSubscription {
  owner: boolean;
  eligible: boolean;
  canBook: boolean;
  capacity: boolean;
  paid: boolean;
  used: number;
  accountName: string | null;
  status: string | null;
  paidUntil: string | null;
  cancelsAt: string | null;
  hasCustomer: boolean;
  accountManaged: boolean;
  accountPlanKey: SubscriptionPlanKey | null;
}
@Injectable({ providedIn: 'root' })
export class CloudSubscriptionService {
  private readonly client = inject(SupabaseService).client;

  async status(workspaceId: string): Promise<CloudSubscription> {
    const { data, error } = await this.client.functions.invoke<CloudSubscription>('cloud-billing', {
      body: { action: 'status', workspaceId },
    });
    if (error || !data || typeof data.canBook !== 'boolean')
      throw new Error('Das Cloud-Abo konnte nicht geladen werden.');
    return {
      ...data,
      accountManaged: data.accountManaged === true,
      accountPlanKey: isSubscriptionPlanKey(data.accountPlanKey) ? data.accountPlanKey : null,
    };
  }

  async paymentPage(
    action: 'checkout' | 'portal',
    workspaceId: string,
    consent?: BookingConsent,
  ): Promise<string> {
    const { data, error } = await this.client.functions.invoke<{ url: string }>('cloud-billing', {
      body: { action, workspaceId, ...consent },
    });
    if (error || !data?.url)
      throw new Error('Die Bezahlseite ist gerade nicht erreichbar. Bitte versuche es erneut.');
    const url = new URL(data.url);
    const host = action === 'checkout' ? 'checkout.stripe.com' : 'billing.stripe.com';
    if (url.protocol !== 'https:' || url.host !== host || url.username || url.password)
      throw new Error('Ungültige Zahlungsadresse.');
    return url.href;
  }
}
