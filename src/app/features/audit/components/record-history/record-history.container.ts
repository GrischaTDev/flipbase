import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import {
  BusinessEntityType,
  BusinessEvent,
  BusinessEventPage,
} from '../../../../core/models/business-event.models';
import { BusinessEventService } from '../../../../core/services/business-event.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { RecordHistoryComponent } from './record-history.component';
import { RECORD_HISTORY_PAGE_SIZE, recordHistoryKey } from '../../prepare-record-history';
import { RecordTimelineComponent } from '../record-timeline/record-timeline.component';

@Component({
  selector: 'app-record-history-container',
  imports: [RecordHistoryComponent, RecordTimelineComponent],
  templateUrl: './record-history.container.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordHistoryContainer {
  readonly entityType = input.required<BusinessEntityType>();
  readonly entityId = input.required<string>();
  readonly heading = input('Änderungsverlauf');
  readonly appearance = input<'default' | 'section'>('default');
  readonly refreshKey = input<number | string>(0);

  private readonly businessEventService = inject(BusinessEventService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly preparedReads = inject(PreparedReadService);
  private requestVersion = 0;

  readonly events = signal<readonly BusinessEvent[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
      const entityType = this.entityType();
      const entityId = this.entityId();
      this.refreshKey();
      if (entityType === 'purchase' || entityType === 'sale') return;
      this.startOver(workspaceId, entityType, entityId);
    });
  }

  reload(): void {
    this.startOver(
      this.workspaceService.currentWorkspace()?.id ?? null,
      this.entityType(),
      this.entityId(),
    );
  }

  loadMore(): void {
    const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
    const cursor = this.nextCursor();
    if (!workspaceId || !cursor || this.loading()) return;
    void this.load(workspaceId, this.entityType(), this.entityId(), cursor, false);
  }

  private startOver(
    workspaceId: string | null,
    entityType: BusinessEntityType,
    entityId: string,
  ): void {
    this.requestVersion += 1;
    this.events.set([]);
    this.nextCursor.set(null);
    this.error.set(null);
    this.loading.set(false);
    if (!workspaceId || !entityId) return;
    void this.load(workspaceId, entityType, entityId, undefined, true);
  }

  private async load(
    workspaceId: string,
    entityType: BusinessEntityType,
    entityId: string,
    cursor: string | undefined,
    replace: boolean,
  ): Promise<void> {
    const version = ++this.requestVersion;
    this.loading.set(true);
    this.error.set(null);
    try {
      const key = recordHistoryKey(entityType, entityId);
      const read = () =>
        this.businessEventService.listEntityEvents({
          workspaceId,
          entityType,
          entityId,
          cursor,
          pageSize: RECORD_HISTORY_PAGE_SIZE,
        });
      const page = cursor
        ? await read()
        : (this.preparedReads.take<BusinessEventPage>(key)?.value ??
          (await this.preparedReads.read(key, read)));
      if (version !== this.requestVersion) return;
      this.events.update((previous) => (replace ? page.events : [...previous, ...page.events]));
      this.nextCursor.set(page.nextCursor);
    } catch (cause: unknown) {
      if (version !== this.requestVersion) return;
      this.events.set([]);
      this.nextCursor.set(null);
      this.error.set(cause instanceof Error ? cause.message : 'Unbekannter Fehler');
    } finally {
      if (version === this.requestVersion) this.loading.set(false);
    }
  }
}
