import type { VintedPublicationAge } from '../../vinted/listings/models/vinted-listing-age';
import type { ImageCrop } from '../../../../core/models/image-crop';
import type { MarketplaceId } from '../../../../core/services/marketplace-settings.service';
export interface MarketplaceListingReference {
  readonly platform: MarketplaceId;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly externalId: string;
}
export type MarketplaceListingAction = 'view' | 'edit' | 'publish_elsewhere' | 'delete' | 'relist';
export type MarketplaceListingState =
  'active' | 'reserved' | 'draft' | 'hidden' | 'ended' | 'processing' | 'unknown';
export interface MarketplaceOverviewAccount {
  readonly platform: MarketplaceId;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly externalAccountId?: string | null;
  readonly authorizationVersion?: number;
  readonly displayName: string;
  readonly status: string;
  readonly accountBanned?: boolean;
  readonly accountBanUntil?: string | null;
  readonly executionMode?: 'cloud' | 'local' | null;
  readonly connectionStatus?: {
    readonly label: string;
    readonly tone: 'success' | 'caution' | 'neutral';
  };
  readonly activeCount: number | null;
  readonly listingCount: number | null;
  readonly observedAt: string | null;
  readonly completeness: 'complete' | 'partial' | 'unknown';
  readonly supportsSearch: boolean;
  readonly supportsStatus: boolean;
  readonly canCreate?: boolean;
  readonly canEdit: boolean;
  readonly error: string | null;
}
export interface MarketplaceOverviewListing {
  readonly reference: MarketplaceListingReference;
  readonly title: string;
  readonly brand?: string | null;
  readonly size?: string | null;
  readonly condition?: string | null;
  readonly views?: number | null;
  readonly favorites?: number | null;
  readonly listingType?: string | null;
  readonly quantity?: number | null;
  readonly watchers?: number | null;
  readonly priceCents: number | null;
  readonly currency: string | null;
  readonly imageUrl: string | null;
  readonly originalCoverPath?: string;
  readonly coverCrop?: ImageCrop | null;
  readonly publishedAt: string | null;
  readonly createdAt?: string | null;
  readonly publishedOn?: string | null;
  readonly publicationAge?: VintedPublicationAge | null;
  readonly state: MarketplaceListingState;
  readonly actions: readonly MarketplaceListingAction[];
  readonly detailLink: readonly string[] | null;
  readonly externalUrl: string | null;
  readonly editLink: readonly string[] | null;
}
export interface MarketplaceListingQuery {
  readonly state:
    'all' | 'active' | 'reserved' | 'draft' | 'hidden' | 'processing' | 'ended' | 'unknown';
  readonly search: string;
  readonly cursor?: string;
  readonly limit: number;
}
export interface MarketplaceOverviewPage {
  readonly items: readonly MarketplaceOverviewListing[];
  readonly total: number | null;
  readonly nextCursor: string | null;
  readonly completeness: 'complete' | 'partial' | 'unknown';
}
export const DEFAULT_LISTING_QUERY: MarketplaceListingQuery = {
  state: 'all',
  search: '',
  limit: 25,
};
