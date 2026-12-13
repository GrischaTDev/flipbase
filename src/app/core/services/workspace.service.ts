import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceAccessService } from './workspace-access.service';
import { TaxMode, Workspace, WorkspaceRole } from '../models/flipbase.models';

const ACTIVE_WORKSPACE_KEY = 'flipbase_active_workspace_id';

@Injectable({
  providedIn: 'root',
})
export class WorkspaceService {
  private readonly supabase = inject(SupabaseService, { optional: true });
  private readonly syncStatus = inject(SyncStatusService, { optional: true })!;
  private readonly auth = inject(AuthService, { optional: true });
  private readonly access = inject(WorkspaceAccessService, { optional: true });

  private readonly defaultWorkspaces: Workspace[] = [
    {
      id: 'ws-1',
      name: 'Flipbase Electronics HQ',
      currency: 'EUR',
      tax_mode: 'diff_25a',
      min_roi_percent: 35,
      min_profit_amount: 20,
      created_at: '2026-01-15T08:00:00Z',
    },
    {
      id: 'ws-2',
      name: 'Vintage & Streetwear Studio',
      currency: 'EUR',
      tax_mode: 'diff_25a',
      min_roi_percent: 45,
      min_profit_amount: 15,
      created_at: '2026-03-01T10:00:00Z',
    },
    {
      id: 'ws-3',
      name: 'Flohmarkt & Retouren Outlet',
      currency: 'EUR',
      tax_mode: 'diff_25a',
      min_roi_percent: 50,
      min_profit_amount: 10,
      created_at: '2026-05-10T12:00:00Z',
    },
  ];

  // Bewusst leer starten. Zuvor standen hier die Mock-Workspaces, wodurch alle
  // abhaengigen Effects sofort mit der Kennung "ws-1" feuerten und die Datenbank
  // mit einer ungueltigen UUID abfragten (22P02). Die echten Workspaces setzt
  // der Effect unten, sobald die Anmeldung steht.
  readonly workspaces = signal<Workspace[]>([]);
  readonly currentWorkspace = signal<Workspace | null>(null);
  readonly isLoading = signal<boolean>(false);
  private readonly workspaceLoadError = signal<Error | null>(null);
  readonly loadError = this.workspaceLoadError.asReadonly();
  private readonly memberRoles = signal<ReadonlyMap<string, WorkspaceRole>>(new Map());
  /** Rolle des angemeldeten Nutzers im aktuellen Konto; steuert nur die Oberfläche. */
  readonly currentRole = computed<WorkspaceRole | null>(() => {
    const id = this.currentWorkspace()?.id;
    return id ? (this.memberRoles().get(id) ?? null) : null;
  });
  private workspaceLoadPromise: Promise<void> | null = null;
  private workspacesLoaded = false;
  private workspaceUserId: string | null = null;
  private workspaceLoadGeneration = 0;

