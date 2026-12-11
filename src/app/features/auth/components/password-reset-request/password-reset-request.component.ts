import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import {
  LucideArrowLeft as ArrowLeft,
  LucideMail as Mail,
  LucideSend as Send,
} from '@lucide/angular';
import { AuthService } from '../../../../core/services/auth.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';

/** Fordert auf der Anmeldeseite einen Link zum Zurücksetzen des Passworts an. */
@Component({
  selector: 'app-password-reset-request',
  imports: [ReactiveFormsModule, TranslatePipe, ButtonComponent, TextFieldComponent],
  templateUrl: './password-reset-request.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PasswordResetRequestComponent implements OnInit {
  private readonly authService = inject(AuthService);

  readonly initialEmail = input('');
  readonly back = output<void>();

  readonly mailIcon = Mail;
  readonly sendIcon = Send;
  readonly backIcon = ArrowLeft;

  readonly isSending = signal(false);
  readonly isSent = signal(false);
  readonly errorMessage = signal<string | null>(null);

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });
  readonly email = this.form.controls.email;

  ngOnInit(): void {
    this.email.setValue(this.initialEmail());
  }

  async onSubmit(): Promise<void> {
    if (this.email.invalid) {
      this.email.markAsTouched();
      return;
    }
    this.isSending.set(true);
    this.errorMessage.set(null);
    const { error } = await this.authService.requestPasswordReset(this.email.value.trim());
    this.isSending.set(false);
    if (error) {
      this.errorMessage.set(error.message);
      return;
    }
    this.isSent.set(true);
  }
}
