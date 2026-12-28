import type { MarketplaceListingResult } from '../../../supabase/functions/_shared/marketplace-listing-contracts.d.ts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import {
  isReleasedBrowserStartFailure,
  MarketplaceBrowserSessionEndedError,
  type BrowserSessionScope,
} from './marketplace-browser-session-broker.ts';
import {
  logListingEvent,
  MarketplaceListingAttempt,
  type ListingAttemptStore,
} from './marketplace-listing-attempt.ts';
import { listingBinding, type CloudListingClaim } from './marketplace-listing-claim.ts';
import { isVintedListingResult } from './vinted-listing-contracts.ts';
import {
  isRetryableVintedListingStep,
  VintedListingReadError,
} from './vinted-listing-read-error.ts';

interface ListingBroker {
  open(scope: BrowserSessionScope): Promise<string>;
  run<T>(
    scope: BrowserSessionScope,
    id: string,
    operation: (browser: BrowserInfo) => Promise<T>,
  ): Promise<T>;
  close(scope: BrowserSessionScope, id: string): Promise<void>;
}
interface ListingStore extends ListingAttemptStore {
  finish(
    claim: CloudListingClaim,
    result: MarketplaceListingResult,
    details: { stage?: string; isRetryable: boolean },
  ): Promise<void>;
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
    const attempt = new MarketplaceListingAttempt(claim, this.store, this.now, () =>
      this.broker.run(scope, binding.sessionId, async () => undefined),
    );
    let sessionId: string | undefined;
    let isSessionClosed = false;
    let isRecoveryRequired = false;
    let stage: string | undefined;
    let result: MarketplaceListingResult = {
      outcome: 'failed',
      errorCode: 'authorization_expired',
    };
    const requireRecovery = (recoveryStage: 'finish' | 'cleanup') => {
      logListingEvent({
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
          result = await this.broker.run(scope, sessionId, (browser) =>
            this.submit(claim, browser, attempt),
          );
          if (result.outcome === 'failed' || result.outcome === 'outcome_unknown')
            stage = resultStage(result.errorCode, attempt.saveStep);
        }
      } catch (error) {
        isSessionClosed =
          error instanceof MarketplaceBrowserSessionEndedError && error.isSessionClosed;
        stage = this.failedStage(error, attempt.stage, binding.absoluteExpiresAt);
        this.logFailure(claim, attempt, stage, error);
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

  /** Bereitet das Inserat vor und veröffentlicht es mit den Freigaben dieses Versuchs. */
  private async submit(
    claim: CloudListingClaim,
    browser: BrowserInfo,
    attempt: MarketplaceListingAttempt,
  ): Promise<MarketplaceListingResult> {
    if (!browser.submitListing) return { outcome: 'failed', errorCode: 'unsupported' };
    try {
      const categoryPath = await attempt.loadCategoryPath();
      attempt.stage = 'provider';
      const provided = await browser.submitListing(
        claim.accountId,
        claim.action,
        claim.snapshot,
        attempt.beginWrite,
        attempt.authorize,
        attempt.loadPhoto,
        categoryPath,
        {
          recordSourceDeletion: attempt.recordSourceDeletion,
          onSaveDiagnostic: (diagnostic) => {
            if (/^[a-z_]{1,40}$/.test(diagnostic.step)) attempt.saveStep = diagnostic.step;
            logListingEvent({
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
      attempt.end();
    }
  }

  private logFailure(
    claim: CloudListingClaim,
    attempt: MarketplaceListingAttempt,
    stage: string,
    error: unknown,
  ): void {
    logListingEvent({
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
