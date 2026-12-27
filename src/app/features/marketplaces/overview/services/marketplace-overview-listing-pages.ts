import type {
  MarketplaceListingQuery,
  MarketplaceOverviewAccount,
  MarketplaceOverviewPage,
} from '../models/marketplace-overview.models';
import { overviewListingKey } from '../models/marketplace-overview-normalization';
import type { MarketplaceOverviewService } from './marketplace-overview.service';

interface ListingPagesRead {
  readonly account: MarketplaceOverviewAccount;
  readonly query: MarketplaceListingQuery;
  readonly allPages: boolean;
  readonly isCurrent: () => boolean;
}

/** Liest eine Seite oder den ganzen Bestand; `null`, wenn die Ansicht inzwischen gewechselt hat. */
export async function readOverviewListings(
  api: Pick<MarketplaceOverviewService, 'loadListings'>,
  { account, query, allPages, isCurrent }: ListingPagesRead,
): Promise<MarketplaceOverviewPage | null> {
  let page = await api.loadListings(account, query);
  if (!allPages || !page.nextCursor) return page;
  const items = new Map(page.items.map((item) => [overviewListingKey(item.reference), item]));
  const seen = new Set<string>();
  while (page.nextCursor) {
    if (!isCurrent()) return null;
    if (seen.has(page.nextCursor)) throw new Error('Wiederholte Inseratseite');
    seen.add(page.nextCursor);
    page = await api.loadListings(account, { ...query, cursor: page.nextCursor });
    for (const item of page.items) items.set(overviewListingKey(item.reference), item);
  }
  return { ...page, items: Array.from(items.values()) };
}
