import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideDynamicIcon, LucideHourglass, LucideWallet } from '@lucide/angular';
import type { VintedWalletBalance } from '../../models/vinted-wallet-balance';

/** Verfügbares Guthaben und ausstehender Betrag eines Vinted-Kontos in der Kontenübersicht. */
@Component({
  selector: 'app-vinted-wallet-balance',
  imports: [CurrencyPipe, LucideDynamicIcon],
  templateUrl: './vinted-wallet-balance.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedWalletBalanceComponent {
  readonly balance = input.required<VintedWalletBalance | null>();
  protected readonly walletIcon = LucideWallet;
  protected readonly pendingIcon = LucideHourglass;
}
