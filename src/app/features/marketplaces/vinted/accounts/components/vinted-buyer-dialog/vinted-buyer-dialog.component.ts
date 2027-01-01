import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { BrowserSessionTarget } from '../../models/marketplace-browser-contracts';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedCloudBrowserComponent } from '../vinted-cloud-browser/vinted-cloud-browser.component';

@Component({
  selector: 'app-vinted-buyer-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ModalShellComponent, VintedCloudBrowserComponent],
  providers: [MarketplaceAccountStore],
  templateUrl: './vinted-buyer-dialog.component.html',
})
export class VintedBuyerDialogComponent {
  readonly account = input.required<MarketplaceConnection>();
  readonly itemId = input.required<string>();
  readonly mode = input.required<'buy' | 'offer'>();
  readonly originalPriceCents = input<number | null>(null);
  readonly priceCents = input<number | null>(null);
  readonly closed = output<void>();
  readonly accounts = inject(MarketplaceAccountStore);
  readonly confirmed = computed(() => {
    const requested = this.account();
    if (
      !this.accounts.canManage() ||
      !requested.externalAccountId ||
      !/^[1-9]\d{0,31}$/.test(this.itemId())
    )
      return null;
    return (
      this.accounts
        .connections()
        .find(
          (c) =>
            c.workspaceId === requested.workspaceId &&
            c.connectionId === requested.connectionId &&
            c.externalAccountId === requested.externalAccountId &&
            c.status === 'connected' &&
            !c.accountBanned &&
            c.executionMode === 'cloud' &&
            c.marketplace === 'vinted',
        ) ?? null
    );
  });
  readonly target = computed<BrowserSessionTarget | null>(() => {
    const account = this.confirmed();
    if (
      !account ||
      this.accounts.loading() ||
      this.accounts.selectedConnection()?.connectionId !== account.connectionId
    )
      return null;
    const target = account.externalAccountId + ':' + this.itemId();
    if (this.mode() === 'buy') return `vinted_buy:${target}`;
    const cents = this.priceCents();
    if (cents === null) return `vinted_offer:${target}`;
    const original = this.originalPriceCents();
    if (
      original === null ||
      [original, cents].some(
        (value) => !Number.isSafeInteger(value) || value < 1 || value > 999999999,
      )
    )
      return null;
    return `vinted_offer:${target}:${cents}:${original}`;
  });
  constructor() {
    effect(() => {
      const account = this.confirmed();
      if (
        account &&
        !this.accounts.loading() &&
        account.connectionId !== this.accounts.selectedConnection()?.connectionId
      )
        untracked(() => void this.accounts.selectConnection(account.connectionId, false));
    });
  }
}
