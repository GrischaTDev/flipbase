import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { TeamInvitationRole } from '../../../core/models/flipbase.models';
import { legalVersion } from '../../../core/models/flipbase-legal-documents';

export interface TeamInvitationPreview {
  inviterName: string | null;
  role: TeamInvitationRole;
}

const ROLE_LABELS: Record<TeamInvitationRole, string> = {
  admin: 'Administrator',
  member: 'Mitarbeiter',
  accountant: 'Steuerberater',
};

export function teamInvitationRoleLabel(role: TeamInvitationRole): string {
  return ROLE_LABELS[role];
}

/** Prüft und nimmt Team-Einladungen an; der Link selbst bleibt nur im Browser. */
@Injectable({ providedIn: 'root' })
export class TeamInvitationService {
  private readonly supabase = inject(SupabaseService);

  async inspect(token: string): Promise<TeamInvitationPreview> {
    const data = await this.invoke({ action: 'inspect', token });
    const role = data['role'];
    if (role !== 'admin' && role !== 'member' && role !== 'accountant')
      throw new Error('Die Einladung ist ungültig oder abgelaufen.');
    const inviterName = data['inviterName'];
    return { role, inviterName: typeof inviterName === 'string' ? inviterName : null };
  }

  async accept(token: string, password: string): Promise<void> {
    const data = await this.invoke({
      action: 'accept',
      token,
      password,
      acceptedTerms: true,
      legalVersion,
    });
    const session = data['session'] as { access_token: string; refresh_token: string } | undefined;
    if (!session?.access_token || !session.refresh_token)
      throw new Error('Bitte melde dich mit deinem neuen Passwort an.');
    const { error } = await this.supabase.client.auth.setSession(session);
    if (error) throw new Error(error.message);
  }

  private async invoke(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await this.supabase.client.functions.invoke('team-invite', { body });
    if (error || !data || data.error) {
      const code =
        error?.context instanceof Response
          ? await error.context
              .clone()
              .json()
              .then((value: { error?: unknown }) => value.error)
              .catch(() => null)
          : null;
      throw new Error(
        code === 'team_limit_reached'
          ? 'Das Team ist inzwischen voll. Bitte wende dich an die Person, die dich eingeladen hat.'
          : 'Die Einladung ist ungültig oder abgelaufen. Falls du schon beigetreten bist, melde dich mit deinem Passwort an.',
      );
    }
    return data as Record<string, unknown>;
  }
}
