import '@angular/compiler';
import { ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SetPasswordComponent } from './set-password.component';
import { AuthService } from '../../../core/services/auth.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { ThemeService } from '../../../core/services/theme.service';
import { TranslateService } from '@ngx-translate/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { By } from '@angular/platform-browser';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { TRANSLATIONS_DE } from '../../../core/i18n/translations';
import { BetaRegistrationProgressComponent } from '../../onboarding/components/beta-registration-progress/beta-registration-progress.component';
import { BetaRegistrationService } from '../services/beta-registration.service';
import { TeamInvitationService } from '../services/team-invitation.service';

beforeAll(async () => {
  const lookup: Record<string, string> = {
    'set-password.component.html': 'src/app/features/auth/set-password/set-password.component.html',
    'auth-page-layout.component.html':
      'src/app/features/auth/components/auth-page-layout/auth-page-layout.component.html',
    'custom-checkbox.component.html':
      'src/app/shared/components/custom-checkbox/custom-checkbox.component.html',
    'custom-checkbox.component.scss':
      'src/app/shared/components/custom-checkbox/custom-checkbox.component.scss',
    'button.component.html': 'src/app/shared/components/button/button.component.html',
    'button.component.scss': 'src/app/shared/components/button/button.component.scss',
    'text-field.component.html': 'src/app/shared/components/text-field/text-field.component.html',
    'text-field.component.scss': 'src/app/shared/components/text-field/text-field.component.scss',
    'terms-modal.component.html':
      'src/app/features/auth/components/terms-modal/terms-modal.component.html',
    'privacy-modal.component.html':
      'src/app/features/auth/components/privacy-modal/privacy-modal.component.html',
    'beta-registration-progress.component.html':
      'src/app/features/onboarding/components/beta-registration-progress/beta-registration-progress.component.html',
  };

  await ɵresolveComponentResources(async (url) => {
    const filename = url.split('/').pop()?.split('\\').pop() ?? url;
    const mapped = lookup[filename];
    if (mapped) {
      return readFile(resolve(mapped), 'utf8');
    }
    return '';
  });

  const progress = (
    BetaRegistrationProgressComponent as unknown as {
      ɵcmp: { inputs: Record<string, unknown>; declaredInputs: Record<string, string> };
    }
  ).ɵcmp;
  progress.inputs = { ...progress.inputs, step: ['step', 1, null] };
  progress.declaredInputs = { ...progress.declaredInputs, step: 'step' };

  for (const [component, names] of [
    [
      TextFieldComponent,
      [
        'id',
        'type',
        'size',
        'label',
        'prefixIcon',
        'revealable',
        'showPasswordLabel',
        'hidePasswordLabel',
        'placeholder',
        'error',
        'autocomplete',
      ],
    ],
    [ButtonComponent, ['type', 'variant', 'size', 'loading']],
  ] as const) {
    const metadata = (
      component as unknown as {
        ɵcmp: { inputs: Record<string, unknown>; declaredInputs: Record<string, string> };
      }
    ).ɵcmp;
    metadata.inputs = {
      ...metadata.inputs,
      ...Object.fromEntries(names.map((name) => [name, [name, 1, null]])),
    };
    metadata.declaredInputs = {
      ...metadata.declaredInputs,
      ...Object.fromEntries(names.map((name) => [name, name])),
    };
  }
});

