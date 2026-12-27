import type { Injector } from '@angular/core';
import { BusinessEventService } from '../../../../core/services/business-event.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceMemberService } from '../../../../core/services/workspace-member.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { openingQueryParams } from '../../../../core/utils/opening-query-params';
import { waitUntil } from '../../../../core/utils/wait-until';
import type { PagePreparation } from '../../../../layout/page-preload.service';
import {
  auditPrintKey,
  auditPrintSelection,
  mayPrintAudit,
  readPrintedAuditEvents,
} from './printed-audit-events';

/** Wartet auf die Rolle und liest danach die Vorgänge der gewählten Druckansicht. */
export async function preloadAuditPrint(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return;
  const selection = auditPrintSelection(openingQueryParams(injector));
  const members = injector.get(WorkspaceMemberService);
  await waitUntil(injector, members.isCurrentWorkspaceLoaded);
  if (!isCurrent() || !mayPrintAudit(selection, members.currentUserRole())) return;
  await injector
    .get(PreparedReadService)
    .prepare(
      auditPrintKey(workspaceId, selection),
      () => readPrintedAuditEvents(injector.get(BusinessEventService), workspaceId, selection),
      isCurrent,
    );
}
