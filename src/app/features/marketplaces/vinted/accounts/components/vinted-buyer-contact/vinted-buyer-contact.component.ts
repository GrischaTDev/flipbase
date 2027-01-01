import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { LucideMessageSquare, LucideTag } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { ActionStatusIndicatorComponent } from '../../../../shared/components/action-status-indicator/action-status-indicator.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import { VintedMessagingApiService } from '../../../messages/services/vinted-messaging-api.service';
import {
  VintedBuyerService,
  VintedBuyerRateLimitError,
  type VintedBuyerCommand,
  type VintedBuyerItem,
} from '../../services/vinted-buyer.service';

@Component({
  selector: 'app-vinted-buyer-contact',
  templateUrl: './vinted-buyer-contact.component.html',
  imports: [
    ActionStatusIndicatorComponent,
    ButtonComponent,
    ModalShellComponent,
    NumberInputComponent,
    TextFieldComponent,
    ReactiveFormsModule,
    CurrencyPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedBuyerContactComponent {
  readonly account = input.required<MarketplaceConnection>();
  readonly item = input.required<VintedBuyerItem>();
  readonly conversationId = input<string | null>(null);
  readonly mode = input.required<'offer' | 'message'>();
  readonly originalTotalCents = input<number | null>(null);
  readonly closed = output<void>();
  readonly sent = output<void>();
  readonly icons = { message: LucideMessageSquare, offer: LucideTag };
  private readonly api = inject(VintedBuyerService);
  private readonly messaging = inject(VintedMessagingApiService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new AbortController();
  private readonly unknown = 'Versand unklar. Prüfe vor einem erneuten Versand dein Postfach.';
  readonly sending = signal(false);
  readonly issue = signal<string | null>(null);
  readonly permission = resource({
    params: () => this.account(),
    loader: async ({ params }) => {
      const permission = await this.messaging.readPermission(params);
      return permission.executionMode === 'cloud' && permission.allowed;
    },
  });
  readonly completed = signal(false);
  readonly locked = computed(() => this.sending() || this.completed() || !!this.issue());
  readonly message = new FormControl('', { nonNullable: true });
  private readonly messageText = toSignal(this.message.valueChanges, { initialValue: '' });
  readonly offerPrice = signal<number | null>(null);
  private readonly priceField = viewChild(NumberInputComponent, { read: ElementRef<HTMLElement> });
  readonly maxDiscount = computed(() => {
    const { options, priceCents } = this.item();
    if (!options || options.minCents >= priceCents) return null;
    const percent = ((priceCents - options.minCents) * 100) / priceCents;
    return {
      price: options.minCents / 100,
      percent: percent.toLocaleString('de-DE', { maximumFractionDigits: 1 }),
    };
  });
  readonly suggestions = computed(
    () =>
      this.item().options?.suggestions.filter(
        (suggestion) => suggestion.priceCents / 100 !== this.maxDiscount()?.price,
      ) ?? [],
  );
  readonly customPrice = computed(
    () =>
      this.offerPrice() !== this.maxDiscount()?.price &&
      !this.suggestions().some((suggestion) => suggestion.priceCents / 100 === this.offerPrice()),
  );
  readonly offerError = computed(() => {
    const amount = this.offerPrice();
    const options = this.item().options;
    if (amount === null || !options) return null;
    const cents = Math.round(amount * 100);
    if (!Number.isSafeInteger(cents) || amount !== cents / 100)
      return 'Gib höchstens zwei Nachkommastellen ein.';
    const money = new Intl.NumberFormat('de-DE', {
      style: 'currency',
      currency: this.item().currency,
    });
    if (cents < options.minCents) return 'Mindestens ' + money.format(options.minCents / 100);
    if (cents > options.maxCents) return 'Höchstens ' + money.format(options.maxCents / 100);
    return null;
  });
  private readonly offerCents = computed(() => {
    const price = this.offerPrice();
    return price !== null && !this.offerError() && this.item().options
      ? Math.round(price * 100)
      : null;
  });

  private readonly knownTotal = computed(() => {
    const price = this.item().priceCents;
    const totalCents = this.originalTotalCents();
    if (this.offerPrice() !== null && this.offerCents() !== price) return null;
    return totalCents !== null && totalCents >= price
      ? { feeCents: totalCents - price, totalCents }
      : null;
  });

  readonly command = computed<VintedBuyerCommand | null>(() => {
    const item = this.item();
    const account = this.account();
    if (
      this.locked() ||
      !this.permission.hasValue() ||
      !this.permission.value() ||
      !item.available ||
      !item.sellerId ||
      !account.externalAccountId ||
      account.externalAccountId === item.sellerId ||
      account.executionMode !== 'cloud' ||
      item.currency !== 'EUR' ||
      item.rateLimited
    )
      return null;
    const target = {
      itemId: item.itemId,
      sellerId: item.sellerId,
      conversationId: this.conversationId(),
      originalPriceCents: item.priceCents,
      currency: 'EUR' as const,
    };
    if (this.mode() === 'message') {
      const text = this.messageText().trim();
      return text && text.length <= 2000 ? { ...target, kind: 'message', text } : null;
    }
    const priceCents = this.offerCents();
    return item.options?.remaining && priceCents !== null
      ? { ...target, kind: 'offer', priceCents }
      : null;
  });

  readonly pricing = resource({
    params: () => {
      const command = this.command();
      if (command?.kind !== 'offer' || this.knownTotal() !== null) return undefined;
      return { account: this.account(), item: this.item(), offerCents: command.priceCents };
    },
    loader: async ({ params, abortSignal }) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      abortSignal.throwIfAborted();
      return this.api.readOfferTotal(params.account, params.item, params.offerCents, abortSignal);
    },
  });

  readonly offerTotal = computed(() => {
    const cents = this.offerCents();
    if (cents === null || !this.pricing.hasValue()) return this.knownTotal();
    const totalCents = this.pricing.value();
    return { feeCents: totalCents - cents, totalCents };
  });

  constructor() {
    this.destroy.onDestroy(() => {
      this.cancel.abort();
      if (this.sending() && !this.completed()) this.toast.warning(this.unknown);
    });
  }

  enterCustomPrice(): void {
    this.offerPrice.set(null);
    this.priceField()?.nativeElement.querySelector('input')?.focus();
  }

  async send(): Promise<void> {
    const command = this.command();
    if (!command) return;
    const account = this.account();
    this.sending.set(true);
    this.message.disable({ emitEvent: false });
    const unknown = this.unknown;
    try {
      const result = await this.api.send(account, command, this.cancel.signal);
      if (this.destroy.destroyed) return;
      if (result.outcome === 'sent') {
        this.completed.set(true);
        if (!command.conversationId) {
          void this.api
            .syncInbox(account)
            .catch(() =>
              this.toast.warning('Versand bestätigt. Der Postfachabgleich steht noch aus.'),
            );
        }
        await new Promise((resolve) => setTimeout(resolve, 900));
        if (!this.destroy.destroyed) this.sent.emit();
        return;
      }
      this.issue.set(
        result.outcome === 'unknown'
          ? unknown
          : {
              price_changed: 'Der Artikelpreis hat sich geändert. Öffne das Inserat erneut.',
              unavailable: 'Der Artikel ist mit diesem Konto gerade nicht kaufbar.',
              invalid_target: 'Artikel oder Verkäufer stimmen nicht mehr überein.',
              forbidden: 'Der Versand ist für dieses Konto gesperrt.',
              rate_limited: 'Vinted begrenzt den Versand vorübergehend.',
              offer_options:
                'Vinted hat die Angebotsgrenzen nicht bestätigt. Es wurde nichts gesendet.',
              offer_dialog:
                'Vinted hat den Angebotsdialog nicht geöffnet. Es wurde nichts gesendet.',
              offer_chat: 'Vinted hat den Käuferchat nicht geladen. Es wurde nichts gesendet.',
              offer_price:
                'Vinted hat deinen Angebotspreis nicht bestätigt. Es wurde nichts gesendet.',
              unconfirmed:
                command.kind === 'offer'
                  ? 'Vinted konnte das Angebot nicht vorbereiten. Es wurde nichts gesendet.'
                  : 'Vinted konnte den Chat nicht öffnen. Es wurde nichts gesendet.',
            }[result.errorCode],
      );
    } catch (error) {
      this.issue.set(error instanceof VintedBuyerRateLimitError ? error.message : unknown);
    } finally {
      this.sending.set(false);
    }
  }
}
