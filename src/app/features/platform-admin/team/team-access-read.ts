import type { CommunityApiService, CommunityOverview } from '../../community/community-api.service';
import type { Invitation } from './team-roles';

/** Entscheidet auf /team zwischen Einladung, Support-Center und Rückweg. */
export interface TeamAccess {
  readonly staff: boolean;
  readonly invitation: Invitation | null;
}

export async function loadTeamAccess(api: CommunityApiService): Promise<TeamAccess> {
  const [{ staff }, invitation] = await Promise.all([
    api.request<CommunityOverview>('overview'),
    api.request<Invitation | null>('team_invitation'),
  ]);
  return { staff, invitation };
}
