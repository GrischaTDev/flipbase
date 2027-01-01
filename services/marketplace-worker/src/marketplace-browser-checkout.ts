import {
  parseCheckoutCommand,
  parseCheckoutState,
  VintedCheckoutError,
  type CheckoutState,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import type { BrowserInfo } from './cloud-browser-contracts.ts';
import type { MarketplaceBrowserDialog } from './marketplace-browser-dialog.ts';
import { RequestError } from './marketplace-browser-request.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import {
  AccountActionRequestError,
  type SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';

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
    if (!browser.checkout) throw new RequestError(503);
    await authorize();
    const result = parseCheckoutState(
      await browser.checkout(accountId, command, authorize).catch((error: unknown) => {
        if (error instanceof VintedCheckoutError && command.kind === 'open')
          throw new AccountActionRequestError(422, error.code, error.message);
        throw error;
      }),
    );
    if (!present()) throw new RequestError(403);
    return result;
  };
}
