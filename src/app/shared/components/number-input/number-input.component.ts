import { FormFieldComponent } from '../form-field/form-field.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  LOCALE_ID,
  model,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  ControlValueAccessor,
  FormControl,
  NG_VALUE_ACCESSOR,
  NG_VALIDATORS,
  ReactiveFormsModule,
  ValidationErrors,
  Validator,
} from '@angular/forms';

let nextUniqueId = 0;

/**
 * Einheitliches Zahlenfeld ohne sichtbare Hoch-/Runter-Schaltflächen.
 *
 * Der Eingabetext bleibt sprachabhängig und auch bei unfertigen Dezimalen erhalten.
 * Formular und Signal-Aufrufer erhalten weiterhin ausschließlich Zahlen oder null.
 */
@Component({
  selector: 'app-number-input',
  imports: [FormFieldComponent, ReactiveFormsModule],
  templateUrl: './number-input.component.html',
  styleUrl: './number-input.component.scss',
  host: {
    class: 'block',
    '[attr.id]': 'null',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => NumberInputComponent),
      multi: true,
    },
    {
      provide: NG_VALIDATORS,
      useExisting: forwardRef(() => NumberInputComponent),
      multi: true,
    },
  ],
})
export class NumberInputComponent implements ControlValueAccessor, Validator {
  readonly locale = inject(LOCALE_ID);
  private readonly decimalSeparator =
    new Intl.NumberFormat(this.locale).formatToParts(1.1).find((part) => part.type === 'decimal')
      ?.value ?? '.';
  readonly presentation = input<'default' | 'stepper' | 'hero'>('default');
  readonly label = input('');
  readonly helpText = input('');
  readonly error = input<string | null>(null);
  readonly value = model<number | null>(null);

  readonly placeholder = input<string>('');
  readonly step = input<number>(1);
  readonly min = input<number | null>(null);
  readonly max = input<number | null>(null);
  readonly unit = input<string>('');
  readonly id = input<string>('');
  readonly ariaLabel = input<string>('');
  readonly ariaDescribedby = input<string>('');
  readonly ariaInvalid = input<boolean | string | null>(null);
  readonly asCurrency = input<boolean>(false);
  readonly fixedDecimals = input<number | null>(null);
  readonly inputControl = new FormControl('', { nonNullable: true });
  readonly disabled = input<boolean>(false);
  /** Kompatibilität für bestehende Aufrufer; visuelle Stepper werden nicht mehr gerendert. */
  readonly showStepper = input(false);

  readonly isAccessorDisabled = signal<boolean>(false);

  private readonly generatedId = `fb-num-${++nextUniqueId}`;

  readonly effectiveId = computed(() => this.id() || this.generatedId);
  readonly effectiveDisabled = computed(() => this.disabled() || this.isAccessorDisabled());
  readonly heroInputText = signal('');
  readonly heroWidthCh = computed(() =>
    Math.max(5.5, Math.min(11, this.heroInputText().length + 1)),
  );

  readonly isAtMin = computed(() => {
    const minVal = this.min();
    return minVal !== null && (this.value() ?? 0) <= minVal;
  });

  readonly isAtMax = computed(() => {
    const maxVal = this.max();
    return maxVal !== null && (this.value() ?? 0) >= maxVal;
  });

