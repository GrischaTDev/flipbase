import '@angular/compiler';
import { signal, ɵresolveComponentResources } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { glob, readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { ProfileAvatarService } from '../../../../core/services/profile-avatar.service';
import { validateProfileAvatar } from '../../../../core/utils/profile-avatar-validation';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { ModalDialogDirective } from '../../../../shared/directives/modal-dialog.directive';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { AccountSettingsComponent } from './account-settings.component';

const profile = signal<{ id: string; full_name: string } | null>({
  id: 'user-1',
  full_name: 'Grischa Tänzer',
});
const currentUser = signal<{ id: string; email: string } | null>({
  id: 'user-1',
  email: 'test@test.de',
});
const updateProfile = vi.fn(async () => ({ error: null, reportedBySyncStatus: false }));
const savedAvatarUrl = signal<string | null>(null);
const saveProfileWithAvatar = vi.fn(
  async (): Promise<{ error: Error | null; reportedBySyncStatus: boolean }> => ({
    error: null,
    reportedBySyncStatus: false,
  }),
);
vi.mock('../../../../core/utils/profile-avatar-validation', () => ({
  validateProfileAvatar: vi.fn(async () => ({ extension: 'png' })),
}));
const changePassword = vi.fn(
  async (): Promise<{ error: Error | null; reportedBySyncStatus: boolean }> => ({
    error: null,
    reportedBySyncStatus: false,
  }),
);
const signOutEverywhere = vi.fn(async () => undefined);
const askForConfirmation = vi.fn(async () => false);
const toastSuccess = vi.fn();
const toastError = vi.fn();

interface AngularInputMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
  outputs: Record<string, string>;
}

const metadataSnapshots = new Map<unknown, AngularInputMetadata>();

function registerSignalInputs(component: unknown, inputNames: readonly string[]): void {
  const metadata = (component as { ɵcmp: AngularInputMetadata }).ɵcmp;
  metadataSnapshots.set(component, {
    inputs: metadata.inputs,
    declaredInputs: metadata.declaredInputs,
    outputs: metadata.outputs,
  });
  metadata.inputs = {
    ...metadata.inputs,
    ...Object.fromEntries(inputNames.map((name) => [name, [name, 1, null]])),
  };
  metadata.declaredInputs = {
    ...metadata.declaredInputs,
    ...Object.fromEntries(inputNames.map((name) => [name, name])),
  };
}

function registerOutput(component: unknown, outputName: string): void {
  const metadata = (component as { ɵcmp: AngularInputMetadata }).ɵcmp;
  metadata.outputs = { ...metadata.outputs, [outputName]: outputName };
}

