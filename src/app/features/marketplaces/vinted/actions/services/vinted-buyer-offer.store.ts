import { Injectable, computed, inject, linkedSignal } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import {
  VintedBuyerService,
  VintedBuyerRateLimitError,
  buyerSendIssue,
  type VintedBuyerCommand,
  type VintedBuyerItem,
  type VintedBuyerReceipt,
} from '../../accounts/services/vinted-buyer.service';
import type { VintedAction } from '../models/vinted-action-overview';
import type { VintedRunningActionGroup } from './vinted-action-overview-header.store';

@Injectable({ providedIn: 'root' })
export class VintedBuyerOfferStore {
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly api = inject(VintedBuyerService);
  private readonly toast = inject(ToastService);
  private readonly context = computed(() => {
    const user = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return user &&
      workspace &&
      !workspace.archived_at &&
      this.workspace.canManageMarketplaceAccounts()
      ? JSON.stringify([user, workspace.id])
      : null;
  });
  private readonly entries = linkedSignal({
    source: this.context,
    computation: (): VintedRunningActionGroup[] => [],
  });
  readonly groups = this.entries.asReadonly();

  running(account: MarketplaceConnection): boolean {
    return this.entries().some(
      (group) =>
        group.scope.connectionId === account.connectionId && group.actions[0].state === 'running',
    );
  }

  start(
    account: MarketplaceConnection,
    item: VintedBuyerItem,
    command: Extract<VintedBuyerCommand, { kind: 'offer' }>,
  ): Promise<boolean> | null {
    if (
      !this.context() ||
      this.workspace.currentWorkspace()?.id !== account.workspaceId ||
      this.running(account)
    )
      return null;
    const sourceId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const group: VintedRunningActionGroup = {
      accountName: account.displayName,
      scope: { workspaceId: account.workspaceId, connectionId: account.connectionId },
      actions: [
        {
          id: 'buyer:' + sourceId,
          sourceId,
          source: 'negotiation',
          isAutomated: false,
          state: 'running',
          kind: 'send_offer',
          conversationId: null,
          messageId: null,
          offerId: null,
          partnerName: item.sellerName,
          itemTitle: item.title,
          priceCents: command.priceCents,
          currency: command.currency,
          textPreview: null,
          imageUrl: item.images[0] ?? null,
          createdAt,
          updatedAt: createdAt,
          errorCode: null,
        },
      ],
    };
    this.entries.update((groups) => [
      group,
      ...groups.filter((entry, index) => index < 30 || entry.actions[0].state === 'running'),
    ]);
    return this.send(account, command, group);
  }

  private async send(
    account: MarketplaceConnection,
    command: VintedBuyerCommand,
    group: VintedRunningActionGroup,
  ): Promise<boolean> {
    let result: VintedBuyerReceipt;
    let issue: string | undefined;
    try {
      result = await this.api.send(account, command);
    } catch (error) {
      if (error instanceof VintedBuyerRateLimitError) {
        result = { outcome: 'failed', errorCode: 'rate_limited' };
        issue = error.message;
      } else {
        result = { outcome: 'unknown', errorCode: 'unconfirmed' };
      }
    }
    if (!this.entries().includes(group)) return false;
    const action: VintedAction = {
      ...group.actions[0],
      state:
        result.outcome === 'sent'
          ? 'succeeded'
          : result.outcome === 'unknown'
            ? 'outcome_unknown'
            : 'failed',
      updatedAt: new Date().toISOString(),
      errorCode: result.outcome === 'sent' ? null : result.errorCode,
    };
    this.entries.update((groups) =>
      groups.map((entry) => (entry === group ? { ...group, actions: [action] } : entry)),
    );
    if (result.outcome !== 'sent') {
      const message = issue ?? buyerSendIssue(result, 'offer');
      if (result.outcome === 'unknown') this.toast.warning(message, account.displayName);
      else this.toast.error(message, account.displayName);
      return false;
    }
    this.toast.success('Angebot gesendet', account.displayName);
    if (!command.conversationId) {
      const context = this.context();
      void this.api.syncInbox(account).catch(() => {
        if (context === this.context())
          this.toast.warning('Versand bestätigt. Der Postfachabgleich steht noch aus.');
      });
    }
    return true;
  }
}
