import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedCloudBrowserApiService } from './vinted-cloud-browser-api.service';
import {
  parseBuyerRequest,
  parseBuyerResponse,
  type VintedBuyerRequest,
  type VintedBuyerResponse,
} from '../../../../../../../supabase/functions/_shared/vinted-buyer.mjs';

export type {
  VintedBuyerItem,
  VintedBuyerOrder,
  VintedBuyerOrderDetail,
  VintedOfferOptions,
} from '../../../../../../../supabase/functions/_shared/vinted-buyer.mjs';

export class VintedBuyerRateLimitError extends Error {
  constructor(readonly retryAt: string | null) {
    super(
      retryAt
        ? 'Vinted begrenzt die Anfragen vorübergehend. Versuche es ab ' +
            new Date(retryAt).toLocaleString('de-DE') +
            ' erneut.'
        : 'Vinted begrenzt die Anfragen vorübergehend. Versuche es später erneut.',
    );
  }
}

@Injectable({ providedIn: 'root' })
export class VintedBuyerService {
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly api = inject(MarketplaceApiService);
  private readonly browser = inject(VintedCloudBrowserApiService);
  private readonly pausedUntil = new Map<string, string>();

  async listAccounts(): Promise<MarketplaceConnection[]> {
    const workspace = this.workspace.currentWorkspace();
    const user = this.auth.currentUser()?.id;
    if (
      !workspace ||
      workspace.archived_at ||
      !user ||
      !this.workspace.canManageMarketplaceAccounts()
    )
      return [];
    const result = await this.api.listConnections(workspace.id);
    if (
      !result.canManage ||
      this.auth.currentUser()?.id !== user ||
      this.workspace.currentWorkspace()?.id !== workspace.id ||
      !this.workspace.canManageMarketplaceAccounts()
    )
      return [];
    return result.connections.filter(
      (account) =>
        account.workspaceId === workspace.id &&
        account.marketplace === 'vinted' &&
        account.status === 'connected' &&
        !account.accountBanned &&
        !!account.externalAccountId,
    );
  }

  async readItem(account: MarketplaceConnection, itemId: string, signal?: AbortSignal) {
    const value = await this.read(account, { kind: 'item', itemId }, signal);
    if (value.kind !== 'item' || value.item.itemId !== itemId)
      throw new Error('Das Inserat konnte nicht geprüft werden.');
    return value.item;
  }
  async readOrders(account: MarketplaceConnection, page: number) {
    const value = await this.read(account, { kind: 'orders', page });
    if (value.kind !== 'orders') throw new Error('Die Bestellliste konnte nicht geprüft werden.');
    return { orders: value.orders, hasMore: value.hasMore };
  }
  async readOrder(account: MarketplaceConnection, orderId: string) {
    const value = await this.read(account, { kind: 'order', orderId });
    if (
      value.kind !== 'order' ||
      value.order.orderId !== orderId ||
      value.order.buyerId !== account.externalAccountId
    )
      throw new Error('Die Bestellung gehört nicht zum gewählten Konto.');
    return value.order;
  }

  private async read(
    account: MarketplaceConnection,
    request: VintedBuyerRequest,
    signal?: AbortSignal,
  ): Promise<VintedBuyerResponse> {
    const { workspaceId, connectionId, externalAccountId } = account;
    const scope = { workspaceId, connectionId };
    const token = this.auth.session()?.access_token;
    const user = this.auth.currentUser()?.id;
    const active = () =>
      this.auth.currentUser()?.id === user &&
      this.workspace.currentWorkspace()?.id === workspaceId &&
      !this.workspace.currentWorkspace()?.archived_at &&
      this.workspace.canManageMarketplaceAccounts();
    if (
      !user ||
      !token ||
      !active() ||
      !externalAccountId ||
      account.accountBanned ||
      account.status !== 'connected' ||
      account.executionMode !== 'cloud' ||
      account.marketplace !== 'vinted'
    )
      throw new Error('Bitte wähle ein verbundenes Vinted-Cloud-Konto.');
    const key = JSON.stringify([user, workspaceId, connectionId, externalAccountId]);
    const until = this.pausedUntil.get(key);
    if (until && Date.parse(until) > Date.now()) throw new VintedBuyerRateLimitError(until);
    this.pausedUntil.delete(key);
    signal?.throwIfAborted();
    const query = parseBuyerRequest(request);
    const dialogId = crypto.randomUUID();
    const presence = new AbortController();
    const connected = signal ? AbortSignal.any([signal, presence.signal]) : presence.signal;
    let session: string | undefined;
    try {
      await new Promise<void>((ready, reject) => {
        const timeout = setTimeout(() => {
          presence.abort();
          reject(new Error('Die Cloud-Sitzung antwortet nicht.'));
        }, 15000);
        void this.browser
          .listenBrowserSessionPresence(
            scope,
            dialogId,
            token,
            () => {
              clearTimeout(timeout);
              ready();
            },
            connected,
          )
          .catch((error) => {
            clearTimeout(timeout);
            presence.abort();
            reject(error);
          });
      });
      if (!active() || connected.aborted) throw new Error('Die Kontoauswahl hat sich geändert.');
      session = await this.browser.open(scope, token, dialogId);
      if (!active() || connected.aborted) throw new Error('Die Kontoauswahl hat sich geändert.');
      const result = await fetch('/marketplace-browser/sessions/' + session + '/buyer', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, accountId: externalAccountId, query }),
        cache: 'no-store',
        signal: AbortSignal.any([connected, AbortSignal.timeout(45_000)]),
      });
      if (!result.ok) throw new Error('Die Vinted-Daten sind gerade nicht verfügbar.');
      const response = parseBuyerResponse(await result.json());
      if (!active() || connected.aborted) throw new Error('Die Kontoauswahl hat sich geändert.');
      if (response.kind === 'rate_limited') {
        if (response.retryAt) this.pausedUntil.set(key, response.retryAt);
        throw new VintedBuyerRateLimitError(response.retryAt);
      }
      return response;
    } finally {
      try {
        if (session) await this.browser.close(scope, session, token);
      } finally {
        presence.abort();
      }
    }
  }
}