beforeAll(async () => {
  await ɵresolveComponentResources(async (url) => {
    const fileName = url.replace(/^\.\//, '');
    const matches: string[] = [];
    for await (const match of glob(`src/app/**/${fileName}`)) matches.push(match);
    if (matches.length !== 1) throw new Error(`Test-Ressource nicht eindeutig: ${url}`);
    return readFile(matches[0], 'utf8');
  });

  registerSignalInputs(CardComponent, ['title', 'subtitle', 'padding', 'rounded']);
  registerSignalInputs(BadgeComponent, ['tone']);
  registerSignalInputs(ButtonComponent, [
    'variant',
    'size',
    'icon',
    'disabled',
    'loading',
    'type',
    'formId',
    'shape',
    'iconOnly',
    'ariaLabel',
    'title',
  ]);
  registerOutput(ButtonComponent, 'clicked');
  registerSignalInputs(ModalShellComponent, ['title', 'subtitle', 'size', 'presentation']);
  registerOutput(ModalShellComponent, 'closed');

  const modalDialogMetadata = (ModalDialogDirective as unknown as { ɵdir: AngularInputMetadata })
    .ɵdir;
  metadataSnapshots.set(ModalDialogDirective, {
    inputs: modalDialogMetadata.inputs,
    declaredInputs: modalDialogMetadata.declaredInputs,
    outputs: modalDialogMetadata.outputs,
  });
  modalDialogMetadata.inputs = {
    ...modalDialogMetadata.inputs,
    dialogTitel: ['dialogTitel', 1, null],
    schliesstBeiKlickAussen: ['schliesstBeiKlickAussen', 1, null],
  };
  modalDialogMetadata.declaredInputs = {
    ...modalDialogMetadata.declaredInputs,
    dialogTitel: 'dialogTitel',
    schliesstBeiKlickAussen: 'schliesstBeiKlickAussen',
  };
  modalDialogMetadata.outputs = {
    ...modalDialogMetadata.outputs,
    dialogClose: 'dialogClose',
  };

  registerSignalInputs(TextFieldComponent, [
    'id',
    'label',
    'type',
    'autocomplete',
    'required',
    'revealable',
    'error',
    'helpText',
  ]);
});

afterAll(() => {
  for (const [component, snapshot] of metadataSnapshots) {
    const metadata =
      component === ModalDialogDirective
        ? (component as unknown as { ɵdir: AngularInputMetadata }).ɵdir
        : (component as { ɵcmp: AngularInputMetadata }).ɵcmp;
    metadata.inputs = snapshot.inputs;
    metadata.declaredInputs = snapshot.declaredInputs;
    metadata.outputs = snapshot.outputs;
  }
  metadataSnapshots.clear();
});

beforeEach(() => {
  profile.set({ id: 'user-1', full_name: 'Grischa Tänzer' });
  currentUser.set({ id: 'user-1', email: 'test@test.de' });
  updateProfile.mockReset().mockResolvedValue({ error: null, reportedBySyncStatus: false });
  changePassword.mockReset().mockResolvedValue({ error: null, reportedBySyncStatus: false });
  signOutEverywhere.mockReset().mockResolvedValue(undefined);
  askForConfirmation.mockReset().mockResolvedValue(false);
  toastSuccess.mockReset();
  toastError.mockReset();
  savedAvatarUrl.set(null);
  saveProfileWithAvatar.mockReset().mockResolvedValue({ error: null, reportedBySyncStatus: false });
  vi.mocked(validateProfileAvatar).mockReset().mockResolvedValue({ extension: 'png' });
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:avatar-preview'),
      revokeObjectURL: vi.fn(),
    }),
  );

  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [AccountSettingsComponent],
    providers: [
      {
        provide: AuthService,
        useValue: {
          profile,
          currentUser,
          userName: () => profile()?.full_name || currentUser()?.email?.split('@')[0] || '',
          aktualisiereProfil: updateProfile,
          changePassword,
          abmeldenUeberall: signOutEverywhere,
        },
      },
      {
        provide: ProfileAvatarService,
        useValue: { avatarUrl: savedAvatarUrl, saveProfile: saveProfileWithAvatar },
      },
      {
        provide: ConfirmDialogService,
        useValue: { frage: askForConfirmation },
      },
      {
        provide: ToastService,
        useValue: { success: toastSuccess, error: toastError },
      },
    ],
  });
});

function createAccount() {
  const fixture = TestBed.createComponent(AccountSettingsComponent);
  fixture.detectChanges();
  return fixture;
}

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement {
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')].filter(
    (candidate) => candidate.textContent?.replace(/\s+/g, ' ').trim() === text,
  );
  const button = buttons.at(-1);
  if (!button) throw new Error(`Button „${text}“ nicht gefunden`);
  return button;
}

function inputByLabel(host: HTMLElement, labelText: string): HTMLInputElement {
  const label = [...host.querySelectorAll<HTMLLabelElement>('label')].find((candidate) =>
    candidate.textContent?.replace(/\s+/g, ' ').trim().startsWith(labelText),
  );
  const id = label?.getAttribute('for');
  const input = id ? host.querySelector<HTMLInputElement>(`#${id}`) : null;
  if (!input) throw new Error(`Feld „${labelText}“ nicht gefunden`);
  return input;
}

