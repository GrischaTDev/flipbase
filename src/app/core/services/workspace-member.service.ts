import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { WorkspaceService } from './workspace.service';
import { AuthService } from './auth.service';
import { SyncStatusService } from './sync-status.service';
import {
  TeamInvitationRole,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceTeamRole,
} from '../models/flipbase.models';
export interface MemberCommission {
  member_id: string;
  member_name: string;
  rate_bps: number;
  listed: number;
  sold: number;
  paid_cents: number;
  balance_cents: number;
}
interface TeamOverview {
  commissions: MemberCommission[];
  roles: WorkspaceTeamRole[];
  members: WorkspaceMember[];
  limit: number | null;
  used: number;
  invitations: WorkspaceInvite[];
}

const TEAM_INVITE_ERRORS: Record<string, string> = {
  team_existing_account: 'Diese E-Mail-Adresse hat bereits ein eigenes Flipbase-Konto.',
  team_forbidden: 'Nur Inhaber und Administratoren können Personen einladen.',
  email_failed: 'Die Einladung konnte nicht per E-Mail versendet werden. Versuche es erneut.',
  invalid_invitation: 'Bitte gib eine gültige E-Mail-Adresse ein.',
};

export function teamLimitMessage(limit: number): string {
  return limit === 1
    ? 'Dein Tarif umfasst nur dich. Für ein Team wechsle zu Pro oder Ultra.'
    : `Dein Tarif umfasst ${limit} Personen. Für weitere Teammitglieder wechsle den Tarif.`;
}

type WorkspaceMemberRoleEntry = Pick<WorkspaceMember, 'role'> &
  Partial<Pick<WorkspaceMember, 'user_id' | 'email'>>;

export function resolveCurrentUserRole(
  members: readonly WorkspaceMemberRoleEntry[],
  currentUserId: string | null | undefined,
  currentEmail: string | null | undefined,
): WorkspaceRole | null {
  const normalizedUserId = currentUserId?.trim();
  const memberById = normalizedUserId
    ? members.find((member) => member.user_id === normalizedUserId)
    : undefined;
  if (memberById) return memberById.role;

  const normalizedEmail = currentEmail?.trim().toLowerCase();
  if (!normalizedEmail) return null;

  return (
    members.find((member) => (member.email ?? '').trim().toLowerCase() === normalizedEmail)?.role ??
    null
  );
}

