import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import type { PrivacyCase } from '../privacy-contracts';
import { PrivacyRequestService, requestError } from '../privacy-request.service';

@Component({
  selector: 'app-erase-community',
  imports: [
    ButtonComponent,
    CustomCheckboxComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
  ],
  templateUrl: './erase-community.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EraseCommunityComponent {
  readonly request = input.required<PrivacyCase>();
  readonly closed = output<void>();
  readonly erased = output<void>();
  private readonly api = inject(PrivacyRequestService);
  private readonly toast = inject(ToastService);
  protected readonly busy = signal(false);
  protected readonly phrase = computed(() => 'LÖSCHEN ' + this.request().id);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    identity: [false, Validators.requiredTrue],
    scope: [false, Validators.requiredTrue],
    evidence: [false, Validators.requiredTrue],
    confirmation: ['', Validators.required],
  });
  protected get disabled() {
    const row = this.request();
    return (
      this.busy() ||
      !this.api.canErase(row) ||
      this.form.invalid ||
      this.form.controls.confirmation.value !== this.phrase()
    );
  }
  protected async erase() {
    if (this.disabled) return;
    this.busy.set(true);
    try {
      await this.api.request('erase_community', {
        id: this.request().id,
        verified: true,
        confirmation: this.form.controls.confirmation.value,
      });
      this.toast.success('Community-Löschlauf ausgeführt.');
      this.erased.emit();
    } catch (error) {
      this.toast.error('Löschlauf nicht bestätigt.', requestError(error));
    } finally {
      this.busy.set(false);
    }
  }
}
