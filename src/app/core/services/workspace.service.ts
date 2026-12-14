import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceAccessService } from './workspace-access.service';
import { isCompanyTaxMode } from '../models/company-profile.models';
import { Workspace, WorkspaceRole } from '../models/flipbase.models';
import { WorkspaceShopState } from '../models/workspace-shop.models';

interface AccountAccess {
  userId: string;
  ids: string[];
}

interface CurrentAccount {
  scope: AccountAccess;
  workspace: Workspace;
  role: WorkspaceRole;
}

/** Alte Mehrfachzuordnungen nur beim Start auflösen. Der Browser erteilt keine Rechte. */
function resolveAccount(
  rows: (Omit<Workspace, 'tax_mode'> & { tax_mode?: string })[],
  ids: string[],
): Workspace | null {
  const available = rows.filter((row) => ids.includes(row.id));
  const active = available.filter((row) => !row.archived_at);
  // Ein ausschließlich archiviertes Konto bleibt bei gültigem Zugang lesbar.
  let account = active[0] ?? available[0];
  if (active.length > 1) {
    // Nur für frühere Mehrfachmitgliedschaften. Neue Konten brauchen keinen Browsereintrag.
    try {
      const previous = localStorage.getItem('flipbase_active_workspace_id');
      account = active.find((row) => row.id === previous) ?? account;
    } catch {
      // Bei gesperrtem Speicher gilt die serverseitige Reihenfolge.
    }
  }
  if (!account) return null;
  const { tax_mode, ...details } = account;
  return isCompanyTaxMode(tax_mode) ? { ...details, tax_mode } : details;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly auth = inject(AuthService);
  private readonly access = inject(WorkspaceAccessService);
  private readonly account = signal<CurrentAccount | null>(null);
  private readonly accountError = signal<Error | null>(null);
  readonly loadError = this.accountError.asReadonly();

  // Eine erneute Bestätigung derselben Rechte darf laufende Anfragen nicht verwerfen.
  private readonly scope = computed<AccountAccess | null>(
    () => {
      const userId = this.auth.currentUser()?.id;
      if (!userId || this.access.verifiedUserId() !== userId) return null;
      const ids = this.access
        .access()
        .filter((row) => row.access_status === 'active')
        .map((row) => row.workspace_id)
        .sort();
      return ids.length ? { userId, ids } : null;
    },
    {
      equal: (a, b) =>
        a === b ||
        (!!a &&
          !!b &&
          a.userId === b.userId &&
          a.ids.length === b.ids.length &&
          a.ids.every((id, i) => id === b.ids[i])),
    },
  );
  private readonly current = computed(() => {
    const account = this.account();
    return account?.scope === this.scope() ? account : null;
  });
  readonly currentWorkspace = computed(() => this.current()?.workspace ?? null);
  readonly currentRole = computed(() => this.current()?.role ?? null);
  private pending: { scope: AccountAccess; request: Promise<void> } | null = null;

  constructor() {
    // Reine Diensttests ohne Angular-Scheduler rufen ensureLoaded direkt auf.
    try {
      effect(() => {
        const scope = this.scope();
        untracked(() => void this.loadAccount(scope));
      });
    } catch {
      // Im isolierten Injector gibt es keinen EffectScheduler.
    }
  }

  async ensureLoaded(): Promise<void> {
    const userId = this.auth.currentUser()?.id;
    if (userId && this.access.verifiedUserId() !== userId) {
      await this.access.refresh();
      if (this.auth.currentUser()?.id !== userId) return;
    }
    await this.loadAccount(this.scope());
  }

  private loadAccount(scope: AccountAccess | null): Promise<void> {
    if (this.current()) return Promise.resolve();
    this.account.set(null);
    this.accountError.set(null);
    if (!scope) {
      this.pending = null;
      return Promise.resolve();
    }
    if (this.pending?.scope === scope) return this.pending.request;
    const request = this.fetchAccount(scope).finally(() => {
      if (this.pending?.request === request) this.pending = null;
    });
    this.pending = { scope, request };
    return request;
  }

  private async fetchAccount(scope: AccountAccess): Promise<void> {
    try {
      const { data, error } = await this.supabase.client
        .from('workspaces')
        .select(
          'id,name,currency,tax_mode,min_roi_percent,min_profit_amount,created_at,updated_at,archived_at,shop_enabled,shop_entitled,shop_version',
        )
        .in('id', scope.ids)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (this.scope() !== scope) return;
      if (error) throw error;
      const workspace = resolveAccount(data ?? [], scope.ids);
      // Bei der Registrierung kann die Zuordnung noch fehlen. Nächsten Aufruf erneut laden.
      if (!workspace) return;
      const role = await this.fetchMemberRole(scope.userId, workspace.id);
      if (this.scope() !== scope) return;
      this.account.set({ scope, workspace, role });
      this.access.trackAccount(workspace.id);
    } catch (error) {
      if (this.scope() === scope)
        this.accountError.set(this.syncStatus.melde('Laden des Kontos', error));
    }
  }

  /** Die Rolle steuert die Oberfläche. Die Datenbank prüft Rechte zusätzlich selbst. */
  private async fetchMemberRole(userId: string, id: string): Promise<WorkspaceRole> {
    const { data, error } = await this.supabase.client
      .from('workspace_members')
      .select('workspace_id, role')
      .eq('user_id', userId)
      .eq('workspace_id', id);
    if (error) throw error;
    // Die Mitgliedschaft kann seit der Zugangsprüfung geendet haben.
    const role = data?.find((row) => row.workspace_id === id)?.role;
    if (role === 'owner' || role === 'admin' || role === 'member' || role === 'accountant')
      return role;
    throw new Error('Die Teamrolle konnte nicht bestätigt werden.');
  }

  applyShopState(state: WorkspaceShopState): void {
    const current = this.current();
    if (!current || current.workspace.id !== state.workspace_id) return;
    const workspace = current.workspace;
    if (state.shop_version < (workspace.shop_version ?? 0)) return;
    if (
      workspace.shop_enabled === state.shop_enabled &&
      workspace.shop_entitled === state.shop_entitled &&
      workspace.shop_version === state.shop_version
    )
      return;
    this.account.set({
      ...current,
      workspace: {
        ...workspace,
        shop_enabled: state.shop_enabled,
        shop_entitled: state.shop_entitled,
        shop_version: state.shop_version,
      },
    });
  }

  async saveDealCriteria(
    workspaceId: string,
    updates: Pick<Workspace, 'min_roi_percent' | 'min_profit_amount'>,
  ): Promise<{ error: Error | null }> {
    const scope = this.scope();
    const changed = { error: new Error('Das Konto hat sich geändert.') };
    if (!scope || this.currentWorkspace()?.id !== workspaceId) return changed;
    const values = {
      min_roi_percent: updates.min_roi_percent,
      min_profit_amount: updates.min_profit_amount,
    };
    try {
      const { error } = await this.supabase.client
        .from('workspaces')
        .update({ ...values, updated_at: new Date().toISOString() })
        .eq('id', workspaceId);
      if (error) throw error;
      const current = this.current();
      if (this.scope() !== scope || current?.workspace.id !== workspaceId) return changed;
      this.account.set({ ...current, workspace: { ...current.workspace, ...values } });
      return { error: null };
    } catch (error) {
      if (this.scope() !== scope) return changed;
      return { error: this.syncStatus.melde('Speichern der Kontoeinstellungen', error) };
    }
  }
}