@Injectable({
  providedIn: 'root',
})
export class WorkspaceMemberService {
  private readonly supabase = inject(SupabaseService);
  private readonly syncStatus = inject(SyncStatusService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly auth = inject(AuthService);

  readonly members = signal<WorkspaceMember[]>([]);

  readonly commissions = signal<MemberCommission[]>([]);
  readonly roles = signal<WorkspaceTeamRole[]>([]);
  readonly invites = signal<WorkspaceInvite[]>([]);
  /** Personen je Konto laut Tarif; Steuerberater zählen nicht mit. */
  readonly teamLimit = signal<number | null>(null);
  /** Belegte Plätze aus Mitgliedern und offenen Einladungen ohne Steuerberater. */
  readonly teamUsed = signal(0);

  readonly isLoading = signal<boolean>(false);
  readonly loadedWorkspaceId = signal<string | null>(null);
  private membersLoadVersion = 0;
  private overviewVersion = 0;

  readonly isCurrentWorkspaceLoaded = computed(() => {
    const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
    return workspaceId !== null && this.loadedWorkspaceId() === workspaceId;
  });

  readonly currentUserRole = computed<WorkspaceRole | null>(() =>
    resolveCurrentUserRole(this.members(), this.auth.currentUser()?.id, this.auth.userEmail()),
  );

  readonly canManageTeam = computed(() => {
    const role = this.currentUserRole();
    return role === 'owner' || role === 'admin';
  });

  constructor() {
    // Hinweis: effect() benoetigt einen ChangeDetectionScheduler. Die
    // Service-Tests erzeugen die Dienste noch mit einem blanken Injector, in
    // dem dieser fehlt. Bis die Testumgebung auf TestBed mit jsdom
    // umgestellt ist, bleibt dieser Schutz noetig - ohne ihn schlagen 39 Tests
    // fehl. Danach ersatzlos entfernen.
    try {
      effect(() => {
        const ws = this.workspaceService.currentWorkspace();
        if (ws) {
          void this.loadMembers(ws.id);
        } else {
          this.membersLoadVersion++;
          this.members.set([]);
          this.roles.set([]);
          this.commissions.set([]);
          this.invites.set([]);
          this.teamLimit.set(null);
          this.teamUsed.set(0);
          this.loadedWorkspaceId.set(null);
          this.isLoading.set(false);
        }
      });
      effect(() => {
        // Die Zugangsprüfung läuft bei Mitgliedsänderungen und fängt verpasste Signale auf.
        this.workspaceService.accounts();
        untracked(() => {
          if (this.isCurrentWorkspaceLoaded() && this.canManageTeam() && this.invites().length)
            void this.refreshTeamOverview();
        });
      });
    } catch {
      // nur Testumgebung ohne Scheduler
    }
  }

  async loadMembers(workspaceId: string): Promise<void> {
    const loadVersion = ++this.membersLoadVersion;
    if (this.workspaceService.currentWorkspace()?.id === workspaceId) {
      this.loadedWorkspaceId.set(null);
    }
    this.members.set([]);
    this.roles.set([]);
    this.commissions.set([]);
    this.invites.set([]);
    this.teamLimit.set(null);
    this.teamUsed.set(0);
    this.isLoading.set(true);
    try {
      await this.loadTeamOverview(workspaceId, loadVersion);
    } finally {
      if (loadVersion === this.membersLoadVersion) {
        this.isLoading.set(false);
        if (this.workspaceService.currentWorkspace()?.id === workspaceId) {
          this.loadedWorkspaceId.set(workspaceId);
        }
      }
    }
  }

  async loadTeamOverview(
    workspaceId: string,
    loadVersion = this.membersLoadVersion,
  ): Promise<void> {
    const request = ++this.overviewVersion;
    const current = () =>
      loadVersion === this.membersLoadVersion && request === this.overviewVersion;
    try {
      const { data, error } = await this.supabase.client.rpc('get_team_overview', {
        p_workspace_id: workspaceId,
      });
      if (!current()) return;
      if (error) {
        this.syncStatus.report('Laden des Teams', error);
        return;
      }
      const overview = data as unknown as TeamOverview;
      this.commissions.set(overview.commissions ?? []);
      this.roles.set(overview.roles ?? []);
      this.members.set(overview.members ?? []);
      this.teamLimit.set(overview.limit ?? null);
      this.teamUsed.set(overview.used ?? 0);
      this.invites.set(overview.invitations);
    } catch (err) {
      if (current()) this.syncStatus.report('Laden des Teams', err);
    }
  }

  async searchCandidate(query: string) {
    const ws = this.workspaceService.currentWorkspace();
    if (!ws) throw new Error('Das Konto ist nicht verfügbar.');
    const { data, error } = await this.supabase.client.rpc('team_candidate', {
      p_workspace_id: ws.id,
      p_query: query,
    });
    if (error || this.workspaceService.currentWorkspace()?.id !== ws.id)
      throw new Error('Suche nicht verfügbar.');
    return data?.[0] ?? null;
  }

  async saveCommission(memberId: string, rate: number, payout: number): Promise<boolean> {
    const ws = this.workspaceService.currentWorkspace();
    if (!ws || this.currentUserRole() !== 'owner') return false;
    const { error } = await this.supabase.client.rpc('save_team_commission', {
      p_workspace_id: ws.id,
      p_member_id: memberId,
      p_rate_bps: rate,
      p_payout_cents: payout,
    });
    if (error || this.workspaceService.currentWorkspace()?.id !== ws.id) return false;
    await this.refreshTeamOverview();
    return true;
  }

  async saveRole(id: number, name: string, permissions: string[]) {
    const ws = this.workspaceService.currentWorkspace();
    if (!ws) return false;
    const { error } = await this.supabase.client.rpc('save_team_role', {
      p_workspace_id: ws.id,
      p_id: id,
      p_name: name,
      p_permissions: permissions,
    });
    if (error || this.workspaceService.currentWorkspace()?.id !== ws.id) return false;
    await this.refreshTeamOverview();
    return true;
  }

  async inviteMember(
    email: string,
    role: TeamInvitationRole,
    teamRoleId?: number,
    userId?: string,
  ): Promise<{ error: Error | null }> {
    const ws = this.workspaceService.currentWorkspace();
    const cleanEmail = email.trim().toLowerCase();
    if (!ws) return { error: new Error('Konto wird geladen …') };

    if (userId) {
      const { error } = await this.supabase.client.rpc('invite_team_user', {
        p_workspace_id: ws.id,
        p_role: role,
        p_user_id: userId,
        p_query: cleanEmail,
        p_team_role_id: teamRoleId ?? 0,
      });
      if (error)
        return {
          error: new Error(
            error.message.includes('team_limit_reached')
              ? teamLimitMessage(this.teamLimit() ?? 1)
              : error.message.includes('team_already_invited')
                ? 'Es gibt bereits eine Einladung.'
                : 'Diese Person kann nicht eingeladen werden.',
          ),
        };
      await this.refreshTeamOverview();
      return { error: null };
    }
    if (this.members().some((m) => (m.email ?? '').toLowerCase() === cleanEmail)) {
      return { error: new Error('Dieses Mitglied ist bereits im Team.') };
    }

    if (this.invites().some((i) => i.email.toLowerCase() === cleanEmail)) {
      return {
        error: new Error('Für diese E-Mail-Adresse liegt bereits eine offene Einladung vor.'),
      };
    }

    const limit = this.teamLimit();
    if (role !== 'accountant' && limit !== null && this.teamUsed() >= limit) {
      return { error: new Error(teamLimitMessage(limit)) };
    }

    const { error } = await this.supabase.client.functions.invoke('team-invite', {
      body: { action: 'invite', workspaceId: ws.id, email: cleanEmail, role, teamRoleId },
    });
    if (error) {
      const body: unknown =
        error.context instanceof Response
          ? await error.context
              .clone()
              .json()
              .catch(() => null)
          : null;
      const code =
        typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : '';
      if (code === 'team_limit_reached') {
        const reported =
          'limit' in (body as object) ? Number((body as { limit: unknown }).limit) : NaN;
        return {
          error: new Error(teamLimitMessage(Number.isFinite(reported) ? reported : (limit ?? 1))),
        };
      }
      return {
        error: new Error(
          TEAM_INVITE_ERRORS[code] ?? 'Die Einladung konnte gerade nicht versendet werden.',
        ),
      };
    }

    await this.refreshTeamOverview();
    return { error: null };
  }

  async updateMemberRole(
    memberId: string,
    newRole: TeamInvitationRole,
    teamRoleId?: number,
  ): Promise<{ error: Error | null }> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) return { error: new Error('Das Konto ist nicht verfügbar.') };
    let failure: Error | null = null;
    try {
      const { error } = await this.supabase.client
        .from('workspace_members')
        .update({ role: newRole, team_role_id: teamRoleId ?? null })
        .eq('id', memberId)
        .eq('workspace_id', workspaceId)
        .select('id')
        .single();
      if (error)
        failure = error.message.includes('team_limit_reached')
          ? new Error(teamLimitMessage(this.teamLimit() ?? 1))
          : this.syncStatus.report('Ändern der Rolle', error);
    } catch (err: unknown) {
      failure = this.syncStatus.report('Ändern der Rolle', err);
    }
    if (failure) {
      return { error: failure };
    }
    await this.refreshTeamOverview();
    return { error: null };
  }

  async removeMember(memberId: string): Promise<{ error: Error | null }> {
    const previous = this.members();
    this.members.update((list) => list.filter((m) => m.id !== memberId));

    let failure: Error | null = null;
    try {
      const { error } = await this.supabase.client
        .from('workspace_members')
        .delete()
        .eq('id', memberId)
        .select('id')
        .single();
      if (error) failure = this.syncStatus.report('Entfernen des Mitglieds', error);
    } catch (err: unknown) {
      failure = this.syncStatus.report('Entfernen des Mitglieds', err);
    }
    if (failure) {
      this.members.set(previous);
      return { error: failure };
    }
    await this.refreshTeamOverview();
    return { error: null };
  }

  private async refreshTeamOverview(): Promise<void> {
    const ws = this.workspaceService.currentWorkspace();
    if (ws) await this.loadTeamOverview(ws.id);
  }

  async cancelInvite(inviteId: number): Promise<{ error: Error | null }> {
    try {
      const { error } = await this.supabase.client.rpc('revoke_team_invitation', {
        p_invitation_id: inviteId,
      });
      if (error) return { error: this.syncStatus.report('Zurückziehen der Einladung', error) };
    } catch (err: unknown) {
      return { error: this.syncStatus.report('Zurückziehen der Einladung', err) };
    }
    this.invites.update((list) => list.filter((i) => i.id !== inviteId));
    await this.refreshTeamOverview();
    return { error: null };
  }

  getRoleBadge(role: WorkspaceRole): { label: string; class: string; description: string } {
    switch (role) {
      case 'owner':
        return {
          label: 'Inhaber',
          class: 'bg-fb-info-strong/15 text-fb-info border-fb-info-strong/30',
          description: 'Voller Zugriff auf Konto, Finanzen & Abrechnung',
        };
      case 'admin':
        return {
          label: 'Administrator',
          class: 'bg-fb-brand-strong/15 text-fb-brand border-fb-brand-strong/30',
          description: 'Verwaltung von Team und betrieblichen Einstellungen',
        };
      case 'member':
        return {
          label: 'Mitarbeiter',
          class: 'bg-fb-info-strong/15 text-fb-info border-fb-info-strong/30',
          description: 'Verkauf in den freigegebenen Bereichen',
        };
      case 'accountant':
        return {
          label: 'Steuerberater',
          class: 'bg-fb-success-strong/15 text-fb-success border-fb-success-strong/30',
          description: 'Nur Lesen: Auswertung, Steuer & DATEV-Export',
        };
    }
  }
}
