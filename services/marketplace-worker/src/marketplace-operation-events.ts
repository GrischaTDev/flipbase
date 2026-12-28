import type {
  MarketplaceSyncError,
  MarketplaceSyncStage,
} from './supabase-marketplace-operation-store.ts';
import {
  isVintedSourceReadFailure,
  type VintedSourceReadFailure,
  type VintedRequestFailure,
  type VintedBrowserReadFailure,
} from './vinted-account-import-errors.ts';
import { vintedListingReadSteps, type VintedListingReadStep } from './vinted-listing-read-error.ts';

export interface MarketplaceOperationEvent {
  operationId: string;
  stage: MarketplaceSyncStage;
  outcome: 'completed' | 'failed';
  elapsedMs: number;
  errorCode?: MarketplaceSyncError;
  requestFailure?: VintedRequestFailure;
  sourceRequestCount?: number;
  browserReadFailures?: VintedBrowserReadFailure[];
  sourceReadFailures?: VintedSourceReadFailure[];
  listingReadFailures?: VintedListingReadStep[];
}

/** Ausschließlich feste Metadaten, niemals Anbieterantworten oder Anmeldedaten. */
export class MarketplaceOperationEvents {
  record(event: MarketplaceOperationEvent): void {
    const browserReadFailures = event.browserReadFailures
      ?.filter((failure) =>
        [
          'navigation',
          'navigation_interrupted',
          'navigation_aborted',
          'timeout',
          'network',
          'closed',
          'script',
          'unknown',
        ].includes(failure),
      )
      .slice(0, 8);
    const listingReadFailures = event.listingReadFailures
      ?.filter((step) => vintedListingReadSteps.includes(step))
      .slice(0, 10);
    const line = `${JSON.stringify({
      event: 'marketplace_sync_stage',
      operationId: event.operationId,
      stage: event.stage,
      outcome: event.outcome,
      elapsedMs: Math.max(0, Math.round(event.elapsedMs)),
      ...(event.errorCode ? { errorCode: event.errorCode } : {}),
      ...(event.requestFailure ? { requestFailure: event.requestFailure } : {}),
      ...(browserReadFailures?.length ? { browserReadFailures } : {}),
      ...(Array.isArray(event.sourceReadFailures) && event.sourceReadFailures.length
        ? {
            sourceReadFailures: event.sourceReadFailures
              .filter(isVintedSourceReadFailure)
              .slice(0, 8),
          }
        : {}),
      ...(listingReadFailures?.length ? { listingReadFailures } : {}),
      ...(typeof event.sourceRequestCount === 'number' &&
      Number.isSafeInteger(event.sourceRequestCount) &&
      event.sourceRequestCount >= 0
        ? { sourceRequestCount: event.sourceRequestCount }
        : {}),
    })}\n`;
    try {
      process.stdout.write(line);
    } catch {
      // Eine defekte Logausgabe verändert keinen bereits bestätigten Auftrag.
    }
  }
}
