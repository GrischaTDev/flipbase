import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { NgOptimizedImage } from '@angular/common';
import { ThemeService } from '../../core/services/theme.service';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../shared/components/custom-select/custom-select.component';
import { DatePickerComponent } from '../../shared/components/date-picker/date-picker.component';
import { FormFieldComponent } from '../../shared/components/form-field/form-field.component';
import { TextFieldComponent } from '../../shared/components/text-field/text-field.component';
import {
  PublicCancellationService,
  type CancellationDeclaration,
} from './public-cancellation.service';

@Component({
  selector: 'app-public-cancellation',
  imports: [
    ReactiveFormsModule,
    NgOptimizedImage,
    ButtonComponent,
    CardComponent,
    CustomSelectComponent,
    DatePickerComponent,
    FormFieldComponent,
    TextFieldComponent,
  ],
  templateUrl: './public-cancellation.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block fb-admin' },
})
export class PublicCancellationComponent {
  private readonly cancellation = inject(PublicCancellationService);
  private readonly status = viewChild.required<ElementRef<HTMLElement>>('status');
  private lastSubmission?: { contents: string; requestId: string };

  constructor() {
    inject(ThemeService);
  }

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email, Validators.maxLength(254)],
    }),
    kind: new FormControl<CancellationDeclaration['kind']>('ordinary', { nonNullable: true }),
    contractDetails: new FormControl('', {
      nonNullable: true,
      validators: Validators.maxLength(300),
    }),
    reason: new FormControl('', { nonNullable: true, validators: Validators.maxLength(500) }),
    requestedEnd: new FormControl<string | null>(null),
  });
  readonly kinds = [
    { value: 'ordinary', label: 'Ordentlich' },
    { value: 'extraordinary', label: 'Außerordentlich' },
  ];
  readonly pending = signal(false);
  readonly failed = signal(false);
  readonly receipt = signal('');

  async submit(): Promise<void> {
    if (this.form.invalid || this.pending() || this.receipt()) return;
    const value = this.form.getRawValue();
    const declaration = {
      ...value,
      email: value.email.trim(),
      requestedEnd: value.requestedEnd ?? '',
    };
    const contents = JSON.stringify(declaration);
    if (this.lastSubmission?.contents !== contents)
      this.lastSubmission = { contents, requestId: crypto.randomUUID() };

    this.pending.set(true);
    this.failed.set(false);
    this.form.disable();
    try {
      this.receipt.set(
        await this.cancellation.submit({
          ...declaration,
          requestId: this.lastSubmission.requestId,
        }),
      );
    } catch {
      this.failed.set(true);
      this.form.enable();
    } finally {
      this.pending.set(false);
      this.status().nativeElement.focus();
    }
  }

  downloadReceipt(): void {
    const url = URL.createObjectURL(
      new Blob([this.receipt()], { type: 'text/plain;charset=utf-8' }),
    );
    const download = document.createElement('a');
    download.href = url;
    download.download = 'flipbase-kuendigung.txt';
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
