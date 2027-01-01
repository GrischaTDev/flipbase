import { VintedCheckoutError } from '../../../supabase/functions/_shared/vinted-buyer.mts';
import type { BrowserActionEvent } from './browser-action-contracts.ts';
import { text } from './browser-action-input.ts';
import { VintedImportReadError, VintedImportRequestError } from './vinted-account-import-errors.ts';
import { parseVintedAccountRestrictionProbe } from './vinted-account-restriction-probe.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import {
  BrowserActionFailedError,
  plainFailureMessage,
  unexpectedFailureDetail,
  VintedListingReadError,
  vintedListingReadSteps,
} from './vinted-listing-read-error.ts';

export function browserActionError(error: unknown): BrowserActionEvent {
  if (error instanceof VintedCheckoutError) return { kind: 'error', code: error.code };
  if (error instanceof VintedImportRequestError)
    return {
      kind: 'error',
      code: 'request',
      reason: error.reason,
      retryAfter: error.retryAfter,
      ...(error.restrictionProbe ? { restrictionProbe: error.restrictionProbe } : {}),
    };
  for (const [constructor, code] of [
    [VintedInteractionRequiredError, 'interaction_required'],
    [VintedLoginPendingError, 'login_pending'],
    [VintedLoginRejectedError, 'login_rejected'],
    [VintedVerificationRequiredError, 'verification_required'],
  ] as const)
    if (error instanceof constructor) return { kind: 'error', code };
  if (error instanceof VintedImportReadError)
    return {
      kind: 'error',
      code: 'import',
      stage: error.stage,
      ...(error.cause instanceof VintedImportRequestError
        ? {
            reason: error.cause.reason,
            retryAfter: error.cause.retryAfter,
            browserReadFailure: error.cause.browserReadFailure,
            ...(error.cause.restrictionProbe
              ? { restrictionProbe: error.cause.restrictionProbe }
              : {}),
          }
        : {}),
    };
  if (error instanceof VintedListingReadError)
    return {
      kind: 'error',
      code: 'listing_read',
      stage: error.step,
      ...(error.httpStatus && { httpStatus: error.httpStatus }),
    };
  return { kind: 'error', code: 'failed', reason: unexpectedFailureDetail(error) };
}

/** Baut auf der Steuerseite den ursprünglichen Fehlertyp wieder auf. */
export function throwBrowserError(event: Record<string, unknown>): never {
  const checkout = VintedCheckoutError.fromCode(event.code);
  if (checkout) throw checkout;
  if (event.code === 'interaction_required') throw new VintedInteractionRequiredError();
  if (event.code === 'login_pending') throw new VintedLoginPendingError();
  if (event.code === 'login_rejected') throw new VintedLoginRejectedError();
  if (event.code === 'verification_required') throw new VintedVerificationRequiredError();
  if (event.code === 'listing_read') {
    const step = vintedListingReadSteps.find((step) => step === event.stage);
    if (step) throw new VintedListingReadError(step, event.httpStatus);
  }
  if (event.code === 'import' || event.code === 'request') {
    const stages = [
      'navigation',
      'identity',
      'profile',
      'publications',
      'conversations',
      'messages',
      'transaction',
      'parse',
    ] as const;
    const stage = stages.find((stage) => stage === event.stage);
    const reasons = [
      'unauthorized',
      'forbidden',
      'rate_limited',
      'provider_unavailable',
      'invalid_response',
      'timeout',
      'network',
      'browser_context',
    ] as const;
    const reason = reasons.find((reason) => reason === event.reason);
    const failures = [
      'navigation',
      'navigation_interrupted',
      'navigation_aborted',
      'timeout',
      'network',
      'closed',
      'script',
      'unknown',
    ] as const;
    const failure = failures.find((failure) => failure === event.browserReadFailure);
    const restrictionProbe = parseVintedAccountRestrictionProbe(event.restrictionProbe);
    if (event.code === 'request') {
      if (!reason) throw new Error('Ungültiger Browserfehler');
      throw new VintedImportRequestError(
        reason,
        event.retryAfter === undefined ? undefined : text(event.retryAfter, 64),
        undefined,
        undefined,
        restrictionProbe,
      );
    }
    if (!stage || (event.reason !== undefined && !reason))
      throw new Error('Ungültiger Browserfehler');
    throw new VintedImportReadError(
      stage,
      reason
        ? new VintedImportRequestError(
            reason,
            event.retryAfter === undefined ? undefined : text(event.retryAfter, 64),
            failure,
            undefined,
            restrictionProbe,
          )
        : undefined,
    );
  }
  // Die Kurzbeschreibung wird auf dieser Seite erneut geprüft, bevor sie ins Protokoll gelangt.
  if (event.code === 'failed' && typeof event.reason === 'string') {
    const [name, message, ...rest] = event.reason.split(': ');
    if (
      rest.length === 0 &&
      /^[A-Za-z]{1,40}$/.test(name ?? '') &&
      (message === undefined || plainFailureMessage.test(message))
    )
      throw new BrowserActionFailedError(event.reason);
  }
  throw new Error('Browseraktion fehlgeschlagen');
}
