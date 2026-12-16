import { FormControl, FormGroup, Validators } from '@angular/forms';
import { Sale } from '../../../../core/models/flipbase.models';
import { RestockAction, ReturnReason } from '../../../../core/models/return.models';

export function createSaleReturnForm() {
  return new FormGroup({
    reason: new FormControl<ReturnReason>('buyer_remorse', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    refundAmount: new FormControl<number>(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0.01)],
    }),
    isFullRefund: new FormControl<boolean>(true, { nonNullable: true }),
    restockAction: new FormControl<RestockAction>('restock_ready', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    notes: new FormControl<string>(''),
  });
}

export function isFreeSale(sale: Sale | null): boolean {
  return !!sale?.lines?.length && sale.lines.every((line) => line.position_kind === 'free');
}

export function remainingRefundAmount(sale: Sale | null): number {
  return Math.max(0, Number(((sale?.sale_price ?? 0) - (sale?.refund_amount ?? 0)).toFixed(2)));
}
