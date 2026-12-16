import { Validators } from '@angular/forms';
import { SaleTarget } from '../../../../core/models/sale-target.models';
import type { ExternalSaleEntryDraft } from '../../models/external-sale-entry.models';
import {
  SaleForm,
  SaleLineForm,
  createLineForm,
  createAdditionalCostForm,
  localToday,
  targetValue,
  isFreeLine,
  freeTitle,
} from './sale-form-controls';

export function hasConfirmedExternalCosts(form: SaleForm): boolean {
  const validAmount = (value: number | null) =>
    value !== null &&
    Number.isFinite(value) &&
    value >= 0 &&
    Number.isSafeInteger(Math.round(value * 100)) &&
    value <= 9999999999.99 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
  return (
    validAmount(form.controls.platformFee.value) &&
    validAmount(form.controls.shippingCost.value) &&
    form.controls.additionalCosts.controls.every((cost) => validAmount(cost.controls.amount.value))
  );
}
export function externalSourceMatches(
  form: SaleForm,
  draft: ExternalSaleEntryDraft,
  availableQuantity: (line: SaleLineForm) => number | null,
  targetForLine: (line: SaleLineForm) => SaleTarget | null,
): boolean {
  if (
    draft.lines.length === 0 ||
    draft.lines.length > 400 ||
    draft.lines.length !== form.controls.lines.length
  )
    return false;
  const raw = form.getRawValue();
  if (
    raw.platform !== draft.platform ||
    raw.saleDate !== draft.saleDate ||
    raw.externalOrderId !== draft.externalOrderId ||
    raw.shippingRevenue !== draft.shippingRevenue
  )
    return false;
  const targets = new Map<string, string>();
  return form.controls.lines.controls.every((line, index) => {
    const source = draft.lines[index];
    const value = line.getRawValue();
    const available = availableQuantity(line);
    if (
      !source.sourceLineId ||
      value.quantity !== source.quantity ||
      value.unitSalePrice !== source.unitSalePrice ||
      !Number.isSafeInteger(source.quantity) ||
      source.quantity < 1 ||
      source.unitSalePrice <= 0 ||
      (isFreeLine(line)
        ? freeTitle(line) !== source.title
        : !targetForLine(line) || available === null || available < value.quantity)
    )
      return false;
    const previous = targets.get(source.sourceLineId);
    if (previous && previous !== value.target) return false;
    targets.set(source.sourceLineId, value.target);
    return true;
  });
}
export function fillExternalSale(
  form: SaleForm,
  draft: ExternalSaleEntryDraft,
  previous: ExternalSaleEntryDraft | null,
): void {
  const compatible =
    previous?.externalOrderId === draft.externalOrderId && previous.platform === draft.platform;
  const selected = new Map<string, string>();
  if (compatible && previous)
    previous.lines.forEach((source, index) => {
      const value = form.controls.lines.controls[index]?.controls.target.value ?? '';
      if (selected.has(source.sourceLineId) && selected.get(source.sourceLineId) !== value)
        selected.set(source.sourceLineId, '');
      else if (!selected.has(source.sourceLineId)) selected.set(source.sourceLineId, value);
    });
  form.controls.lines.clear({ emitEvent: false });
  draft.lines.forEach((source) => {
    const line = createLineForm();
    line.setValue(
      {
        target: selected.has(source.sourceLineId)
          ? (selected.get(source.sourceLineId) ?? '')
          : source.positionKind === 'free'
            ? 'free:' + source.title
            : source.target
              ? targetValue(source.target)
              : '',
        quantity: source.quantity,
        unitSalePrice: source.unitSalePrice,
      },
      { emitEvent: false },
    );
    line.controls.quantity.disable({ emitEvent: false });
    line.controls.unitSalePrice.disable({ emitEvent: false });
    form.controls.lines.push(line, { emitEvent: false });
  });
  form.patchValue(
    {
      platform: draft.platform,
      saleDate: draft.saleDate,
      externalOrderId: draft.externalOrderId,
      shippingRevenue: draft.shippingRevenue,
    },
    { emitEvent: false },
  );
  for (const control of [
    form.controls.platform,
    form.controls.saleDate,
    form.controls.externalOrderId,
    form.controls.shippingRevenue,
  ])
    control.disable({ emitEvent: false });
  form.controls.platformFee.setValidators([Validators.required, Validators.min(0)]);
  form.controls.platformFee.enable({ emitEvent: false });
  form.controls.shippingCost.setValidators([Validators.required, Validators.min(0)]);
  form.controls.shippingCost.enable({ emitEvent: false });
  if (compatible && form.controls.platformFee.value === (previous?.platformFee ?? null)) {
    form.controls.platformFee.setValue(draft.platformFee ?? null, { emitEvent: false });
  }
  if (!compatible) {
    form.patchValue(
      {
        platformFee: draft.platformFee ?? null,
        shippingCost: draft.shippingCost ?? null,
        shippingMode: draft.shippingMode ?? 'unknown',
        buyerNotes: '',
      },
      { emitEvent: false },
    );
    form.controls.additionalCosts.clear({ emitEvent: false });
    for (const cost of draft.additionalCosts ?? [])
      form.controls.additionalCosts.push(
        createAdditionalCostForm({ ...cost, description: cost.description ?? '' }),
        { emitEvent: false },
      );
    form.markAsPristine();
  }
}
export function clearExternalSale(form: SaleForm): void {
  form.controls.platformFee.setValidators([Validators.min(0)]);
  form.controls.shippingCost.setValidators([Validators.min(0)]);
  for (const control of [
    form.controls.platform,
    form.controls.saleDate,
    form.controls.externalOrderId,
    form.controls.shippingRevenue,
  ])
    control.enable({ emitEvent: false });
  form.controls.lines.clear({ emitEvent: false });
  form.controls.lines.push(createLineForm(), { emitEvent: false });
  form.controls.additionalCosts.clear({ emitEvent: false });
  form.reset({
    platform: '',
    saleDate: localToday(),
    platformFee: 0,
    shippingCost: 0,
    shippingRevenue: 0,
    shippingMode: 'seller_arranged',
    externalOrderId: '',
    buyerNotes: '',
  });
}
