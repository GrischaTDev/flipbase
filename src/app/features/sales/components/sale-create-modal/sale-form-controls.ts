import { FormArray, FormControl, FormGroup, ValidatorFn, Validators } from '@angular/forms';
import { SaleCostCategory, ShippingMode } from '../../../../core/models/flipbase.models';
import { SaleTarget } from '../../../../core/models/sale-target.models';

export type SaleLineForm = FormGroup<{
  target: FormControl<string>;
  quantity: FormControl<number>;
  unitSalePrice: FormControl<number | null>;
}>;

export type AdditionalCostForm = FormGroup<{
  category: FormControl<SaleCostCategory>;
  description: FormControl<string>;
  amount: FormControl<number>;
}>;

export type ShippingFormMode = ShippingMode | 'unknown';

export function createSaleForm() {
  return new FormGroup({
    lines: new FormArray<SaleLineForm>([createLineForm()]),
    platform: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    saleDate: new FormControl(localToday(), {
      nonNullable: true,
      validators: [Validators.required],
    }),
    platformFee: new FormControl<number | null>(0, {
      nonNullable: true,
      validators: [Validators.min(0)],
    }),
    shippingCost: new FormControl<number | null>(0, {
      nonNullable: true,
      validators: [Validators.min(0)],
    }),
    shippingRevenue: new FormControl(0, { nonNullable: true, validators: [Validators.min(0)] }),
    shippingMode: new FormControl<ShippingFormMode>('pickup', { nonNullable: true }),
    additionalCosts: new FormArray<AdditionalCostForm>([]),
    packagingCost: new FormControl(0, { nonNullable: true }),
    otherCosts: new FormControl(0, { nonNullable: true }),
    externalOrderId: new FormControl('', { nonNullable: true }),
    buyerNotes: new FormControl('', { nonNullable: true }),
  });
}

export type SaleForm = ReturnType<typeof createSaleForm>;

export function createLineForm(): SaleLineForm {
  return new FormGroup({
    target: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    quantity: new FormControl(1, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)],
    }),
    unitSalePrice: new FormControl<number | null>(0, {
      validators: [Validators.required, Validators.min(0.01)],
    }),
  });
}
export function createAdditionalCostForm(
  value: Partial<{ category: SaleCostCategory; description: string; amount: number }> = {},
): AdditionalCostForm {
  return new FormGroup(
    {
      category: new FormControl<SaleCostCategory>(value.category ?? 'packaging', {
        nonNullable: true,
      }),
      description: new FormControl(value.description ?? '', { nonNullable: true }),
      amount: new FormControl(value.amount ?? 0, {
        nonNullable: true,
        validators: [Validators.required, Validators.min(0)],
      }),
    },
    { validators: otherCostDescriptionRequired() },
  );
}
function otherCostDescriptionRequired(): ValidatorFn {
  return (control) => {
    const value = control.value as { category?: SaleCostCategory; description?: string };
    return value.category === 'other' && !value.description?.trim()
      ? { otherCostDescriptionRequired: true }
      : null;
  };
}
export function targetValue(target: SaleTarget): string {
  return target.kind === 'catalog_product'
    ? `catalog:${target.catalogProductId}`
    : `inventory:${target.inventoryItemId}`;
}
export function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function isFreeLine(line: SaleLineForm): boolean {
  return line.controls.target.value.startsWith('free:');
}
export function freeTitle(line: SaleLineForm): string {
  return isFreeLine(line) ? line.controls.target.value.slice(5) : '';
}
