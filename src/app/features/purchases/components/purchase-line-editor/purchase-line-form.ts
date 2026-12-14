import { FormControl, FormGroup, Validators } from '@angular/forms';
import type { ItemCondition, TrackingMode } from '../../../../core/models/flipbase.models';
import type { PurchaseLinePriceMode } from '../../../../core/models/purchase-costing.models';
import { normalizeGtin } from '../../../../shared/utils/gtin';

export interface PurchaseLineControls {
  positionKind: FormControl<'stock' | 'free'>;
  isPackage: FormControl<boolean>;
  draftId: FormControl<string>;
  catalogProductId: FormControl<string | null>;
  titleSnapshot: FormControl<string>;
  ean: FormControl<string | null>;
  lineKind: FormControl<TrackingMode>;
  orderedQuantity: FormControl<number>;
  condition: FormControl<ItemCondition>;
  priceMode: FormControl<PurchaseLinePriceMode>;
  unitPurchasePrice: FormControl<number | null>;
  lineTotal: FormControl<number | null>;
  estimatedMarketValue: FormControl<number | null>;
  structuralLocked: FormControl<boolean>;
}
export function createPurchaseLineForm(
  lineKind: TrackingMode,
  isMysteryPurchase: boolean,
): FormGroup<PurchaseLineControls> {
  const row = new FormGroup<PurchaseLineControls>({
    positionKind: new FormControl<'stock' | 'free'>('stock', { nonNullable: true }),
    isPackage: new FormControl(false, { nonNullable: true }),
    draftId: new FormControl(`draft-${crypto.randomUUID()}`, { nonNullable: true }),
    catalogProductId: new FormControl<string | null>(null, {
      validators: lineKind === 'quantity' ? [Validators.required] : [],
    }),
    titleSnapshot: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        (control) => (control.value.trim() ? null : { required: true }),
      ],
    }),
    ean: new FormControl<string | null>(null, {
      validators: [
        (control) => {
          const value = control.value?.trim() ?? '';
          return value && !normalizeGtin(value) ? { invalidGtin: true } : null;
        },
      ],
    }),
    lineKind: new FormControl<TrackingMode>(lineKind, { nonNullable: true }),
    orderedQuantity: new FormControl(1, {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.min(1),
        Validators.max(100000),
        (control) => (Number.isInteger(control.value) ? null : { integer: true }),
      ],
    }),
    condition: new FormControl<ItemCondition>('used', { nonNullable: true }),
    priceMode: new FormControl<PurchaseLinePriceMode>(
      isMysteryPurchase ? 'unpriced_mystery' : 'open',
      {
        nonNullable: true,
      },
    ),
    unitPurchasePrice: new FormControl<number | null>(null, {
      validators: [(control) => (validUnitPrice(control.value) ? null : { money: true })],
    }),
    lineTotal: new FormControl<number | null>(null, {
      validators: [(control) => (validMoney(control.value) ? null : { money: true })],
    }),
    estimatedMarketValue: new FormControl<number | null>(null, {
      validators: isMysteryPurchase ? [Validators.min(0)] : [],
    }),
    structuralLocked: new FormControl(false, { nonNullable: true }),
  });
  row.addValidators((control) => {
    const price: unknown = control.get('unitPurchasePrice')?.value;
    const quantity: unknown = control.get('orderedQuantity')?.value;
    return typeof price === 'number' &&
      typeof quantity === 'number' &&
      Math.round(price * quantity * 100) > 999999999999
      ? { totalTooLarge: true }
      : null;
  });
  return row;
}

export function configureLinePricing(
  row: FormGroup<PurchaseLineControls>,
  isMysteryPurchase: boolean,
): void {
  row.controls.priceMode.setValue(
    row.controls.unitPurchasePrice.value === null
      ? isMysteryPurchase
        ? 'unpriced_mystery'
        : 'open'
      : 'priced',
    {
      emitEvent: false,
    },
  );
  row.controls.unitPurchasePrice.setValidators([
    (control) => (validUnitPrice(control.value) ? null : { money: true }),
  ]);
  row.controls.lineTotal.setValidators([
    (control) => (validMoney(control.value) ? null : { money: true }),
  ]);
  row.controls.estimatedMarketValue.setValidators(isMysteryPurchase ? [Validators.min(0)] : []);
  if (!isMysteryPurchase) {
    row.controls.estimatedMarketValue.setValue(null, { emitEvent: false });
  }
  row.controls.unitPurchasePrice.updateValueAndValidity({ emitEvent: false });
  row.controls.lineTotal.updateValueAndValidity({ emitEvent: false });
  row.controls.estimatedMarketValue.updateValueAndValidity({ emitEvent: false });
}

export function validMoney(value: number | null): boolean {
  return (
    value === null ||
    (Number.isFinite(value) &&
      value >= 0 &&
      value <= 9999999999.99 &&
      Math.abs(value * 100 - Math.round(value * 100)) < 0.0001)
  );
}

export function validUnitPrice(value: number | null): boolean {
  return (
    value === null ||
    (Number.isFinite(value) &&
      value >= 0 &&
      value <= 9999999999.99 &&
      normalizeUnitPrice(value) === value)
  );
}

export function normalizeUnitPrice(value: number): number {
  return Number(value.toFixed(16));
}
