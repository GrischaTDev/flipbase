import type { MarketplaceInboxEventBatch } from '../../../supabase/functions/_shared/marketplace-inbox-event-contracts.d.ts';
import type { VintedAccountBanState } from './vinted-account-ban.ts';
import type {
  VintedBrowserReadFailure,
  VintedRequestFailure,
  VintedSourceReadFailure,
} from './vinted-account-import-errors.ts';
import type { VintedAccountRestrictionProbe } from './vinted-account-restriction-probe.ts';
import type { VintedFavoriteEvent } from './vinted-browser-favorites.ts';
import type { VintedAccountIdentity } from './vinted-browser-reader.ts';
import type { VintedListingReadStep } from './vinted-listing-read-error.ts';
import { parseVintedShippingCarrier } from './vinted-shipping-label-contracts.ts';
import type { VintedWalletBalance } from './vinted-wallet-balance.ts';

export type VintedImportKind = 'profile' | 'publication' | 'conversation' | 'message' | 'sale';

export type VintedImportArea =
  'profile' | 'publications' | 'conversations' | 'messages' | 'sales' | 'feedback';
export interface VintedImportAreaResult {
  status: 'complete' | 'partial' | 'failed';
  failure?: VintedRequestFailure;
  retryAfter?: string;
}
export type VintedImportAreas = Record<VintedImportArea, VintedImportAreaResult>;

export interface VintedImportEntry {
  kind: VintedImportKind;
  externalId: string;
  parentExternalId?: string;
  sortAt: string;
  body: Record<string, unknown>;
}

export interface VintedAccountImport {
  sellingCategories?: import('../../../supabase/functions/_shared/vinted-selling-tree.mjs').VintedSellingTreeNode[];
  /** Echte Auswahlwerte je Kategorie aus den Detailabrufen dieses Abgleichs. */
  categoryFields?: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingCategoryFields[];
  identity: VintedAccountIdentity;
  observedAt: string;
  entries: VintedImportEntry[];
  areas: VintedImportAreas;
  /** Direkt von Vinteds `/api/v2/users/current` gelesener Sperrstatus (`is_account_banned`). */
  accountBan?: VintedAccountBanState;
  /** Sperrbezogene Profilfelder als Messwert; wird nur protokolliert, nie gespeichert. */
  accountRestrictionProbe?: VintedAccountRestrictionProbe;
  rejectedSaleIds?: string[];
  sourceRequestCount?: number;
  /** Nur Feldnamen des ersten Inserats aus Vinteds Liste, keine Werte; dient der Einordnung. */
  publicationFieldNames?: string[];
  browserReadFailures?: VintedBrowserReadFailure[];
  sourceReadFailures?: VintedSourceReadFailure[];
  /** Feste Schritte, an denen das Einlesen vollständiger Artikelangaben scheiterte; nur Protokoll. */
  listingReadFailures?: VintedListingReadStep[];
  inboxEvents?: MarketplaceInboxEventBatch & { readonly version: 1 };
  favoriteEvents?: VintedFavoriteEvent[];
  /** Ausschließlich für die Glocke; löst keine Favoritennachrichten aus. */
  nativeFavoriteEvents?: VintedFavoriteEvent[];
  /** Fehlt, wenn der Geldbeutel nicht gelesen wurde; kein Abrufbereich, damit er den Abgleich nie bremst. */
  wallet?: VintedWalletBalance;
}

export interface VintedConversationVersion {
  messagingId?: string;
  buyerConversationId?: string;
  partnerId?: string;
  externalId: string;
  sourceUpdatedAt: string;
  detailCheckedAt: string | null;
  detailAttemptedAt?: string | null;
  text: string | null;
  occurredAt: string | null;
  itemId?: string | null;
  itemTitle?: string | null;
  itemImageUrl?: string | null;
  itemPrice?: number | null;
  itemCurrency?: string | null;
  transactionStatus?: string | null;
  /** Version 3 bestätigt die getrennte Bewertung von Zahlung und Bestellabschluss. */
  saleTrackingVersion?: 1 | 2 | 3;
  saleTransactionId?: string;
  saleSellerId?: string;
  shippingCarrier?: NonNullable<ReturnType<typeof parseVintedShippingCarrier>>;
}

export interface VintedConversationReadTarget {
  externalId: string;
  accountId: string;
}

export interface VintedStageProgress {
  readonly current: number;
  readonly total: number | null;
}
