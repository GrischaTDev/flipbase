import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { validateProfileAvatar } from '../utils/profile-avatar-validation';
import { AuthService, ProfileUpdateResult } from './auth.service';
import { SupabaseService } from './supabase.service';
import { LoggerService } from './logger.service';

const PROFILE_AVATAR_BUCKET = 'profile-avatars';
const AVATAR_FILE_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/u;

function isOwnAvatarPath(path: string | null | undefined, userId: string): path is string {
  const [ownerId, fileName, extra] = path?.split('/') ?? [];
  return ownerId === userId && !extra && AVATAR_FILE_NAME.test(fileName ?? '');
}

@Injectable({ providedIn: 'root' })
export class ProfileAvatarService {
  private readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly logger = inject(LoggerService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private loadVersion = 0;
  private loadedPath: string | null = null;

  readonly avatarUrl = signal<string | null>(null);

  constructor() {
    effect(() => {
      const userId = this.auth.currentUser()?.id ?? '';
      const profile = this.auth.profile();
      const path = profile?.id === userId ? profile.avatar_url : null;
      void this.loadAvatar(userId, path);
    });
    this.destroyRef.onDestroy(() => {
      this.loadVersion++;
      this.replaceObjectUrl(null);
    });
  }

  async saveProfile(fullName: string, file: File): Promise<ProfileUpdateResult> {
    const userId = this.auth.currentUser()?.id;
    if (!userId) return this.failure('Nicht angemeldet.');
    if (!fullName.trim()) return this.failure('Der Name darf nicht leer sein.');

    let path: string | null = null;
    try {
      const { extension } = await validateProfileAvatar(file);
      if (this.auth.currentUser()?.id !== userId)
        return this.failure('Die Anmeldung hat sich geändert.');

      const previousPath = this.auth.profile()?.avatar_url;
      path = `${userId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await this.supabase.client.storage
        .from(PROFILE_AVATAR_BUCKET)
        .upload(path, file, {
          contentType: file.type,
          upsert: false,
        });
      if (error) return this.failure(error.message);
      if (this.auth.currentUser()?.id !== userId) {
        await this.removeUnusedAvatar(path);
        return this.failure('Die Anmeldung hat sich geändert.');
      }

      const result = await this.auth.aktualisiereProfil(fullName, path);
      if (result.error) {
        await this.removeUnusedAvatar(path);
        return result;
      }

      if (this.auth.currentUser()?.id === userId) {
        this.loadVersion++;
        this.loadedPath = path;
        this.replaceObjectUrl(URL.createObjectURL(file));
        if (isOwnAvatarPath(previousPath, userId) && previousPath !== path) {
          await this.removeUnusedAvatar(previousPath);
        }
      }
      return result;
    } catch (cause: unknown) {
      if (path) await this.removeUnusedAvatar(path);
      return this.failure(
        cause instanceof Error ? cause.message : 'Das Profilbild konnte nicht gespeichert werden.',
      );
    }
  }

  private async loadAvatar(userId: string, path: string | null | undefined): Promise<void> {
    if (path === this.loadedPath && this.avatarUrl()) return;
    const version = ++this.loadVersion;
    this.loadedPath = null;
    this.replaceObjectUrl(null);
    if (!userId || !isOwnAvatarPath(path, userId)) return;

    try {
      const { data, error } = await this.supabase.client.storage
        .from(PROFILE_AVATAR_BUCKET)
        .download(path);
      if (
        version !== this.loadVersion ||
        this.destroyRef.destroyed ||
        this.auth.currentUser()?.id !== userId
      )
        return;
      if (error || !data) return;
      this.loadedPath = path;
      this.replaceObjectUrl(URL.createObjectURL(data));
    } catch {
      // Initialen bleiben sichtbar, wenn das gespeicherte Bild vorübergehend nicht erreichbar ist.
    }
  }

  private replaceObjectUrl(url: string | null): void {
    const previousUrl = this.avatarUrl();
    this.avatarUrl.set(url);
    if (previousUrl) URL.revokeObjectURL(previousUrl);
  }

  private async removeUnusedAvatar(path: string): Promise<void> {
    try {
      const { error } = await this.supabase.client.storage
        .from(PROFILE_AVATAR_BUCKET)
        .remove([path]);
      if (error) this.logger?.warn('Altes Profilbild konnte nicht entfernt werden.', error);
    } catch (cause: unknown) {
      this.logger?.warn('Altes Profilbild konnte nicht entfernt werden.', cause);
    }
  }

  private failure(message: string): ProfileUpdateResult {
    return { error: new Error(message), reportedBySyncStatus: false };
  }
}
