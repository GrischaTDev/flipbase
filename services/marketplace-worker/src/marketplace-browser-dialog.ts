import type { ServerResponse } from 'node:http';
import { isBuyerPreview, type BuyerPreviewTarget } from './marketplace-browser-buyer.ts';
import { isCheckoutTarget, type CheckoutTarget } from './marketplace-browser-checkout.ts';
import { isVintedBuyerTarget, type VintedBuyerTarget } from './vinted-buyer-item.ts';
import {
  MarketplaceBrowserSessionEndedError,
  type BrowserSessionScope,
  type MarketplaceBrowserSessionBroker,
} from './marketplace-browser-session-broker.ts';
import {
  actionUuid,
  actionRecord,
  type AccountActionClaim,
  type SupabaseMarketplaceAccountActionStore,
} from './supabase-marketplace-account-action-store.ts';

/** Feste Ziele, die eine sichtbare Kontositzung nach dem Öffnen anzeigen darf. Keine freien Adressen. */
export type BrowserDialogTarget =
  'wallet_payout' | 'username_change' | VintedBuyerTarget | BuyerPreviewTarget | CheckoutTarget;
export function isBrowserDialogTarget(value: unknown): value is BrowserDialogTarget {
  return (
    value === 'wallet_payout' ||
    value === 'username_change' ||
    isVintedBuyerTarget(value) ||
    isCheckoutTarget(value) ||
    isBuyerPreview(value)
  );
}
interface DialogPresence {
  scope: BrowserSessionScope;
  target?: BrowserDialogTarget;
  dialogId: string;
  response: ServerResponse;
  connected: boolean;
  buyerSendStarted?: boolean;
  heartbeat?: ReturnType<typeof setInterval>;
  sessionId?: string;
  accountId?: string;
}
interface DialogOptions {
  actions: SupabaseMarketplaceAccountActionStore;
  profiles: { prepare(scope: BrowserSessionScope): Promise<void> };
  broker: Pick<
    MarketplaceBrowserSessionBroker,
    'open' | 'close' | 'discardUnstartedAction' | 'handoffAccountSession' | 'run'
  >;
  wake(): void;
}
/** Eine wartende Anmeldung darf ausschließlich den noch verbundenen Kontodialog öffnen. */
export class MarketplaceBrowserDialog {
  private readonly options: DialogOptions;
  private readonly presences = new Map<string, DialogPresence>();
  private readonly pending = new Map<string, Promise<unknown>>();
  constructor(options: DialogOptions) {
    this.options = options;
  }
  private key(scope: BrowserSessionScope): string {
    return `${scope.workspaceId}:${scope.connectionId}`;
  }
  private present(presence: DialogPresence, scope: BrowserSessionScope, dialogId: string): boolean {
    return (
      this.presences.get(this.key(scope)) === presence &&
      presence.connected &&
      presence.dialogId === dialogId &&
      presence.scope.userId === scope.userId &&
      !presence.response.destroyed &&
      !presence.response.writableEnded
    );
  }
  private presence(
    scope: BrowserSessionScope,
    dialogId: string,
    connected: boolean,
  ): Promise<unknown> {
    return this.options.actions.rpc(
      'marketplace_browser_dialog_presence',
      {
        p_workspace_id: scope.workspaceId,
        p_connection_id: scope.connectionId,
        p_dialog_id: dialogId,
        p_connected: connected,
      },
      scope.userAccessToken,
    );
  }
  async connectPresence(
    scope: BrowserSessionScope,
    dialogId: string,
    response: ServerResponse,
  ): Promise<void> {
    actionUuid(dialogId);
    await this.presence(scope, dialogId, true);
    const key = this.key(scope),
      previous = this.presences.get(key);
    const presence: DialogPresence = {
      scope: { ...scope },
      dialogId,
      response,
      connected: true,
      ...(previous?.dialogId === dialogId && previous.scope.userId === scope.userId
        ? {
            sessionId: previous.sessionId,
            target: previous.target,
            accountId: previous.accountId,
            buyerSendStarted: previous.buyerSendStarted,
          }
        : {}),
    };
    this.presences.set(key, presence);
    if (previous) {
      previous.connected = false;
      clearInterval(previous.heartbeat);
      previous.response.end();
    }
    const disconnect = async () => {
      presence.connected = false;
      clearInterval(presence.heartbeat);
      if (this.presences.get(key) !== presence) return;
      this.presences.delete(key);
      try {
        await this.presence(scope, dialogId, false);
      } finally {
        await this.exclusive(key, async () => {
          if (presence.sessionId)
            await this.options.broker.close(presence.scope, presence.sessionId);
        });
      }
    };
    response.once('close', () => {
      void disconnect().catch(() => undefined);
    });
    if (response.destroyed || response.writableEnded) {
      await disconnect();
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    const emit = () =>
      response.write('event: dialog_ready\ndata: ' + JSON.stringify({ dialogId }) + '\n\n');
    if (!emit()) {
      response.end();
      return;
    }
    let refreshing = false;
    presence.heartbeat = setInterval(() => {
      if (refreshing || !this.present(presence, scope, dialogId)) return;
      refreshing = true;
      void this.presence(scope, dialogId, true)
        .then(() => {
          if (this.present(presence, scope, dialogId) && !emit()) response.end();
        })
        .catch(() => response.end())
        .finally(() => {
          refreshing = false;
        });
    }, 10_000);
    presence.heartbeat.unref();
  }
  ownsAccountSession(scope: BrowserSessionScope, sessionId: string, accountId: unknown): boolean {
    const current = this.presences.get(this.key(scope));
    return (
      !!current &&
      !!current.accountId &&
      current.accountId === accountId &&
      current.sessionId === sessionId &&
      this.present(current, scope, current.dialogId)
    );
  }
  /** Eine neue Sendefreigabe benötigt eine neue, vom Konto bestätigte Dialogsitzung. */
  claimBuyerSend(scope: BrowserSessionScope, sessionId: string, accountId: string): boolean {
    const current = this.presences.get(this.key(scope));
    if (
      !current ||
      current.target ||
      current.buyerSendStarted ||
      !this.ownsAccountSession(scope, sessionId, accountId)
    )
      return false;
    current.buyerSendStarted = true;
    return true;
  }
  requestOpen(
    scope: BrowserSessionScope,
    dialogId: string,
    target?: BrowserDialogTarget,
  ): Promise<unknown> {
    return this.exclusive(this.key(scope), async () => {
      const presence = this.presences.get(this.key(scope));
      if (!presence || !this.present(presence, scope, actionUuid(dialogId)))
        throw new Error('Der Anmeldedialog ist nicht verbunden.');
      if (target !== undefined && !isBrowserDialogTarget(target))
        throw new Error('Unbekanntes Ziel der Kontositzung');
      if (
        (isVintedBuyerTarget(presence.target) ||
          isBuyerPreview(presence.target) ||
          isCheckoutTarget(presence.target)) &&
        target !== presence.target
      )
        throw new Error('Artikelziel des Dialogs wurde geändert');
      // Das Ziel gilt nur für diesen verbundenen Dialog und gelangt nie in den gespeicherten Auftrag.
      if (target) presence.target = target;
      else delete presence.target;
      await this.options.profiles.prepare(scope);
      if (!this.present(presence, scope, dialogId))
        throw new Error('Der Anmeldedialog wurde geschlossen.');
      const accepted = await this.options.actions.enqueue(scope, dialogId, 'cloud_session_open', {
        dialogId,
      });
      this.options.wake();
      return accepted;
    });
  }
  run(claim: AccountActionClaim): Promise<void> {
    return this.exclusive(this.key(claim.scope), async () => {
      const { actions, broker } = this.options,
        dialogId = actionUuid(claim.payload.dialogId),
        presence = this.presences.get(this.key(claim.scope));
      if (!presence || !this.present(presence, claim.scope, dialogId)) {
        await broker.discardUnstartedAction(claim.scope);
        await actions.finish(claim.scope, 'failed', null, 'dialog_closed');
        return;
      }
      let opened: string | undefined,
        handedOff = false,
        finishAttempted = false;
      try {
        const itemTarget =
          isBuyerPreview(presence.target) || isCheckoutTarget(presence.target)
            ? presence.target
            : undefined;
        if (itemTarget && claim.target.accountId !== itemTarget.split(':')[1])
          throw new Error('Falsches Vinted-Konto');
        opened = await broker.open(claim.scope, itemTarget);
        if (!this.present(presence, claim.scope, dialogId)) {
          await broker.close(claim.scope, opened);
          await actions.finish(claim.scope, 'failed', null, 'dialog_closed');
          return;
        }
        const target = presence.target;
        if (isVintedBuyerTarget(target)) {
          if (claim.target.accountId !== target.split(':')[1])
            throw new Error('Falsches Vinted-Konto');
          await broker.run(claim.scope, opened, async (browser) => {
            if (!browser.openBuyerItem) throw new Error('Vinted-Artikel nicht verfügbar');
            await browser.openBuyerItem(target, async () => {
              const check = await actions.check(claim.scope, false);
              if (
                !this.present(presence, claim.scope, dialogId) ||
                check?.target.accountId !== claim.target.accountId
              )
                throw new Error('Vinted-Kontositzung nicht mehr verfügbar');
            });
          });
        }
        if (presence.target === 'username_change') {
          const accountId = claim.target.accountId;
          if (!accountId) throw new Error('Vinted-Konto fehlt');
          await broker.run(claim.scope, opened, async (browser) => {
            if (!browser.openUsernameChange) throw new Error('Vinted-Namensdialog nicht verfügbar');
            await browser.openUsernameChange(accountId);
          });
        }
        if (presence.target === 'wallet_payout')
          // Scheitert nur der Seitenwechsel, bleibt die geöffnete Sitzung auf der Vinted-Startseite nutzbar.
          await broker.run(claim.scope, opened, (browser) =>
            (browser.openWalletPayout?.() ?? Promise.resolve()).catch(() => undefined),
          );
        if (!this.present(presence, claim.scope, dialogId)) {
          await broker.close(claim.scope, opened);
          await actions.finish(claim.scope, 'failed', null, 'dialog_closed');
          return;
        }
        await broker.handoffAccountSession(
          claim.scope,
          opened,
          dialogId,
          presence.scope.userAccessToken,
        );
        handedOff = true;
        presence.sessionId = opened;
        presence.accountId = claim.target.accountId ?? undefined;
        finishAttempted = true;
        await actions.finish(claim.scope, 'succeeded', { id: opened });
        if (!this.present(presence, claim.scope, dialogId))
          await broker.close(presence.scope, opened);
      } catch (error) {
        if (!opened) await broker.discardUnstartedAction(claim.scope);
        else if (!(error instanceof MarketplaceBrowserSessionEndedError && error.isSessionClosed))
          await broker.close(handedOff ? presence.scope : claim.scope, opened);
        if (finishAttempted) {
          const current = actionRecord(
            actionRecord(await actions.read(presence.scope, claim.actionId)).action,
          );
          if (current.id !== claim.actionId)
            throw new Error('Anmeldeabschluss nicht bestätigt', { cause: error });
          if (current.state === 'succeeded' && actionRecord(current.result).id !== opened)
            throw new Error('Anmeldeabschluss nicht bestätigt', { cause: error });
          if (current.state !== 'running') return;
        }
        await actions.finish(claim.scope, 'failed', null, 'browser_unavailable');
      }
    });
  }
  shutdownPresence(): void {
    for (const presence of this.presences.values()) {
      presence.connected = false;
      clearInterval(presence.heartbeat);
      presence.response.end();
    }
  }
  private async exclusive<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(key) ?? Promise.resolve();
    const running = previous.catch(() => undefined).then(operation);
    this.pending.set(key, running);
    try {
      return await running;
    } finally {
      if (this.pending.get(key) === running) this.pending.delete(key);
    }
  }
}
