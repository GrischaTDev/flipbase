import type { Browser } from 'playwright';
import type { VintedSessionRefresh } from './vinted-session-renewal.ts';
import type { VintedPublicationVersion } from './vinted-publication-age.ts';
import type {
  VintedAccountImport,
  VintedConversationVersion,
  VintedConversationReadTarget,
} from './vinted-account-import-contracts.ts';
import type { VintedAccountIdentity } from './vinted-browser-reader.ts';
import type {
  VintedLoginCredentials,
  VintedLoginDiagnosticContext,
  VintedLoginDiagnosticSink,
  VintedLoginResult,
} from './vinted-browser-login.ts';
import type { VintedLoginDesktop } from './vinted-desktop-input.ts';
import type {
  VintedRegistrationDetails,
  VintedRegistrationResult,
} from './vinted-browser-registration.ts';
import type { VintedVerificationResult } from './vinted-browser-verification.ts';
import type {
  VintedRegistrationStep,
  VintedRegistrationStepResult,
} from './vinted-browser-registration-steps.ts';
import type { VintedListingEditFields, VintedEditResult } from './vinted-browser-listing-edit.ts';
import type {
  MarketplaceMessageCommand,
  MarketplaceMessageResult,
  MarketplaceFavoriteMessageCommand,
  MarketplaceFavoriteMessageResult,
  MarketplaceFavoriteOfferCommand,
  MarketplaceFavoriteOfferResult,
} from '../../../supabase/functions/_shared/marketplace-message-contracts.d.ts';
import type {
  MarketplaceNegotiationCommand,
  MarketplaceNegotiationOffer,
  MarketplaceNegotiationResult,
} from '../../../supabase/functions/_shared/marketplace-negotiation-contracts.d.ts';
import type { ConfirmedNegotiationOffer } from './vinted-negotiation-contracts.ts';
import type { VintedFavoriteEvent } from './vinted-browser-favorites.ts';
import type { VintedListingCatalogRead } from './vinted-listing-catalog.ts';
import type { MarketplaceListingPhoto } from './marketplace-listing-photo.ts';
import type { VintedListingSaveDiagnostic } from './vinted-browser-listing-save.ts';

export type BrowserConnection = Pick<Browser, 'close' | 'version'> &
  Partial<Pick<Browser, 'contexts'>>;

/** Nur diese Werte darf der Worker dem Broker für eine isolierte Sitzung mitteilen. */
export interface BrowserLaunchSettings {
  readonly headless?: false;
  readonly locale?: 'de-DE';
  readonly viewport?: { width: number; height: number };
  readonly proxy?: { server: string; username?: string; password?: string };
  readonly acceptDownloads?: false;
  readonly timeout?: 60_000;
}

export interface BrowserDragPoint {
  x: number;
  y: number;
  elapsedMs: number;
}

/** Beleg für ein bei Vinted nachweislich nicht mehr vorhandenes altes Inserat. */
export interface VintedListingDeletionReceipt {
  readonly externalId: string;
  readonly verifiedAt: string;
}

export interface VintedListingSubmitReports {
  /** Speichert die bestätigte Löschung; `true` erlaubt die Veröffentlichung im selben Versuch. */
  recordSourceDeletion(receipt: VintedListingDeletionReceipt): Promise<boolean>;
  onSaveDiagnostic?(diagnostic: VintedListingSaveDiagnostic): void;
}

