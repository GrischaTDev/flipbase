import { FormControl, FormGroup, FormRecord, Validators } from '@angular/forms';
import type { KleinanzeigenDraftInput } from '../../models/kleinanzeigen-transfer-mapping';

export class KleinanzeigenTransferForm {
  readonly shippingGroup = new FormControl('', { nonNullable: true });
  readonly attributes = new FormRecord<FormControl<string>>({});
  readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(65), Validators.pattern(/\S/u)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(4000), Validators.pattern(/\S/u)],
    }),
    price: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(0),
      Validators.max(99999999),
      Validators.pattern(/^\d+(?:\.\d{1,2})?$/u),
    ]),
    priceType: new FormControl<'FIXED' | 'NEGOTIABLE'>('NEGOTIABLE', { nonNullable: true }),
    shippingType: new FormControl<'pickup' | 'both'>('both', { nonNullable: true }),
    postalCode: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(/^\d{5}$/u)],
    }),
  });

  content(
    categoryId: string | null,
    schemaRevision: string | null,
    selectedShippingMethods: readonly string[],
  ): KleinanzeigenDraftInput {
    const value = this.form.getRawValue();
    const price = value.price;
    const cents = price === null ? null : Math.round(price * 100);
    const fields: Record<string, string> = { ...this.attributes.getRawValue() };
    if (
      value.shippingType === 'both' &&
      this.shippingGroup.value &&
      selectedShippingMethods.length
    ) {
      fields['ad-shipping-package-size'] = this.shippingGroup.value;
      fields['ad-shipping-options'] = JSON.stringify(selectedShippingMethods);
    }
    return {
      title: value.title,
      description: value.description,
      priceCents: cents,
      currency: 'EUR',
      priceType: value.priceType,
      shippingType: value.shippingType,
      shippingPriceCents: null,
      postalCode: value.postalCode.trim() || null,
      categoryId,
      categoryFields: fields,
      schemaRevision,
    };
  }
}
