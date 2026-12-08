import { Injectable, computed, inject, resource, signal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
export interface AccountSubscription {
  paid: boolean;
  canBook: boolean;
  eligible: boolean;
  capacity: number;
  seats: number;
  used: number;
  status: string | null;
  cancelsAt: string | null;
  paidUntil: string | null;
  hasCustomer: boolean;
}
@Injectable({ providedIn: 'root' })
export class AccountSubscriptionService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  readonly pending = signal(false);
  readonly message = signal('');
  readonly state = resource({
    params: () => this.auth.currentUser()?.id,
    loader: async () => {
      const { data, error } = await this.client.functions.invoke<AccountSubscription>(
        'cloud-billing',
        { body: { action: 'account_status' } },
      );
      if (error || !data || typeof data.canBook !== 'boolean' || !Number.isInteger(data.capacity))
        throw new Error('Das Abonnement konnte nicht geladen werden.');
      return data;
    },
  });
  readonly subscription = computed(() => (this.state.hasValue() ? this.state.value() : null));
  async open(action: 'account_checkout' | 'account_portal' | 'account_cancel', seats?: number) {
    if (this.pending()) return;
    const owner = this.auth.currentUser()?.id;
    if (!owner) return;
    this.pending.set(true);
    this.message.set('');
    try {
      const { data, error } = await this.client.functions.invoke<{ url: string }>('cloud-billing', {
        body: { action, ...(seats === undefined ? {} : { seats }) },
      });
      if (error || !data?.url) throw new Error();
      const url = new URL(data.url);
      if (
        url.protocol !== 'https:' ||
        url.host !==
          (action === 'account_checkout' ? 'checkout.stripe.com' : 'billing.stripe.com') ||
        url.username ||
        url.password
      )
        throw new Error();
      if (this.auth.currentUser()?.id === owner) window.location.assign(url.href);
    } catch {
      if (this.auth.currentUser()?.id === owner) {
        this.message.set(
          action === 'account_checkout'
            ? 'Die Buchung konnte nicht gestartet werden. Bitte prüfe die Verfügbarkeit und versuche es erneut.'
            : 'Das Kundenportal ist gerade nicht erreichbar.',
        );
        this.state.reload();
      }
    } finally {
      this.pending.set(false);
    }
  }
}
