import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DatePipe } from '@angular/common';
import { AuthService } from '../../../core/services/auth.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { AccountCreditPurchaseService } from '../account-credit-purchase.service';
import { AccountSubscriptionService } from '../account-subscription.service';
import { money } from '../models/subscription-plans';

@Component({
  selector: 'app-account-credit-purchases',
  imports: [ButtonComponent, CardComponent, ModalShellComponent, DatePipe],
  templateUrl: './account-credit-purchases.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountCreditPurchasesComponent {
  private readonly auth = inject(AuthService);
  private readonly purchases = inject(AccountCreditPurchaseService);
  protected readonly billing = inject(AccountSubscriptionService);
  private readonly returnParams = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly sessionId = this.returnParams.get('credit_checkout');
  private readonly canceled = this.returnParams.get('credit_cancel') === '1';
  private attempt = '';
  private polls = 0;
  protected readonly money = money;
  protected readonly formatCredits = new Intl.NumberFormat('de-DE').format;
  protected readonly dialogOpen = signal(false);
  protected readonly selectedCredits = signal<number | null>(null);
  protected readonly pending = signal(false);
  protected readonly checkoutError = signal('');
  protected readonly status = resource({
    params: () =>
      this.auth.currentUser()?.id
        ? { owner: this.auth.currentUser()!.id, subscription: this.billing.subscription() }
        : undefined,
    loader: ({ abortSignal }) => this.purchases.status(this.sessionId, abortSignal),
  });
  protected readonly balance = computed(() =>
    this.status.hasValue() ? this.status.value() : null,
  );
  protected readonly receiptPending = computed(
    () => !!this.sessionId && this.balance()?.receiptCredits == null,
  );
  protected readonly statusText = computed(() => {
    if (this.status.error()) return 'Das KI-Guthaben konnte nicht geladen werden.';
    const receipt = this.balance()?.receiptCredits;
    if (receipt === 0) return 'Zahlung erstattet.';
    if (receipt) return `${this.formatCredits(receipt)} KI-Credits gutgeschrieben.`;
    if (this.receiptPending()) return 'Zahlungsbestätigung steht aus.';
    if (this.canceled) return 'Kauf abgebrochen.';
    return this.status.isLoading() ? 'KI-Guthaben wird geladen …' : '';
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.receiptPending() || this.status.isLoading() || this.polls >= 8) return;
      const timer = setTimeout(() => {
        this.polls++;
        this.status.reload();
      }, 2000);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected open() {
    const first = this.balance()?.packs[0];
    if (!first) return;
    this.attempt = crypto.randomUUID();
    this.selectedCredits.set(first.credits);
    this.checkoutError.set('');
    this.dialogOpen.set(true);
  }

  protected close() {
    if (!this.pending()) this.dialogOpen.set(false);
  }

  protected async checkout() {
    const owner = this.auth.currentUser()?.id;
    const credits = this.selectedCredits();
    if (!owner || !credits || this.pending()) return;
    this.pending.set(true);
    this.checkoutError.set('');
    try {
      const url = await this.purchases.checkout(credits, this.attempt);
      if (this.auth.currentUser()?.id === owner) window.location.assign(url);
    } catch {
      if (this.auth.currentUser()?.id === owner)
        this.checkoutError.set('Die Kasse ist gerade nicht erreichbar.');
    } finally {
      this.pending.set(false);
    }
  }
}
