import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  output,
  signal,
} from '@angular/core';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { ConfirmDialogService } from '../../../shared/components/confirm-dialog/confirm-dialog.service';
import { AccountSubscriptionService } from '../account-subscription.service';
import { money, subscriptionPlan } from '../models/subscription-plans';

@Component({
  selector: 'app-pending-subscription-payment',
  templateUrl: './pending-subscription-payment.component.html',
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap items-center gap-3 text-left text-sm' },
})
export class PendingSubscriptionPaymentComponent {
  private readonly dialog = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);
  readonly billing = inject(AccountSubscriptionService);
  readonly applied = output<void>();
  readonly action = signal<'resume' | 'cancel' | null>(null);
  readonly disabled = computed(() => this.billing.pending() || this.billing.state.isLoading());
  readonly offer = computed(() => {
    const payment = this.billing.pendingPayment();
    if (!payment) return null;
    const addon = payment.kind === 'addon';
    const seats = payment.additionalSeats;
    const description = addon
      ? `Nachbuchung · ${seats} ${seats === 1 ? 'weiteres Cloud-Konto' : 'weitere Cloud-Konten'}`
      : `Wechsel zu ${subscriptionPlan(payment.targetPlanKey)?.name}`;
    return {
      quoteId: payment.quoteId,
      summary: `${description} · ${money(payment.amountDueCents)}`,
      cancelLabel: addon ? 'Nachbuchung abbrechen' : 'Wechsel abbrechen',
    };
  });

  constructor() {
    const document = inject(DOCUMENT);
    const refresh = () => {
      if (document.visibilityState === 'visible' && !this.disabled()) this.billing.state.reload();
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    });
  }

  async resume() {
    const id = this.billing.resumableChangeId();
    if (!id || this.disabled()) return;
    this.action.set('resume');
    const result = await this.billing.confirmChange(id);
    this.action.set(null);
    if (!this.destroyRef.destroyed && result?.status === 'applied') this.applied.emit();
  }

  async cancel() {
    const offer = this.offer();
    if (!offer || this.disabled()) return;
    const question = {
      titel: offer.cancelLabel + '?',
      text: offer.summary + '\nDein bisheriges Abo bleibt unverändert.',
      bestaetigenText: offer.cancelLabel,
      abbrechenText: 'Zurück',
      gefahr: true,
    };
    const unregister = this.destroyRef.onDestroy(() => {
      if (this.dialog.anfrage() === question) this.dialog.antworte(false);
    });
    const confirmed = await this.dialog.frage(question);
    if (this.destroyRef.destroyed) return;
    unregister();
    if (!confirmed || this.offer()?.quoteId !== offer.quoteId) return;
    this.action.set('cancel');
    await this.billing.cancelPayment(offer.quoteId);
    this.action.set(null);
  }
}
