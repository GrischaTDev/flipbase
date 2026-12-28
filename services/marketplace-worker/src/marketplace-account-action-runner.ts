import type { BrowserInfo } from './cloud-browser-contracts.ts';
import { conversationAccountActions } from './conversation-account-actions.ts';
import { listingAccountActions } from './listing-account-actions.ts';
import {
  AccountActionAuthorizationError,
  required,
  type AccountActionAuthorization,
  type AccountActionHandlers,
  type AccountActionStores,
} from './marketplace-account-action-context.ts';
import {
  accountActionFailureCode,
  logAccountActionFailure,
  logAccountActionUnconfirmed,
  logWriteRequestShapes,
} from './marketplace-account-action-logging.ts';
import { validateAccountActionPayload } from './marketplace-account-action-payload.ts';
import { reconcileAccountAction } from './marketplace-account-action-reconciliation.ts';
import type { MarketplaceBrowserSessionBroker } from './marketplace-browser-session-broker.ts';
import { MarketplaceBrowserSessionEndedError } from './marketplace-browser-session-broker.ts';
import { profileAccountActions } from './profile-account-actions.ts';
import { shippingAccountActions } from './shipping-account-actions.ts';
import {
  actionBinding,
  SupabaseMarketplaceAccountActionStore,
  type AccountActionClaim,
  type AccountActionStoreOptions,
} from './supabase-marketplace-account-action-store.ts';
import { SupabaseShippingLabelStore } from './supabase-shipping-label-store.ts';
import { SupabaseVintedImportWriter } from './supabase-vinted-import-writer.ts';
import { SupabaseVintedListingCache } from './supabase-vinted-listing-cache.ts';
import { SupabaseVintedProfileCache } from './supabase-vinted-profile-cache.ts';
import { VintedImportRequestError } from './vinted-account-import-errors.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';
import { VintedListingReadError } from './vinted-listing-read-error.ts';

const accountActions: AccountActionHandlers = {
  ...listingAccountActions,
  ...profileAccountActions,
  ...conversationAccountActions,
  ...shippingAccountActions,
};

