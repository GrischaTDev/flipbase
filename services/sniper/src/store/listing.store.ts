import type { SupabaseClient } from '@supabase/supabase-js';

import type { MarketplaceListing } from '../domain/listing.js';
import type { SniperQuery } from '../domain/query.js';
import { createTitleKeywordMatcher } from '../domain/title-keywords.js';
import { searchFilterRequest } from '../domain/search-filter-request.js';

export interface SearchFilterRunResult {
  accepted: boolean;
  created: number;
  seeded: boolean;
}

export interface SearchFilterRunDiagnostics {
  coverage: 'unknown' | 'initial' | 'caught_up' | 'limited';
  duration_ms: number;
  source_pages: number;
  shared_filter_count: number;
  baseline_external_id?: string;
  source_external_ids?: string[];
}

export class ListingStore {
  constructor(private readonly client: SupabaseClient) {}

  async completeRun(
    listings: MarketplaceListing[],
    query: SniperQuery,
    diagnostics?: SearchFilterRunDiagnostics,
  ): Promise<SearchFilterRunResult> {
    if (
      query.filterFormatVersion !== 1 ||
      !Number.isInteger(query.filterRevision) ||
      query.filterRevision! < 1
    ) {
      throw new Error('Invalid guarded search filter revision');
    }
    searchFilterRequest(query);
    const matches = createTitleKeywordMatcher(
      query.titleKeywords ?? [],
      query.keywordMode ?? 'all',
      query.excludedTitleKeywords ?? [],
    );
    const { data, error } = await this.client.rpc('complete_sniper_search_filter_run', {
      p_query_id: query.id,
      p_revision: query.filterRevision,
      p_cursor: query.requestCursor ?? 0,
      p_listings: listings
        .filter((listing) => matches(listing.title))
        .map((listing) => listingRow(listing, query.id)),
      ...(diagnostics ? { p_diagnostics: diagnostics } : {}),
    });
    if (error) throw new Error(`completing search filter run failed: ${error.message}`);
    const payload = data as Partial<SearchFilterRunResult> | null;
    if (
      typeof payload?.accepted !== 'boolean' ||
      typeof payload.seeded !== 'boolean' ||
      !Number.isInteger(payload.created) ||
      payload.created! < 0
    ) {
      throw new Error('Invalid search filter completion response');
    }
    return {
      accepted: payload.accepted,
      seeded: payload.seeded,
      created: payload.created!,
    };
  }

  /**
   * Reiht bekannte Angebote neu ein, deren Feed-Angaben sich seit dem letzten Abruf
   * geaendert haben (siehe `refresh_changed_sniper_listings`). Liefert die Zahl der
   * neu eingereihten Karten.
   */
  async refreshChanged(listings: MarketplaceListing[], query: SniperQuery): Promise<number> {
    if (listings.length === 0) return 0;
    if (!Number.isInteger(query.filterRevision) || query.filterRevision! < 1) {
      throw new Error('Invalid guarded search filter revision');
    }
    const { data, error } = await this.client.rpc('refresh_changed_sniper_listings', {
      p_query_id: query.id,
      p_revision: query.filterRevision,
      p_listings: listings.map((listing) => listingRow(listing, query.id)),
    });
    if (error) throw new Error(`refreshing changed listings failed: ${error.message}`);
    if (typeof data !== 'number' || !Number.isInteger(data) || data < 0) {
      throw new Error('Invalid changed listing refresh response');
    }
    return data;
  }

  /**
   * Schreibt alle uebergebenen Angebote und liefert ausschliesslich die
   * zurueck, die wirklich neu waren.
   *
   * `ignoreDuplicates` erledigt die Deduplizierung in der Datenbank, ohne
   * vorher eine Leseabfrage zu brauchen: Bereits bekannte Artikel werden weder
   * geschrieben noch zurueckgemeldet. Der erste Fund gewinnt damit, und
   * `first_seen_at` bleibt der Zeitpunkt, zu dem das Angebot wirklich zum
   * ersten Mal auftauchte - die Zahl, an der spaeter haengt, wie schnell der
   * Dienst war.
   *
   * Spaetere Aenderungen eines bekannten Artikels schreibt dieser Weg nicht.
   * Aendern sich seine Feed-Angaben zwischen zwei Abrufen, reiht
   * `refreshChanged` ihn gezielt neu ein. Eine Preishistorie gibt es nicht.
   */
  async saveNew(
    listings: MarketplaceListing[],
    discoveredByQueryId: string,
  ): Promise<MarketplaceListing[]> {
    if (listings.length === 0) {
      return [];
    }

    const rows = listings.map((listing) => listingRow(listing, discoveredByQueryId));

    const { data, error } = await this.client
      .from('sniper_listings')
      .upsert(rows, { onConflict: 'marketplace,external_id', ignoreDuplicates: true })
      .select('external_id');

    if (error) {
      throw new Error(`saving listings failed: ${error.message}`);
    }

    const { error: categoryError } = await this.client.rpc('record_sniper_listing_category', {
      p_query_id: discoveredByQueryId,
      p_external_ids: listings.map((listing) => listing.externalId),
    });
    if (categoryError)
      throw new Error(`recording listing category failed: ${categoryError.message}`);

    const createdIds = new Set((data ?? []).map((row) => row.external_id as string));
    return listings.filter((listing) => createdIds.has(listing.externalId));
  }

  async purgeExpired(): Promise<number> {
    const { data, error } = await this.client.rpc('sniper_purge_expired_listings');
    if (error) {
      const failure = new Error(`purging listings failed: ${error.message}`) as Error & {
        code?: string;
      };
      if (typeof error.code === 'string' && error.code) failure.code = error.code;
      throw failure;
    }
    if (typeof data !== 'number' || !Number.isInteger(data) || data < 0)
      throw new Error('purging listings returned an invalid count');
    return data;
  }

  async notifyFeedUpdates(queryId: string): Promise<void> {
    const { error } = await this.client.rpc('sniper_notify_feed_updates', { p_query_id: queryId });
    if (error) throw new Error('Feed-Hinweis konnte nicht gesendet werden.');
  }
}

function listingRow(listing: MarketplaceListing, queryId: string) {
  return {
    marketplace: listing.marketplace,
    external_id: listing.externalId,
    title: listing.title,
    url: listing.url,
    description: listing.description,
    image_urls: listing.imageUrls,
    item_price: listing.itemPrice.amount,
    total_price: listing.totalPrice.amount,
    currency: listing.totalPrice.currency,
    brand: listing.brand,
    size: listing.size,
    condition: listing.condition,
    country_code: listing.countryCode,
    seller_name: listing.seller.name,
    seller_avatar_url: listing.seller.avatarUrl,
    seller_rating: listing.seller.rating,
    seller_review_count: listing.seller.reviewCount,
    is_hidden: listing.isHidden,
    item_updated_at: listing.itemUpdatedAt,
    photo_uploaded_at: listing.photoUploadedAt,
    discovered_by_query_id: queryId,
  };
}
