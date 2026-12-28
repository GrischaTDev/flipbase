import type { BrowserInfo } from './cloud-browser-contracts.ts';
import { listingOutcomeChecks } from './listing-account-action-outcomes.ts';
import {
  AccountActionAuthorizationError,
  unresolvedOutcome,
  type AccountActionOutcomeChecks,
  type AccountActionStores,
} from './marketplace-account-action-context.ts';
import { profileOutcomeChecks } from './profile-account-actions.ts';
import { shippingOutcomeChecks } from './shipping-account-actions.ts';
import {
  accountActionTarget,
  actionRecord,
  type AccountActionClaim,
} from './supabase-marketplace-account-action-store.ts';

const outcomeChecks: AccountActionOutcomeChecks = {
  ...listingOutcomeChecks,
  ...profileOutcomeChecks,
  ...shippingOutcomeChecks,
};

/** Liest nach, ob eine unklare Schreibaktion bei Vinted angekommen ist, ohne erneut zu schreiben. */
export async function reconcileAccountAction(
  claim: AccountActionClaim,
  browser: BrowserInfo,
  authorize: () => Promise<void>,
  stores: AccountActionStores,
): Promise<Record<string, unknown>> {
  const parent = actionRecord(claim.reconciliationContext),
    payload = actionRecord(parent.payload),
    target = accountActionTarget(parent.target);
  if (target.accountId !== claim.target.accountId)
    throw new AccountActionAuthorizationError(
      'Die Nachprüfung gehört nicht zum freigegebenen Konto',
    );
  const account = target.accountId,
    external = target.externalId ?? '';
  if (!account) throw new Error('Kontozuordnung fehlt');
  const kind = String(parent.kind);
  const checkOutcome = Object.hasOwn(outcomeChecks, kind) ? outcomeChecks[kind] : undefined;
  const { resolution, providerResult, cacheCommit } =
    (await checkOutcome?.({
      ...stores,
      scope: claim.scope,
      parent,
      target,
      payload,
      account,
      external,
      browser,
      authorize,
    })) ?? unresolvedOutcome;
  let cachePending = false;
  if (resolution === 'succeeded' && cacheCommit) {
    try {
      await authorize();
      cachePending = (await cacheCommit()) === false;
    } catch {
      cachePending = true;
    }
  }
  if (cachePending && providerResult) providerResult.cache = 'pending';
  return {
    reconciledActionId: parent.actionId,
    verifiedAt: new Date().toISOString(),
    resolution,
    ...(cachePending ? { cache: 'pending' } : {}),
    ...(providerResult ? { providerResult } : {}),
  };
}
