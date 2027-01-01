import type { VintedProfileDetails } from '../../vinted/accounts/models/vinted-profile-edit.models';
import type { ImageCrop } from '../../../../core/models/image-crop';
import type { VintedListingPhotoOptions } from '../../vinted/photos/models/vinted-listing-photo-options';
import type { AccountScope, MarketplaceConnection, MarketplaceMetrics } from './marketplace.models';
import type {
  MarketplaceNegotiationOffer,
  MarketplaceNegotiationEvent,
} from '../../../../../../supabase/functions/_shared/marketplace-negotiation-contracts';

import type { VintedPublicationAge } from '../../vinted/listings/models/vinted-listing-age';
import type { VintedPublicationState } from '../../vinted/listings/models/vinted-publication-state';
import type { VintedListingContent } from '../../vinted/listings/models/vinted-listing-content';

export type MarketplaceEntryKind = 'publication' | 'conversation' | 'message' | 'sale' | 'activity';
export interface MarketplacePage<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly nextCursor: string | null;
}
export interface MarketplaceEntry extends AccountScope {
  readonly id: string;
  readonly externalId?: string | null;
  readonly title: string;
  readonly text: string | null;
  readonly textState?: 'loaded' | 'not_loaded';
  readonly occurredAt: string | null;
  /** Bei Inseraten nur die belegte Veröffentlichung, ohne Erstellungs-/Änderungszeit-Fallback. */
  readonly publishedAt?: string | null;
  /** Tatsächliche Erstellung des Anbieterartikels; kann bereits beim Entwurf erfolgt sein. */
  readonly createdAt?: string | null;
  readonly publicationState?: VintedPublicationState;
  readonly publicationAge?: VintedPublicationAge | null;
  readonly price: number | null;
  readonly currency: string;
  readonly status: string | null;
  readonly imageUrl: string | null;
  readonly originalCoverPath?: string;
  readonly coverCrop?: ImageCrop | null;
  /** Nur unbeschnittene Bilddateien haben einen Zuschnitt für die Anzeige. */
  readonly imageCrops?: readonly (ImageCrop | null)[];
  /** Nur für ältere Zuschnitte, die noch als Koordinaten vorliegen. */
  readonly localImageCrops?: Readonly<Record<string, ImageCrop>>;
  /** Zuletzt für dieses Inserat gespeicherte Bildbearbeitung je privater Bildkennung. */
  readonly localPhotoOptions?: VintedListingPhotoOptions;
  readonly imageUrls?: readonly string[];
  /** Private Bildkennungen in derselben Reihenfolge wie die angezeigten Vorschauen. */
  readonly localImageIds?: readonly string[];
  /** Speicherpfade je Bildkennung zum Nachladen nach Ablauf der Vorschau. */
  readonly localImagePaths?: Readonly<Record<string, string>>;
  /** Gespeicherte Anbieterfotos vor dem Ersetzen der Vorschau durch private Originale. */
  readonly providerImageUrls?: readonly string[];
  readonly listingPhotosEdited?: boolean;
  /** Bereits in Flipbase gespeicherte Artikeldetails, zusammen mit den Originalfotos gelesen. */
  readonly listingContent?: VintedListingContent;
  readonly metrics: MarketplaceMetrics;
  readonly conversationId: string | null;
  readonly direction: 'inbound' | 'outbound' | 'unknown';
  readonly isAutomated?: boolean;
  readonly promoted: boolean | null;
  readonly unread: boolean | null;
  readonly readVersion?: string | null;
  readonly brand: string | null;
  readonly size: string | null;
  readonly shipmentStatus: string | null;
  /** Vinted-Versandnummer eines Verkaufs; nur für den Versandschein benötigt. */
  readonly shipmentId?: string | null;
  /** `order`: Versandschein kann angefordert werden; `available`: Vinted hält ihn bereit. */
  readonly shippingLabelAction?: 'order' | 'available' | null;
  /** Versandfrist im Wortlaut von Vinted, z. B. „16 Nov. 10:00“. */
  readonly shippingDeadline?: string | null;
  readonly saleState?: 'sold' | 'shipped' | 'completed' | 'cancelled' | 'relisted' | null;
  readonly saleStateAt?: string | null;
  readonly itemIds?: readonly string[];
  readonly itemCount?: number | null;
  readonly isBundle?: boolean;
  readonly messageType: string | null;
  readonly priceLabel: string | null;
  readonly itemId?: string | null;
  readonly itemTitle?: string | null;
  readonly itemImageUrl?: string | null;
  readonly itemPrice?: number | null;
  readonly itemCurrency?: string | null;
  readonly partnerId?: string | null;
  /** Externe Vinted-Gesprächsnummer nur bei bestätigter Käuferrolle. */
  readonly buyerConversationId?: string | null;
  readonly lastActiveAt?: string | null;
  readonly partnerFeedbackCount?: number | null;
  readonly partnerFeedbackReputation?: number | null;
  readonly detailCheckedAt?: string | null;
  readonly transactionStatus?: string | null;
  readonly eventType?: string | null;
  readonly eventGroup?: string | null;
  readonly offerStatus?: string | null;
  readonly negotiationOffer?: MarketplaceNegotiationOffer | null;
  readonly negotiationEvent?: MarketplaceNegotiationEvent | null;
}

export interface LocalMessageAttachment {
  readonly name: string;
  readonly mimeType: 'image/jpeg' | 'image/png';
  readonly base64: string;
}
export interface LocalQueuedMessage {
  readonly id: string;
  readonly requestId: string;
  readonly conversationId: string;
  readonly text: string | null;
  readonly state:
    'queued' | 'claimed' | 'sending' | 'sent' | 'failed' | 'outcome_unknown' | 'cancelled';
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly externalMessageId: string | null;
  readonly errorCode: string | null;
  readonly attachment: {
    readonly name: string;
    readonly mimeType: 'image/jpeg' | 'image/png';
  } | null;
}
export interface MarketplaceFeedback {
  readonly id: string;
  readonly authorName: string | null;
  readonly authorImageUrl: string | null;
  readonly rating: number | null;
  readonly text: string;
  readonly occurredAt: string | null;
  readonly isAutomatic: boolean | null;
  readonly itemTitle?: string | null;
}
export interface MarketplaceProfile extends AccountScope {
  readonly profileDetails?: VintedProfileDetails;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly location: string | null;
  readonly bio: string | null;
  readonly bioState?: 'loaded' | 'not_loaded';
  readonly imageUrl: string | null;
  readonly feedbackCount: number | null;
  readonly feedbackReputation: number | null;
  readonly positiveFeedbackCount: number | null;
  readonly neutralFeedbackCount: number | null;
  readonly negativeFeedbackCount: number | null;
  readonly itemCount: number | null;
  readonly feedbacks?: readonly MarketplaceFeedback[];
}
export interface MarketplaceSnapshot extends AccountScope {
  readonly profile: MarketplaceProfile | null;
  readonly publications: MarketplacePage<MarketplaceEntry>;
  readonly conversations: MarketplacePage<MarketplaceEntry>;
  readonly sales: MarketplacePage<MarketplaceEntry>;
  readonly activity: MarketplacePage<MarketplaceEntry>;
}
export interface MarketplaceConnectionList {
  readonly canManage: boolean;
  readonly connections: readonly MarketplaceConnection[];
}

export interface MarketplaceAccountPreview extends AccountScope {
  readonly profile: MarketplaceProfile | null;
  readonly publicationCount: number;
  readonly saleCount: number;
}
