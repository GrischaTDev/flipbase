import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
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