describe('SetPasswordComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    sessionStorage.clear();
  });

  function createComponent(
    options: {
      isAuthenticated?: boolean;
      updateUserError?: Error | null;
      activationError?: Error | null;
      review?: boolean;
      method?: string;
      registrationCompleted?: boolean;
    } = {},
  ) {
    const updateUser = vi.fn().mockResolvedValue({
      data: { user: {} },
      error: options.updateUserError ?? null,
    });
    const fakeSupabase = {
      client: {
        auth: {
          updateUser,
          signOut: vi.fn().mockResolvedValue({ error: null }),
          signInWithPassword: vi.fn().mockResolvedValue({ data: {}, error: null }),
          getClaims: vi.fn().mockResolvedValue({
            data: { claims: { amr: [{ method: options.method ?? 'invite' }] } },
            error: null,
          }),
        },
      },
    };

    const fakeAuth = {
      sessionReady: Promise.resolve(),
      isAuthenticated: vi.fn().mockReturnValue(options.isAuthenticated ?? true),
      canAccessApp: vi.fn().mockReturnValue(options.isAuthenticated ?? true),
      changePassword: vi.fn().mockResolvedValue({ error: null, reportedBySyncStatus: false }),
      activatePendingBetaAccess: vi.fn().mockImplementation(async () => {
        if (options.activationError) throw options.activationError;
      }),
      currentUser: signal({
        id: 'u1',
        email: 'test@example.de',
        user_metadata: {
          first_name: 'Max',
          full_name: 'Max Mustermann',
          ...(options.registrationCompleted ? { beta_registration_completed: true } : {}),
        },
      }),
    };

    const fakeTheme = {
      isDark: signal(false),
      toggleTheme: vi.fn(),
    };

    const translate = (key: string) => {
      let value: unknown = TRANSLATIONS_DE;
      for (const segment of key.split('.')) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return key;
        value = (value as Readonly<Record<string, unknown>>)[segment];
      }
      return typeof value === 'string' ? value : key;
    };
    const fakeTranslate = {
      currentLang: () => 'de',
      use: vi.fn(),
      instant: translate,
      get: (key: string) => of(translate(key)),
      stream: (key: string) => of(translate(key)),
      translate: (key: string) => signal(translate(key)),
      onLangChange: of({ lang: 'de', translations: {} }),
      onTranslationChange: of({ lang: 'de', translations: {} }),
      onDefaultLangChange: of({ lang: 'de', translations: {} }),
    };

    const fakeRouter = {
      navigate: vi.fn().mockResolvedValue(true),
    };
    const registration = {
      inspect: vi.fn().mockResolvedValue({}),
      complete: vi.fn().mockResolvedValue({}),
    };
    const teamInvitations = {
      inspect: vi.fn().mockResolvedValue({ inviterName: 'Alex', role: 'accountant' }),
      accept: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      imports: [SetPasswordComponent],
      providers: [
        { provide: SupabaseService, useValue: fakeSupabase },
        { provide: AuthService, useValue: fakeAuth },
        { provide: ThemeService, useValue: fakeTheme },
        { provide: TranslateService, useValue: fakeTranslate },
        { provide: Router, useValue: fakeRouter },
        { provide: BetaRegistrationService, useValue: registration },
        { provide: TeamInvitationService, useValue: teamInvitations },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap(options.review ? { review: '1' } : {}) },
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(SetPasswordComponent);
    return {
      fixture,
      component: fixture.componentInstance,
      updateUser,
      activatePendingBetaAccess: fakeAuth.activatePendingBetaAccess,
      fakeRouter,
      changePassword: fakeAuth.changePassword,
      registration,
      teamInvitations,
      signOut: fakeSupabase.client.auth.signOut,
      signInWithPassword: fakeSupabase.client.auth.signInWithPassword,
    };
  }

  it('initialisiert das Formular mit leeren Werten und ungueltigem Status', () => {
    const { component } = createComponent();

    expect(component.form.valid).toBe(false);
    expect(component.form.controls.password.value).toBe('');
    expect(component.form.controls.confirmPassword.value).toBe('');
    expect(component.form.controls.acceptTerms.value).toBe(false);
  });

  it('verlangt für eine normale Sitzung das bisherige Passwort und nutzt die erneute Prüfung', async () => {
    const {
      fixture,
      component,
      updateUser,
      changePassword,
      activatePendingBetaAccess,
      fakeRouter,
    } = createComponent({ method: 'password' });
    await component.ngOnInit();
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('#set-password-accept-terms'),
    ).toBeNull();
    expect(component.form.controls.acceptTerms.value).toBe(false);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('app-beta-registration-progress')).toBeNull();
    expect(element.querySelector('h1')?.textContent?.trim()).toBe('Neues Passwort festlegen');
    expect(element.querySelector('#set-password-input')?.getAttribute('placeholder')).toBe(
      'Mindestens 10 Zeichen',
    );
    component.form.patchValue({ password: 'Test1234!', confirmPassword: 'Test1234!' });
    expect(component.isPasswordMatch).toBe(false);
    component.form.patchValue({
      password: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
    });
    await component.onSubmit();
    expect(changePassword).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
    component.form.controls.currentPassword.setValue('OldPassword123!');
    await component.onSubmit();
    expect(changePassword).toHaveBeenCalledWith('OldPassword123!', 'NewPassword123!');
    expect(activatePendingBetaAccess).not.toHaveBeenCalled();
    expect(fakeRouter.navigate).toHaveBeenCalledWith(['/dashboard']);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it.each(['invite', 'recovery', 'otp'])(
    'erhält die serverbestätigte %s-Passwortvergabe',
    async (method) => {
      const { component, updateUser, signOut, signInWithPassword } = createComponent({ method });
      await component.ngOnInit();
      component.form.patchValue({
        password: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
        acceptTerms: true,
      });
      await component.onSubmit();
      expect(component.isPasswordChange()).toBe(false);
      expect(updateUser).toHaveBeenCalledOnce();
      expect(updateUser).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            beta_terms_version: '2026-12-12',
            beta_terms_accepted_at: expect.any(String),
          }),
        }),
      );
      expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'test@example.de',
        password: 'NewPassword123!',
      });
      expect(updateUser.mock.invocationCallOrder[0]).toBeLessThan(
        signOut.mock.invocationCallOrder[0],
      );
      expect(signOut.mock.invocationCallOrder[0]).toBeLessThan(
        signInWithPassword.mock.invocationCallOrder[0],
      );
    },
  );

  it('zeigt einem registrierten Konto nach „Passwort vergessen“ nur das neue Passwort', async () => {
    const { fixture, component, updateUser, activatePendingBetaAccess, fakeRouter } =
      createComponent({ method: 'recovery', registrationCompleted: true });
    await component.ngOnInit();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(component.isPasswordReset()).toBe(true);
    expect(element.querySelector('h1')?.textContent?.trim()).toBe('Neues Passwort festlegen');
    expect(element.querySelector('#set-password-accept-terms')).toBeNull();
    expect(element.querySelector('app-beta-registration-progress')).toBeNull();

    component.form.patchValue({
      password: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
    });
    await component.onSubmit();
    expect(updateUser).toHaveBeenCalledOnce();
    expect(updateUser).toHaveBeenCalledWith({ password: 'NewPassword123!' });
    expect(activatePendingBetaAccess).not.toHaveBeenCalled();
    expect(fakeRouter.navigate).toHaveBeenCalledWith(['/dashboard']);
  });

  it('entfernt den Beta-Token vor der Prüfung aus der URL und behält ihn nur für den Abschluss im Speicher', async () => {
    history.replaceState(null, '', '#beta_token=test-secret&keep=1');
    const { component, registration } = createComponent();
    registration.inspect.mockImplementation(async () => {
      expect(window.location.hash).toBe('#keep=1');
      return {};
    });
    await component.ngOnInit();
    component.form.patchValue({
      password: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
      acceptTerms: true,
    });
    await component.onSubmit();
    expect(registration.inspect).toHaveBeenCalledWith('test-secret');
    expect(registration.complete).toHaveBeenCalledWith(
      'test-secret',
      'NewPassword123!',
      expect.any(String),
    );
    expect(window.location.href).not.toContain('test-secret');
    expect(sessionStorage.getItem('flipbase.betaRegistrationToken')).toBeNull();
  });

  it('nimmt eine Team-Einladung ohne Beta-Registrierung an und öffnet das Dashboard', async () => {
    sessionStorage.setItem('flipbase.betaRegistrationToken', 'old-beta-link');
    history.replaceState(null, '', '#team_token=team-secret');
    const { component, registration, teamInvitations, fakeRouter } = createComponent();
    await component.ngOnInit();
    expect(window.location.hash).toBe('');
    expect(component.teamInvitation()).toEqual({ inviter: 'Alex', role: 'Steuerberater' });
    component.form.patchValue({
      password: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
      acceptTerms: true,
    });
    await component.onSubmit();
    expect(teamInvitations.accept).toHaveBeenCalledWith('team-secret', 'NewPassword123!');
    expect(registration.complete).not.toHaveBeenCalled();
    expect(fakeRouter.navigate).toHaveBeenCalledWith(['/dashboard']);
    expect(sessionStorage.getItem('flipbase.teamInvitationToken')).toBeNull();
    expect(sessionStorage.getItem('flipbase.betaRegistrationToken')).toBeNull();
  });

  it('verwendet den neuen Registrierungslink auch nach einer offenen Team-Einladung', async () => {
    sessionStorage.setItem('flipbase.teamInvitationToken', 'old-team-link');
    history.replaceState(null, '', '#beta_token=fresh-beta-link');
    const { component, teamInvitations, registration } = createComponent();
    await component.ngOnInit();
    expect(registration.inspect).toHaveBeenCalledWith('fresh-beta-link');
    expect(teamInvitations.inspect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('flipbase.teamInvitationToken')).toBeNull();
  });

  it('zeigt einen ungültigen Team-Link wie einen abgelaufenen Link', async () => {
    history.replaceState(null, '', '#team_token=old-secret');
    const { component, teamInvitations } = createComponent();
    teamInvitations.inspect.mockRejectedValue(new Error('abgelaufen'));
    await component.ngOnInit();
    expect(component.isTokenInvalid()).toBe(true);
    expect(sessionStorage.getItem('flipbase.teamInvitationToken')).toBeNull();
  });

  it('zeigt nach dem Neuladen des Registrierungslinks kein Feld für das bisherige Passwort', async () => {
    history.replaceState(null, '', '#beta_token=reload-secret');
    const first = createComponent({ method: 'password' });
    await first.component.ngOnInit();
    expect(window.location.hash).toBe('');
    TestBed.resetTestingModule();

    const reloaded = createComponent({ method: 'password' });
    await reloaded.component.ngOnInit();
    expect(reloaded.component.isPasswordChange()).toBe(false);
    expect(reloaded.registration.inspect).toHaveBeenCalledWith('reload-secret');
  });

  it('erkennt ungleiche Passwoerter als Mismatch', () => {
    const { component } = createComponent();

    component.form.controls.password.setValue('SicheresPasswort123!');
    component.form.controls.confirmPassword.setValue('Ungleich123!');
    component.form.controls.acceptTerms.setValue(true);

    expect(component.form.hasError('passwordMismatch')).toBe(true);
    expect(component.form.valid).toBe(false);
  });

  it('akzeptiert uebereinstimmende Passwoerter mit akzeptierten AGB', () => {
    const { component } = createComponent();

    component.form.controls.password.setValue('SicheresPasswort123!');
    component.form.controls.confirmPassword.setValue('SicheresPasswort123!');
    component.form.controls.acceptTerms.setValue(true);

    expect(component.form.valid).toBe(true);
    expect(component.isPasswordMatch).toBe(true);
  });

  it('ruft updateUser beim Absenden auf', async () => {
    const { component, updateUser, activatePendingBetaAccess, fakeRouter } = createComponent();

    component.form.controls.password.setValue('SicheresPasswort123!');
    component.form.controls.confirmPassword.setValue('SicheresPasswort123!');
    component.form.controls.acceptTerms.setValue(true);

    await component.onSubmit();

    expect(updateUser).toHaveBeenCalledWith({
      password: 'SicheresPasswort123!',
      data: {
        beta_registration_completed: true,
        beta_terms_version: '2026-12-12',
        beta_terms_accepted_at: expect.any(String),
      },
    });
    expect(activatePendingBetaAccess).toHaveBeenCalledOnce();
    expect(fakeRouter.navigate).toHaveBeenCalledWith(['/onboarding/discord']);
  });

  it('laesst nach der Passwortvergabe ohne erneute Eingabe zu Discord zurueckkehren', async () => {
    const { component, updateUser, activatePendingBetaAccess, fakeRouter } = createComponent({
      review: true,
    });
    await component.ngOnInit();
    await component.onSubmit();

    expect(component.isReview()).toBe(true);
    expect(updateUser).not.toHaveBeenCalled();
    expect(activatePendingBetaAccess).not.toHaveBeenCalled();
    expect(fakeRouter.navigate).toHaveBeenCalledWith(['/onboarding/discord']);
  });

  it('zeigt einen Aktivierungsfehler und meldet noch keinen Erfolg', async () => {
    const { component, fakeRouter } = createComponent({
      activationError: new Error('Beta-Zugang konnte nicht gestartet werden.'),
    });

    component.form.controls.password.setValue('SicheresPasswort123!');
    component.form.controls.confirmPassword.setValue('SicheresPasswort123!');
    component.form.controls.acceptTerms.setValue(true);

    await component.onSubmit();

    expect(component.errorMessage()).toBe('Beta-Zugang konnte nicht gestartet werden.');
    expect(component.successMessage()).toBeNull();
    expect(component.isLoading()).toBe(false);
    expect(fakeRouter.navigate).not.toHaveBeenCalled();
  });

  it('markiert den Token als ungueltig wenn keine Sitzung vorhanden ist', async () => {
    const { component } = createComponent({ isAuthenticated: false });

    await component.ngOnInit();

    expect(component.isTokenInvalid()).toBe(true);
  });

  it('zeigt übersetzte Passworttexte und die gelbe Marken-Checkbox', async () => {
    const { fixture, component } = createComponent();
    component.form.controls.password.setValue('kurz');
    component.form.controls.password.markAsTouched();
    component.form.controls.confirmPassword.setValue('anders');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/gu, ' ') ?? '';
    const termsCheckbox = fixture.debugElement.query(By.directive(CustomCheckboxComponent))
      .componentInstance as CustomCheckboxComponent;

    expect(text).toContain('Passwort wiederholen');
    expect(text).not.toContain('Einrichtung');
    expect(text).toContain('Discord');
    expect(text).toContain('Sicherheitsstufe:');
    expect(text).not.toContain('AUTH.');
    expect(termsCheckbox.color()).toBe('brand');
  });
});
