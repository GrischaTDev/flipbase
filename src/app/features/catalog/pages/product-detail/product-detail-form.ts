import { FormControl, FormGroup, Validators } from '@angular/forms';
import { ItemCondition } from '../../../../core/models/flipbase.models';
import { normalizeGtin } from '../../../../shared/utils/gtin';

export function createProductForm() {
  return new FormGroup(
    {
      title: new FormControl('', {
        nonNullable: true,
        validators: [
          Validators.required,
          (control) => (control.value.trim() ? null : { required: true }),
        ],
      }),
      brandId: new FormControl<string | null>(null),
      model: new FormControl('', { nonNullable: true }),
      sku: new FormControl('', { nonNullable: true }),
      size: new FormControl('', { nonNullable: true }),
      color: new FormControl('', { nonNullable: true }),
      material: new FormControl('', { nonNullable: true }),
      ean: new FormControl('', {
        nonNullable: true,
        validators: [
          (control) =>
            control.value.trim() && !normalizeGtin(control.value) ? { gtin: true } : null,
        ],
      }),
      categoryId: new FormControl<string | null>(null),
      condition: new FormControl<ItemCondition | ''>('', { nonNullable: true }),
      conditionNotes: new FormControl('', { nonNullable: true }),
      description: new FormControl('', { nonNullable: true }),
      isPublicStore: new FormControl(false, { nonNullable: true }),
      listingPrice: new FormControl<number | null>(null),
      seoTitle: new FormControl('', { nonNullable: true, validators: Validators.maxLength(200) }),
      seoDescription: new FormControl('', {
        nonNullable: true,
        validators: Validators.maxLength(320),
      }),
      urlHandle: new FormControl('', {
        nonNullable: true,
        validators: [Validators.maxLength(120), Validators.pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)],
      }),
    },
    {
      validators: (control) => {
        const price = control.get('listingPrice')?.value;
        return control.get('isPublicStore')?.value && (!Number.isFinite(price) || price <= 0)
          ? { publicListingPrice: true }
          : null;
      },
    },
  );
}
