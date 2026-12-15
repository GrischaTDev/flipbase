import { LucideSave } from '@lucide/angular';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';

/** Mindestwerte, an denen der Deal-Rechner einen Einkauf misst. */
@Component({
  selector: 'app-deal-criteria-card',
  imports: [ReactiveFormsModule, ButtonComponent, CardComponent, NumberInputComponent],
  templateUrl: './deal-criteria-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class DealCriteriaCardComponent {
  readonly saveIcon = LucideSave;
  private readonly workspaceService = inject(WorkspaceService);
  private readonly toast = inject(ToastService);

  readonly editable = input(true);
  readonly isSaving = signal(false);
  readonly form = new FormGroup({
    minRoiPercent: new FormControl(30, { nonNullable: true, validators: [Validators.min(0)] }),
    minProfitAmount: new FormControl(15, { nonNullable: true, validators: [Validators.min(0)] }),
  });

  constructor() {
    effect(() => {
      const account = this.workspaceService.currentWorkspace();
      if (account && this.form.pristine)
        this.form.reset({
          minRoiPercent: account.min_roi_percent,
          minProfitAmount: account.min_profit_amount,
        });
    });
  }

  get canSave(): boolean {
    const account = this.workspaceService.currentWorkspace();
    const value = this.form.getRawValue();
    return (
      !!account &&
      this.editable() &&
      !this.isSaving() &&
      this.form.valid &&
      (value.minRoiPercent !== account.min_roi_percent ||
        value.minProfitAmount !== account.min_profit_amount)
    );
  }

  async save(): Promise<void> {
    const account = this.workspaceService.currentWorkspace();
    if (!account || !this.canSave) return;
    this.isSaving.set(true);
    const value = this.form.getRawValue();
    const { error } = await this.workspaceService.saveDealCriteria(account.id, {
      min_roi_percent: value.minRoiPercent,
      min_profit_amount: value.minProfitAmount,
    });
    this.isSaving.set(false);
    if (error) return;
    this.form.markAsPristine();
    this.toast.success('Deal-Kriterien wurden gespeichert.');
  }
}
