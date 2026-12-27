import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  type OnInit,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import {
  favoriteOfferPriceAfterDiscount,
  validateFavoriteOfferPrice,
  hasForbiddenMessageCharacters,
} from '../../models/vinted-favorite-chat-draft';

export interface FavoriteOfferSubmission {
  readonly priceCents: number;
  readonly text: string;
}

const priceFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

/** Angebot an eine Person, die einen Artikel favorisiert hat. Vinted erhält es nach der Nachricht. */
@Component({
  selector: 'app-vinted-favorite-offer-dialog',
  templateUrl: './vinted-favorite-offer-dialog.component.html',
  imports: [
    ReactiveFormsModule,
    ButtonComponent,
    ModalShellComponent,
    NumberInputComponent,
    TextFieldComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedFavoriteOfferDialogComponent implements OnInit {
  readonly title = input.required<string>();
  readonly originalPriceCents = input.required<number>();
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly submitted = output<FavoriteOfferSubmission>();
  readonly closed = output<void>();

  readonly quickDiscounts = [10, 15, 20] as const;
  readonly price = new FormControl<number | null>(null);
  readonly message = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(2000)],
  });
  private readonly enteredPrice = toSignal(this.price.valueChanges, { initialValue: null });
  private readonly enteredMessage = toSignal(this.message.valueChanges, { initialValue: '' });

  readonly offerCents = computed(() =>
    validateFavoriteOfferPrice(this.enteredPrice(), this.originalPriceCents()),
  );
  readonly preview = computed(() => {
    const offer = this.offerCents();
    if (offer === null) return null;
    const discount = this.originalPriceCents() - offer;
    return {
      discount: this.formatPrice(discount),
      percent: Math.round((discount / this.originalPriceCents()) * 100),
    };
  });
  readonly priceError = computed(() =>
    this.enteredPrice() !== null && this.offerCents() === null
      ? `Mindestens ${this.formatPrice(Math.ceil(this.originalPriceCents() / 2))} und unter ${this.formatPrice(this.originalPriceCents())}.`
      : null,
  );
  readonly messageError = computed(() => {
    const text = this.enteredMessage();
    if (text.length > 2000) return 'Die Nachricht darf höchstens 2.000 Zeichen enthalten.';
    if (hasForbiddenMessageCharacters(text)) return 'Die Nachricht enthält ungültige Zeichen.';
    return null;
  });
  readonly canSubmit = computed(
    () =>
      this.offerCents() !== null && !!this.enteredMessage().trim() && this.messageError() === null,
  );

  ngOnInit(): void {
    this.applyDiscount(10);
    this.message.setValue(
      `Hallo! Danke, dass du „${this.title()}“ favorisiert hast. Ich habe dir ein Angebot geschickt.`,
    );
  }

  applyDiscount(percent: number): void {
    this.price.setValue(favoriteOfferPriceAfterDiscount(this.originalPriceCents(), percent) / 100);
  }

  isActiveDiscount(percent: number): boolean {
    return (
      this.offerCents() === favoriteOfferPriceAfterDiscount(this.originalPriceCents(), percent)
    );
  }

  formatPrice(cents: number): string {
    return priceFormat.format(cents / 100);
  }

  submit(): void {
    const priceCents = this.offerCents();
    const text = this.message.value;
    if (priceCents === null || !this.canSubmit() || this.busy()) return;
    this.submitted.emit({ priceCents, text });
  }
}
