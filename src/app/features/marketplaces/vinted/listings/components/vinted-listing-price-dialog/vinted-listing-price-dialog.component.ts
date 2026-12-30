import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { ReactiveFormsModule, type FormControl, type FormGroup } from '@angular/forms';
import {
  LucideDynamicIcon,
  LucideMinus,
  LucidePlus,
  LucideRotateCcw,
  LucideTag,
  LucideTrendingDown,
  LucideTrendingUp,
} from '@lucide/angular';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';

interface QuickPriceAdjustment {
  readonly id: string;
  readonly label: string;
  readonly targetCents: number;
  readonly disabled: boolean;
  readonly active: boolean;
}

const currencyFormatter = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const percentFormatter = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

const minPriceCents = 1;
const maxPriceCents = 99_999_999;

function toCents(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

function formatEur(cents: number): string {
  return `${currencyFormatter.format(cents / 100)} €`;
}

@Component({
  selector: 'app-vinted-listing-price-dialog',
  imports: [
    ReactiveFormsModule,
    LucideDynamicIcon,
    ModalShellComponent,
    NumberInputComponent,
    ButtonComponent,
  ],
  templateUrl: './vinted-listing-price-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedListingPriceDialogComponent {
  readonly title = input.required<string>();
  readonly form = input.required<FormGroup<{ price: FormControl<number | null> }>>();
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly currentPrice = input<number | null>(null);
  readonly currency = input('EUR');
  readonly imageUrl = input<string | null>(null);
  readonly brand = input<string | null>(null);
  readonly size = input<string | null>(null);
  readonly accountLabel = input<string | null>(null);

  readonly closed = output<void>();
  readonly saved = output<void>();

  protected readonly priceIcon = LucideTag;
  protected readonly trendDownIcon = LucideTrendingDown;
  protected readonly trendUpIcon = LucideTrendingUp;
  protected readonly minusIcon = LucideMinus;
  protected readonly plusIcon = LucidePlus;
  protected readonly resetIcon = LucideRotateCcw;

  private readonly enteredPrice = signal<number | null>(null);

  constructor() {
    effect((onCleanup) => {
      const control = this.form().controls.price;
      this.enteredPrice.set(control.value);
      const subscription = control.valueChanges.subscribe((value) => {
        this.enteredPrice.set(value);
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }

  protected readonly currentPriceCents = computed(() => toCents(this.currentPrice()));

  protected readonly enteredPriceCents = computed(() => {
    const value = this.enteredPrice();
    if (value === null || !Number.isFinite(value) || value < 0.01 || value > 999999.99) return null;
    if (Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) return null;
    return Math.round(value * 100);
  });

  protected readonly currentPriceFormatted = computed(() => {
    const cents = this.currentPriceCents();
    return cents !== null ? formatEur(cents) : null;
  });

  protected readonly itemMetaLine = computed(() =>
    [this.brand(), this.size()]
      .map((part) => part?.trim() ?? '')
      .filter(Boolean)
      .join(' · '),
  );

  protected readonly priceDelta = computed(() => {
    const baseCents = this.currentPriceCents();
    const nextCents = this.enteredPriceCents();
    if (baseCents === null || nextCents === null) return null;
    const diffCents = nextCents - baseCents;
    const direction: 'down' | 'up' | 'same' =
      diffCents < 0 ? 'down' : diffCents > 0 ? 'up' : 'same';
    const percent = baseCents > 0 ? (Math.abs(diffCents) / baseCents) * 100 : 0;
    const sign = diffCents < 0 ? '−' : '+';
    return {
      direction,
      formattedDiff: `${sign}${formatEur(Math.abs(diffCents))}`,
      formattedPercent: `${sign}${percentFormatter.format(percent)} %`,
      formattedCurrent: formatEur(baseCents),
      formattedNext: formatEur(nextCents),
    };
  });

  protected readonly canStepDown = computed(() => {
    if (this.busy()) return false;
    const base = this.enteredPriceCents() ?? this.currentPriceCents();
    return base !== null && base > 100;
  });

  protected readonly canStepUp = computed(() => {
    if (this.busy()) return false;
    const base = this.enteredPriceCents() ?? this.currentPriceCents();
    return base !== null && base + 100 <= maxPriceCents;
  });

  protected readonly quickAdjustments = computed<readonly QuickPriceAdjustment[]>(() => {
    const baseCents = this.currentPriceCents();
    if (baseCents === null || baseCents <= 1) return [];
    const activeCents = this.enteredPriceCents();
    const specs = [
      { id: 'minus-2', label: '−2 €', targetCents: baseCents - 200 },
      { id: 'minus-5', label: '−5 €', targetCents: baseCents - 500 },
      { id: 'minus-10pct', label: '−10 %', targetCents: Math.round(baseCents * 0.9) },
      { id: 'minus-20pct', label: '−20 %', targetCents: Math.round(baseCents * 0.8) },
    ];
    return specs.map((spec) => ({
      ...spec,
      disabled: this.busy() || spec.targetCents < 100 || spec.targetCents === baseCents,
      active: activeCents !== null && activeCents === spec.targetCents,
    }));
  });

  protected readonly canResetPrice = computed(() => {
    const delta = this.priceDelta();
    return !!delta && delta.direction !== 'same' && !this.busy();
  });

  protected stepByEuro(deltaEuro: -1 | 1): void {
    if (this.busy()) return;
    const base = this.enteredPriceCents() ?? this.currentPriceCents();
    if (base === null) return;
    const next = Math.min(maxPriceCents, Math.max(minPriceCents, base + deltaEuro * 100));
    this.applyQuickPrice(next);
  }

  protected applyQuickPrice(targetCents: number): void {
    if (this.busy() || targetCents < minPriceCents || targetCents > maxPriceCents) return;
    const control = this.form().controls.price;
    control.setValue(targetCents / 100);
    control.markAsDirty();
  }

  protected resetToCurrentPrice(): void {
    const baseCents = this.currentPriceCents();
    if (this.busy() || baseCents === null) return;
    const control = this.form().controls.price;
    control.setValue(baseCents / 100);
    control.markAsPristine();
  }
}
