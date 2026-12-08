import { AccountSubscriptionService } from '../account-subscription.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  inject,
  linkedSignal,
  output,
} from '@angular/core';
import { LucideDynamicIcon, LucideUser, LucideZap } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { CloudSeatCountComponent } from './cloud-seat-count.component';
import { betaTotal, money, extraSeatPrice, plans } from '../models/subscription-plans';
@Component({
  selector: 'app-subscription-booking',
  imports: [ButtonComponent, ModalShellComponent, CloudSeatCountComponent, LucideDynamicIcon],
  templateUrl: './subscription-booking.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionBookingComponent {
  readonly billing = inject(AccountSubscriptionService);
  readonly availability = computed(() => {
    const state = this.billing.subscription();
    if (this.billing.message()) return this.billing.message();
    if (this.billing.state.error()) return 'Abodaten konnten nicht geladen werden.';
    if (!state) return 'Verfügbarkeit wird geprüft …';
    if (state.paid || ['active', 'past_due', 'incomplete', 'unpaid'].includes(state.status ?? ''))
      return 'Dein Abo findest du unter Abonnement.';
    if (!state.canBook) return 'Die Buchung ist für dein Konto noch nicht freigeschaltet.';
    if ((this.extras() ?? 0) + 1 > state.capacity)
      return state.capacity === 0
        ? 'Derzeit ist kein Cloud-Platz frei.'
        : 'Aktuell verfügbare Cloud-Plätze: ' + state.capacity;
    return '';
  });
  readonly canCheckout = computed(() => {
    const state = this.billing.subscription();
    return (
      !!state?.canBook &&
      this.total() !== null &&
      (this.extras() ?? 0) + 1 <= state.capacity &&
      !this.billing.pending()
    );
  });
  constructor() {
    this.billing.message.set('');
    this.billing.state.reload();
  }
  checkout() {
    if (this.canCheckout()) void this.billing.open('account_checkout', (this.extras() ?? 0) + 1);
  }
  readonly seats = input.required<number>();
  readonly identity = input.required<string>();
  readonly closed = output<void>();
  readonly extras = linkedSignal<number | null>(() => this.seats() - 1);
  readonly total = computed(() => {
    const n = this.extras();
    return n === null ? null : betaTotal(n + 1);
  });
  readonly money = money;
  readonly plan = plans[0];
  readonly unit = extraSeatPrice;
  readonly userIcon = LucideUser;
  readonly betaIcon = LucideZap;
}
