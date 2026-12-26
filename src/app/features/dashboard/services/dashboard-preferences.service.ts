import { Injectable, Signal, effect, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { DashboardRange } from '../../../core/models/flipbase.models';
import { DashboardPreferences, parseDashboardPreferences } from '../models/dashboard-preferences';

const defaultPreferences: DashboardPreferences = { range: 'year', platform: 'all' };

@Injectable({ providedIn: 'root' })
export class DashboardPreferencesService {
  private readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly preferencesState = signal<DashboardPreferences>(defaultPreferences);
  private readonly saveErrorState = signal<string | null>(null);
  private activeUserId: string | null = null;
  private generation = 0;
  private editRevision = 0;
  private queuedPreferences: DashboardPreferences | null = null;
  private saving = false;

  readonly preferences: Signal<DashboardPreferences> = this.preferencesState.asReadonly();
  readonly saveError: Signal<string | null> = this.saveErrorState.asReadonly();

  constructor() {
    this.synchronizeContext(this.auth.currentUser());
    effect(() => {
      const user = this.auth.currentUser();
      this.synchronizeContext(user);
    });
  }

  setRange(range: DashboardRange): void {
    this.updatePreferences({ ...this.preferencesState(), range });
  }

  setPlatform(platform: string): void {
    this.updatePreferences({ ...this.preferencesState(), platform });
  }

  private updatePreferences(preferences: DashboardPreferences): void {
    this.preferencesState.set(preferences);
    this.saveErrorState.set(null);
    this.editRevision += 1;

    const userId = this.auth.currentUser()?.id;
    if (!userId || userId !== this.activeUserId) return;
    this.queuedPreferences = preferences;
    void this.saveQueuedPreferences(userId, this.generation);
  }

  private switchContext(userId: string | null): void {
    this.activeUserId = userId;
    this.generation += 1;
    this.editRevision = 0;
    this.queuedPreferences = null;
    this.saveErrorState.set(null);
  }

  private synchronizeContext(user: ReturnType<AuthService['currentUser']>): void {
    if (!user) {
      if (this.activeUserId !== null) {
        this.switchContext(null);
        this.preferencesState.set(defaultPreferences);
      }
      return;
    }

    if (this.activeUserId === user.id) return;

    this.switchContext(user.id);
    this.preferencesState.set(
      parseDashboardPreferences(user.user_metadata?.['flipbase_dashboard']),
    );
    void this.refreshUserPreferences(user.id, this.generation, this.editRevision);
  }

  private async refreshUserPreferences(
    userId: string,
    generation: number,
    editRevision: number,
  ): Promise<void> {
    try {
      // Ohne Token hielte Supabase alle anderen Abfragen an, bis diese Antwort da ist.
      const token = this.auth.session()?.access_token;
      const { data, error } = await this.supabase.client.auth.getUser(token);
      if (error || !data.user) return;
      if (!this.isCurrentUser(userId, generation) || this.editRevision !== editRevision) return;
      if (data.user.id !== userId) return;
      this.preferencesState.set(
        parseDashboardPreferences(data.user.user_metadata?.['flipbase_dashboard']),
      );
    } catch {
      // Die beim Start vorhandenen Metadaten bleiben bei einem Netzwerkfehler nutzbar.
    }
  }

  private async saveQueuedPreferences(userId: string, generation: number): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.queuedPreferences && this.isCurrentUser(userId, generation)) {
        const nextPreferences = this.queuedPreferences;
        this.queuedPreferences = null;

        try {
          const { error } = await this.supabase.client.auth.updateUser({
            data: { flipbase_dashboard: nextPreferences },
          });
          if (!this.isCurrentUser(userId, generation)) return;
          this.saveErrorState.set(error ? this.errorMessage(error) : null);
        } catch (error: unknown) {
          if (!this.isCurrentUser(userId, generation)) return;
          this.saveErrorState.set(this.errorMessage(error));
        }
      }
    } finally {
      this.saving = false;
      if (this.queuedPreferences && this.activeUserId) {
        const activeUserId = this.activeUserId;
        const generation = this.generation;
        if (this.isCurrentUser(activeUserId, generation)) {
          void this.saveQueuedPreferences(activeUserId, generation);
        }
      }
    }
  }

  private isCurrentUser(userId: string, generation: number): boolean {
    return (
      this.generation === generation &&
      this.activeUserId === userId &&
      this.auth.currentUser()?.id === userId
    );
  }

  private errorMessage(error: unknown): string {
    const detail =
      error instanceof Error
        ? error.message
        : String((error as { message?: unknown })?.message ?? error);
    return `Die Dashboard-Auswahl konnte nicht gespeichert werden: ${detail || 'Unbekannter Fehler'}`;
  }
}
