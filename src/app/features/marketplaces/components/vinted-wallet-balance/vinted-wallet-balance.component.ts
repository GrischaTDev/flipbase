import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { VintedWalletBalance } from '../../models/vinted-wallet-balance';

/** Verfügbares Guthaben und ausstehender Betrag eines Vinted-Kontos als kurze Zeile. */
@Component({
  selector: 'app-vinted-wallet-balance',
  imports: [CurrencyPipe],
  templateUrl: './vinted-wallet-balance.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedWalletBalanceComponent {
  readonly balance = input.required<VintedWalletBalance>();
  protected readonly available = computed(() => this.balance().availableCents / 100);
  protected readonly pending = computed(() => this.balance().pendingCents / 100);
}
