import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  LucideDynamicIcon,
  LucideSparkles as Sparkles,
  LucideLock as Lock,
  LucideCheckCircle2 as CheckCircle2,
  LucideAlertCircle as AlertCircle,
  LucideArrowLeft as ArrowLeft,
  LucideSun as Sun,
  LucideMoon as Moon,
} from '@lucide/angular';
import { BetaRegistrationService } from '../services/beta-registration.service';
import {
  TeamInvitationService,
  teamInvitationRoleLabel,
} from '../services/team-invitation.service';
import { AuthService } from '../../../core/services/auth.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { ThemeService } from '../../../core/services/theme.service';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { NgOptimizedImage } from '@angular/common';
import { environment } from '../../../../environments/environment';
import { legalVersion } from '../../../core/models/flipbase-legal-documents';
import { TermsModalComponent } from '../components/terms-modal/terms-modal.component';
import { PrivacyModalComponent } from '../components/privacy-modal/privacy-modal.component';
import { BetaRegistrationProgressComponent } from '../../onboarding/components/beta-registration-progress/beta-registration-progress.component';

import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../shared/components/segmented-choice/segmented-choice.component';
/** Validator to ensure password and confirmPassword match */
const passwordMatchValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const password = control.get('password')?.value;
  const confirmPassword = control.get('confirmPassword')?.value;
  if (!password || !confirmPassword) return null;
  return password === confirmPassword ? null : { passwordMismatch: true };
};

const BETA_TOKEN_STORAGE_KEY = 'flipbase.betaRegistrationToken';
const TEAM_TOKEN_STORAGE_KEY = 'flipbase.teamInvitationToken';

