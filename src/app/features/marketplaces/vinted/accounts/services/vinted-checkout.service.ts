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
    this.session = await this.buyer.connect(account, this.stop.signal);
    if (this.stop.signal.aborted) {
      await this.session.close();
      throw new Error('Die Kasse ist geschlossen.');
    }
    return this.request(command);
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
        if (issue && command.kind === 'open') throw issue;
        if (result.status === 403) throw new Error('Der Zugriff auf die Kasse wurde verweigert.');
        if (result.status === 410) throw new Error('Die Kassensitzung ist abgelaufen.');
        if (code === 'vinted_interaction_required' || code === 'vinted_verification_required')
          throw new Error('Vinted verlangt eine Bestätigung für dieses Konto.');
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
      if (paying || !this.state) {
        const account = this.account;
        void session
          .close()
          .then(() => (paying ? this.buyer.syncInbox(account) : undefined))
          .catch(() => undefined);
      }
    }
  }
}
