import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { TicketMessageService } from './ticket-message.service';
import { screenshotError, TicketScreenshotComponent } from './ticket-screenshot.component';

@Component({
  selector: 'app-create-ticket-dialog',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
    TicketScreenshotComponent,
  ],
  providers: [TicketMessageService],
  templateUrl: './create-ticket-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateTicketDialogComponent {
  private readonly messages = inject(TicketMessageService);
  private readonly toast = inject(ToastService);
  readonly created = output<number>();
  readonly closed = output<void>();
  protected readonly busy = signal(false);
  protected readonly file = signal<File | null>(null);
  protected readonly categories = [
    'Zahlung & Abo',
    'Gerät & Anmeldung',
    'Technisches Problem',
    'Sonstiges',
  ].map((value) => ({ value, label: value }));
  protected readonly form = inject(FormBuilder).nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(100), Validators.pattern(/\S/)]],
    category: ['Zahlung & Abo', Validators.required],
    body: ['', [Validators.required, Validators.maxLength(2000), Validators.pattern(/\S/)]],
  });
  protected get disabled() {
    return this.busy() || this.form.invalid || !!screenshotError(this.file());
  }
  protected async submit() {
    if (this.disabled) return;
    this.busy.set(true);
    const { title, body, category } = this.form.getRawValue();
    try {
      const id = await this.messages.submit(
        { title: title.trim(), category, admin: false },
        body.trim(),
        this.file(),
      );
      this.toast.success('FB-' + id + ' wurde erstellt.');
      this.created.emit(id);
    } catch (error) {
      this.toast.error(
        'Ticket konnte nicht erstellt werden.',
        error instanceof Error ? error.message : 'Bitte versuche es erneut.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
