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
  type VintedBuyerItem,
} from '../../../../../../../supabase/functions/_shared/vinted-buyer.mjs';

export type {
  VintedBuyerCommand,
  VintedBuyerReceipt,
  VintedBuyerItem,
  VintedBuyerOrder,
  VintedBuyerOrderDetail,
  VintedOfferOptions,
} from '../../../../../../../supabase/functions/_shared/vinted-buyer.mjs';

export const buyerSendUnknown = 'Versand unklar. Prüfe vor einem erneuten Versand dein Postfach.';

export function buyerSendIssue(
  result: Exclude<VintedBuyerReceipt, { outcome: 'sent' }>,
  kind: VintedBuyerCommand['kind'],
) {
  return result.outcome === 'unknown'
    ? buyerSendUnknown
    : {
        price_changed: 'Der Artikelpreis hat sich geändert. Öffne das Inserat erneut.',
        unavailable: 'Der Artikel ist mit diesem Konto gerade nicht kaufbar.',
        invalid_target: 'Artikel oder Verkäufer stimmen nicht mehr überein.',
        forbidden: 'Der Versand ist für dieses Konto gesperrt.',
        rate_limited: 'Vinted begrenzt den Versand vorübergehend.',
        offer_options: 'Vinted hat die Angebotsgrenzen nicht bestätigt. Es wurde nichts gesendet.',
        offer_dialog: 'Vinted hat den Angebotsdialog nicht geöffnet. Es wurde nichts gesendet.',
        offer_chat: 'Vinted hat den Käuferchat nicht geladen. Es wurde nichts gesendet.',
        offer_price: 'Vinted hat deinen Angebotspreis nicht bestätigt. Es wurde nichts gesendet.',
        unconfirmed:
          kind === 'offer'
            ? 'Vinted konnte das Angebot nicht vorbereiten. Es wurde nichts gesendet.'
            : 'Vinted konnte den Chat nicht öffnen. Es wurde nichts gesendet.',
      }[result.errorCode];
}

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

  private readonly closing = new Map<string, Promise<void>>();
  private readonly articles = new Map<string, { expires: number; item: VintedBuyerItem }>();

  private checkAccount(account: MarketplaceConnection) {
    const workspace = this.workspace.currentWorkspace();
    if (
      !this.auth.currentUser()?.id ||
      !this.auth.session()?.access_token ||
      !workspace ||
      workspace.archived_at ||
      workspace.id !== account.workspaceId ||
      !this.workspace.canManageMarketplaceAccounts() ||
      !account.externalAccountId ||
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
    return key;
  }

  async readItem(account: MarketplaceConnection, itemId: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const key = this.checkAccount(account) + ':' + itemId;
    const cached = this.articles.get(key);
    if (cached && cached.expires > Date.now()) return cached.item;
    this.articles.delete(key);
    const value = await this.read(account, { kind: 'item', itemId }, signal);
    if (value.kind !== 'item' || value.item.itemId !== itemId)
      throw new Error('Das Inserat konnte nicht geprüft werden.');
    if (value.item.available && !value.item.rateLimited && value.item.options?.remaining !== 0) {
      if (this.articles.size >= 32) this.articles.delete(this.articles.keys().next().value!);
      this.articles.set(key, { item: value.item, expires: Date.now() + 30_000 });
    }
    return value.item;
  }
  private readonly pricing = new Map<string, Promise<void>>();

  async readOfferTotal(
    account: MarketplaceConnection,
    item: VintedBuyerItem,
    offerCents: number,
    signal: AbortSignal,
  ) {
    const key = this.checkAccount(account);
    const previous = this.pricing.get(key);
    if (previous) await previous;
    signal.throwIfAborted();
    if (this.scopeKey(account) !== key || item.currency !== 'EUR')
      throw new Error('Das Angebot hat sich geändert.');
    const query = this.read(account, { kind: 'pricing', itemId: item.itemId, offerCents }, signal);
    const done = query.then(
      () => undefined,
      () => undefined,
    );
    this.pricing.set(key, done);
    try {
      const result = await query;
      if (
        result.kind !== 'pricing' ||
        result.itemId !== item.itemId ||
        result.originalPriceCents !== item.priceCents ||
        result.offerCents !== offerCents ||
        result.currency !== item.currency
      )
        throw new Error('Der Gesamtpreis passt nicht zum Angebot.');
      return result.totalCents;
    } finally {
      if (this.pricing.get(key) === done) this.pricing.delete(key);
    }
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
      // Die Preisvorschau und der Versand teilen sich das angemeldete Kontoprofil.
      const scope = this.scopeKey(account);
      const pricing = this.pricing.get(scope);
      if (pricing) await pricing;
      if (scope !== this.scopeKey(account)) return { outcome: 'failed', errorCode: 'forbidden' };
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
    const sending = 'command' in body;
    const preview =
      !sending && (body.query.kind === 'item' || body.query.kind === 'pricing')
        ? body.query.itemId
        : undefined;
    const session = await this.connect(
      account,
      signal,
      preview ? { kind: 'preview', itemId: preview } : undefined,
    );
    try {
      const result = await session.post(sending ? 'buyer-send' : 'buyer', body);
      if (result.status === 410) {
        if (sending) return { outcome: 'unknown', errorCode: 'unconfirmed' };
        throw new Error('Die Vinted-Sitzung wurde beendet. Bitte lade die Daten erneut.');
      }
      if (sending) {
        if (!result.ok) return { outcome: 'unknown', errorCode: 'unconfirmed' };
        const receipt = parseBuyerReceipt(await result.json());
        session.assertActive();
        return receipt;
      }
      if (!result.ok) throw new Error('Die Vinted-Daten sind gerade nicht verfügbar.');
      const response = parseBuyerResponse(await result.json());
      session.assertActive();
      if (response.kind === 'rate_limited') {
        if (response.retryAt) this.pausedUntil.set(this.scopeKey(account), response.retryAt);
        throw new VintedBuyerRateLimitError(response.retryAt);
      }
      return response;
    } finally {
      if (preview) void session.close();
      else await session.close();
    }
  }

  async connect(
    account: MarketplaceConnection,
    signal?: AbortSignal,
    target?: { kind: 'preview' | 'checkout'; itemId: string },
  ) {
    signal?.throwIfAborted();
    const key = this.checkAccount(account);
    const previous = this.closing.get(key);
    if (previous) {
      await previous;
      signal?.throwIfAborted();
      if (this.checkAccount(account) !== key)
        throw new Error('Die Kontoauswahl hat sich geändert.');
    }
    const { workspaceId, connectionId, externalAccountId } = account;
    const scope = { workspaceId, connectionId };
    const token = this.auth.session()!.access_token;
    if (target?.kind !== 'preview') {
      for (const article of this.articles.keys()) {
        if (article.startsWith(key + ':')) this.articles.delete(article);
      }
    }
    const dialogId = crypto.randomUUID();
    const presence = new AbortController();
    const connected = signal ? AbortSignal.any([signal, presence.signal]) : presence.signal;
    let session: string | undefined;
    const assertActive = () => {
      if (
        this.scopeKey(account) !== key ||
        this.workspace.currentWorkspace()?.id !== workspaceId ||
        this.workspace.currentWorkspace()?.archived_at ||
        !this.workspace.canManageMarketplaceAccounts() ||
        connected.aborted
      )
        throw new Error('Die Kontoauswahl hat sich geändert.');
    };
    let closing: Promise<void> | undefined;
    const close = () => {
      if (closing) return closing;
      const open = session;
      session = undefined;
      if (!open) {
        presence.abort();
        return Promise.resolve();
      }
      closing = this.browser
        .close(scope, open, token)
        .catch(() => undefined)
        .finally(() => {
          presence.abort();
          if (this.closing.get(key) === closing) this.closing.delete(key);
        });
      this.closing.set(key, closing);
      return closing;
    };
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
      assertActive();
      session = target
        ? await this.browser.open(
            scope,
            token,
            dialogId,
            undefined,
            `vinted_${target.kind}:${externalAccountId}:${target.itemId}`,
          )
        : await this.browser.open(scope, token, dialogId);
      assertActive();
      const post = async (path: 'buyer' | 'buyer-send' | 'buyer-checkout', body: object) => {
        assertActive();
        if (!session) throw new Error('Die Vinted-Sitzung wurde beendet.');
        const result = await fetch('/marketplace-browser/sessions/' + session + '/' + path, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...scope, accountId: externalAccountId, ...body }),
          cache: 'no-store',
          signal: AbortSignal.any([
            connected,
            AbortSignal.timeout(path === 'buyer' ? 45_000 : 90_000),
          ]),
        });
        if (result.status === 410) session = undefined;
        assertActive();
        return result;
      };
      return { post, assertActive, close };
    } catch (error) {
      await close();
      throw error;
    }
  }
}
