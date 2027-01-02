import { DestroyRef, Injectable, inject } from '@angular/core';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import {
  parseCheckoutCommand,
  parseCheckoutState,
  VintedCheckoutError,
  type CheckoutCommand,
  type CheckoutState,
  type CheckoutStep,
} from '../../../../../../../supabase/functions/_shared/vinted-buyer.mjs';
import { VintedBuyerService, type VintedBuyerItem } from './vinted-buyer.service';

export type { CheckoutState, CheckoutStep };

export class RetryableCheckoutOpenError extends Error {}

/** Eine Kasse gehört genau zu einem Dialog. Preisbestätigungen sind nur einmal gültig. */
@Injectable()
export class VintedCheckoutService {
  private readonly buyer = inject(VintedBuyerService);
  private readonly workspace = inject(WorkspaceService);
  private readonly stop = new AbortController();
  private session?: Awaited<ReturnType<VintedBuyerService['connect']>>;
  private account?: MarketplaceConnection;
  private state?: CheckoutState;
  private busy = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stop.abort();
      void this.session?.close();
    });
  }

  async open(account: MarketplaceConnection, item: VintedBuyerItem): Promise<CheckoutState> {
    if (
      this.account ||
      !item.available ||
      item.currency !== 'EUR' ||
      !item.sellerId ||
      item.sellerId === account.externalAccountId ||
      this.workspace.currentRole() !== 'owner'
    )
      throw new Error('Nur der Inhaber kann mit diesem Konto einkaufen.');
    const command = parseCheckoutCommand({
      kind: 'open',
      itemId: item.itemId,
      sellerId: item.sellerId,
      priceCents: item.priceCents,
    });
    this.account = account;
    try {
      this.session = await this.buyer.connect(account, this.stop.signal, {
        kind: 'checkout',
        itemId: item.itemId,
      });
      if (this.stop.signal.aborted) throw new Error('Die Kasse ist geschlossen.');
      return await this.request(command);
    } catch (error) {
      await this.session?.close();
      this.session = undefined;
      if (error instanceof RetryableCheckoutOpenError) this.account = undefined;
      throw error;
    }
  }

  async step(step: CheckoutStep): Promise<CheckoutState> {
    if (
      !this.state ||
      this.busy ||
      ['unknown', 'submitted'].includes(this.state.phase) ||
      (step.kind === 'pay' && (!this.state.canPay || step.quote !== this.state.quote))
    )
      throw new Error('Diese Auswahl ist nicht mehr aktuell.');
    const command = parseCheckoutCommand(step);
    if (command.kind === 'open') throw new Error('Die Kasse ist bereits geöffnet.');
    return this.request(command);
  }

  private async request(command: CheckoutCommand): Promise<CheckoutState> {
    const session = this.session;
    if (!session || !this.account || this.workspace.currentRole() !== 'owner')
      throw new Error('Kein Zugriff auf die Kasse.');
    const paying = command.kind === 'pay';
    this.busy = true;
    try {
      const result = await session.post('buyer-checkout', { command });
      if (!result.ok) {
        const code = (await result.json().catch(() => null))?.code;
        const issue = VintedCheckoutError.fromCode(code);
        if (command.kind === 'open' && result.status === 422 && issue) {
          if (issue.code === 'checkout_navigation' || issue.code === 'checkout_summary')
            throw new RetryableCheckoutOpenError(issue.message);
          throw issue;
        }
        if (result.status === 403) throw new Error('Der Zugriff auf die Kasse wurde verweigert.');
        if (code === 'vinted_interaction_required' || code === 'vinted_verification_required')
          throw new Error('Vinted verlangt eine Bestätigung für dieses Konto.');
        if (command.kind === 'open' && [410, 502, 503, 504].includes(result.status))
          throw new RetryableCheckoutOpenError(
            result.status === 410
              ? 'Die Kassensitzung ist abgelaufen.'
              : 'Die Vinted-Kasse konnte nicht geladen werden.',
          );
        if (result.status === 410) throw new Error('Die Kassensitzung ist abgelaufen.');
        throw new Error(
          command.kind === 'open'
            ? 'Die Vinted-Kasse konnte nicht geladen werden.'
            : 'Vinted konnte die Auswahl nicht bestätigen. Bitte öffne die Kasse erneut.',
        );
      }
      const next = parseCheckoutState(await result.json());
      if (paying !== (next.phase === 'submitted' || next.phase === 'unknown'))
        throw new Error('Die Zahlungsbestätigung fehlt.');
      this.state = next;
      return next;
    } catch (error) {
      if (paying && this.state) {
        this.state = { ...this.state, phase: 'unknown', canPay: false };
        return this.state;
      }
      this.state = undefined;
      throw error;
    } finally {
      this.busy = false;
      if (paying || (command.kind !== 'open' && !this.state)) {
        const account = this.account;
        void session
          .close()
          .then(() => (paying ? this.buyer.syncInbox(account) : undefined))
          .catch(() => undefined);
      }
    }
  }
}
