import type { ParamMap } from '@angular/router';
import type {
  BusinessEntityType,
  BusinessEvent,
} from '../../../../core/models/business-event.models';
import type { BusinessEventService } from '../../../../core/services/business-event.service';
import type { WorkspaceRole } from '../../../../core/models/flipbase.models';
import {
  auditFiltersFromQueryParams,
  canExportAuditData,
  toBusinessEventFilter,
} from '../data-and-audit/data-and-audit.component';

const MAX_PRINTED_EVENTS = 5000;

export interface AuditPrintSelection {
  readonly entityType: BusinessEntityType | null;
  readonly entityId: string | null;
  readonly filters: ReturnType<typeof auditFiltersFromQueryParams>;
}

export interface PrintedAuditEvents {
  readonly events: readonly BusinessEvent[];
  readonly truncated: boolean;
}

export function auditPrintSelection(params: ParamMap): AuditPrintSelection {
  return {
    entityType: params.get('entityType') as BusinessEntityType | null,
    entityId: params.get('entityId'),
    filters: auditFiltersFromQueryParams(params),
  };
}

/** Ein einzelner Vorgang ist auch für Mitglieder lesbar, das ganze Protokoll nicht. */
export function mayPrintAudit(
  { entityType, entityId }: AuditPrintSelection,
  role: WorkspaceRole | null,
): boolean {
  return (!!entityType && !!entityId) || canExportAuditData(role);
}

export function auditPrintKey(workspaceId: string, selection: AuditPrintSelection): string {
  return `audit-print:${JSON.stringify([workspaceId, selection])}`;
}

export async function readPrintedAuditEvents(
  service: Pick<BusinessEventService, 'listEvents' | 'listEntityEvents'>,
  workspaceId: string,
  { entityType, entityId, filters }: AuditPrintSelection,
): Promise<PrintedAuditEvents> {
  const events: BusinessEvent[] = [];
  let cursor: string | undefined;
  do {
    const page =
      entityType && entityId
        ? await service.listEntityEvents({
            workspaceId,
            entityType,
            entityId,
            cursor,
            pageSize: 100,
          })
        : await service.listEvents({
            ...toBusinessEventFilter(workspaceId, filters, cursor),
            pageSize: 100,
          });
    events.push(...page.events);
    cursor = page.nextCursor ?? undefined;
    if (events.length >= MAX_PRINTED_EVENTS) return { events, truncated: true };
  } while (cursor);
  return { events, truncated: false };
}
