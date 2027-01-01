import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { LucideTag } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import { VintedBuyerContactComponent } from '../../../accounts/components/vinted-buyer-contact/vinted-buyer-contact.component';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import {
  VintedBuyerService,
  type VintedBuyerItem,
} from '../../../accounts/services/vinted-buyer.service';

@Component({
  selector: 'app-vinted-buyer-offer',
  imports: [ButtonComponent, VintedBuyerContactComponent],
  templateUrl: './vinted-buyer-offer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class VintedBuyerOfferComponent {
  readonly conversation = input.required<MarketplaceEntry>();
  readonly sent = output<void>();
  readonly icon = LucideTag;
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly api = inject(VintedBuyerService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  readonly account = computed(() => {
    const chat = this.conversation();
    const account = this.accounts.selectedConnection();
    return account?.executionMode === 'cloud' &&
      account.workspaceId === chat.workspaceId &&
      account.connectionId === chat.connectionId &&
      this.accounts.selectedConversationId() === chat.id &&
      account.status === 'connected' &&
      !account.accountBanned &&
      this.accounts.canManage() &&
      chat.buyerConversationId &&
      chat.partnerId &&
      chat.partnerId !== account.externalAccountId &&
      chat.itemId &&
      !chat.isBundle
      ? account
      : null;
  });
  private readonly key = computed(() =>
    JSON.stringify([
      this.accounts.selectionVersion(),
      this.account()?.externalAccountId,
      this.conversation().id,
      this.conversation().buyerConversationId,
      this.conversation().partnerId,
      this.conversation().itemId,
    ]),
  );
  readonly item = linkedSignal({
    source: this.key,
    computation: (): VintedBuyerItem | null => null,
  });
  readonly loading = linkedSignal({ source: this.key, computation: () => false });
  async trackOffer(result: Promise<boolean>): Promise<void> {
    const key = this.key();
    this.item.set(null);
    if ((await result) && !this.destroy.destroyed && key === this.key()) this.sent.emit();
  }

  async open(): Promise<void> {
    const account = this.account();
    const chat = this.conversation();
    if (!account || !chat.itemId || this.loading() || this.item()) return;
    const key = this.key();
    this.loading.set(true);
    try {
      const item = await this.api.readItem(account, chat.itemId);
      if (this.destroy.destroyed || key !== this.key()) return;
      if (
        item.sellerId !== chat.partnerId ||
        !item.available ||
        !item.options ||
        item.currency !== 'EUR' ||
        item.rateLimited
      )
        this.toast.warning('Für diesen Artikel ist aktuell kein Angebot möglich.');
      else if (!item.options.remaining)
        this.toast.warning('Das Tageslimit für Angebote ist erreicht.');
      else this.item.set(item);
    } catch (error) {
      if (!this.destroy.destroyed && key === this.key())
        this.toast.error(
          error instanceof Error ? error.message : 'Das Inserat konnte nicht geprüft werden.',
        );
    } finally {
      if (!this.destroy.destroyed && key === this.key()) this.loading.set(false);
    }
  }
}
