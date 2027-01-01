import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedCloudBrowserApiService } from './vinted-cloud-browser-api.service';
import {
  parseBuyerCommand,
  parseBuyerReceipt,
  type VintedBuyerCommand,
  type VintedBuyerReceipt,
  parseBuyerRequest,
  parseBuyerResponse,
  type VintedBuyerRequest,
  type VintedBuyerResponse,
} from '../../../../../../../supabase/functions/_shared/vinted-buyer.mjs';

export type {
  VintedBuyerCommand,
  VintedBuyerReceipt,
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

  private readonly pending = new Set<string>();

  async send(
    account: MarketplaceConnection,
    input: VintedBuyerCommand,
    signal?: AbortSignal,
  ): Promise<VintedBuyerReceipt> {
    const command = parseBuyerCommand(input);
    const key = JSON.stringify([
      account.workspaceId,
      account.connectionId,
      account.externalAccountId,
    ]);
    if (this.pending.has(key) || account.externalAccountId === command.sellerId)
      return { outcome: 'failed', errorCode: 'invalid_target' };
    this.pending.add(key);
    try {
      const result = await this.session(account, { command }, signal);
      if (
        !('outcome' in result) ||
        (result.outcome === 'sent' &&
          command.conversationId &&
          result.conversationId !== command.conversationId)
      )
        return { outcome: 'unknown', errorCode: 'unconfirmed' };
      if (result.outcome === 'failed' && result.errorCode === 'rate_limited') {
        if (result.retryAt) this.pausedUntil.set(this.scopeKey(account), result.retryAt);
        throw new VintedBuyerRateLimitError(result.retryAt ?? null);
      }
      return result;
    } finally {
      this.pending.delete(key);
    }
  }

  async syncInbox(account: MarketplaceConnection): Promise<void> {
    const token = this.auth.session()?.access_token;
    if (
      !token ||
      this.workspace.currentWorkspace()?.id !== account.workspaceId ||
      !this.workspace.canManageMarketplaceAccounts()
    )
      throw new Error('Das Konto ist nicht verfügbar.');
    await this.browser.syncConnection(
      { workspaceId: account.workspaceId, connectionId: account.connectionId },
      token,
    );
  }

  private scopeKey(account: MarketplaceConnection) {
    return JSON.stringify([
      this.auth.currentUser()?.id,
      account.workspaceId,
      account.connectionId,
      account.externalAccountId,
    ]);
  }

  private async read(
    account: MarketplaceConnection,
    request: VintedBuyerRequest,
    signal?: AbortSignal,
  ): Promise<VintedBuyerResponse> {
    const result = await this.session(account, { query: parseBuyerRequest(request) }, signal);
    if (!('kind' in result)) throw new Error('Unerwartete Antwort auf die Leseanfrage.');
    return result;
  }

  private async session(
    account: MarketplaceConnection,
    body: { query: VintedBuyerRequest } | { command: VintedBuyerCommand },
    signal?: AbortSignal,
  ): Promise<VintedBuyerResponse | VintedBuyerReceipt> {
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
    const key = this.scopeKey(account);
    const until = this.pausedUntil.get(key);
    if (until && Date.parse(until) > Date.now()) throw new VintedBuyerRateLimitError(until);
    this.pausedUntil.delete(key);
    signal?.throwIfAborted();
    const sending = 'command' in body;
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
      const result = await fetch(
        '/marketplace-browser/sessions/' + session + (sending ? '/buyer-send' : '/buyer'),
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...scope, accountId: externalAccountId, ...body }),
          cache: 'no-store',
          signal: AbortSignal.any([connected, AbortSignal.timeout(sending ? 90_000 : 45_000)]),
        },
      );
      // Nach einem abgebrochenen Browserauftrag hat der Worker die Sitzung schon beendet.
      if (result.status === 410) {
        session = undefined;
        if (sending) return { outcome: 'unknown', errorCode: 'unconfirmed' };
        throw new Error('Die Vinted-Sitzung wurde beendet. Bitte lade die Daten erneut.');
      }
      if (sending) {
        if (!result.ok) return { outcome: 'unknown', errorCode: 'unconfirmed' };
        const receipt = parseBuyerReceipt(await result.json());
        if (!active()) throw new Error('Die Kontoauswahl hat sich geändert.');
        return receipt;
      }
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
        if (session) {
          // Weder geprüfte Daten noch der ursprüngliche Fehler dürfen beim Aufräumen verloren gehen.
          await this.browser.close(scope, session, token).catch(() => undefined);
        }
      } finally {
        presence.abort();
      }
    }
  }
}
