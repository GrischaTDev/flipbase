import type { SupabaseService } from '../../core/services/supabase.service';
import type { AccountSubscription } from './account-subscription.service';

export async function accountSubscriptionStatus(
  client: SupabaseService['client'],
): Promise<AccountSubscription> {
  const { data, error } = await client.functions.invoke<AccountSubscription>('cloud-billing', {
    body: { action: 'account_status' },
  });
  if (error || !data || typeof data.canBook !== 'boolean' || !Number.isInteger(data.capacity))
    throw new Error('Das Abonnement konnte nicht geladen werden.');
  return data;
}
