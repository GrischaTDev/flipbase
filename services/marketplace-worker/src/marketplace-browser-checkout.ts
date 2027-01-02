import {
  parseCheckoutCommand,
  parseCheckoutState,
  VintedCheckoutError,
  type CheckoutState,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import type { BrowserInfo, CloudBrowserHandle } from './cloud-browser-contracts.ts';
import type { MarketplaceBrowserDialog } from './marketplace-browser-dialog.ts';
import { RequestError } from './marketplace-browser-request.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import {
  AccountActionRequestError,
  type SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';
import {
  VintedInteractionRequiredError,
  VintedLoginPendingError,
  VintedLoginRejectedError,
  VintedVerificationRequiredError,
} from './vinted-browser-reader.ts';

export type CheckoutTarget = `vinted_checkout:${string}`;
export function isCheckoutTarget(value: unknown): value is CheckoutTarget {
  return typeof value === 'string' && /^vinted_checkout:[1-9]\d{0,31}:[1-9]\d{0,31}$/.test(value);
}

/** Ohne Startseite ist nur die Kasse des beim Start gewählten Artikels erreichbar. */
export function checkoutSession(
  handle: CloudBrowserHandle,
  target: CheckoutTarget,
): CloudBrowserHandle {
  const [, account, item] = target.split(':');
  return {
    close: () => handle.close(),
    run: (operation) =>
      handle.run((browser) =>
        operation({
          version: () => browser.version(),
          checkout: async (accountId, command, authorize) => {
            if (
              accountId !== account ||
              (command.kind === 'open' && command.itemId !== item) ||
              !browser.checkout
            )
              throw new RequestError(403);
            return browser.checkout(accountId, command, authorize);
          },
        }),
      ),
  };
}

/** Nur feste Fehlercodes und Texte dürfen die geschlossene Kassensitzung verlassen. */
export class CheckoutRequestError extends AccountActionRequestError {
  constructor(error: unknown, opening: boolean) {
    const issue =
      error instanceof VintedCheckoutError ? VintedCheckoutError.fromCode(error.code) : null;
    if (issue) super(422, issue.code, issue.message);
    else if (
      error instanceof VintedInteractionRequiredError ||
      error instanceof VintedVerificationRequiredError
    )
      super(
        422,
        'vinted_interaction_required',
        'Vinted verlangt eine Bestätigung für dieses Konto.',
      );
    else if (error instanceof VintedLoginPendingError || error instanceof VintedLoginRejectedError)
      super(422, 'checkout_account', new VintedCheckoutError('checkout_account').message);
    else if (
      (error instanceof RequestError || error instanceof AccountActionRequestError) &&
      error.status === 403
    )
      super(403, 'account_action_forbidden', 'Der Zugriff auf die Kasse wurde verweigert.');
    else if (!opening)
      super(
        422,
        'checkout_selection',
        'Vinted konnte die Auswahl nicht bestätigen. Bitte öffne die Kasse erneut.',
      );
    else
      super(
        error instanceof RequestError && error.status === 503 ? 503 : 502,
        'checkout_unavailable',
        'Die Vinted-Kasse konnte nicht geladen werden.',
      );
  }
}

export function checkoutOperation(
  scope: BrowserSessionScope,
  sessionId: string,
  body: Record<string, unknown>,
  dialogs: Pick<MarketplaceBrowserDialog, 'ownsAccountSession'>,
  actions?: Pick<SupabaseMarketplaceAccountActionStore, 'rpc'>,
): (browser: BrowserInfo) => Promise<CheckoutState> {
  const accountId = body['accountId'];
  if (
    typeof accountId !== 'string' ||
    !/^[1-9]\d{0,31}$/.test(accountId) ||
    Object.keys(body).length !== 4
  )
    throw new RequestError(400);
  let command;
  try {
    command = parseCheckoutCommand(body['command']);
  } catch {
    throw new RequestError(400);
  }
  const present = () => dialogs.ownsAccountSession(scope, sessionId, accountId);
  if (!actions || !present() || (command.kind === 'open' && command.sellerId === accountId))
    throw new RequestError(403);
  const authorize = async () => {
    if (!present()) throw new RequestError(403);
    const workspace = { p_workspace_id: scope.workspaceId };
    const [manage, owner] = await Promise.all([
      actions.rpc('marketplace_can_manage_cloud', workspace, scope.userAccessToken),
      actions.rpc('marketplace_account_owner', workspace),
    ]);
    if (!present() || manage !== true || owner !== scope.userId) throw new RequestError(403);
  };
  return async (browser) => {
    try {
      if (!browser.checkout) throw new RequestError(503);
      await authorize();
      const result = parseCheckoutState(await browser.checkout(accountId, command, authorize));
      if (!present()) throw new RequestError(403);
      return result;
    } catch (error) {
      if (command.kind !== 'pay') throw new CheckoutRequestError(error, command.kind === 'open');
      throw error;
    }
  };
}
