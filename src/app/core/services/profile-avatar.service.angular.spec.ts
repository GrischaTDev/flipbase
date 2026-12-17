import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserProfile } from '../models/flipbase.models';
import { validateProfileAvatar } from '../utils/profile-avatar-validation';
import { AuthService, ProfileUpdateResult } from './auth.service';
import { ProfileAvatarService } from './profile-avatar.service';
import { SupabaseService } from './supabase.service';

vi.mock('../utils/profile-avatar-validation', () => ({
  validateProfileAvatar: vi.fn(async () => ({ extension: 'png' })),
}));

const userId = '11111111-1111-4111-8111-111111111111';
const previousPath = `${userId}/22222222-2222-4222-8222-222222222222.png`;
const file = () => new File(['image'], 'profil.png', { type: 'image/png' });
const createObjectURL = vi.fn(() => 'blob:saved-avatar');
const revokeObjectURL = vi.fn();

function setup(avatarPath: string | null = null) {
  const currentUser = signal<{ id: string } | null>({ id: userId });
  const profile = signal<UserProfile | null>({
    id: userId,
    email: 'test@flipbase.de',
    full_name: 'Grischa',
    avatar_url: avatarPath,
  });
  const download = vi.fn(async (): Promise<{ data: Blob | null; error: Error | null }> => ({
    data: new Blob(['image']),
    error: null,
  }));
  const upload = vi.fn(async (): Promise<{ error: Error | null }> => ({ error: null }));
  const remove = vi.fn(async () => ({ error: null }));
  const updateProfile = vi.fn(
    async (_name: string, _path: string): Promise<ProfileUpdateResult> => ({
      error: null,
      reportedBySyncStatus: false,
    }),
  );
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AuthService,
        useValue: { currentUser, profile, aktualisiereProfil: updateProfile },
      },
      {
        provide: SupabaseService,
        useValue: { client: { storage: { from: vi.fn(() => ({ download, upload, remove })) } } },
      },
    ],
  });
  const service = TestBed.inject(ProfileAvatarService);
  return { service, currentUser, profile, download, upload, remove, updateProfile };
}

async function settle() {
  TestBed.tick();
  await Promise.resolve();
  await Promise.resolve();
  TestBed.tick();
}

beforeEach(() => {
  vi.mocked(validateProfileAvatar).mockReset().mockResolvedValue({ extension: 'png' });
  createObjectURL.mockReset().mockReturnValue('blob:saved-avatar');
  revokeObjectURL.mockReset();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = createObjectURL;
      static override revokeObjectURL = revokeObjectURL;
    },
  );
});

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('ProfileAvatarService', () => {
  it('lädt nur eigene gültige Pfade und gibt die URL bei Abmeldung frei', async () => {
    const { service, download, currentUser } = setup(previousPath);
    await settle();
    expect(download).toHaveBeenCalledWith(previousPath);
    expect(service.avatarUrl()).toBe('blob:saved-avatar');
    currentUser.set(null);
    await settle();
    expect(service.avatarUrl()).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:saved-avatar');
  });

  it.each([
    null,
    'https://example.com/avatar.png',
    'other/22222222-2222-4222-8222-222222222222.png',
    `${userId}/../avatar.png`,
  ])('fragt keinen ungültigen oder fremden Pfad ab: %s', async (path) => {
    const { service, download } = setup(path);
    await settle();
    expect(download).not.toHaveBeenCalled();
    expect(service.avatarUrl()).toBeNull();
  });

  it('speichert Name und eindeutigen neuen Bildpfad zusammen und entfernt das vorherige Bild danach', async () => {
    const { service, upload, updateProfile, remove, profile } = setup(previousPath);
    await settle();
    const selected = file();
    updateProfile.mockImplementationOnce(async (name, path) => {
      profile.set({ ...profile()!, full_name: name, avatar_url: path });
      return { error: null, reportedBySyncStatus: false };
    });
    const result = await service.saveProfile('Grischa T.', selected);
    await settle();
    expect(result.error).toBeNull();
    const path = updateProfile.mock.calls[0][1];
    expect(path).toMatch(new RegExp(`^${userId}/[0-9a-f-]+\\.png$`));
    expect(upload).toHaveBeenCalledWith(path, selected, {
      contentType: 'image/png',
      upsert: false,
    });
    expect(remove).toHaveBeenCalledWith([previousPath]);
    expect(service.avatarUrl()).toBe('blob:saved-avatar');
    expect(upload.mock.invocationCallOrder[0]).toBeLessThan(
      updateProfile.mock.invocationCallOrder[0],
    );
    expect(updateProfile.mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[0],
    );
  });

  it('ändert das Profil bei fehlgeschlagenem Upload nicht', async () => {
    const { service, upload, updateProfile, remove } = setup(previousPath);
    upload.mockResolvedValueOnce({ error: new Error('Upload fehlgeschlagen') });
    const result = await service.saveProfile('Grischa', file());
    expect(result.error?.message).toContain('Upload fehlgeschlagen');
    expect(updateProfile).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('räumt bei Profilfehler nur das neue Bild auf und erhält die alte Darstellung', async () => {
    const { service, updateProfile, remove } = setup(previousPath);
    await settle();
    updateProfile.mockResolvedValueOnce({
      error: new Error('Profilfehler'),
      reportedBySyncStatus: true,
    });
    const result = await service.saveProfile('Grischa', file());
    const path = updateProfile.mock.calls[0][1];
    expect(result.error?.message).toBe('Profilfehler');
    expect(result.reportedBySyncStatus).toBe(true);
    expect(remove).toHaveBeenCalledExactlyOnceWith([path]);
    expect(service.avatarUrl()).toBe('blob:saved-avatar');
  });

  it('aktualisiert nach Nutzerwechsel während des Uploads kein anderes Profil', async () => {
    const { service, upload, updateProfile, currentUser, remove } = setup();
    upload.mockImplementationOnce(async () => {
      currentUser.set({ id: 'anderer-nutzer' });
      return { error: null };
    });
    const result = await service.saveProfile('Grischa', file());
    expect(result.error?.message).toContain('Anmeldung');
    expect(updateProfile).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();
  });

  it('ignoriert verspätete Downloads nach Abmeldung', async () => {
    const { service, currentUser, download } = setup(previousPath);
    let finishDownload!: (value: { data: Blob | null; error: Error | null }) => void;
    const pending = new Promise<{ data: Blob | null; error: Error | null }>((resolve) => {
      finishDownload = resolve;
    });
    download.mockReturnValueOnce(pending);
    TestBed.tick();
    currentUser.set(null);
    TestBed.tick();
    finishDownload({ data: new Blob(['image']), error: null });
    await settle();
    expect(service.avatarUrl()).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
