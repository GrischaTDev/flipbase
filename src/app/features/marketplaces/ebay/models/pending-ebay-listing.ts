import type { AccountScope } from '../../shared/models/marketplace.models';

export function pendingEbayListingKey(
  userId: string,
  { workspaceId, connectionId }: AccountScope,
): string {
  return `flipbase.ebay.pending-listing:${userId}:${workspaceId}:${connectionId}`;
}

/** Kennung einer Veröffentlichung, deren Ergebnis noch ungeklärt ist. */
export function readPendingEbayListing(storageKey: string): string | null {
  const key = sessionStorage.getItem(storageKey);
  return key && /^[a-f0-9]{32}$/.test(key) ? key : null;
}
