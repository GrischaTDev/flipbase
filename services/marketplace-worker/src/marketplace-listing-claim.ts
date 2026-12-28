import type { MarketplaceListingSnapshot } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';

export interface CloudListingClaim {
  readonly kind: 'listing';
  readonly jobId: string;
  readonly claimToken: string;
  readonly scope: BrowserSessionScope;
  readonly accountId: string;
  readonly action: 'publish' | 'vinted_draft';
  readonly snapshot: MarketplaceListingSnapshot;
}

/** Die Browserfreigabe muss genau zu diesem Auftrag gehören und darf nichts anderes erlauben. */
export function listingBinding(claim: CloudListingClaim) {
  const { scope } = claim;
  const binding = scope.listingWrite;
  if (
    !binding ||
    binding.jobId !== claim.jobId ||
    binding.claimToken !== claim.claimToken ||
    scope.userAccessToken ||
    scope.syncRead ||
    scope.cloudSetup ||
    scope.messageWrite ||
    scope.favoriteWrite ||
    scope.negotiationWrite ||
    scope.connectionId !== claim.snapshot.connectionId
  )
    throw new Error('Inseratversuch ungültig');
  return binding;
}