  private onChange: (value: number | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;
  private onValidatorChange: () => void = () => undefined;
  private isUserEditing = false;

  constructor() {
    this.inputControl.valueChanges.pipe(takeUntilDestroyed()).subscribe((text) => {
      this.heroInputText.set(text);
      const amount = this.parseAmount(text);
      this.onChange(amount);
      this.value.set(amount);
    });
    effect(() => {
      const amount = this.value();
      this.asCurrency();
      this.fixedDecimals();
      const currentText = this.inputControl.value;
      // Numerisch gleiche Rückmeldungen dürfen Eingabetext und Cursor während der Eingabe nicht ersetzen.
      if (this.parseAmount(currentText) !== amount) {
        const formatted = this.formatAmount(amount);
        this.inputControl.setValue(formatted, { emitEvent: false });
        this.heroInputText.set(formatted);
      } else if (!this.isUserEditing && amount !== null) {
        const formatted = this.formatAmount(amount);
        if (currentText !== formatted) {
          this.inputControl.setValue(formatted, { emitEvent: false });
          this.heroInputText.set(formatted);
        }
      }
    });
    effect(() => {
      if (this.effectiveDisabled()) {
        this.inputControl.disable({ emitEvent: false });
      } else {
        this.inputControl.enable({ emitEvent: false });
      }
    });
    effect(() => {
      this.min();
      this.max();
      this.onValidatorChange();
    });
  }

  writeValue(val: number | null): void {
    this.isUserEditing = false;
    const formatted = this.formatAmount(val);
    this.inputControl.setValue(formatted, { emitEvent: false });
    this.heroInputText.set(formatted);
    this.value.set(val);
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.isAccessorDisabled.set(isDisabled);
  }

  validate(_control: AbstractControl): ValidationErrors | null {
    const amount = this.parseAmount(this.inputControl.value);
    if (amount === null) return this.inputControl.value.trim() ? { number: true } : null;
    const minimum = this.min();
    const maximum = this.max();
    if (minimum !== null && amount < minimum) return { min: { min: minimum, actual: amount } };
    if (maximum !== null && amount > maximum) return { max: { max: maximum, actual: amount } };
    return null;
  }

  registerOnValidatorChange(onChange: () => void): void {
    this.onValidatorChange = onChange;
  }

  handleInput(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || (event instanceof InputEvent && event.isComposing))
      return;
    this.isUserEditing = true;
    const normalized = input.value.replace(/[.,]/g, this.decimalSeparator);
    if (normalized === input.value) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const direction = input.selectionDirection;
    this.inputControl.setValue(normalized, { emitEvent: false });
    this.heroInputText.set(normalized);
    input.setSelectionRange(start, end, direction ?? undefined);
  }

  handleKeydown(event: KeyboardEvent): void {
    if (
      this.effectiveDisabled() ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (event.key === 'ArrowUp') this.increment();
    else this.decrement();
  }

  handleBlur(): void {
    this.isUserEditing = false;
    if (this.fixedDecimals() !== null || this.asCurrency()) {
      const amount = this.parseAmount(this.inputControl.value);
      if (amount !== null) {
        const formatted = this.formatAmount(amount);
        if (this.inputControl.value !== formatted) {
          this.inputControl.setValue(formatted, { emitEvent: false });
          this.heroInputText.set(formatted);
        }
      }
    }
    this.onTouched();
  }

  increment(): void {
    this.setValue(this.clamp((this.value() ?? 0) + this.step()));
  }

  decrement(): void {
    this.setValue(this.clamp((this.value() ?? 0) - this.step()));
  }

  private clamp(val: number): number {
    const stepVal = this.step();
    const decimalPlaces = (String(stepVal).split('.')[1] || '').length;
    let result = Number(val.toFixed(decimalPlaces));
    const minVal = this.min();
    const maxVal = this.max();
    if (minVal !== null) result = Math.max(minVal, result);
    if (maxVal !== null) result = Math.min(maxVal, result);
    return result;
  }

  private setValue(val: number | null): void {
    this.inputControl.setValue(this.formatAmount(val));
  }

  private parseAmount(text: string): number | null {
    const normalized = text.trim().replace(',', '.');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized)) return null;
    const amount = Number(normalized);
    return Number.isFinite(amount) ? amount : null;
  }

  private formatAmount(amount: number | null): string {
    if (amount === null || !Number.isFinite(amount)) return '';
    const decimals = this.fixedDecimals();
    if (decimals !== null) return amount.toFixed(decimals).replace('.', this.decimalSeparator);
    const text =
      this.asCurrency() &&
      !Number.isInteger(amount) &&
      Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6
        ? amount.toFixed(2)
        : String(amount);
    return text.replace('.', this.decimalSeparator);
  }
}
