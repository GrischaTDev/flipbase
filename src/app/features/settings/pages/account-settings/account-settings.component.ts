import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { LucideSave, LucideKeyRound, LucideLogOut, LucidePencil } from '@lucide/angular';
import { AuthService, ProfileUpdateResult } from '../../../../core/services/auth.service';
import { ProfileAvatarService } from '../../../../core/services/profile-avatar.service';
import { validateProfileAvatar } from '../../../../core/utils/profile-avatar-validation';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';

function passwordsMatch(control: AbstractControl): ValidationErrors | null {
  const newPassword = control.get('newPassword')?.value;
  const confirmPassword = control.get('confirmPassword')?.value;
  if (!newPassword || !confirmPassword) return null;
  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

@Component({
  selector: 'app-account-settings',
  imports: [
    ReactiveFormsModule,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    ModalShellComponent,
    TextFieldComponent,
  ],
  templateUrl: './account-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class AccountSettingsComponent {
  readonly saveIcon = LucideSave;
  readonly auth = inject(AuthService);
  readonly avatars = inject(ProfileAvatarService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);

  readonly keyIcon = LucideKeyRound;
  readonly logoutIcon = LucideLogOut;
  readonly editAvatarIcon = LucidePencil;
  private selectedAvatar: File | null = null;
  private selectedAvatarUserId: string | undefined;
  private editingUserId = this.auth.currentUser()?.id;
  private profileContextVersion = 0;
  private avatarSelectionVersion = 0;
  private readonly avatarPreviewUrl = signal<string | null>(null);
  readonly avatarUrl = computed(() => this.avatarPreviewUrl() ?? this.avatars.avatarUrl());
  readonly isPreparingAvatar = signal(false);
  readonly avatarError = signal<string | null>(null);

  readonly profileForm = new FormGroup({
    fullName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
  });
  readonly passwordForm = new FormGroup(
    {
      currentPassword: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      newPassword: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required, Validators.minLength(10)],
      }),
      confirmPassword: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required],
      }),
    },
    { validators: passwordsMatch },
  );

  readonly isSavingProfile = signal(false);
  readonly isSigningOutEverywhere = signal(false);
  readonly isPasswordModalOpen = signal(false);
  readonly isChangingPassword = signal(false);
  readonly passwordError = signal<string | null>(null);

  readonly accountEmail = computed(() => this.auth.currentUser()?.email ?? '—');
  readonly initials = computed(() => {
    const identity =
      this.auth.profile()?.full_name?.trim() ||
      this.auth.userName().trim() ||
      this.auth.currentUser()?.email?.split('@')[0]?.trim() ||
      '';
    const words = identity.split(/\s+/u).filter(Boolean).slice(0, 2);
    const letters = words
      .map((word) => Array.from(word)[0] ?? '')
      .join('')
      .toLocaleUpperCase('de-DE');
    return letters || '?';
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.avatarSelectionVersion++;
      this.clearAvatarPreview();
    });
    effect(() => {
      const userId = this.auth.currentUser()?.id;
      if (userId !== this.editingUserId) {
        this.editingUserId = userId;
        this.profileContextVersion++;
        this.avatarSelectionVersion++;
        this.selectedAvatar = null;
        this.selectedAvatarUserId = undefined;
        this.clearAvatarPreview();
        this.avatarError.set(null);
        this.isPreparingAvatar.set(false);
        this.profileForm.reset({ fullName: '' }, { overwriteDefaultValue: true });
      }
      const profile = this.auth.profile();
      if (profile && profile.id !== userId) return;
      const profileName = profile?.full_name?.trim() || this.auth.userName().trim();
      const control = this.profileForm.controls.fullName;
      if (profileName && control.pristine && control.value !== profileName) {
        control.reset(profileName, { emitEvent: false, overwriteDefaultValue: true });
      }
    });
  }

  async onAvatarSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.isSavingProfile()) return;
    const userId = this.auth.currentUser()?.id;
    if (!userId) return;
    const version = ++this.avatarSelectionVersion;
    this.isPreparingAvatar.set(true);
    this.avatarError.set(null);
    try {
      await validateProfileAvatar(file);
      if (
        version !== this.avatarSelectionVersion ||
        this.destroyRef.destroyed ||
        this.auth.currentUser()?.id !== userId
      )
        return;
      const url = URL.createObjectURL(file);
      this.clearAvatarPreview();
      this.selectedAvatar = file;
      this.selectedAvatarUserId = userId;
      this.avatarPreviewUrl.set(url);
    } catch (cause: unknown) {
      if (
        version === this.avatarSelectionVersion &&
        !this.destroyRef.destroyed &&
        this.auth.currentUser()?.id === userId
      ) {
        this.avatarError.set(
          cause instanceof Error ? cause.message : 'Das Profilbild konnte nicht gelesen werden.',
        );
      }
    } finally {
      if (version === this.avatarSelectionVersion) this.isPreparingAvatar.set(false);
    }
  }

  private clearAvatarPreview(): void {
    const url = this.avatarPreviewUrl();
    this.avatarPreviewUrl.set(null);
    if (url) URL.revokeObjectURL(url);
  }

  get canSaveProfile(): boolean {
    const name = this.profileForm.controls.fullName;
    return (
      !this.isSavingProfile() &&
      !this.isPreparingAvatar() &&
      this.profileForm.valid &&
      name.value.trim().length >= 2 &&
      (!!this.selectedAvatar || name.value.trim() !== name.defaultValue)
    );
  }

  async onSaveProfile(): Promise<void> {
    if (!this.canSaveProfile) return;
    const userId = this.auth.currentUser()?.id;
    if (this.selectedAvatar && this.selectedAvatarUserId !== userId) return;
    const contextVersion = this.profileContextVersion;
    this.isSavingProfile.set(true);
    let result: ProfileUpdateResult;
    try {
      const fullName = this.profileForm.getRawValue().fullName;
      result = this.selectedAvatar
        ? await this.avatars.saveProfile(fullName, this.selectedAvatar)
        : await this.auth.aktualisiereProfil(fullName);
    } catch (cause: unknown) {
      if (
        !this.destroyRef.destroyed &&
        this.auth.currentUser()?.id === userId &&
        contextVersion === this.profileContextVersion
      ) {
        this.toast.error(
          'Profil konnte nicht gespeichert werden.',
          cause instanceof Error ? cause.message : String(cause),
        );
      }
      return;
    } finally {
      this.isSavingProfile.set(false);
    }
    if (
      this.destroyRef.destroyed ||
      this.auth.currentUser()?.id !== userId ||
      contextVersion !== this.profileContextVersion
    )
      return;
    const { error, reportedBySyncStatus } = result;
    if (error) {
      if (!reportedBySyncStatus)
        this.toast.error('Profil konnte nicht gespeichert werden.', error.message);
      return;
    }

    this.selectedAvatar = null;
    this.selectedAvatarUserId = undefined;
    this.avatarError.set(null);
    this.clearAvatarPreview();

    const confirmedName =
      this.auth.profile()?.full_name?.trim() || this.profileForm.controls.fullName.value.trim();
    this.profileForm.controls.fullName.reset(confirmedName, {
      emitEvent: false,
      overwriteDefaultValue: true,
    });
    this.toast.success('Profil wurde gespeichert.');
  }

  openPasswordModal(): void {
    this.passwordForm.reset({
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    });
    this.passwordError.set(null);
    this.isPasswordModalOpen.set(true);
  }

  closePasswordModal(): void {
    if (this.isChangingPassword()) return;
    this.isPasswordModalOpen.set(false);
    this.passwordError.set(null);
    this.passwordForm.reset({
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    });
  }

  newPasswordError(): string | null {
    const control = this.passwordForm.controls.newPassword;
    if (!control.dirty && !control.touched) return null;
    if (control.hasError('required')) return 'Bitte gib ein neues Passwort ein.';
    if (control.hasError('minlength'))
      return 'Das neue Passwort muss mindestens 10 Zeichen lang sein.';
    return null;
  }

  confirmPasswordError(): string | null {
    const control = this.passwordForm.controls.confirmPassword;
    if (!control.dirty && !control.touched) return null;
    if (control.hasError('required')) return 'Bitte wiederhole das neue Passwort.';
    if (this.passwordForm.hasError('passwordMismatch')) return 'Passwörter stimmen nicht überein.';
    return null;
  }

  async onChangePassword(): Promise<void> {
    if (this.passwordForm.invalid || this.isChangingPassword()) {
      this.passwordForm.markAllAsTouched();
      return;
    }

    this.isChangingPassword.set(true);
    this.passwordError.set(null);
    const value = this.passwordForm.getRawValue();
    try {
      const result = await this.auth.changePassword(value.currentPassword, value.newPassword);
      if (result.error) {
        this.passwordError.set(result.error.message);
        return;
      }

      this.toast.success('Passwort wurde geändert.');
      this.isPasswordModalOpen.set(false);
      this.passwordForm.reset({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      });
    } finally {
      this.isChangingPassword.set(false);
    }
  }

  async onSignOutEverywhere(): Promise<void> {
    const confirmed = await this.dialog.frage({
      titel: 'Von allen Geräten abmelden?',
      text: 'Alle offenen Sitzungen werden beendet – auch auf deinem Handy und auf fremden Rechnern. Du musst dich überall neu anmelden.',
      bestaetigenText: 'Überall abmelden',
      gefahr: true,
    });
    if (!confirmed) return;
    this.isSigningOutEverywhere.set(true);
    try {
      await this.auth.abmeldenUeberall();
    } finally {
      this.isSigningOutEverywhere.set(false);
    }
  }
}
