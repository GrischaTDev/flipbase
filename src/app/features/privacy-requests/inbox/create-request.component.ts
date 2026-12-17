import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { optionsFor, rights, validBody, type PrivacyRight } from '../privacy-contracts';
import { PrivacyRequestService, requestError } from '../privacy-request.service';

@Component({
  selector: 'app-create-privacy-request',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './create-request.component.html',
})
export class CreateRequestComponent {
  readonly closed = output<void>();
  readonly created = output<number>();
  private readonly api = inject(PrivacyRequestService);
  private readonly toast = inject(ToastService);
  private readonly builder = inject(FormBuilder).nonNullable;
  protected readonly kinds = optionsFor(rights);
  protected readonly busy = signal(false);
  protected readonly form = this.builder.group({
    kind: this.builder.control<PrivacyRight>('access', Validators.required),
    body: ['', [Validators.required, Validators.maxLength(2000)]],
  });
  protected get disabled() {
    return this.busy() || this.form.invalid || !validBody(this.form.controls.body.value);
  }
  protected async submit() {
    if (this.disabled || this.api.admin) return;
    this.busy.set(true);
    try {
      const { kind, body } = this.form.getRawValue();
      const { id } = await this.api.request('create', { kind, body: body.trim() });
      this.toast.success('Anfrage DS-' + id + ' eingegangen.');
      this.created.emit(id);
    } catch (error) {
      this.toast.error('Anfrage konnte nicht gesendet werden.', requestError(error));
    } finally {
      this.busy.set(false);
    }
  }
}
