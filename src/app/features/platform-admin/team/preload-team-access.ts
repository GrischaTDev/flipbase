import type { Injector } from '@angular/core';
import type { PagePreparation } from '../../../layout/page-preload.service';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { CommunityApiService } from '../../community/community-api.service';
import { communityReadKey } from '../../community/community-page-reads';
import { loadTeamAccess } from './team-access-read';

export async function preloadTeamAccess(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const api = injector.get(CommunityApiService);
  await injector
    .get(PreparedReadService)
    .prepare(communityReadKey('team_access'), () => loadTeamAccess(api), isCurrent);
}
