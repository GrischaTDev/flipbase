import type { Injector } from '@angular/core';
import type { BusinessEntityType } from '../../core/models/business-event.models';
import { BusinessEventService } from '../../core/services/business-event.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { RecordTimelineService } from './services/record-timeline.service';

export const RECORD_HISTORY_PAGE_SIZE = 20;

export function recordHistoryKey(entityType: BusinessEntityType, entityId: string): string {
  return `record-history:${entityType}:${entityId}`;
}

/** Liest den Anfang von Chronik oder Änderungsverlauf für eine Seite, die gleich erscheint. */
export async function prepareRecordHistory(
  injector: Injector,
  workspaceId: string,
  entityType: BusinessEntityType,
  entityId: string,
  isCurrent: () => boolean,
): Promise<void> {
  await injector.get(PreparedReadService).prepare<unknown>(
    recordHistoryKey(entityType, entityId),
    () =>
      entityType === 'purchase' || entityType === 'sale'
        ? injector.get(RecordTimelineService).list(workspaceId, entityType, entityId)
        : injector.get(BusinessEventService).listEntityEvents({
            workspaceId,
            entityType,
            entityId,
            pageSize: RECORD_HISTORY_PAGE_SIZE,
          }),
    isCurrent,
  );
}
