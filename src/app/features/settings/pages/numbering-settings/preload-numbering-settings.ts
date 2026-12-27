import type { Injector } from '@angular/core';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import type { PagePreparation } from '../../../../layout/page-preload.service';
import { NumberingService, numberSettingsKey } from '../../services/numbering.service';

export async function preloadNumberingSettings(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  await injector
    .get(PreparedReadService)
    .prepare(
      numberSettingsKey(workspaceId),
      () => injector.get(NumberingService).load(workspaceId),
      isCurrent,
    );
}
