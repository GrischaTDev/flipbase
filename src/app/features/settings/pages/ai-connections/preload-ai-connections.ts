import type { Injector } from '@angular/core';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { preloadImage } from '../../../../core/utils/preload-image';
import type { PagePreparation } from '../../../../layout/page-preload.service';
import { aiAppLogos, flipbaseLogoMark } from '../../models/ai-app-logos';
import { AiConnectionService, aiConnectionsKey } from '../../services/ai-connection.service';

/** Liest die Verbindungen und lädt die Logos, die zur Seite selbst gehören. */
export async function preloadAiConnections(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  await Promise.allSettled([
    injector
      .get(PreparedReadService)
      .prepare(
        aiConnectionsKey(workspaceId),
        () => injector.get(AiConnectionService).list(workspaceId),
        isCurrent,
      ),
    ...[...Object.values(aiAppLogos), flipbaseLogoMark].map(preloadImage),
  ]);
}