  constructor() {
    // Hinweis: effect() benoetigt einen ChangeDetectionScheduler. Die
    // Service-Tests erzeugen die Dienste noch mit einem blanken Injector, in
    // dem dieser fehlt. Bis die Testumgebung auf TestBed mit jsdom
    // umgestellt ist, bleibt dieser Schutz noetig - ohne ihn schlagen 39 Tests
    // fehl. Danach ersatzlos entfernen.
    try {
      effect(() => {
        const rows = this.access?.access();
        const current = this.currentWorkspace();
        if (!rows?.length || !current) return;
        if (rows.some((row) => row.workspace_id === current.id && row.access_status === 'active')) {
          this.access?.select(current.id);
          return;
        }
        const next = this.workspaces().find((workspace) =>
          rows.some((row) => row.workspace_id === workspace.id && row.access_status === 'active'),
        );
        this.currentWorkspace.set(next ?? null);
        this.access?.select(next?.id ?? null);
      });
      effect(() => {
        const isAuth = this.auth?.isAuthenticated();
        // Auch ein direkter Sitzungswechsel bleibt angemeldet, gehört aber einem anderen Konto.
        const userId = this.auth?.currentUser?.()?.id ?? null;
        if (userId !== this.workspaceUserId) {
          this.resetWorkspaceState();
          this.workspaceUserId = userId;
        }

        if (!this.supabase) {
          this.workspaces.set(this.defaultWorkspaces);
          this.currentWorkspace.set(this.defaultWorkspaces[0]);
          this.workspacesLoaded = true;
          this.workspaceLoadError.set(null);
        } else if (isAuth) {
          void this.ensureLoaded();
        } else {
          this.resetWorkspaceState();
        }
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  ensureLoaded(): Promise<void> {
    if (!this.supabase) {
      this.workspaces.set(this.defaultWorkspaces);
      this.currentWorkspace.set(this.defaultWorkspaces[0]);
      this.workspacesLoaded = true;
      this.workspaceLoadError.set(null);
      return Promise.resolve();
    }

    const userId = this.auth?.currentUser?.()?.id ?? null;
    if (userId !== this.workspaceUserId) {
      this.resetWorkspaceState();
      this.workspaceUserId = userId;
    }
    if (this.workspacesLoaded) return Promise.resolve();
    if (this.workspaceLoadPromise) return this.workspaceLoadPromise;

    const request = this.fetchWorkspaces(this.workspaceLoadGeneration, userId).finally(() => {
      if (this.workspaceLoadPromise === request) this.workspaceLoadPromise = null;
    });
    this.workspaceLoadPromise = request;
    return request;
  }

  async loadWorkspaces(): Promise<void> {
    this.workspacesLoaded = false;
    await this.ensureLoaded();
  }

  private async fetchWorkspaces(generation: number, userId: string | null): Promise<void> {
    const supabase = this.supabase;
    if (!supabase) return;

    this.isLoading.set(true);
    this.workspaceLoadError.set(null);
    try {
      const { data, error } = await supabase.client
        .from('workspaces')
        .select('*')
        .order('created_at', { ascending: true });

      if (!this.isCurrentWorkspaceLoad(generation, userId)) return;

      if (error) {
        this.workspaceLoadError.set(this.syncStatus.melde('Laden des Kontos', error));
        this.workspaces.set([]);
        this.currentWorkspace.set(null);
        this.workspacesLoaded = false;
      } else if (data && data.length > 0) {
        const loadedWorkspaces = data as Workspace[];
        const roles = await this.fetchMemberRoles(userId);
        if (!this.isCurrentWorkspaceLoad(generation, userId)) return;
        this.memberRoles.set(roles);
        this.workspaces.set(loadedWorkspaces);

        let storedId: string | null = null;
        try {
          if (typeof localStorage !== 'undefined') {
            storedId = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
          }
        } catch {}
        const match = loadedWorkspaces.find((w) => w.id === storedId && !w.archived_at);

        if (match) {
          this.currentWorkspace.set(match);
        } else {
          // Neue Geräte und Neustarts sollen im laufenden Arbeitsbereich starten.
          // Archivierte Workspaces bleiben in der Liste zum Lesen verfügbar.
          const initialWorkspace =
            loadedWorkspaces.find((workspace) => !workspace.archived_at) ?? loadedWorkspaces[0];
          this.currentWorkspace.set(initialWorkspace);
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(ACTIVE_WORKSPACE_KEY, initialWorkspace.id);
            }
          } catch {}
        }
        this.workspacesLoaded = true;
      } else {
        this.workspaces.set([]);
        this.currentWorkspace.set(null);
        // Die Auth-Registrierung und der Workspace-Trigger laufen getrennt.
        // Solange noch kein Workspace sichtbar ist, muss ein erneuter Versuch
        // deshalb wirklich wieder den Server fragen.
        this.workspacesLoaded = false;
      }
    } catch (err) {
      if (!this.isCurrentWorkspaceLoad(generation, userId)) return;
      this.workspaceLoadError.set(this.syncStatus.melde('Laden des Kontos', err));
      this.workspaces.set([]);
      this.currentWorkspace.set(null);
      this.workspacesLoaded = false;
    } finally {
      if (this.isCurrentWorkspaceLoad(generation, userId)) this.isLoading.set(false);
    }
  }

  private isCurrentWorkspaceLoad(generation: number, userId: string | null): boolean {
    return (
      generation === this.workspaceLoadGeneration &&
      userId === (this.auth?.currentUser?.()?.id ?? null)
    );
  }

  /** Ohne Rolle zeigt die Oberfläche alles; die Datenbank prüft Rechte trotzdem selbst. */
  private async fetchMemberRoles(userId: string | null): Promise<Map<string, WorkspaceRole>> {
    if (!userId || !this.supabase) return new Map();
    try {
      const { data, error } = await this.supabase.client
        .from('workspace_members')
        .select('workspace_id, role')
        .eq('user_id', userId);
      if (error || !Array.isArray(data)) return new Map();
      return new Map(
        (data as { workspace_id: string; role: WorkspaceRole }[]).map((row) => [
          row.workspace_id,
          row.role,
        ]),
      );
    } catch {
      return new Map();
    }
  }

  private resetWorkspaceState(): void {
    this.workspaceLoadGeneration += 1;
    this.workspaceUserId = null;
    this.memberRoles.set(new Map());
    this.workspaces.set([]);
    this.currentWorkspace.set(null);
    this.workspaceLoadError.set(null);
    this.workspacesLoaded = false;
    this.workspaceLoadPromise = null;
    this.isLoading.set(false);
  }

  setCurrentWorkspace(workspace: Workspace): void {
    this.currentWorkspace.set(workspace);
    this.access?.select(workspace.id);
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(ACTIVE_WORKSPACE_KEY, workspace.id);
      }
    } catch {}
  }

  async updateWorkspaceSettings(
    workspaceId: string,
    updates: {
      min_roi_percent?: number;
      min_profit_amount?: number;
      name?: string;
      currency?: string;
      tax_mode?: TaxMode;
    },
  ): Promise<{ error: Error | null }> {
    const currentList = this.workspaces();
    const updatedList = currentList.map((w) => (w.id === workspaceId ? { ...w, ...updates } : w));
    this.workspaces.set(updatedList);

    if (this.currentWorkspace()?.id === workspaceId) {
      const updatedCurrent = updatedList.find((w) => w.id === workspaceId);
      if (updatedCurrent) this.currentWorkspace.set(updatedCurrent);
    }

    if (this.supabase && this.auth?.isAuthenticated()) {
      try {
        const { error } = await this.supabase.client
          .from('workspaces')
          .update({
            name: updates.name,
            min_roi_percent: updates.min_roi_percent,
            min_profit_amount: updates.min_profit_amount,
            currency: updates.currency,
            tax_mode: updates.tax_mode,
            updated_at: new Date().toISOString(),
          })
          .eq('id', workspaceId);

        if (error) {
          return { error: this.syncStatus.melde('Speichern der Kontoeinstellungen', error) };
        }
      } catch (err: unknown) {
        return { error: this.syncStatus.melde('Speichern der Kontoeinstellungen', err) };
      }
    }

    return { error: null };
  }
}
