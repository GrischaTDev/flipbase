import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideArrowRight } from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { FormFieldComponent } from '../../../../../../shared/components/form-field/form-field.component';

export function createMarketplaceRegistrationForm() {
  return new FormGroup({
    username: new FormControl('', {
      nonNullable: true,
      // Vinted verlangt Buchstaben und/oder Ziffern.
      validators: [
        Validators.required,
        Validators.maxLength(64),
        Validators.pattern(/^[\p{L}\p{N}]+$/u),
      ],
    }),
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email, Validators.maxLength(254)],
    }),
    password: new FormControl('', {
      nonNullable: true,
      // Vinted: mindestens 7 Zeichen, davon mindestens ein Buchstabe und eine Ziffer.
      validators: [
        Validators.required,
        Validators.minLength(7),
        Validators.maxLength(256),
        Validators.pattern(/^(?=.*\p{L})(?=.*\p{N}).+$/u),
      ],
    }),
    termsAccepted: new FormControl(false, {
      nonNullable: true,
      validators: [Validators.requiredTrue],
    }),
  });
}

@Component({
  selector: 'app-marketplace-registration-form',
  imports: [
    ButtonComponent,
    TextFieldComponent,
    CustomCheckboxComponent,
    FormFieldComponent,
    ReactiveFormsModule,
  ],
  templateUrl: './marketplace-registration-form.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class MarketplaceRegistrationFormComponent {
  readonly form = input.required<ReturnType<typeof createMarketplaceRegistrationForm>>();
  readonly registrationSubmitted = input.required<boolean>();
  readonly submitDisabled = input.required<boolean>();
  readonly registrationRequested = output<void>();
  readonly loginIcon = LucideArrowRight;
}