export interface BrowserInfo extends Pick<Browser, 'version'> {
  submitListing?(
    accountId: string,
    action: 'publish' | 'vinted_draft',
    snapshot: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').MarketplaceListingSnapshot,
    beginWrite: () => Promise<void>,
    authorize: () => Promise<void>,
    loadPhoto: (imageId: string) => Promise<MarketplaceListingPhoto>,
    categoryPath: readonly number[],
    reports: VintedListingSubmitReports,
  ): Promise<
    import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').MarketplaceListingResult
  >;
  sendNegotiation?(
    accountId: string,
    command: MarketplaceNegotiationCommand,
    sourceOffer: MarketplaceNegotiationOffer | null,
    confirmedOffer: ConfirmedNegotiationOffer | null,
    authorize: () => Promise<void>,
  ): Promise<MarketplaceNegotiationResult>;
  readFavoriteEvents?(
    accountId: string,
    authorize: () => Promise<void>,
    options?: import('./vinted-browser-favorites.ts').VintedFavoriteReadOptions,
  ): Promise<VintedFavoriteEvent[]>;
  /** Liest Teile des lokalen Vinted-Katalogs; speichert und veröffentlicht nichts. */
  readListingCatalog?(
    accountId: string,
    request: {
      readonly categoryIds: readonly number[];
      readonly includeTree: boolean;
      readonly budgetMs?: number;
    },
    authorize: () => Promise<void>,
  ): Promise<VintedListingCatalogRead>;
  sendFavoriteMessage?(
    accountId: string,
    command: MarketplaceFavoriteMessageCommand,
    authorize: () => Promise<void>,
  ): Promise<MarketplaceFavoriteMessageResult>;
  sendFavoriteOffer?(
    accountId: string,
    command: MarketplaceFavoriteOfferCommand,
    authorize: () => Promise<void>,
    confirmPrice: (original: number, offered: number) => Promise<boolean>,
  ): Promise<MarketplaceFavoriteOfferResult>;
  sendMessage?(
    accountId: string,
    command: MarketplaceMessageCommand,
    authorize: () => Promise<void>,
  ): Promise<MarketplaceMessageResult>;
  /** Fordert den Versandschein eines eigenen Verkaufs an oder holt den vorhandenen Dateilink. */
  requestShippingLabel?(
    accountId: string,
    externalConversationId: string,
    transactionId: string,
    authorize: () => Promise<void>,
    readOnly?: boolean | import('./vinted-shipping-label-contracts.ts').ShippingPlan,
  ): Promise<import('./vinted-browser-shipping-label.ts').VintedShippingLabelResult>;
  initialize?(): Promise<void>;
  loginObservation?(): Promise<import('./vinted-login-observation.ts').LoginObservation>;
  canEnterSetupInput?(): Promise<boolean>;
  /** Öffnet in der sichtbaren Kontositzung Vinteds eigene Auszahlseite; sendet nichts ab. */
  openWalletPayout?(): Promise<void>;
  checkout?(
    accountId: string,
    command: import('../../../supabase/functions/_shared/vinted-buyer.mts').CheckoutCommand,
    authorize: () => Promise<void>,
    draft?: import('./vinted-checkout-draft.ts').CheckoutDraft,
  ): Promise<import('../../../supabase/functions/_shared/vinted-buyer.mts').CheckoutState>;
  sendBuyer?(
    accountId: string,
    command: import('../../../supabase/functions/_shared/vinted-buyer.mts').VintedBuyerCommand,
    authorize: () => Promise<void>,
  ): Promise<import('../../../supabase/functions/_shared/vinted-buyer.mts').VintedBuyerReceipt>;
  readBuyer?(
    accountId: string,
    request: import('../../../supabase/functions/_shared/vinted-buyer.mts').VintedBuyerRequest,
  ): Promise<import('../../../supabase/functions/_shared/vinted-buyer.mts').VintedBuyerResponse>;
  /** Öffnet Vinteds Namensdialog für das identifizierte Konto. Das Mitglied bedient ihn selbst. */
  openUsernameChange?(accountId: string): Promise<void>;
  openBuyerItem?(
    target: import('./vinted-buyer-item.ts').VintedBuyerTarget,
    authorize: () => Promise<void>,
  ): Promise<void>;
  capture?(): Promise<Uint8Array>;
  click?(xRatio: number, yRatio: number): Promise<void>;
  drag?(points: BrowserDragPoint[]): Promise<void>;
  type?(value: string): Promise<void>;
  press?(key: 'Enter' | 'Tab' | 'Escape' | 'Backspace'): Promise<void>;
  identify?(): Promise<VintedAccountIdentity | null>;
  importAccount?(
    authorize: () => Promise<void>,
    onStage?: (
      stage: 'profile' | 'publications' | 'conversations' | 'sales',
      progress?: { current: number; total: number | null },
    ) => Promise<void>,
    previousConversations?: VintedConversationVersion[],
    requestedConversation?: VintedConversationReadTarget,
    previousPublications?: VintedPublicationVersion[],
    options?: { cachedSellingTreeAccountId?: string },
    onSessionRefresh?: (outcome: VintedSessionRefresh) => void,
  ): Promise<VintedAccountImport>;
  login?(
    credentials: VintedLoginCredentials,
    authorize: () => Promise<void>,
    diagnosticContext?: VintedLoginDiagnosticContext,
    onDiagnostic?: VintedLoginDiagnosticSink,
  ): Promise<VintedLoginResult>;
  /** Neues, eigenes Vinted-Konto im Cloud-Profil registrieren; Angaben werden nie gespeichert. */
  register?(
    details: VintedRegistrationDetails,
    authorize: () => Promise<void>,
  ): Promise<VintedRegistrationResult>;
  verify?(code: string, authorize: () => Promise<void>): Promise<VintedVerificationResult>;
  /** Code oder Telefonnummer, die Vinted nach einer Registrierung verlangt. */
  registrationStep?(
    step: VintedRegistrationStep,
    value: string,
    authorize: () => Promise<void>,
  ): Promise<VintedRegistrationStepResult>;
  readListingEdit?(itemId: string, accountId: string): Promise<VintedListingEditFields>;
  readListingPresence?(
    accountId: string,
    externalId: string,
    authorize: () => Promise<void>,
  ): Promise<'present' | 'absent' | 'unknown'>;
  /** Gezielte Statusprüfung eines frisch veröffentlichten eigenen Inserats; speichert nichts. */
  readListingPublicationState?(
    accountId: string,
    externalId: string,
    title: string,
    authorize: () => Promise<void>,
  ): Promise<import('./vinted-browser-listing-state.ts').VintedListingPublicationCheck>;
  readListingCategory?(
    accountId: string,
    categoryId: number,
    categoryPath: readonly number[],
    authorize: () => Promise<void>,
    categoryLabel?: string,
  ): Promise<
    import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingCategoryFields
  >;
  /** Vollständiger Iststand eines eigenen Inserats aus einer eigenen, danach geschlossenen Seite. */
  readListingContent?(
    accountId: string,
    externalId: string,
    authorize: () => Promise<void>,
  ): Promise<
    import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingCurrentContent
  >;
  readSoldListingSource?(
    accountId: string,
    externalId: string,
    authorize: () => Promise<void>,
    transactionId?: string,
  ): Promise<
    import('../../../supabase/functions/_shared/kleinanzeigen-listing-contracts.ts').VintedTransferSource
  >;
  deleteListing?(
    accountId: string,
    externalId: string,
    authorize: () => Promise<void>,
  ): Promise<import('./vinted-browser-listing-delete.ts').VintedListingDeleteResult>;
  /**
   * Ändert ein eigenes Inserat (inkl. optionalem Kategoriewechsel); bestätigt nur nach erneutem
   * Abruf. Mit `photos` werden vorhandene Fotos entfernt, umsortiert oder durch bearbeitete Kopien
   * ersetzt.
   */
  updateListingContent?(
    accountId: string,
    externalId: string,
    base: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingContent,
    desired: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingContent,
    authorize: () => Promise<void>,
    photos?: import('./vinted-browser-listing-photo-order.ts').VintedListingPhotoArrangement,
    replacements?: readonly import('./vinted-browser-listing-photo-order.ts').VintedListingPhotoReplacement[],
    onSavedPhotos?: (urls: readonly string[]) => void,
    onPreparedPhotos?: (urls: readonly string[]) => Promise<void>,
    categoryPath?: readonly number[],
  ): Promise<VintedEditResult>;
  readListingPhotoUrls?(
    accountId: string,
    externalId: string,
    authorize: () => Promise<void>,
    expected: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingContent,
  ): Promise<readonly string[] | null>;
  updateListingPhotos?(
    accountId: string,
    externalId: string,
    base: import('../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts').VintedListingContent,
    photos: import('./vinted-browser-listing-photo-order.ts').VintedListingPhotoArrangement,
    authorize: () => Promise<void>,
  ): Promise<import('./vinted-browser-listing-update.ts').VintedListingPhotoUpdateResult>;
  updateListingPrice?(
    itemId: string,
    accountId: string,
    expectedPriceCents: number,
    priceCents: number,
    authorize: () => Promise<void>,
  ): Promise<import('./vinted-browser-listing-price.ts').VintedListingPriceResult>;
  updateListing?(
    itemId: string,
    accountId: string,
    fields: VintedListingEditFields,
    authorize: () => Promise<void>,
  ): Promise<VintedEditResult>;
  readProfileAbout?(accountId: string): Promise<string>;
  readProfileDetails?(
    accountId: string,
  ): Promise<
    import('../../../supabase/functions/_shared/marketplace-profile-contracts.d.ts').VintedProfileDetails
  >;
  searchProfileCities?(
    accountId: string,
    query: string,
  ): Promise<
    import('../../../supabase/functions/_shared/marketplace-profile-contracts.d.ts').VintedProfileOption[]
  >;
  updateProfileDetails?(
    accountId: string,
    changes: import('../../../supabase/functions/_shared/marketplace-profile-contracts.d.ts').VintedProfileChanges,
    expected: import('../../../supabase/functions/_shared/marketplace-profile-contracts.d.ts').VintedProfileDetails,
    authorize: () => Promise<void>,
  ): Promise<
    import('../../../supabase/functions/_shared/marketplace-profile-contracts.d.ts').VintedProfileSaveResult
  >;
  updateProfileAbout?(
    accountId: string,
    about: string,
    authorize: () => Promise<void>,
    expectedAbout?: string,
  ): Promise<VintedEditResult>;
}

