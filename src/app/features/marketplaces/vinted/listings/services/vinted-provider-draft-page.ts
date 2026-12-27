import { normalizeVintedPublication } from '../../../overview/models/marketplace-overview-normalization';
import type { MarketplaceOverviewListing } from '../../../overview/models/marketplace-overview.models';
import type { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';

/** Eine Seite der bei Vinted gespeicherten Entwürfe eines Kontos oder aller Konten. */
export async function readVintedProviderDraftPage(
  api: MarketplaceApiService,
  workspaceId: string,
  connectionId: string | null,
  query: string,
  cursor: string | null,
): Promise<{
  readonly items: readonly MarketplaceOverviewListing[];
  readonly nextCursor: string | null;
}> {
  const paging = cursor ? { cursor } : {};
  if (connectionId)
    return api.readOverviewPublications(
      { workspaceId, connectionId },
      { state: 'draft', search: query, limit: 25, ...paging },
    );
  const page = await api.readVintedList({ workspaceId, kind: 'provider_draft', query, ...paging });
  return { items: page.items.map(normalizeVintedPublication), nextCursor: page.nextCursor };
}
