interface EbayReadScope {
  readonly workspaceId: string;
  readonly connectionId?: string;
  readonly authorizationVersion?: number;
}

type EbayRead =
  | 'status'
  | 'listings'
  | 'orders'
  | 'listing-traffic'
  | 'order-status'
  | 'article-mappings'
  | 'traffic-overview'
  | 'listing-performance'
  | 'inbox'
  | 'listing-settings'
  | 'listing-details';

/** Getrennt je Konto und Freigabe: Nach einer neuen eBay-Anmeldung gilt kein alter Stand. */
export function ebayReadKey(
  read: EbayRead,
  { workspaceId, connectionId, authorizationVersion }: EbayReadScope,
  ...details: readonly (string | number | boolean)[]
): string {
  return `ebay-${read}:${JSON.stringify([workspaceId, connectionId, authorizationVersion, ...details])}`;
}

/** Zuletzt gezeigter Stand derselben Ansicht, getrennt vom einmalig vorbereiteten Abruf. */
export function lastEbayReadKey(...key: Parameters<typeof ebayReadKey>): string {
  return `last-${ebayReadKey(...key)}`;
}
