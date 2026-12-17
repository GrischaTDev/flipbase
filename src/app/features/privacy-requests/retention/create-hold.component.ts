import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { DatePickerComponent } from '../../../shared/components/date-picker/date-picker.component';
import { FormFieldComponent } from '../../../shared/components/form-field/form-field.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { PrivacyRequestService, requestError } from '../privacy-request.service';
import { PrivacyCaseLink } from '../privacy-case-link';
import {
  holdTargets,
  holdReasons,
  optionsFor,
  positiveId,
  type HoldRequest,
} from '../privacy-contracts';
import { validUntil } from '../privacy-dates';

@Component({
  selector: 'app-create-privacy-hold',
  imports: [
    ButtonComponent,
    CustomSelectComponent,
    DatePickerComponent,
    FormFieldComponent,
    ModalShellComponent,
    ReactiveFormsModule,
    TextFieldComponent,
  ],
  templateUrl: './create-hold.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateHoldComponent {
  readonly archiveId = input<number | null>(null);
  readonly closed = output<void>();
  readonly created = output<void>();
  private readonly api = inject(PrivacyRequestService);
  private readonly link = new PrivacyCaseLink();
  private readonly toast = inject(ToastService);
  private readonly builder = inject(FormBuilder).nonNullable;
  protected readonly busy = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly targets = optionsFor(holdTargets);
  protected readonly reasons = optionsFor(holdReasons);
  protected readonly form = this.builder.group({
    kind: this.builder.control<HoldRequest['kind']>('ticket', Validators.required),
    reason: this.builder.control<HoldRequest['reason'] | null>(null, Validators.required),
    entity: ['', Validators.required],
    untilAt: this.builder.control<string | null>(null, Validators.required),
  });
  constructor() {
    effect((cleanup) => {
      const archiveId = this.archiveId();
      this.busy.set(true);
      this.loadError.set(null);
      let stale = false;
      cleanup(() => {
        stale = true;
      });
      void this.link
        .load()
        .then((row) => {
          if (stale) return;
          if (row) this.form.patchValue({ kind: 'account', entity: row.subjectId });
          else if (archiveId) this.form.patchValue({ kind: 'archive', entity: String(archiveId) });
        })
        .catch((error) => {
          if (!stale) this.loadError.set(requestError(error));
        })
        .finally(() => {
          if (!stale) this.busy.set(false);
        });
    });
  }
  protected get idError() {
    const { kind, entity } = this.form.getRawValue();
    if (!entity) return null;
    if (kind === 'account')
      return /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(entity.trim())
        ? null
        : 'Gib die gültige Konto-ID ein.';
    return positiveId(entity.trim()) ? null : 'Gib eine gültige Nummer ein.';
  }
  protected get dateError() {
    const value = this.form.controls.untilAt.value;
    return value && !validUntil(value) ? 'Wähle heute oder einen der nächsten 365 Tage.' : null;
  }
  protected get disabled() {
    return (
      this.busy() || !!this.loadError() || this.form.invalid || !!this.dateError || !!this.idError
    );
  }
  protected async save() {
    const { kind, reason, entity, untilAt } = this.form.getRawValue();
    if (this.disabled || !reason || !untilAt) return;
    this.busy.set(true);
    try {
      await this.api.request('hold', {
        kind,
        reason,
        entity: entity.trim().toLowerCase(),
        untilAt,
      });
      this.toast.success('Löschsperre angelegt.');
      this.created.emit();
    } catch (error) {
      this.toast.error('Löschsperre konnte nicht angelegt werden.', requestError(error));
    } finally {
      this.busy.set(false);
    }
  }
}
