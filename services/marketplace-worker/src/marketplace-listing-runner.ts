import type {
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { BrowserInfo, VintedListingDeletionReceipt } from './cloud-browser-contracts.ts';
import {
  isReleasedBrowserStartFailure,
  MarketplaceBrowserSessionEndedError,
  type BrowserSessionScope,
} from './marketplace-browser-session-broker.ts';
import { isVintedListingResult } from './vinted-listing-contracts.ts';
import {
  MarketplaceOriginalPhotoReadError,
  type MarketplaceListingPhoto,
} from './marketplace-listing-photo.ts';
import {
  isRetryableVintedListingStep,
  VintedListingReadError,
} from './vinted-listing-read-error.ts';

export interface CloudListingClaim {
  readonly kind: 'listing';
  readonly jobId: string;
  readonly claimToken: string;
  readonly scope: BrowserSessionScope;
  readonly accountId: string;
  readonly action: 'publish' | 'vinted_draft';
  readonly snapshot: MarketplaceListingSnapshot;
}
interface ListingBroker {
  open(scope: BrowserSessionScope): Promise<string>;
  run<T>(
    scope: BrowserSessionScope,
    id: string,
    operation: (browser: BrowserInfo) => Promise<T>,
  ): Promise<T>;
  close(scope: BrowserSessionScope, id: string): Promise<void>;
}
interface ListingStore {
  loadCategoryPath(claim: CloudListingClaim): Promise<readonly number[]>;
  check(claim: CloudListingClaim): Promise<boolean>;
  begin(claim: CloudListingClaim): Promise<void>;
  /** Speichert den Löschbeleg; `true` heißt: Dieser Versuch darf sofort veröffentlichen. */
  recordSourceDeletion(
    claim: CloudListingClaim,
    receipt: VintedListingDeletionReceipt,
  ): Promise<boolean>;
  finish(
    claim: CloudListingClaim,
    result: MarketplaceListingResult,
    details: { stage?: string; isRetryable: boolean },
  ): Promise<void>;
  loadPhoto(claim: CloudListingClaim, imageId: string): Promise<MarketplaceListingPhoto>;
}

type AttemptStage =
  | 'browser'
  | 'authorization'
  | 'category_path'
  | 'photo_download'
  | 'provider'
  | 'session_timeout'
  | 'begin'
  | 'relisting_delete_record';

/** Fortschritt eines Versuchs. Nur ein begonnener Veröffentlichungsklick kann unklar enden. */
interface ListingAttempt {
  stage: AttemptStage;
  isDeletionPending: boolean;
  isPublishStarted: boolean;
  isPublishPostponed: boolean;
  lastPhotoOrdinal?: number;
  saveStep?: string;
}

/** So viel Sitzungszeit muss für Absenden und Bestätigen übrig sein. */
const minimumWriteTimeMs = 60_000;

function log(entry: Record<string, unknown>): void {
  process.stderr.write(JSON.stringify(entry) + '\n');
}

function listingBinding(claim: CloudListingClaim) {
  const { scope } = claim;
  const binding = scope.listingWrite;
  if (
    !binding ||
    binding.jobId !== claim.jobId ||
    binding.claimToken !== claim.claimToken ||
    scope.userAccessToken ||
    scope.syncRead ||
    scope.cloudSetup ||
    scope.messageWrite ||
    scope.favoriteWrite ||
    scope.negotiationWrite ||
    scope.connectionId !== claim.snapshot.connectionId
  )
    throw new Error('Inseratversuch ungültig');
  return binding;
}

/** Schritt eines gemeldeten Fehlschlags, passend zur Spalte `stage`. */
function resultStage(errorCode: string, saveStep: string | undefined): string | undefined {
  if (errorCode === 'provider_result_invalid') return 'result';
  if (errorCode === 'provider_rejected' || errorCode.startsWith('provider_unconfirmed_'))
    return saveStep ?? 'save_confirmation';
  return /^(relisting_delete_(?:authorize|source|open|confirm|verify))_/.exec(errorCode)?.[1];
}

export class MarketplaceListingRunner {
  private readonly broker: ListingBroker;
  private readonly store: ListingStore;
  private readonly now: () => number;
  constructor(broker: ListingBroker, store: ListingStore, now: () => number = Date.now) {
    this.broker = broker;
    this.store = store;
    this.now = now;
  }

  async run(claim: CloudListingClaim): Promise<void> {
    const { scope } = claim;
    const binding = listingBinding(claim);
    const attempt: ListingAttempt = {
      stage: 'browser',
      isDeletionPending: claim.snapshot.relistStage === 'delete',
      isPublishStarted: false,
      isPublishPostponed: false,
    };
    let sessionId: string | undefined;
    let isSessionClosed = false;
    let isRecoveryRequired = false;
    let stage: string | undefined;
    let result: MarketplaceListingResult = {
      outcome: 'failed',
      errorCode: 'authorization_expired',
    };
    const requireRecovery = (recoveryStage: 'finish' | 'cleanup') => {
      log({
        event: 'marketplace_listing_recovery_required',
        jobId: claim.jobId,
        stage: recoveryStage,
      });
      isRecoveryRequired = true;
    };
    try {
      try {
        sessionId = await this.broker.open(scope);
        if (sessionId !== binding.sessionId) throw new Error('Inseratversuch ungültig');
        attempt.stage = 'authorization';
        if (await this.store.check(claim)) {
          const openSessionId = sessionId;
          result = await this.broker.run(scope, openSessionId, (browser) =>
            this.submit(claim, openSessionId, browser, attempt),
          );
          if (result.outcome === 'failed' || result.outcome === 'outcome_unknown')
            stage = resultStage(result.errorCode, attempt.saveStep);
        }
      } catch (error) {
        isSessionClosed =
          error instanceof MarketplaceBrowserSessionEndedError && error.isSessionClosed;
        stage = this.failedStage(error, attempt.stage, binding.absoluteExpiresAt);
        log({
          event: attempt.isPublishStarted
            ? 'marketplace_listing_write_failed'
            : 'marketplace_listing_preflight_failed',
          jobId: claim.jobId,
          stage,
          ...(stage.startsWith('photo_') && { lastPhotoOrdinal: attempt.lastPhotoOrdinal }),
          ...((error instanceof VintedListingReadError ||
            error instanceof MarketplaceBrowserSessionEndedError) && {
            httpStatus: error.httpStatus,
          }),
        });
        result = {
          outcome: attempt.isPublishStarted ? 'outcome_unknown' : 'failed',
          errorCode: stage === 'category_path' ? 'category_unavailable' : 'provider_unavailable',
        };
        // Ein freigegebener Startfehler beendet nur diesen Inseratversuch; ohne Browser lief
        // kein Anbieterschritt. Ungeklärte Starts verlangen weiter die Wiederherstellung.
        if (!sessionId && !isReleasedBrowserStartFailure(error)) isRecoveryRequired = true;
      }
      // Bei einem späteren Termin wartet der Auftrag mit dem Löschbeleg bereits wieder in der Schlange.
      if (!attempt.isPublishPostponed)
        try {
          await this.store.finish(claim, result, {
            ...(stage && { stage }),
            isRetryable: result.outcome === 'failed' && isRetryableVintedListingStep(stage),
          });
        } catch {
          requireRecovery('finish');
        }
    } finally {
      if (sessionId && !isSessionClosed)
        try {
          await this.broker.close(scope, sessionId);
        } catch {
          requireRecovery('cleanup');
        }
    }
    if (isRecoveryRequired) throw new Error('Cloud-Inseratversuch verlangt Wiederherstellung');
  }

  /** Bereitet das Inserat vor und lässt je Schreibschritt genau einen gespeicherten Beginn zu. */
  private async submit(
    claim: CloudListingClaim,
    sessionId: string,
    browser: BrowserInfo,
    attempt: ListingAttempt,
  ): Promise<MarketplaceListingResult> {
    if (!browser.submitListing) return { outcome: 'failed', errorCode: 'unsupported' };
    const { scope, snapshot } = claim;
    const absoluteExpiresAt = Date.parse(listingBinding(claim).absoluteExpiresAt);
    let isActive = true;
    let isLoadingPhoto = false;
    let isBeginPending = false;
    let isDeletionStarted = false;
    /** Nach einem Fehler bleibt der laufende Schritt für das Protokoll stehen. */
    const during = async <T>(stage: AttemptStage, operation: () => Promise<T>): Promise<T> => {
      const previous = attempt.stage;
      attempt.stage = stage;
      const value = await operation();
      attempt.stage = previous;
      return value;
    };
    const authorize = () =>
      during('authorization', async () => {
        if (!isActive) throw new Error('Inseratadapter bereits geschlossen');
        if (!(await this.store.check(claim))) throw new Error('Inseratfreigabe ungültig');
        await this.broker.run(scope, sessionId, async () => undefined);
      });
    const loadPhoto = async (imageId: string) => {
      const ordinal = snapshot.images.findIndex((image) => image.id === imageId) + 1;
      if (!isActive || isLoadingPhoto || ordinal === 0) throw new Error('Fotoübergabe ungültig');
      isLoadingPhoto = true;
      try {
        const photo = await during('photo_download', () => this.store.loadPhoto(claim, imageId));
        attempt.lastPhotoOrdinal = ordinal;
        // Das Laden kann dauern; danach die Sitzung verlängern und die Freigabe erneut prüfen.
        await authorize();
        return photo;
      } catch (error) {
        if (error instanceof MarketplaceOriginalPhotoReadError)
          log({
            event: 'marketplace_listing_original_photo_failed',
            reason: error.reason,
            ordinal,
          });
        throw error;
      } finally {
        isLoadingPhoto = false;
      }
    };
    const beginWrite = async () => {
      if (isBeginPending || attempt.isPublishStarted)
        throw new Error('Inseratversuch bereits begonnen');
      // Vor dem ersten await reservieren: Parallele Aufrufe dürfen keinen zweiten Beginn senden.
      isBeginPending = true;
      await during('session_timeout', async () => {
        if (absoluteExpiresAt - this.now() < minimumWriteTimeMs)
          throw new Error('Die Sitzungszeit reicht nicht mehr aus');
      });
      await authorize();
      // Der Ausweichweg über die Löschknöpfe gehört zum selben, bereits begonnenen Schritt.
      if (!isDeletionStarted) await during('begin', () => this.store.begin(claim));
      if (attempt.isDeletionPending) isDeletionStarted = true;
      else attempt.isPublishStarted = true;
      isBeginPending = false;
    };
    const recordSourceDeletion = async (receipt: VintedListingDeletionReceipt) => {
      if (
        !isActive ||
        !attempt.isDeletionPending ||
        receipt.externalId !== snapshot.relistExternalId
      )
        throw new Error('Löschbeleg ungültig');
      // War das alte Inserat schon weg, fehlt noch der gespeicherte Beginn zu diesem Beleg.
      if (!isDeletionStarted) await beginWrite();
      const isPublishDue = await during('relisting_delete_record', () =>
        this.store.recordSourceDeletion(claim, receipt),
      );
      attempt.isDeletionPending = false;
      attempt.isPublishPostponed = !isPublishDue;
      isDeletionStarted = false;
      return isPublishDue;
    };
    try {
      const categoryPath = await during('category_path', () => this.store.loadCategoryPath(claim));
      attempt.stage = 'provider';
      const provided = await browser.submitListing(
        claim.accountId,
        claim.action,
        snapshot,
        beginWrite,
        authorize,
        loadPhoto,
        categoryPath,
        {
          recordSourceDeletion,
          onSaveDiagnostic: (diagnostic) => {
            if (/^[a-z_]{1,40}$/.test(diagnostic.step)) attempt.saveStep = diagnostic.step;
            log({
              event: diagnostic.confirmed
                ? 'marketplace_listing_save_unrecognized'
                : 'marketplace_listing_save_unconfirmed',
              jobId: claim.jobId,
              ...diagnostic,
            });
          },
        },
      );
      if (
        isVintedListingResult(provided, claim.action, claim.accountId) &&
        (provided.outcome === 'relisting_deleted') === attempt.isPublishPostponed &&
        (provided.outcome !== 'confirmed' || attempt.isPublishStarted)
      )
        return provided;
      return {
        outcome: attempt.isPublishStarted ? 'outcome_unknown' : 'failed',
        errorCode: 'provider_result_invalid',
      };
    } finally {
      isActive = false;
    }
  }

  private failedStage(error: unknown, attemptStage: string, absoluteExpiresAt: string): string {
    const stage =
      error instanceof VintedListingReadError
        ? error.step
        : error instanceof MarketplaceBrowserSessionEndedError
          ? (error.listingReadStep ?? attemptStage)
          : attemptStage;
    // Nach dem Sitzungsende scheitert jede Freigabe; das sagt nichts über das Vinted-Konto.
    return stage === 'authorization' && this.now() >= Date.parse(absoluteExpiresAt)
      ? 'session_timeout'
      : stage;
  }
}
