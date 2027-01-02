import {
  type CheckoutState,
  parseBuyerCommand,
  parseBuyerReceipt,
  type VintedBuyerReceipt,
  type VintedBuyerResponse,
} from '../../../supabase/functions/_shared/vinted-buyer.mts';
import type { BrowserInfo, CloudBrowserHandle } from './cloud-browser-contracts.ts';
import { checkoutOperation } from './marketplace-browser-checkout.ts';
import type { MarketplaceBrowserDialog } from './marketplace-browser-dialog.ts';
import { buyerQuery, isRecord, RequestError } from './marketplace-browser-request.ts';
import type { BrowserSessionScope } from './marketplace-browser-session-broker.ts';
import type { SupabaseMarketplaceAccountActionStore } from './supabase-marketplace-account-action-store.ts';

export type BuyerPreviewTarget = `vinted_preview:${string}`;
export function isBuyerPreview(value: unknown): value is BuyerPreviewTarget {
  return typeof value === 'string' && /^vinted_preview:[1-9]\d{0,31}:[1-9]\d{0,31}$/.test(value);
}

/** Auch beim Wechsel zum Browser darf die Vorschau nur den gewählten Artikel lesen. */
export function buyerPreviewSession(
  handle: CloudBrowserHandle,
  target: BuyerPreviewTarget,
): CloudBrowserHandle {
  let started = false;
  return {
    close: () => handle.close(),
    run: (operation) =>
      handle.run((browser) =>
        operation({
          version: () => browser.version(),
          readBuyer: async (accountId, query) => {
            if (
              started ||
              (query.kind !== 'item' && query.kind !== 'pricing') ||
              target !== `vinted_preview:${accountId}:${query.itemId}` ||
              !browser.readBuyer
            )
              throw new RequestError(403);
            started = true;
            return browser.readBuyer(accountId, query);
          },
        }),
      ),
  };
}

export function buyerSessionOperation(
  scope: BrowserSessionScope,
  sessionId: string,
  body: Record<string, unknown>,
  route: 'buyer' | 'buyer-send' | 'buyer-checkout',
  dialogs: Pick<MarketplaceBrowserDialog, 'ownsAccountSession'> &
    Partial<Pick<MarketplaceBrowserDialog, 'claimBuyerSend'>>,
  actions?: Pick<SupabaseMarketplaceAccountActionStore, 'rpc'>,
  response?: Pick<import('node:http').ServerResponse, 'setHeader'>,
): (browser: BrowserInfo) => Promise<VintedBuyerResponse | VintedBuyerReceipt | CheckoutState> {
  if (route === 'buyer-checkout') {
    const checkout = checkoutOperation(scope, sessionId, body, dialogs, actions);
    return async (browser) => {
      const start = performance.now();
      const result = await checkout(browser);
      const version = browser.version();
      const path = version === 'direct-checkout' ? 'direct' : 'browser';
      const reason =
        version === 'checkout-browser-build' &&
        isRecord(body['command']) &&
        body['command']['kind'] === 'open'
          ? ', checkout-build-denied'
          : '';
      response?.setHeader(
        'Server-Timing',
        'checkout-' + path + ';dur=' + Math.round(performance.now() - start) + reason,
      );
      return result;
    };
  }
  const accountId = body['accountId'];
  const present = () => dialogs.ownsAccountSession(scope, sessionId, accountId);
  if (typeof accountId !== 'string' || !present()) throw new RequestError(403);
  if (route === 'buyer') {
    const query = buyerQuery(body);
    return async (browser: BrowserInfo) => {
      if (!browser.readBuyer) throw new RequestError(503);
      const result = await browser.readBuyer(accountId, query);
      if (!present()) throw new RequestError(403);
      return result;
    };
  }
  if (Object.keys(body).length !== 4 || !/^[1-9]\d{0,31}$/.test(accountId))
    throw new RequestError(400);
  let command;
  try {
    command = parseBuyerCommand(body['command']);
  } catch {
    throw new RequestError(400);
  }
  if (
    command.sellerId === accountId ||
    !actions ||
    !dialogs.claimBuyerSend?.(scope, sessionId, accountId)
  )
    throw new RequestError(403);
  let version: number | undefined;
  const authorize = async () => {
    if (!present()) throw new RequestError(403);
    const workspace = { p_workspace_id: scope.workspaceId };
    const [manage, permission] = await Promise.all([
      actions.rpc('marketplace_can_manage', workspace, scope.userAccessToken),
      actions.rpc(
        'marketplace_read_message_permission',
        { ...workspace, p_connection_id: scope.connectionId },
        scope.userAccessToken,
      ),
    ]);
    if (
      !present() ||
      manage !== true ||
      !isRecord(permission) ||
      permission.executionMode !== 'cloud' ||
      permission.allowed !== true ||
      typeof permission.authorizationVersion !== 'number' ||
      !Number.isSafeInteger(permission.authorizationVersion) ||
      permission.authorizationVersion < 1 ||
      (version !== undefined && version !== permission.authorizationVersion)
    )
      throw new RequestError(403);
    version = permission.authorizationVersion;
  };
  return async (browser: BrowserInfo) => {
    if (!browser.sendBuyer) throw new RequestError(503);
    await authorize();
    const receipt = parseBuyerReceipt(await browser.sendBuyer(accountId, command, authorize));
    if (!present()) throw new RequestError(403);
    if (
      receipt.outcome === 'sent' &&
      command.conversationId &&
      receipt.conversationId !== command.conversationId
    )
      throw new RequestError(502);
    return receipt;
  };
}
