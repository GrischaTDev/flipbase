import { PendingRead } from './pending-read';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { SyncStatusService } from './sync-status.service';
import { WorkspaceAccessService } from './workspace-access.service';
import { isCompanyTaxMode } from '../models/company-profile.models';
import { Workspace, WorkspaceRole } from '../models/flipbase.models';
import { isWorkspaceShopActive, WorkspaceShopState } from '../models/workspace-shop.models';

interface AccountAccess {
  userId: string;
  ids: string[];
  selected: string | null;
  role?: string;
}

interface CurrentAccount {
  scope: AccountAccess;
  workspace: Workspace;
  role: WorkspaceRole;
}

function selectionKey(userId: string): string {
  return 'flipbase_workspace:' + userId;
}

function selectedWorkspace(userId: string, ids: string[]): string | null {
  if (ids.length < 2) return null;
  try {
    const id = sessionStorage.getItem(selectionKey(userId));
    return id && ids.includes(id) ? id : null;
  } catch {
    return null;
  }
}

type AccountRow = Omit<Workspace, 'tax_mode'> & { tax_mode?: string };

/** Älter darf eine vorab gelesene Kontoliste beim Öffnen des Kontos nicht sein. */
const EARLY_READ_MAX_AGE = 10_000;

function isWorkspaceRole(role: string | null | undefined): role is WorkspaceRole {
  return role === 'owner' || role === 'admin' || role === 'member' || role === 'accountant';
}

