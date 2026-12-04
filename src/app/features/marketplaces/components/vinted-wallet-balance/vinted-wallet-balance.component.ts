import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LucideLandmark } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import type { VintedWalletBalance } from '../../models/vinted-wallet-balance';

/** Verfügbares Guthaben und ausstehender Betrag eines Vinted-Kontos als kurze Zeile. */
@Component({
  selector: 'app-vinted-wallet-balance',
  imports: [CurrencyPipe, ButtonComponent],
  templateUrl: './vinted-wallet-balance.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedWalletBalanceComponent {
  readonly balance = input.required<VintedWalletBalance>();
  /** Zeigt den Knopf, der die Cloud-Sitzung auf Vinteds Auszahlseite öffnet. */
  readonly payoutAvailable = input(false);
  protected readonly payoutIcon = LucideLandmark;
  protected readonly payoutQuery = { payout: '1' };
  protected readonly payoutLink = computed(
    () => '/marketplaces/vinted/connect/' + this.balance().connectionId,
  );
  protected readonly available = computed(() => this.balance().availableCents / 100);
  protected readonly pending = computed(() => this.balance().pendingCents / 100);
}
