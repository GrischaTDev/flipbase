import type { VintedListingDeletionReceipt } from './cloud-browser-contracts.ts';
import { listingBinding, type CloudListingClaim } from './marketplace-listing-claim.ts';
import {
  MarketplaceOriginalPhotoReadError,
  type MarketplaceListingPhoto,
} from './marketplace-listing-photo.ts';

type AttemptStage =
  | 'browser'
  | 'authorization'
  | 'category_path'
  | 'photo_download'
  | 'provider'
  | 'session_timeout'
  | 'begin'
  | 'relisting_delete_record';

export interface ListingAttemptStore {
  loadCategoryPath(claim: CloudListingClaim): Promise<readonly number[]>;
  check(claim: CloudListingClaim): Promise<boolean>;
  begin(claim: CloudListingClaim): Promise<void>;
  /** Speichert den Löschbeleg; `true` heißt: Dieser Versuch darf sofort veröffentlichen. */
  recordSourceDeletion(
    claim: CloudListingClaim,
    receipt: VintedListingDeletionReceipt,
  ): Promise<boolean>;
  loadPhoto(claim: CloudListingClaim, imageId: string): Promise<MarketplaceListingPhoto>;
}

/** So viel Sitzungszeit muss für Absenden und Bestätigen übrig sein. */
const minimumWriteTimeMs = 60_000;

export function logListingEvent(entry: Record<string, unknown>): void {
  process.stderr.write(JSON.stringify(entry) + '\n');
}

/**
 * Fortschritt und Freigaben eines einzelnen Versuchs. Je Schreibschritt (altes Inserat löschen,
 * neues veröffentlichen) gibt es genau einen gespeicherten Beginn.
 * Nur ein begonnener Veröffentlichungsklick kann unklar enden.
 */
export class MarketplaceListingAttempt {
  stage: AttemptStage = 'browser';
  isPublishStarted = false;
  isPublishPostponed = false;
  lastPhotoOrdinal: number | undefined;
  saveStep: string | undefined;
  private readonly claim: CloudListingClaim;
  private readonly store: ListingAttemptStore;
  private readonly now: () => number;
  /** Verlängert die Browsersitzung und scheitert, wenn sie bereits beendet ist. */
  private readonly extendSession: () => Promise<void>;
  private isDeletionPending: boolean;
  private isDeletionStarted = false;
  private isBeginPending = false;
  private isLoadingPhoto = false;
  private isActive = true;

  constructor(
    claim: CloudListingClaim,
    store: ListingAttemptStore,
    now: () => number,
    extendSession: () => Promise<void>,
  ) {
    this.claim = claim;
    this.store = store;
    this.now = now;
    this.extendSession = extendSession;
    this.isDeletionPending = claim.snapshot.relistStage === 'delete';
  }

  /** Danach darf eine verspätete Antwort des Browsers nichts mehr auslösen. */
  end(): void {
    this.isActive = false;
  }

  loadCategoryPath(): Promise<readonly number[]> {
    return this.during('category_path', () => this.store.loadCategoryPath(this.claim));
  }

  readonly authorize = (): Promise<void> =>
    this.during('authorization', async () => {
      if (!this.isActive) throw new Error('Inseratadapter bereits geschlossen');
      if (!(await this.store.check(this.claim))) throw new Error('Inseratfreigabe ungültig');
      await this.extendSession();
    });

  readonly loadPhoto = async (imageId: string): Promise<MarketplaceListingPhoto> => {
    const ordinal = this.claim.snapshot.images.findIndex((image) => image.id === imageId) + 1;
    if (!this.isActive || this.isLoadingPhoto || ordinal === 0)
      throw new Error('Fotoübergabe ungültig');
    this.isLoadingPhoto = true;
    try {
      const photo = await this.during('photo_download', () =>
        this.store.loadPhoto(this.claim, imageId),
      );
      this.lastPhotoOrdinal = ordinal;
      // Das Laden kann dauern; danach die Sitzung verlängern und die Freigabe erneut prüfen.
      await this.authorize();
      return photo;
    } catch (error) {
      if (error instanceof MarketplaceOriginalPhotoReadError)
        logListingEvent({
          event: 'marketplace_listing_original_photo_failed',
          reason: error.reason,
          ordinal,
        });
      throw error;
    } finally {
      this.isLoadingPhoto = false;
    }
  };

  readonly beginWrite = async (): Promise<void> => {
    if (this.isBeginPending || this.isPublishStarted)
      throw new Error('Inseratversuch bereits begonnen');
    // Vor dem ersten await reservieren: Parallele Aufrufe dürfen keinen zweiten Beginn senden.
    this.isBeginPending = true;
    await this.during('session_timeout', async () => {
      const expiresAt = Date.parse(listingBinding(this.claim).absoluteExpiresAt);
      if (expiresAt - this.now() < minimumWriteTimeMs)
        throw new Error('Die Sitzungszeit reicht nicht mehr aus');
    });
    await this.authorize();
    // Der Ausweichweg über die Löschknöpfe gehört zum selben, bereits begonnenen Schritt.
    if (!this.isDeletionStarted) await this.during('begin', () => this.store.begin(this.claim));
    if (this.isDeletionPending) this.isDeletionStarted = true;
    else this.isPublishStarted = true;
    this.isBeginPending = false;
  };

  readonly recordSourceDeletion = async (
    receipt: VintedListingDeletionReceipt,
  ): Promise<boolean> => {
    if (
      !this.isActive ||
      !this.isDeletionPending ||
      receipt.externalId !== this.claim.snapshot.relistExternalId
    )
      throw new Error('Löschbeleg ungültig');
    // War das alte Inserat schon weg, fehlt noch der gespeicherte Beginn zu diesem Beleg.
    if (!this.isDeletionStarted) await this.beginWrite();
    const isPublishDue = await this.during('relisting_delete_record', () =>
      this.store.recordSourceDeletion(this.claim, receipt),
    );
    this.isDeletionPending = false;
    this.isPublishPostponed = !isPublishDue;
    this.isDeletionStarted = false;
    return isPublishDue;
  };

  /** Nach einem Fehler bleibt der laufende Schritt für das Protokoll stehen. */
  private async during<T>(stage: AttemptStage, operation: () => Promise<T>): Promise<T> {
    const previous = this.stage;
    this.stage = stage;
    const value = await operation();
    this.stage = previous;
    return value;
  }
}
