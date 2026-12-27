import type { Injector } from '@angular/core';
import { BusinessEventService } from '../../../../core/services/business-event.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceMemberService } from '../../../../core/services/workspace-member.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { openingQueryParams } from '../../../../core/utils/opening-query-params';
import { waitUntil } from '../../../../core/utils/wait-until';
import type { PagePreparation } from '../../../../layout/page-preload.service';
import {
  auditFiltersFromQueryParams,
  auditPageKey,
  canExportAuditData,
  toBusinessEventFilter,
} from './data-and-audit.component';

/** Wartet auf die Rolle und liest danach die erste Seite des Prüfprotokolls. */
export async function preloadDataAndAudit(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const filters = auditFiltersFromQueryParams(openingQueryParams(injector));
  const members = injector.get(WorkspaceMemberService);
  await waitUntil(injector, members.isCurrentWorkspaceLoaded);
  if (!isCurrent() || !canExportAuditData(members.currentUserRole())) return;
  await injector
    .get(PreparedReadService)
    .prepare(
      auditPageKey(workspaceId, filters),
      () =>
        injector.get(BusinessEventService).listEvents(toBusinessEventFilter(workspaceId, filters)),
      isCurrent,
    );
}