function readStoredToken(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storeToken(key: string, token: string | null): void {
  try {
    if (token) sessionStorage.setItem(key, token);
    else sessionStorage.removeItem(key);
  } catch {
    // Ohne Speicher bleibt nur der Link selbst gültig.
  }
}

function readStoredBetaToken(): string | null {
  return readStoredToken(BETA_TOKEN_STORAGE_KEY);
}

function storeBetaToken(token: string | null): void {
  storeToken(BETA_TOKEN_STORAGE_KEY, token);
}

/** Entfernt einen Link-Token aus der Adresse, damit er nicht im Verlauf bleibt. */
function removeHashParameter(name: string): void {
  const parameters = new URLSearchParams(window.location.hash.slice(1));
  parameters.delete(name);
  const remainingHash = parameters.toString();
  history.replaceState(
    history.state,
    '',
    window.location.pathname + window.location.search + (remainingHash ? `#${remainingHash}` : ''),
  );
}

@Component({
  selector: 'app-set-password',
  imports: [
    SegmentedChoiceComponent,
    ReactiveFormsModule,
    RouterLink,
    TranslatePipe,
    LucideDynamicIcon,
    CustomCheckboxComponent,
    ButtonComponent,
    TextFieldComponent,
    NgOptimizedImage,
    TermsModalComponent,
    PrivacyModalComponent,
    BetaRegistrationProgressComponent,
  ],
  templateUrl: './set-password.component.html',
  host: { class: 'block fb-admin' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetPasswordComponent implements OnInit {
  private readonly registration = inject(BetaRegistrationService);
  private readonly teamInvitations = inject(TeamInvitationService);
  private managedToken: string | null = null;
  private teamToken: string | null = null;
  private readonly requestId = crypto.randomUUID();
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly themeService = inject(ThemeService);
  private readonly translate = inject(TranslateService);

  readonly logoIcon = Sparkles;
  readonly lockIcon = Lock;
  readonly checkIcon = CheckCircle2;
  readonly alertIcon = AlertCircle;
  readonly arrowLeftIcon = ArrowLeft;
  readonly sunIcon = Sun;
  readonly moonIcon = Moon;

  readonly landingUrl = environment.landingUrl;
  readonly languageOptions: readonly SegmentedChoiceOption<string>[] = [
    { value: 'de', label: 'DE' },
    { value: 'en', label: 'EN' },
  ];
  readonly currentLanguage = signal<string>(this.translate.currentLang() || 'de');

  readonly showTermsModal = signal<boolean>(false);
  readonly showPrivacyModal = signal<boolean>(false);

  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  readonly isTokenInvalid = signal<boolean>(false);
  readonly isReview = signal(false);
  readonly isPasswordChange = signal(false);
  /** Ein Rücksetz-Link eines bereits registrierten Kontos statt einer Ersteinrichtung. */
  readonly isPasswordReset = signal(false);
  /** Einladung in ein bestehendes Team statt eigener Beta-Registrierung. */
  readonly teamInvitation = signal<{ inviter: string; role: string } | null>(null);
  readonly isStandalonePasswordUpdate = computed(
    () => this.isPasswordReset() || (this.isPasswordChange() && !this.isReview()),
  );
  readonly requiresTerms = computed(
    () => !this.isPasswordChange() && !this.isPasswordReset() && !this.isReview(),
  );

  readonly greetingName = computed<string>(() => {
    const user = this.authService.currentUser();
    const firstName = user?.user_metadata?.['first_name'];
    const fullName = user?.user_metadata?.['full_name'];
    return (firstName || fullName || '').trim();
  });

  readonly form = new FormGroup(
    {
      currentPassword: new FormControl('', { nonNullable: true }),
      password: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required, Validators.minLength(8)],
      }),
      confirmPassword: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      acceptTerms: new FormControl(false, {
        nonNullable: true,
        validators: [Validators.requiredTrue],
      }),
    },
    { validators: [passwordMatchValidator] },
  );

  readonly passwordValue = signal<string>('');

  readonly passwordStrength = computed<{
    score: number;
    labelKey: string;
    colorClass: string;
    widthClass: string;
  }>(() => {
    const val = this.passwordValue();
    if (!val || val.length < 4) {
      return { score: 0, labelKey: '', colorClass: 'bg-transparent', widthClass: 'w-0' };
    }

    let score = 0;
    if (val.length >= (this.isPasswordChange() ? 10 : 8)) score++;
    if (/[a-z]/.test(val) && /[A-Z]/.test(val)) score++;
    if (/\d/.test(val) || /[^A-Za-z0-9]/.test(val)) score++;

    if (score <= 1) {
      return {
        score: 1,
        labelKey: 'AUTH.PASSWORD_STRENGTH_WEAK',
        colorClass: 'bg-fb-critical',
        widthClass: 'w-1/3',
      };
    }
    if (score === 2) {
      return {
        score: 2,
        labelKey: 'AUTH.PASSWORD_STRENGTH_MEDIUM',
        colorClass: 'bg-fb-info',
        widthClass: 'w-2/3',
      };
    }
    return {
      score: 3,
      labelKey: 'AUTH.PASSWORD_STRENGTH_STRONG',
      colorClass: 'bg-fb-success',
      widthClass: 'w-full',
    };
  });

  constructor() {
    this.form.controls.password.valueChanges.subscribe((val) => {
      this.passwordValue.set(val || '');
    });
  }

  async ngOnInit(): Promise<void> {
    const reviewing = this.route.snapshot.queryParamMap.get('review') === '1';
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const hashToken = hash.get('beta_token');
    const teamLink = hash.get('team_token');
    // Ein neuer Link ersetzt den im selben Tab zwischengespeicherten Ablauf.
    if (hashToken || teamLink || hash.has('access_token') || hash.has('error')) {
      storeToken(TEAM_TOKEN_STORAGE_KEY, null);
      storeBetaToken(null);
    }
    const teamToken = teamLink ?? (reviewing ? null : readStoredToken(TEAM_TOKEN_STORAGE_KEY));
    if (teamToken) {
      this.teamToken = teamToken;
      storeToken(TEAM_TOKEN_STORAGE_KEY, teamToken);
      removeHashParameter('team_token');
      try {
        const preview = await this.teamInvitations.inspect(teamToken);
        this.teamInvitation.set({
          inviter: preview.inviterName ?? 'Jemand',
          role: teamInvitationRoleLabel(preview.role),
        });
      } catch {
        storeToken(TEAM_TOKEN_STORAGE_KEY, null);
        this.isTokenInvalid.set(true);
      }
      return;
    }
    // Der Link-Token verschwindet nach dem ersten Laden aus der Adresse. Ohne diese Sicherung
    // hielte ein Neuladen eine bestehende Sitzung für eine Passwortänderung.
    const token = hashToken ?? (reviewing ? null : readStoredBetaToken());
    if (token) {
      this.managedToken = token;
      storeBetaToken(token);
      removeHashParameter('beta_token');
      try {
        await this.registration.inspect(token);
      } catch {
        storeBetaToken(null);
        this.isTokenInvalid.set(true);
      }
      return;
    }
    await this.authService.sessionReady;
    let isVerifiedPasswordSetup = false;
    if (this.authService.canAccessApp()) {
      const { data, error } = await this.supabase.client.auth.getClaims();
      const methods: unknown = data?.claims.amr;
      // GoTrue kennzeichnet auch bestätigte Einladungs- und Recovery-Links als OTP.
      isVerifiedPasswordSetup =
        !error &&
        Array.isArray(methods) &&
        methods.some(
          (method: unknown) =>
            method !== null &&
            typeof method === 'object' &&
            'method' in method &&
            ['invite', 'recovery', 'otp'].includes(String(method.method)),
        );
    }
    // Diese Anzeige ersetzt nicht die serverseitige Prüfung des bisherigen Passworts.
    if (this.authService.canAccessApp() && !isVerifiedPasswordSetup) {
      this.isPasswordChange.set(true);
      this.form.controls.acceptTerms.disable();
      this.form.controls.currentPassword.addValidators(Validators.required);
      this.form.controls.password.addValidators(Validators.minLength(10));
      this.form.controls.currentPassword.updateValueAndValidity();
      this.form.controls.password.updateValueAndValidity();
    }
    const reviewingPassword = this.route.snapshot.queryParamMap.get('review') === '1';
    if (reviewingPassword && this.authService.canAccessApp()) {
      this.isReview.set(true);
      this.form.controls.acceptTerms.disable();
      return;
    }

    // Wer die Registrierung schon abgeschlossen hat, kommt hier nur über
    // „Passwort vergessen“ an. AGB wurden bereits bei der Ersteinrichtung bestätigt.
    if (
      isVerifiedPasswordSetup &&
      this.authService.currentUser()?.user_metadata?.['beta_registration_completed'] === true
    ) {
      this.isPasswordReset.set(true);
      this.form.controls.acceptTerms.disable();
    }

    // Pruefe ob ein Fehler in der URL-Hash steht (z.B. token expired)
    if (hash.has('error')) {
      this.isTokenInvalid.set(true);
      return;
    }

    // Nutzer muss authentifiziert sein (durch den Invite-Token via URL-Hash)
    if (!this.authService.isAuthenticated()) {
      // Kurze Verzoegerung, falls getSession noch verarbeitet wird
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (!this.authService.isAuthenticated()) {
        this.isTokenInvalid.set(true);
      }
    }
  }

  switchLanguage(lang: string): void {
    this.currentLanguage.set(lang);
    this.translate.use(lang);
  }

  get isPasswordMismatch(): boolean {
    return (
      this.form.hasError('passwordMismatch') &&
      this.form.controls.confirmPassword.touched &&
      this.form.controls.confirmPassword.value.length > 0
    );
  }

  get isPasswordMatch(): boolean {
    return (
      !this.form.hasError('passwordMismatch') &&
      this.form.controls.confirmPassword.value.length > 0 &&
      this.form.controls.password.valid
    );
  }

  get canSkipPasswordReview(): boolean {
    return (
      this.isReview() &&
      !this.form.controls.password.value &&
      !this.form.controls.confirmPassword.value
    );
  }

  async onSubmit(): Promise<void> {
    if (this.canSkipPasswordReview) {
      await this.router.navigate(['/onboarding/discord']);
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);

    const { password } = this.form.getRawValue();

    try {
      if (this.teamToken) {
        await this.teamInvitations.accept(this.teamToken, password);
        storeToken(TEAM_TOKEN_STORAGE_KEY, null);
        history.replaceState(null, '', window.location.pathname);
        await this.router.navigate(['/dashboard']);
        return;
      }
      if (this.managedToken) {
        await this.registration.complete(this.managedToken, password, this.requestId);
        storeBetaToken(null);
        history.replaceState(null, '', window.location.pathname);
        await this.router.navigate(['/onboarding/discord']);
        return;
      }
      const { error } = this.isPasswordChange()
        ? await this.authService.changePassword(this.form.controls.currentPassword.value, password)
        : await this.supabase.client.auth.updateUser({
            password,
            ...(this.requiresTerms()
              ? {
                  data: {
                    beta_registration_completed: true,
                    beta_terms_version: legalVersion,
                    beta_terms_accepted_at: new Date().toISOString(),
                  },
                }
              : {}),
          });

      if (error) {
        this.errorMessage.set(error.message);
        this.isLoading.set(false);
        return;
      }

      if (!this.isPasswordChange()) {
        const email = this.authService.currentUser()?.email;
        if (!email) throw new Error('Bitte melde Dich mit Deinem neuen Passwort an.');
        // Die verwendete Einladung/Recovery-Sitzung endet nach dem ersten Passwortsetzen.
        const { error: logoutError } = await this.supabase.client.auth.signOut({ scope: 'local' });
        if (logoutError) throw logoutError;
        const { error: loginError } = await this.supabase.client.auth.signInWithPassword({
          email,
          password,
        });
        if (loginError) throw loginError;
      }

      if (this.requiresTerms()) {
        await this.authService.activatePendingBetaAccess();
      }

      this.successMessage.set(this.translate.instant('AUTH.SET_PASSWORD_SUCCESS'));
      if (this.isStandalonePasswordUpdate()) {
        await this.router.navigate(['/dashboard']);
        return;
      }
      await this.router.navigate(['/onboarding/discord']);
    } catch (err: unknown) {
      this.errorMessage.set(
        err instanceof Error ? err.message : 'Passwort konnte nicht gespeichert werden.',
      );
      this.isLoading.set(false);
    }
  }
}
