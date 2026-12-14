import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { ReactiveFormsModule } from '@angular/forms';
import { LucideSparkles as Sparkles, LucideReceipt as Receipt } from '@lucide/angular';
import { Sale } from '../../../../core/models/flipbase.models';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { createSaleReturnForm, isFreeSale, remainingRefundAmount } from './sale-return-form';

@Component({
  selector: 'app-sale-return-modal',
  imports: [
    ReactiveFormsModule,
    CurrencyPipe,
    ModalShellComponent,
    ButtonComponent,
    CustomSelectComponent,
    SegmentedChoiceComponent,
    TextFieldComponent,
    NumberInputComponent,
  ],
  templateUrl: './sale-return-modal.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaleReturnModalComponent {
  readonly sale = input.required<Sale | null>();
  readonly title = input.required<string>();
  readonly form = input.required<ReturnType<typeof createSaleReturnForm>>();
  readonly isProcessingReturn = input.required<boolean>();
  readonly closed = output<void>();
  readonly submitted = output<void>();
  readonly isFreeSale = isFreeSale;
  readonly remainingRefundAmount = remainingRefundAmount;
  readonly reasonOptions: SelectOption<string>[] = [
    { value: 'buyer_remorse', label: 'Widerruf / Nichtgefallen (14 Tage Gesetz)' },
    { value: 'defective', label: 'Transportschaden / Defekt' },
    { value: 'not_as_described', label: 'Zustand weicht von Beschreibung ab' },
    { value: 'wrong_item', label: 'Falscher Artikel geliefert' },
    { value: 'lost_in_transit', label: 'Sendungsverlust bei Versanddienstleister' },
    { value: 'other', label: 'Sonstiges / Kulanz' },
  ];
  readonly sparklesIcon = Sparkles;
  readonly receiptIcon = Receipt;
  onRefundModeChange(isFull: boolean): void {
    this.form().patchValue({ isFullRefund: isFull });
    const sale = this.sale();
    if (isFull && sale) {
      this.form().patchValue({ refundAmount: this.remainingRefundAmount(sale) });
    }
  }
}
