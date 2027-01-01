import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { LucidePhone, LucideCheck } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import type { MarketplaceConnection } from '../../../../shared/models/marketplace.models';
import { VintedAccountPhoneStore } from '../../services/vinted-account-phone.store';

@Component({
  selector: 'app-vinted-account-phone',
  imports: [ButtonComponent, ModalShellComponent, ReactiveFormsModule, TextFieldComponent],
  templateUrl: './vinted-account-phone.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedAccountPhoneComponent {
  readonly account = input.required<MarketplaceConnection>();
  protected readonly store = inject(VintedAccountPhoneStore);
  protected readonly phoneIcon = LucidePhone;
  protected readonly checkIcon = LucideCheck;
  protected readonly form = new FormGroup({ phone: new FormControl('', { nonNullable: true }) });
  private readonly connectionId = computed(() => this.account().connectionId);
  protected readonly saved = computed(() =>
    this.store.phones.hasValue() ? (this.store.phones.value().get(this.connectionId()) ?? '') : '',
  );
  protected readonly dialog = linkedSignal({
    source: () => [this.store.owner(), this.connectionId()],
    computation: (): object | null => null,
  });
  protected readonly saving = signal(false);
  protected readonly failed = signal(false);
  private readonly inputValue = toSignal(this.form.controls.phone.valueChanges, {
    initialValue: '',
  });
  protected readonly number = computed(() =>
    this.inputValue()
      .trim()
      .replace(/[ ()-]/g, ''),
  );
  protected readonly invalid = computed(
    () => !!this.inputValue().trim() && !/^\+?\d{7,15}$/.test(this.number()),
  );
  protected readonly canSave = computed(
    () => !this.saving() && !this.invalid() && this.saved() !== this.number(),
  );

  protected open() {
    if (this.store.phones.error()) {
      this.store.phones.reload();
      return;
    }
    if (!this.store.phones.hasValue()) return;
    this.form.reset({ phone: this.saved() });
    this.failed.set(false);
    this.dialog.set({});
  }

  protected async save() {
    const dialog = this.dialog();
    if (!dialog || !this.canSave()) return;
    this.saving.set(true);
    this.form.disable({ emitEvent: false });
    this.failed.set(false);
    try {
      const success = await this.store.save(this.account(), this.number()).catch(() => false);
      if (this.dialog() !== dialog) return;
      if (success) this.dialog.set(null);
      else this.failed.set(true);
    } finally {
      this.form.enable({ emitEvent: false });
      this.saving.set(false);
    }
  }
}