interface RunnerOptions extends AccountActionStoreOptions {
  publishableKey: string;
  broker: Pick<
    MarketplaceBrowserSessionBroker,
    'open' | 'run' | 'close' | 'discardUnstartedAction'
  >;
  store: SupabaseMarketplaceAccountActionStore;
  wake?: () => void;
  runSetup?: (claim: AccountActionClaim) => Promise<void>;
  runSession?: (claim: AccountActionClaim) => Promise<void>;
}
export class MarketplaceAccountActionRunner {
  private readonly options: RunnerOptions;
  private readonly stores: AccountActionStores;
  constructor(options: RunnerOptions) {
    this.options = options;
    this.stores = {
      options,
      listings: new SupabaseVintedListingCache(options),
      profiles: new SupabaseVintedProfileCache(options),
      imports: new SupabaseVintedImportWriter(options),
      labels: new SupabaseShippingLabelStore(options),
    };
  }
  async run(claim: AccountActionClaim): Promise<void> {
    if (claim.actionKind === 'cloud_setup_open') return required(this.options.runSetup)(claim);
    if (claim.actionKind === 'cloud_session_open') return required(this.options.runSession)(claim);
    const { broker, store } = this.options,
      scope = claim.scope;
    let sessionId: string | undefined,
      beginAttempted = false,
      beginConfirmed = false,
      stopped = false;
    let state: 'succeeded' | 'failed' | 'outcome_unknown';
    let result: Record<string, unknown> | null = null,
      errorCode: string | null = 'invalid_payload';
    const authorize = Object.assign(
      async () => {
        const check = await store.check(scope);
        if (
          !check ||
          check.target.accountId !== claim.target.accountId ||
          check.target.externalId !== claim.target.externalId
        )
          throw new AccountActionAuthorizationError('Auftragsfreigabe wurde geändert');
      },
      {
        beforeWrite: async () => {
          beginAttempted = true;
          await store.begin(scope);
          beginConfirmed = true;
        },
      },
    );
    let executionError: unknown = undefined;
    try {
      const validatedClaim =
        claim.actionKind === 'outcome_reconcile'
          ? claim
          : { ...claim, payload: validateAccountActionPayload(claim.actionKind, claim.payload) };
      errorCode = 'authorization_revoked';
      await authorize();
      errorCode = 'browser_unavailable';
      const shipping =
        claim.actionKind === 'shipping_label_request' ||
        (claim.actionKind === 'outcome_reconcile' &&
          claim.reconciliationContext?.kind === 'shipping_label_request');
      sessionId = await broker.open(scope, shipping ? 'shipping' : undefined);
      if (sessionId !== scope.accountAction?.sessionId)
        throw new Error('Falsche Auftragsreservierung');
      result = await broker.run(scope, sessionId, async (browser) => {
        try {
          return await this.execute(validatedClaim, browser, authorize, sessionId!);
        } catch (error) {
          executionError = error;
          if (
            error instanceof VintedInteractionRequiredError ||
            error instanceof VintedVerificationRequiredError
          )
            errorCode = 'challenge_required';
          else if (
            error instanceof VintedLoginPendingError ||
            error instanceof VintedLoginRejectedError
          )
            errorCode = 'login_required';
          else if (
            error instanceof VintedListingReadError &&
            ['authorize', 'identity'].includes(error.step)
          )
            errorCode = 'authorization_revoked';
          else if (error instanceof AccountActionAuthorizationError)
            errorCode = 'authorization_revoked';
          else if (
            claim.actionKind === 'listing_state_read' &&
            error instanceof VintedImportRequestError &&
            error.reason === 'rate_limited'
          )
            errorCode = 'rate_limited';
          throw error;
        }
      });
      logWriteRequestShapes(claim.actionKind, result);
      state =
        result.status === 'unconfirmed' || result.status === 'outcome_unknown'
          ? 'outcome_unknown'
          : result.status === 'failed' ||
              result.status === 'conflict' ||
              result.outcome === 'failed'
            ? 'failed'
            : 'succeeded';
      if (
        beginAttempted &&
        result.outcome === 'failed' &&
        result.errorCode === 'provider_unavailable'
      )
        state = 'outcome_unknown';
      errorCode = typeof result.errorCode === 'string' ? result.errorCode : null;
      if (beginAttempted && !beginConfirmed) {
        state = 'failed';
        errorCode = 'begin_unconfirmed';
      }
      if (state === 'outcome_unknown') logAccountActionUnconfirmed(claim.actionKind, result.reason);
      if (
        state === 'succeeded' &&
        !beginAttempted &&
        (result.status === 'confirmed' ||
          (result.outcome === 'ready' && result.requested === false))
      )
        result.noWriteNeeded = true;
    } catch (error) {
      if (error instanceof MarketplaceBrowserSessionEndedError && error.isSessionClosed)
        stopped = true;
      // Der Broker kapselt Ausführungsfehler nach dem Stopp als Sitzungsabbruch. Für
      // Fehlercode und Protokoll zählt die tatsächliche Ursache nach dem Browserstart.
      const loggedError = executionError ?? error;
      if (sessionId && errorCode === 'browser_unavailable')
        errorCode = accountActionFailureCode(loggedError);
      logAccountActionFailure(claim.actionKind, errorCode, loggedError);
      state = beginConfirmed ? 'outcome_unknown' : 'failed';
      if (beginAttempted && !['login_required', 'challenge_required'].includes(errorCode ?? ''))
        errorCode = beginConfirmed ? 'provider_unconfirmed' : 'begin_unconfirmed';
    } finally {
      if (sessionId && !stopped) {
        try {
          await broker.close(scope, sessionId);
          stopped = true;
        } catch {
          stopped = false;
        }
      } else if (!sessionId)
        try {
          await broker.discardUnstartedAction(scope);
          stopped = true;
        } catch {
          stopped = false;
        }
    }
    if (!stopped) throw new Error('Kontoaktion verlangt Browserbereinigung');
    if (
      state === 'failed' &&
      [
        'browser_unavailable',
        'begin_unconfirmed',
        'network',
        'timeout',
        'provider_failed',
      ].includes(errorCode ?? '') &&
      !beginConfirmed
    ) {
      if (
        (await store.rpc('marketplace_account_action_retry', {
          ...actionBinding(scope),
          p_error_code: errorCode,
        })) === true
      )
        return;
    }
    await store.finish(scope, state, result, errorCode);
    const wake = this.options.wake;
    if (
      wake &&
      state === 'succeeded' &&
      claim.actionKind === 'listing_state_read' &&
      result?.publicationState === 'processing' &&
      claim.target.entryId
    ) {
      // Nach dem Abschluss nur die reguläre Warteschlange wecken. Bei Ausfall greift der 15-Sekunden-Takt.
      const due = await store.nextListingStateReadAt(scope, claim.target.entryId).catch(() => null);
      if (due !== null) {
        const delay = Math.max(0, due - Date.now());
        // PostgreSQL plant auf Mikrosekunden genau. Erst knapp nach der Fälligkeit anfragen.
        if (delay <= 15_000) setTimeout(wake, delay + 25).unref();
      }
    }
  }
  private async execute(
    claim: AccountActionClaim,
    browser: BrowserInfo,
    authorize: AccountActionAuthorization,
    sessionId: string,
  ): Promise<Record<string, unknown>> {
    const { actionId, actionKind, scope, target, payload } = claim,
      account = target.accountId;
    if (!account) throw new Error('Kontozuordnung fehlt');
    if (actionKind === 'outcome_reconcile')
      return reconcileAccountAction(claim, browser, authorize, this.stores);
    const handler = Object.hasOwn(accountActions, actionKind)
      ? accountActions[actionKind]
      : undefined;
    if (!handler) throw new Error('Unbekannte Kontoaktion');
    return handler({
      ...this.stores,
      actionId,
      scope,
      target,
      payload,
      account,
      external: target.externalId ?? '',
      sessionId,
      browser,
      authorize,
    });
  }
}
