import type {
  MarketplaceListingResult,
  MarketplaceListingSnapshot,
} from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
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
  VintedListingReadError,
  vintedPhotoSelectionFailures,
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
  finish(claim: CloudListingClaim, result: MarketplaceListingResult, stage?: string): Promise<void>;
  loadPhoto(claim: CloudListingClaim, imageId: string): Promise<MarketplaceListingPhoto>;
  preflightPhotos(
    claim: CloudListingClaim,
    onFailure: (ordinal: number, error: unknown) => void,
    refreshSession: () => Promise<void>,
  ): Promise<void>;
}
export class MarketplaceListingRunner {
  private readonly broker: ListingBroker;
  private readonly store: ListingStore;
  constructor(broker: ListingBroker, store: ListingStore) {
    this.broker = broker;
    this.store = store;
  }
  async run(claim: CloudListingClaim): Promise<void> {
    const scope = claim.scope,
      binding = scope.listingWrite;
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
    let sessionId: string | undefined,
      beginAttempted = false,
      beginConfirmed = false,
      isSessionClosed = false,
      recovery = false;
    let preflightStage:
      'browser' | 'authorization' | 'category_path' | 'photo_download' | 'provider' = 'browser';
    let failedStage: string | undefined;
    let lastPhotoOrdinal: number | undefined;
    let result: MarketplaceListingResult = {
      outcome: 'failed',
      errorCode: 'authorization_expired',
    };
    const reportPhotoFailure = (ordinal: number, error: unknown) => {
      process.stderr.write(
        JSON.stringify({
          event: 'marketplace_listing_original_photo_failed',
          reason:
            error instanceof MarketplaceOriginalPhotoReadError ? error.reason : 'unclassified',
          ordinal,
        }) + '\n',
      );
    };
    try {
      try {
        sessionId = await this.broker.open(scope);
        if (sessionId !== binding.sessionId) throw new Error('Inseratversuch ungültig');
        preflightStage = 'authorization';
        if (await this.store.check(claim)) {
          const currentSessionId = sessionId;
          result = await this.broker.run(scope, currentSessionId, async (browser) => {
            if (!browser.submitListing) return { outcome: 'failed', errorCode: 'unsupported' };
            let adapterActive = true,
              loadingPhoto = false,
              beginReserved = false;
            const authorize = async () => {
              const previousStage = preflightStage;
              preflightStage = 'authorization';
              if (!adapterActive) throw new Error('Inseratadapter bereits geschlossen');
              if (!(await this.store.check(claim))) throw new Error('Inseratfreigabe ungültig');
              await this.broker.run(scope, currentSessionId, async () => undefined);
              preflightStage = previousStage;
            };
            const loadPhoto = async (imageId: string) => {
              const ordinal = claim.snapshot.images.findIndex((image) => image.id === imageId) + 1;
              if (!adapterActive || loadingPhoto || ordinal === 0)
                throw new Error('Fotoübergabe ungültig');
              loadingPhoto = true;
              try {
                await authorize();
                const previousStage = preflightStage;
                preflightStage = 'photo_download';
                const photo = await this.store.loadPhoto(claim, imageId);
                lastPhotoOrdinal = ordinal;
                await authorize();
                preflightStage = previousStage;
                return photo;
              } catch (error) {
                if (error instanceof MarketplaceOriginalPhotoReadError)
                  reportPhotoFailure(ordinal, error);
                throw error;
              } finally {
                loadingPhoto = false;
              }
            };
            const beforeWrite = async () => {
              if (beginReserved) throw new Error('Inseratversuch bereits begonnen');
              // Noch vor dem ersten await reservieren: parallele Aufrufe dürfen kein zweites Begin senden.
              beginReserved = true;
              await authorize();
              beginAttempted = true;
              await this.store.begin(claim);
              beginConfirmed = true;
            };
            // Der Adapter muss beforeWrite vor dem ersten Upload aufrufen, nicht erst vor Veröffentlichen.
            let provided: MarketplaceListingResult;
            let saveStep: string | undefined;
            try {
              await authorize();
              preflightStage = 'category_path';
              const categoryPath = await this.store.loadCategoryPath(claim);
              await authorize();
              preflightStage = 'photo_download';
              await this.store.preflightPhotos(claim, reportPhotoFailure, () =>
                this.broker.run(scope, currentSessionId, async () => undefined),
              );
              await authorize();
              preflightStage = 'provider';
              provided = await browser.submitListing(
                claim.accountId,
                claim.action,
                claim.snapshot,
                beforeWrite,
                authorize,
                loadPhoto,
                categoryPath,
                (diagnostic) => {
                  if (/^[a-z_]{1,40}$/.test(diagnostic.step)) saveStep = diagnostic.step;
                  process.stderr.write(
                    JSON.stringify({
                      event: 'marketplace_listing_save_unconfirmed',
                      jobId: claim.jobId,
                      ...diagnostic,
                    }) + '\n',
                  );
                },
              );
            } finally {
              adapterActive = false;
            }
            if (
              !isVintedListingResult(provided, claim.action, claim.accountId) ||
              (['confirmed', 'relisting_deleted'].includes(provided.outcome) && !beginConfirmed) ||
              (provided.outcome === 'relisting_deleted' &&
                (claim.snapshot.relistStage !== 'delete' ||
                  provided.externalId !== claim.snapshot.relistExternalId))
            ) {
              failedStage = 'result';
              return {
                outcome: beginAttempted ? 'outcome_unknown' : 'failed',
                errorCode: 'provider_result_invalid',
              };
            }
            if (provided.outcome === 'outcome_unknown' || provided.outcome === 'failed') {
              const { errorCode } = provided;
              if (
                /^relisting_delete_(authorize|source|open|confirm|verify)_(failed|outcome_unknown|unconfirmed)$/.test(
                  errorCode,
                )
              )
                failedStage = errorCode.replace(/_(failed|outcome_unknown|unconfirmed)$/, '');
              else if (errorCode.startsWith('provider_unconfirmed_'))
                failedStage = saveStep ?? 'save_confirmation';
            }
            return provided;
          });
        }
      } catch (error) {
        if (error instanceof MarketplaceBrowserSessionEndedError && error.isSessionClosed)
          isSessionClosed = true;
        failedStage =
          beginAttempted && !beginConfirmed
            ? 'begin'
            : error instanceof VintedListingReadError
              ? error.step
              : error instanceof MarketplaceBrowserSessionEndedError
                ? (error.listingReadStep ?? preflightStage)
                : preflightStage;
        // Nach dem Sitzungsende scheitert jede Freigabe; das sagt nichts über das Vinted-Konto.
        if (failedStage === 'authorization' && Date.now() >= Date.parse(binding.absoluteExpiresAt))
          failedStage = 'session_timeout';
        process.stderr.write(
          JSON.stringify({
            event: beginAttempted
              ? 'marketplace_listing_write_failed'
              : 'marketplace_listing_preflight_failed',
            jobId: claim.jobId,
            stage: failedStage,
            ...(failedStage.startsWith('photo_') && { lastPhotoOrdinal }),
            ...((error instanceof VintedListingReadError ||
              error instanceof MarketplaceBrowserSessionEndedError) && {
              httpStatus: error.httpStatus,
            }),
          }) + '\n',
        );
        // Begin schützt bereits den Fotoupload. Bei diesen Abbrüchen wurde kein Inserat abgesendet.
        const stoppedBeforeSubmit =
          beginConfirmed &&
          claim.action === 'publish' &&
          !claim.snapshot.relistExternalId &&
          (vintedPhotoSelectionFailures.some((step) => step === failedStage) ||
            failedStage === 'publish_button' ||
            failedStage === 'save_button_blocked');
        result = {
          outcome: beginAttempted && !stoppedBeforeSubmit ? 'outcome_unknown' : 'failed',
          errorCode:
            beginAttempted && !beginConfirmed
              ? 'begin_unconfirmed'
              : !beginAttempted && ['category_path'].includes(preflightStage)
                ? 'category_unavailable'
                : 'provider_unavailable',
        };
        // Ein freigegebener Startfehler beendet nur diesen Inseratversuch; ohne Browser lief
        // kein Anbieterschritt. Ungeklärte Starts verlangen weiter die Wiederherstellung.
        if (!sessionId && !isReleasedBrowserStartFailure(error)) recovery = true;
      }
      try {
        await (failedStage
          ? this.store.finish(claim, result, failedStage)
          : this.store.finish(claim, result));
      } catch {
        process.stderr.write(
          JSON.stringify({
            event: 'marketplace_listing_recovery_required',
            jobId: claim.jobId,
            stage: 'finish',
          }) + '\n',
        );
        recovery = true;
      }
    } finally {
      if (sessionId && !isSessionClosed)
        try {
          await this.broker.close(scope, sessionId);
        } catch {
          process.stderr.write(
            JSON.stringify({
              event: 'marketplace_listing_recovery_required',
              jobId: claim.jobId,
              stage: 'cleanup',
            }) + '\n',
          );
          recovery = true;
        }
    }
    if (recovery) throw new Error('Cloud-Inseratversuch verlangt Wiederherstellung');
  }
}