export interface CloudBrowserHandle {
  loginEnvironment?: {
    profile: 'empty' | 'existing' | 'unknown';
    sessionImage: string | null;
  };
  loginNetwork?(): Promise<import('./vinted-login-network.ts').LoginNetwork>;
  close(): Promise<void>;
  run<T>(operation: (browser: BrowserInfo) => Promise<T>): Promise<T>;
}

export type BrowserDesktop = Required<
  Pick<BrowserInfo, 'capture' | 'click' | 'drag' | 'type' | 'press'>
> &
  Partial<VintedLoginDesktop>;

/**
 * Gescheiterter Start mit bestätigt beendetem Browser. Trägt nur den festen Abschnitt und eine
 * geprüfte Kurzbeschreibung, nie Anbieterantworten oder Zugangsdaten.
 */
export class ChromiumStartError extends Error {
  readonly phase: 'network' | 'launch' | 'initialize';
  readonly detail: string;
  constructor(phase: 'network' | 'launch' | 'initialize', detail: string) {
    super('Browserstart fehlgeschlagen');
    this.phase = phase;
    this.detail = detail;
  }
}

export class CloudBrowserStopUncertainError extends Error {
  constructor() {
    super('Browser-Stopp muss geprüft werden');
  }
}

/** Der Container ist nachweislich beendet und entfernt; nur der saubere Profilabschluss fehlt. */
export class CloudBrowserStoppedUncleanlyError extends Error {
  constructor() {
    super('Browser beendet, Profilabschluss muss geprüft werden');
  }
}
