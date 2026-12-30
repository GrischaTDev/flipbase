import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../../../e2e/support/marketplace-rendering';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { VintedListingPriceDialogComponent } from './vinted-listing-price-dialog.component';

let restore: (() => void) | undefined;

beforeAll(async () => {
  restore = await prepareMarketplaceRendering([
    {
      type: VintedListingPriceDialogComponent,
      path: 'src/app/features/marketplaces/vinted/listings/components/vinted-listing-price-dialog/vinted-listing-price-dialog.component.ts',
    },
    {
      type: ModalShellComponent,
      path: 'src/app/shared/components/modal-shell/modal-shell.component.ts',
    },
    {
      type: NumberInputComponent,
      path: 'src/app/shared/components/number-input/number-input.component.ts',
    },
    {
      type: FormFieldComponent,
      path: 'src/app/shared/components/form-field/form-field.component.ts',
    },
    {
      type: ButtonComponent,
      path: 'src/app/shared/components/button/button.component.ts',
    },
  ]);
});

afterAll(() => restore?.());
afterEach(() => TestBed.resetTestingModule());

describe('VintedListingPriceDialogComponent', () => {
  function setup(initialPrice = 36.8) {
    TestBed.configureTestingModule({
      imports: [VintedListingPriceDialogComponent],
      providers: [{ provide: LOCALE_ID, useValue: 'de' }],
    });
    const form = new FormGroup({
      price: new FormControl<number | null>(initialPrice, [
        Validators.required,
        Validators.min(0.01),
        Validators.max(999999.99),
      ]),
    });
    const fixture = TestBed.createComponent(VintedListingPriceDialogComponent);
    fixture.componentRef.setInput('title', 'adidas T-Shirt Gr. M Herren Rot Marineblau');
    fixture.componentRef.setInput('currentPrice', initialPrice);
    fixture.componentRef.setInput('brand', 'adidas');
    fixture.componentRef.setInput('size', 'M');
    fixture.componentRef.setInput('accountLabel', '#4 Juna Winter');
    fixture.componentRef.setInput('form', form);
    fixture.detectChanges();
    return { fixture, form, root: fixture.nativeElement as HTMLElement };
  }

  it('zeigt den aktuellen Preis mit zwei Nachkommastellen in der Fokus-Bühne und im Artikelkopf', () => {
    const { root } = setup(36.8);
    const input = root.querySelector<HTMLInputElement>('input[role="spinbutton"]');
    expect(input?.value).toBe('36,80');
    expect(root.textContent).toContain('36,80 €');
    expect(root.textContent).toContain('adidas · M');
    expect(root.textContent).toContain('#4 Juna Winter');
    expect(root.querySelector('[data-price-delta="same"]')).not.toBeNull();
  });

  it('ändert den Preis über die ±1 € Stepper-Schaltflächen direkt um volle Euro-Schritte', () => {
    const { fixture, form, root } = setup(36.8);
    const minusOne = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Preis um 1 € senken"]',
    );
    const plusOne = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Preis um 1 € erhöhen"]',
    );
    expect(minusOne).toBeTruthy();
    expect(plusOne).toBeTruthy();

    minusOne!.click();
    fixture.detectChanges();
    const input = root.querySelector<HTMLInputElement>('input[role="spinbutton"]');
    expect(form.controls.price.value).toBe(35.8);
    expect(input?.value).toBe('35,80');
    expect(root.querySelector('[data-price-delta="down"]')?.textContent).toContain('−1,00 €');

    plusOne!.click();
    plusOne!.click();
    fixture.detectChanges();
    expect(form.controls.price.value).toBe(37.8);
    expect(input?.value).toBe('37,80');
    expect(root.querySelector('[data-price-delta="up"]')?.textContent).toContain('+1,00 €');
  });

  it('übernimmt Schnellanpassungen mit zwei Nachkommastellen und erlaubt das Zurücksetzen', () => {
    const { fixture, form, root } = setup(36.8);
    const minusTwo = Array.from(root.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('−2 €'),
    );
    expect(minusTwo).toBeTruthy();
    minusTwo!.click();
    fixture.detectChanges();

    expect(form.controls.price.value).toBe(34.8);
    const input = root.querySelector<HTMLInputElement>('input[role="spinbutton"]');
    expect(input?.value).toBe('34,80');
    const delta = root.querySelector('[data-price-delta="down"]');
    expect(delta?.textContent).toContain('−2,00 €');
    expect(delta?.textContent).toContain('36,80 €');

    const resetBtn = Array.from(root.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Zurücksetzen'),
    );
    expect(resetBtn).toBeTruthy();
    resetBtn!.click();
    fixture.detectChanges();
    expect(form.controls.price.value).toBe(36.8);
    expect(input?.value).toBe('36,80');
  });
});