function setInput(host: HTMLElement, label: string, value: string): void {
  const input = inputByLabel(host, label);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('AccountSettingsComponent', () => {
  it('gliedert das Konto in Profil, Sicherheit und Sitzungen', () => {
    const fixture = createAccount();
    const host = fixture.nativeElement as HTMLElement;
    const sectionTitles = [...host.querySelectorAll('h2')].map((heading) =>
      heading.textContent?.replace(/\s+/g, ' ').trim(),
    );

    expect(sectionTitles).toEqual(['Profil', 'Sicherheit', 'Sitzungen']);
    expect(host.querySelectorAll('app-card')).toHaveLength(3);
    expect(host.querySelector('[data-account-avatar]')?.textContent?.trim()).toBe('GT');
    expect(host.textContent).toContain('test@test.de');
    expect(host.textContent).toContain('Dieser Browser');
    expect(host.textContent).toContain('Zwei-Faktor-Authentifizierung');
    expect(host.textContent).toContain('Noch nicht eingerichtet');

    for (const heading of host.querySelectorAll('h2')) {
      expect(heading.className).not.toMatch(/uppercase|tracking-wider/);
    }

    const primary = host.querySelector('app-button[variant="primary"]');
    const destructive = host.querySelector('app-button[variant="destructive"]');
    expect(primary?.textContent).toContain('Änderungen speichern');
    expect(destructive?.textContent).toContain('Von allen Geräten abmelden');
    expect(
      [...host.querySelectorAll('button, a')].some((element) =>
        element.textContent?.includes('Zwei-Faktor-Authentifizierung'),
      ),
    ).toBe(false);
  });

  it('aktualisiert ein unberührtes Profil, überschreibt aber keine laufende Eingabe', () => {
    const fixture = createAccount();
    const component = fixture.componentInstance;

    expect(component.profileForm.controls.fullName.value).toBe('Grischa Tänzer');

    profile.set({ id: 'user-1', full_name: 'Neuer Servername' });
    fixture.detectChanges();
    expect(component.profileForm.controls.fullName.value).toBe('Neuer Servername');

    component.profileForm.controls.fullName.setValue('Meine Eingabe');
    component.profileForm.controls.fullName.markAsDirty();
    profile.set({ id: 'user-1', full_name: 'Noch neuer Servername' });
    fixture.detectChanges();

    expect(component.profileForm.controls.fullName.value).toBe('Meine Eingabe');
  });

  it('speichert den Anzeigenamen über den bestehenden Profilweg', async () => {
    const fixture = createAccount();
    const component = fixture.componentInstance;

    component.profileForm.controls.fullName.setValue('Grischa T.');
    await component.onSaveProfile();

    expect(updateProfile).toHaveBeenCalledWith('Grischa T.');
    expect(toastSuccess).toHaveBeenCalledWith('Profil wurde gespeichert.');
  });

  it('öffnet die Bildauswahl über den Stift und speichert eine Auswahl erst mit dem Profil', async () => {
    const fixture = createAccount();
    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const openPicker = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    host.querySelector<HTMLButtonElement>('button[aria-label="Profilbild ändern"]')!.click();
    expect(openPicker).toHaveBeenCalledOnce();

    const file = new File(['photo'], 'profil.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await component.onAvatarSelected({ target: input } as unknown as Event);
    fixture.detectChanges();
    expect(host.querySelector<HTMLImageElement>('[data-account-avatar] img')?.src).toBe(
      'blob:avatar-preview',
    );
    expect(saveProfileWithAvatar).not.toHaveBeenCalled();
    expect(updateProfile).not.toHaveBeenCalled();

    savedAvatarUrl.set('blob:saved-avatar');
    await component.onSaveProfile();
    fixture.detectChanges();
    expect(saveProfileWithAvatar).toHaveBeenCalledWith('Grischa Tänzer', file);
    expect(host.querySelector<HTMLImageElement>('[data-account-avatar] img')?.src).toBe(
      'blob:saved-avatar',
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-preview');
  });

  it('behält nach Uploadfehler die Vorschau zum erneuten Speichern und verwirft sie beim Verlassen', async () => {
    saveProfileWithAvatar.mockResolvedValueOnce({
      error: new Error('Upload fehlgeschlagen'),
      reportedBySyncStatus: false,
    });
    const fixture = createAccount();
    const component = fixture.componentInstance;
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['photo'], 'profil.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await component.onAvatarSelected({ target: input } as unknown as Event);
    await component.onSaveProfile();

    expect(component.avatarUrl()).toBe('blob:avatar-preview');
    expect(toastError).toHaveBeenCalledWith(
      'Profil konnte nicht gespeichert werden.',
      'Upload fehlgeschlagen',
    );
    expect(component.isSavingProfile()).toBe(false);
    expect(toastSuccess).not.toHaveBeenCalled();
    fixture.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-preview');
  });

  it('verwirft eine Bildauswahl beim Kontowechsel und lädt sie nicht für das neue Konto hoch', async () => {
    const fixture = createAccount();
    const component = fixture.componentInstance;
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['photo'], 'profil.png', { type: 'image/png' })],
    });
    await component.onAvatarSelected({ target: input } as unknown as Event);
    currentUser.set({ id: 'user-2', email: 'neu@example.com' });
    profile.set({ id: 'user-2', full_name: 'Neues Konto' });
    fixture.detectChanges();
    expect(component.avatarUrl()).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-preview');
    expect(component.profileForm.controls.fullName.value).toBe('Neues Konto');
    await component.onSaveProfile();
    expect(saveProfileWithAvatar).not.toHaveBeenCalled();
    expect(updateProfile).toHaveBeenCalledWith('Neues Konto');
  });

  it('ignoriert eine laufende Bildprüfung und einen alten Speicherabschluss nach Kontowechsel', async () => {
    const fixture = createAccount();
    const component = fixture.componentInstance;
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    let finishValidation!: (value: { extension: 'png' }) => void;
    const pendingValidation = new Promise<{ extension: 'png' }>((resolve) => {
      finishValidation = resolve;
    });
    vi.mocked(validateProfileAvatar).mockReturnValueOnce(pendingValidation);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['photo'], 'profil.png', { type: 'image/png' })],
    });
    const selecting = component.onAvatarSelected({ target: input } as unknown as Event);
    currentUser.set({ id: 'user-2', email: 'neu@example.com' });
    profile.set({ id: 'user-2', full_name: 'Neues Konto' });
    fixture.detectChanges();
    finishValidation({ extension: 'png' });
    await selecting;
    expect(component.avatarUrl()).toBeNull();
    expect(component.isPreparingAvatar()).toBe(false);

    let finishSave!: (value: { error: null; reportedBySyncStatus: false }) => void;
    const pendingSave = new Promise<{ error: null; reportedBySyncStatus: false }>((resolve) => {
      finishSave = resolve;
    });
    updateProfile.mockReturnValueOnce(pendingSave);
    const saving = component.onSaveProfile();
    currentUser.set({ id: 'user-3', email: 'drittes@example.com' });
    profile.set({ id: 'user-3', full_name: 'Drittes Konto' });
    fixture.detectChanges();
    finishSave({ error: null, reportedBySyncStatus: false });
    await saving;
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(component.profileForm.controls.fullName.value).toBe('Drittes Konto');
  });

  it('behält bei abgebrochener oder ungültiger Bildauswahl das gespeicherte Bild', async () => {
    savedAvatarUrl.set('blob:saved-avatar');
    const fixture = createAccount();
    const component = fixture.componentInstance;
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    await component.onAvatarSelected({ target: input } as unknown as Event);
    expect(component.avatarUrl()).toBe('blob:saved-avatar');
    expect(validateProfileAvatar).not.toHaveBeenCalled();

    vi.mocked(validateProfileAvatar).mockRejectedValueOnce(
      new Error('Bitte verwende PNG, JPEG oder WebP.'),
    );
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['bad'], 'falsch.svg', { type: 'image/svg+xml' })],
    });
    await component.onAvatarSelected({ target: input } as unknown as Event);
    fixture.detectChanges();
    expect(component.avatarUrl()).toBe('blob:saved-avatar');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'PNG, JPEG oder WebP',
    );
    expect(saveProfileWithAvatar).not.toHaveBeenCalled();
  });

  it('öffnet einen zentrierten Passwortdialog mit drei passend ausgezeichneten Feldern', () => {
    const fixture = createAccount();
    const host = fixture.nativeElement as HTMLElement;

    buttonByText(host, 'Passwort ändern').click();
    fixture.detectChanges();

    const modal = host.querySelector('app-modal-shell');
    expect(modal).not.toBeNull();
    expect(modal?.getAttribute('presentation')).toBe('center');

    const current = inputByLabel(host, 'Aktuelles Passwort');
    const next = inputByLabel(host, 'Neues Passwort');
    const confirm = inputByLabel(host, 'Neues Passwort wiederholen');

    expect(current.autocomplete).toBe('current-password');
    expect(next.autocomplete).toBe('new-password');
    expect(confirm.autocomplete).toBe('new-password');
    expect(
      current.parentElement?.querySelector('button[aria-label="Passwort anzeigen"]'),
    ).not.toBeNull();
  });

  it('blockiert ein zu kurzes oder nicht übereinstimmendes neues Passwort', () => {
    const fixture = createAccount();
    const host = fixture.nativeElement as HTMLElement;

    buttonByText(host, 'Passwort ändern').click();
    fixture.detectChanges();

    setInput(host, 'Aktuelles Passwort', 'alt-passwort');
    setInput(host, 'Neues Passwort', 'zu-kurz');
    setInput(host, 'Neues Passwort wiederholen', 'zu-kurz');
    fixture.detectChanges();
    expect(buttonByText(host, 'Passwort ändern').disabled).toBe(true);

    setInput(host, 'Neues Passwort', 'neues-passwort-123');
    setInput(host, 'Neues Passwort wiederholen', 'anderes-passwort-123');
    fixture.detectChanges();

    expect(buttonByText(host, 'Passwort ändern').disabled).toBe(true);
    expect(host.textContent).toContain('Passwörter stimmen nicht überein');
  });

  it('behält bei einem Auth-Fehler Dialog und Eingaben und zeigt die Fehlermeldung', async () => {
    changePassword.mockResolvedValueOnce({
      error: new Error('Das aktuelle Passwort ist nicht korrekt.'),
      reportedBySyncStatus: false,
    });
    const fixture = createAccount();
    const host = fixture.nativeElement as HTMLElement;

    buttonByText(host, 'Passwort ändern').click();
    fixture.detectChanges();
    setInput(host, 'Aktuelles Passwort', 'falsch');
    setInput(host, 'Neues Passwort', 'neues-passwort-123');
    setInput(host, 'Neues Passwort wiederholen', 'neues-passwort-123');
    fixture.detectChanges();

    buttonByText(host, 'Passwort ändern').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(changePassword).toHaveBeenCalledWith('falsch', 'neues-passwort-123');
    expect(host.querySelector('app-modal-shell')).not.toBeNull();
    expect(inputByLabel(host, 'Aktuelles Passwort').value).toBe('falsch');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Das aktuelle Passwort ist nicht korrekt.',
    );
  });

  it('schließt nach erfolgreicher Passwortänderung und bestätigt per Toast', async () => {
    const fixture = createAccount();
    const host = fixture.nativeElement as HTMLElement;

    buttonByText(host, 'Passwort ändern').click();
    fixture.detectChanges();
    setInput(host, 'Aktuelles Passwort', 'alt-passwort');
    setInput(host, 'Neues Passwort', 'neues-passwort-123');
    setInput(host, 'Neues Passwort wiederholen', 'neues-passwort-123');
    fixture.detectChanges();

    buttonByText(host, 'Passwort ändern').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(changePassword).toHaveBeenCalledWith('alt-passwort', 'neues-passwort-123');
    expect(host.querySelector('app-modal-shell')).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith('Passwort wurde geändert.');
  });

  it('meldet nur nach bestätigter Rückfrage auf allen Geräten ab', async () => {
    const fixture = createAccount();
    const component = fixture.componentInstance;

    askForConfirmation.mockResolvedValueOnce(false);
    await component.onSignOutEverywhere();
    expect(signOutEverywhere).not.toHaveBeenCalled();

    askForConfirmation.mockResolvedValueOnce(true);
    await component.onSignOutEverywhere();
    expect(signOutEverywhere).toHaveBeenCalledTimes(1);
  });

  it('hat geschlossen und mit Passwortdialog keine schwerwiegenden AXE-Befunde', async () => {
    const fixture = createAccount();
    const host = fixture.nativeElement as HTMLElement;

    let result = await axe.run(host, { rules: { 'color-contrast': { enabled: false } } });
    expect(
      result.violations.filter((violation) =>
        ['serious', 'critical'].includes(violation.impact ?? ''),
      ),
    ).toEqual([]);

    buttonByText(host, 'Passwort ändern').click();
    fixture.detectChanges();

    result = await axe.run(host, { rules: { 'color-contrast': { enabled: false } } });
    expect(
      result.violations.filter((violation) =>
        ['serious', 'critical'].includes(violation.impact ?? ''),
      ),
    ).toEqual([]);
  });
});