function resolveAccount(rows: AccountRow[], { ids, selected }: AccountAccess): Workspace | null {
  const available = rows.filter((row) => ids.includes(row.id));
  const active = available.filter((row) => !row.archived_at);
  // Ein ausschließlich archiviertes Konto bleibt bei gültigem Zugang lesbar.
  const account = active.find((row) => row.id === selected) ?? active[0] ?? available[0];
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
  readonly accounts = computed(() =>
    this.access.access().filter((row) => row.access_status === 'active' && !row.archived),
  );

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
      const selected =
        selectedWorkspace(userId, ids) ??
        this.accounts().find((row) => row.member_role === 'owner')?.workspace_id ??
        this.accounts()[0]?.workspace_id ??
        null;
      const role = this.accounts().find((row) => row.workspace_id === selected)?.member_role;
      return ids.length ? { userId, ids, selected, role } : null;
    },
    {
      equal: (a, b) =>
        a === b ||
        (!!a &&
          !!b &&
          a.userId === b.userId &&
          a.selected === b.selected &&
          a.role === b.role &&
          a.ids.length === b.ids.length &&
          a.ids.every((id, i) => id === b.ids[i])),
    },
  );
  private readonly current = computed(() => {
    const account = this.account();
    return account?.scope === this.scope() ? account : null;
  });
  readonly currentWorkspace = computed(() => this.current()?.workspace ?? null);
  readonly permissions = computed(
    () =>
      this.accounts().find((row) => row.workspace_id === this.currentWorkspace()?.id)
        ?.permissions ?? [],
  );
  readonly currentRole = computed(() => this.current()?.role ?? null);
  // Unveränderte Rechte behalten ihre Identität, ein erneuter Login bekommt eine neue.
  readonly readContext = computed(
    () => {
      const current = this.current();
      if (!current) return null;
      return {
        scope: current.scope,
        workspaceId: current.workspace.id,
        role: current.role,
        permissions: JSON.stringify([...this.permissions()].sort()),
        shop: isWorkspaceShopActive(current.workspace),
      };
    },
    {
      equal: (a, b) =>
        a === b ||
        (!!a &&
          !!b &&
          a.scope === b.scope &&
          a.workspaceId === b.workspaceId &&
          a.role === b.role &&
          a.permissions === b.permissions &&
          a.shop === b.shop),
    },
  );
  readonly canManageMarketplaceAccounts = computed(
    () => this.currentRole() === 'owner' || this.currentRole() === 'admin',
  );
  private pending: { scope: AccountAccess; request: Promise<void> } | null = null;
  private earlyRead: {
    userId: string;
    startedAt: number;
    rows: Promise<AccountRow[] | null>;
  } | null = null;

  constructor() {
    // Reine Diensttests ohne Angular-Scheduler rufen ensureLoaded direkt auf.
    try {
      effect(() => {
        const userId = this.auth.currentUser()?.id;
        untracked(() => this.readAccountsEarly(userId));
      });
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
      await this.access.refresh('navigation');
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

  private accountRows() {
    return this.supabase.client
      .from('workspaces')
      .select(
        'id,name,currency,tax_mode,min_roi_percent,min_profit_amount,created_at,updated_at,archived_at,shop_enabled,shop_entitled,shop_version',
      );
  }

  /**
   * Liest die eigenen Konten gleichzeitig mit der Zugangsprüfung statt danach.
   * Die Datenbank liefert nur eigene Mitgliedschaften. Geöffnet wird ein Konto
   * trotzdem erst, wenn die Zugangsprüfung es bestätigt hat.
   */
  private readAccountsEarly(userId: string | undefined): void {
    if (this.earlyRead?.userId === userId) return;
    this.earlyRead = null;
    if (!userId || this.current()) return;
    const read = async () => {
      try {
        const { data, error } = await this.accountRows()
          .order('created_at', { ascending: true })
          .order('id', { ascending: true });
        return error ? null : data;
      } catch {
        // Die reguläre Abfrage nach der Zugangsprüfung meldet einen echten Fehler.
        return null;
      }
    };
    this.earlyRead = { userId, startedAt: Date.now(), rows: read() };
  }

  /** Gilt einmal, nur für dieselbe Person und nur mit allen bestätigten Konten. */
  private async takeEarlyRows(scope: AccountAccess): Promise<AccountRow[] | null> {
    const early = this.earlyRead;
    this.earlyRead = null;
    if (early?.userId !== scope.userId || Date.now() - early.startedAt > EARLY_READ_MAX_AGE)
      return null;
    const rows = await early.rows;
    return rows && scope.ids.every((id) => rows.some((row) => row.id === id)) ? rows : null;
  }

  private async fetchAccountRows(scope: AccountAccess): Promise<AccountRow[]> {
    const { data, error } = await this.accountRows()
      .in('id', scope.ids)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });
    if (error) throw error;
    return data ?? [];
  }

  private async fetchAccount(scope: AccountAccess): Promise<void> {
    try {
      const rows = (await this.takeEarlyRows(scope)) ?? (await this.fetchAccountRows(scope));
      if (this.scope() !== scope) return;
      const workspace = resolveAccount(rows, scope);
      // Bei der Registrierung kann die Zuordnung noch fehlen. Nächsten Aufruf erneut laden.
      if (!workspace) return;
      // Die Zugangsprüfung hat die Rolle bereits mitgeliefert, außer bei archivierten Konten.
      const role =
        workspace.id === scope.selected && isWorkspaceRole(scope.role)
          ? scope.role
          : await this.fetchMemberRole(scope.userId, workspace.id);
      if (this.scope() !== scope) return;
      this.account.set({ scope, workspace, role });
      this.access.trackAccount(workspace.id);
    } catch (error) {
      if (this.scope() === scope)
        this.accountError.set(this.syncStatus.report('Laden des Kontos', error));
    }
  }

  private readonly listInvitationsRequest = new PendingRead<
    Awaited<ReturnType<WorkspaceService['fetchInvitations']>>
  >();
  listInvitations() {
    return this.listInvitationsRequest.run(this.scope(), () => this.fetchInvitations());
  }

  private async fetchInvitations() {
    const { data, error } = await this.supabase.client.rpc('my_team_invitations');
    if (error) throw error;
    return data;
  }

  async respondInvitation(id: number, accept: boolean): Promise<void> {
    const { error } = await this.supabase.client.rpc('respond_team_invitation', {
      p_id: id,
      p_accept: accept,
    });
    if (error) throw error;
    this.listInvitationsRequest.invalidate();
    if (accept) await this.access.refresh();
  }

  private readonly listTeamNotificationsRequest = new PendingRead<
    Awaited<ReturnType<WorkspaceService['fetchTeamNotifications']>>
  >();
  listTeamNotifications() {
    return this.listTeamNotificationsRequest.run(this.scope(), () => this.fetchTeamNotifications());
  }

  private async fetchTeamNotifications() {
    const { data, error } = await this.supabase.client.rpc('list_team_notifications');
    if (error) throw error;
    return data;
  }

  async markTeamNotifications(ids: number[], clear = false): Promise<void> {
    if (!ids.length) return;
    this.listTeamNotificationsRequest.invalidate();
    const table = this.supabase.client.from('team_notifications');
    const { error } = await (clear ? table.delete() : table.update({ read: true })).in('id', ids);
    if (error) throw error;
  }

  async teamNotificationSettings(id: string, muted?: string[]): Promise<string[]> {
    const { data, error } = await this.supabase.client.rpc('team_notification_settings', {
      p_workspace_id: id,
      p_muted: muted,
    });
    if (error || this.currentWorkspace()?.id !== id) throw error ?? new Error('Konto gewechselt.');
    return data;
  }

  async selectAccount(id: string, destination = '/'): Promise<void> {
    if (!/^\/(?!\/)/u.test(destination) || /[\\\p{Cc}]/u.test(destination))
      throw new Error('Ungültiges Ziel.');
    const userId = this.auth.currentUser()?.id;
    if (!userId) throw new Error('Bitte melde Dich erneut an.');
    await this.access.refresh();
    if (
      userId !== this.auth.currentUser()?.id ||
      !this.accounts().some((row) => row.workspace_id === id)
    ) {
      throw new Error('Du hast keinen aktuellen Zugang zu diesem Konto.');
    }
    sessionStorage.setItem(selectionKey(userId), id);
    // Ein Neustart trennt auch laufende Abos, Dialoge und dienstinterne Zwischenspeicher.
    window.location.assign(destination);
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
    if (isWorkspaceRole(role)) return role;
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
      return { error: this.syncStatus.report('Speichern der Kontoeinstellungen', error) };
    }
  }
}
