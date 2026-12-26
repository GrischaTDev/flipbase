import { FormFieldComponent } from '../form-field/form-field.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  forwardRef,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import {
  LucideDynamicIcon,
  LucideEye,
  LucideEyeOff,
  LucideIconInput,
  LucideX,
} from '@lucide/angular';

let nextUniqueId = 0;

export type TextFieldType = 'text' | 'email' | 'password' | 'search' | 'url' | 'tel' | 'time';

@Component({
  selector: 'app-text-field',
  imports: [LucideDynamicIcon, FormFieldComponent],
  templateUrl: './text-field.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => TextFieldComponent),
      multi: true,
    },
  ],
  host: {
    class: 'block w-full',
    '[attr.id]': 'null',
  },
})
export class TextFieldComponent implements ControlValueAccessor {
  readonly label = input<string>('');
  readonly labelHidden = input<boolean>(false);
  readonly placeholder = input<string>('');
  readonly type = input<TextFieldType>('text');
  readonly size = input<'default' | 'comfortable'>('default');
  readonly appearance = input<'default' | 'message' | 'composer'>('default');
  readonly revealable = input<boolean>(false);
  readonly showPasswordLabel = input<string>('Passwort anzeigen');
  readonly hidePasswordLabel = input<string>('Passwort verbergen');
  readonly multiline = input<boolean | number>(false);
  /** Mehrzeilige Felder wachsen mit ihrem Text, damit er ohne Scrollen vollständig sichtbar ist. */
  readonly autoGrow = input(false);
  readonly prefix = input<string>('');
  readonly suffix = input<string>('');
  readonly prefixIcon = input<LucideIconInput | null>(null);
  readonly clearable = input<boolean>(false);
  readonly tabularNumbers = input<boolean>(false);
  readonly error = input<string | null>(null);
  readonly helpText = input<string>('');
  readonly disabled = input<boolean>(false);
  readonly id = input<string>('');
  readonly ariaLabel = input<string>('');
  readonly ariaRequired = input<boolean | null>(null);
  readonly ariaDescribedby = input<string>('');
  readonly ariaInvalid = input<boolean | string | null>(null);
  readonly autocomplete = input<string>('off');
  readonly required = input<boolean>(false);
  readonly requiredIndicator = input(false);
  readonly maxLength = input<number | null>(null);

  readonly cleared = output<void>();

  readonly value = model<string>('');
  readonly isAccessorDisabled = signal<boolean>(false);
  readonly passwordVisible = signal(false);

  protected readonly clearIcon = LucideX;
  protected readonly eyeIcon = LucideEye;
  protected readonly eyeOffIcon = LucideEyeOff;
  protected readonly effectiveInputType = computed(() =>
    this.type() === 'password' && this.revealable() && this.passwordVisible()
      ? 'text'
      : this.type(),
  );

  private readonly generatedId = `fb-field-${++nextUniqueId}`;
  readonly fieldId = computed(() => this.id() || this.generatedId);
  readonly effectiveDisabled = computed(() => this.disabled() || this.isAccessorDisabled());

  protected readonly isTextarea = computed(() => Boolean(this.multiline()));
  protected readonly composer = computed(
    () => this.isTextarea() && this.appearance() === 'composer',
  );
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private textareaWidth = 0;
  protected readonly textareaRows = computed(() => {
    const multi = this.multiline();
    return typeof multi === 'number' ? multi : 3;
  });

  protected readonly inputClasses = computed(() => {
    if (this.composer()) {
      return (
        'min-h-8 max-h-28 min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-1.5 py-1.5 leading-5 outline-none ' +
        'placeholder:text-[color:var(--fb-control-placeholder)] disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:py-3'
      );
    }
    const base =
      'linear-input min-h-7 pointer-coarse:!min-h-11 w-full px-[var(--fb-field-padding-x)] text-body transition-colors outline-none ' +
      'disabled:cursor-not-allowed disabled:opacity-40';

    const numbers = this.tabularNumbers() ? 'tabular-nums' : '';
    const err = this.error() ? 'border-[var(--fb-field-error)]' : '';

    const pl = this.prefixIcon() ? 'pl-9' : this.prefix() ? 'pl-7' : '';
    const pr =
      this.clearable() || this.suffix() || this.revealable() ? 'pr-10 pointer-coarse:pr-12' : '';
    const size = this.size() === 'comfortable' ? '!min-h-10 pointer-coarse:!min-h-11' : '';

    const appearance =
      this.appearance() === 'message'
        ? '!min-h-10 max-h-40 resize-none !rounded-2xl !bg-fb-well py-2.5'
        : 'rounded-lg py-1';
    const growth = this.autoGrow() && this.isTextarea() ? 'resize-none overflow-hidden' : '';
    return [base, numbers, err, pl, pr, size, appearance, growth].filter(Boolean).join(' ');
  });

  constructor() {
    let resize: ResizeObserver | null = null;
    afterRenderEffect(() => {
      this.value();
      const area = this.isTextarea() ? this.host.nativeElement.querySelector('textarea') : null;
      resize?.disconnect();
      if (!area || !this.autoGrow()) return;
      this.fitTextarea(area);
      // Eine andere Breite bricht den Text neu um und verändert damit die nötige Höhe.
      if (typeof ResizeObserver !== 'function') return;
      resize ??= new ResizeObserver(([entry]) => {
        const target = entry?.target;
        if (target instanceof HTMLTextAreaElement && target.clientWidth !== this.textareaWidth)
          this.fitTextarea(target);
      });
      resize.observe(area);
    });
    inject(DestroyRef).onDestroy(() => resize?.disconnect());
  }

  private fitTextarea(area: HTMLTextAreaElement): void {
    area.style.height = 'auto';
    const border = area.offsetHeight - area.clientHeight;
    area.style.height = `${area.scrollHeight + border}px`;
    this.textareaWidth = area.clientWidth;
  }

  private onChange: (value: string) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  writeValue(obj: unknown): void {
    this.value.set(obj != null ? String(obj) : '');
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.isAccessorDisabled.set(isDisabled);
  }

  protected handleInput(event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.value.set(target.value);
    this.onChange(target.value);
  }

  protected handleBlur(): void {
    this.onTouched();
  }

  protected handleClear(): void {
    this.value.set('');
    this.onChange('');
    this.cleared.emit();
  }

  protected togglePasswordVisibility(): void {
    this.passwordVisible.update((visible) => !visible);
  }
}
