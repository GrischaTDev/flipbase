import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type OnChanges,
  type OnInit,
  type SimpleChanges,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LucideShoppingBag } from '@lucide/angular';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import {
  CustomSelectComponent,
  type SelectOption,
} from '../../../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import type { VintedBuyerItem } from '../../services/vinted-buyer.service';
import {
  RetryableCheckoutOpenError,
  VintedCheckoutService,
  type CheckoutState,
  type CheckoutStep,
} from '../../services/vinted-checkout.service';

type Delivery = NonNullable<CheckoutState['delivery']>;
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

@Component({
  selector: 'app-vinted-buyer-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LoadingIndicatorComponent,
    ButtonComponent,
    CurrencyPipe,
    CustomSelectComponent,
    ModalShellComponent,
  ],
  providers: [VintedCheckoutService],
  templateUrl: './vinted-buyer-dialog.component.html',
})
export class VintedBuyerDialogComponent implements OnInit, OnChanges {
  readonly account = input.required<MarketplaceConnection>();
  readonly item = input.required<VintedBuyerItem>();
  readonly closed = output<void>();
  readonly finished = output<void>();
  readonly icon = LucideShoppingBag;
  private readonly service = inject(VintedCheckoutService);
  private readonly dialog = inject(ConfirmDialogService);
  private readonly destroy = inject(DestroyRef);
  readonly state = signal<CheckoutState | null>(null);
  readonly pending = signal<'open' | 'change' | 'confirm' | 'pay' | null>('open');
  readonly issue = signal<string | null>(null);
  readonly retryable = signal(false);
  readonly complete = computed(() => {
    const phase = this.state()?.phase;
    return phase === 'submitted' || phase === 'unknown';
  });
  readonly selecting = computed(() => {
    const phase = this.state()?.phase;
    return phase === 'shipping' || phase === 'payment';
  });
  readonly locked = computed(() => !!this.pending() || !!this.issue() || this.complete());
  readonly deliveryOptions = computed(() => {
    const state = this.state();
    const options: SelectOption<Delivery>[] = [];
    if (state?.homeLabel) options.push({ value: 'home', label: state.homeLabel });
    if (state?.pickupLabel) options.push({ value: 'pickup', label: state.pickupLabel });
    return options;
  });
  readonly canPay = computed(() => {
    const state = this.state();
    return (
      !this.locked() &&
      state?.phase === 'review' &&
      state.canPay &&
      state.itemCents === this.item().priceCents
    );
  });

  ngOnInit(): void {
    void this.update();
  }

  ngOnChanges(changes: SimpleChanges): void {
    // Die Zahlungsfreigabe gilt nur für die beim Öffnen bestätigte Kombination.
    if (changes['account']?.previousValue || changes['item']?.previousValue) {
      this.retryable.set(false);
      this.state.set(null);
      this.issue.set('Konto oder Artikel wurde geändert. Öffne die Kasse erneut.');
    }
  }

  retryOpen(): void {
    if (!this.retryable() || this.pending() || this.state()) return;
    this.pending.set('open');
    this.issue.set(null);
    void this.update();
  }

  chooseDelivery(delivery: Delivery | null): void {
    if (delivery && delivery !== this.state()?.delivery)
      this.change({ kind: 'delivery', delivery });
  }

  change(step: Exclude<CheckoutStep, { kind: 'pay' }>): void {
    if (this.locked() || !this.state()) return;
    this.pending.set('change');
    void this.update(step);
  }

  async confirmPayment(): Promise<void> {
    const state = this.state();
    if (!this.canPay() || !state || state.totalCents === null) return;
    this.pending.set('confirm');
    const total = money.format((state.totalCents + state.balanceCents) / 100);
    const request = {
      title: 'Kauf bestätigen?',
      text: [
        `Du kaufst „${this.item().title}“ für insgesamt ${total} mit dem Konto ${this.account().displayName}.`,
        state.shipping,
        state.balanceCents
          ? money.format(state.balanceCents / 100) + ' aus deinem Vinted-Guthaben'
          : null,
        state.totalCents ? money.format(state.totalCents / 100) + ' über ' + state.payment : null,
      ]
        .filter(Boolean)
        .join('\n'),
      confirmLabel: 'Zahlungspflichtig bestellen',
      cancelLabel: 'Abbrechen',
    };
    const unregister = this.destroy.onDestroy(() => {
      if (this.dialog.request() === request) this.dialog.answer(false);
    });
    const confirmed = await this.dialog.ask(request);
    unregister();
    this.pending.set(null);
    if (!confirmed || this.destroy.destroyed || !this.canPay() || this.state() !== state) return;
    this.pending.set('pay');
    await this.update({ kind: 'pay', quote: state.quote });
  }

  close(): void {
    if (this.pending() === 'pay' || this.pending() === 'confirm') return;
    if (this.complete()) this.finished.emit();
    else this.closed.emit();
  }

  private async update(step?: CheckoutStep): Promise<void> {
    try {
      const state = step
        ? await this.service.step(step)
        : await this.service.open(this.account(), this.item());
      if (!this.issue() && !this.destroy.destroyed) {
        this.retryable.set(false);
        this.state.set(state);
      }
    } catch (error) {
      // Bei einem Verbindungsabbruch kann Vinted die Zahlung bereits erhalten haben.
      if (step?.kind === 'pay') {
        this.state.update((state) => state && { ...state, phase: 'unknown', canPay: false });
      } else if (!this.issue()) {
        this.retryable.set(!step && error instanceof RetryableCheckoutOpenError);
        this.issue.set(
          error instanceof Error && error.message
            ? error.message
            : 'Die Kasse ist derzeit nicht verfügbar.',
        );
      }
    } finally {
      this.pending.set(null);
    }
  }
}
