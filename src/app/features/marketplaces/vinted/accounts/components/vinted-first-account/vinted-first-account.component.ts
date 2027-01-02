import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';

/** Leerzustand, solange noch kein Vinted-Konto verbunden ist. */
@Component({
  selector: 'app-vinted-first-account',
  imports: [ButtonComponent, CardComponent],
  templateUrl: './vinted-first-account.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class VintedFirstAccountComponent {
  readonly accounts = inject(MarketplaceAccountStore);
  protected readonly addAccountParams = { add: 'account' };
}
