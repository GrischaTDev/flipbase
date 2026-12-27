import { DatePipe, Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { PrintActionsComponent } from '../../../../shared/components/print-actions/print-actions.component';
import { ActivatedRoute } from '@angular/router';
import { BusinessEvent } from '../../../../core/models/business-event.models';
import {
  BusinessEventService,
  redactBusinessEventValue,
} from '../../../../core/services/business-event.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceMemberService } from '../../../../core/services/workspace-member.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { auditFiltersFromQueryParams } from '../data-and-audit/data-and-audit.component';
import {
  auditPrintKey,
  auditPrintSelection,
  mayPrintAudit,
  type PrintedAuditEvents,
  readPrintedAuditEvents,
} from './printed-audit-events';

export interface PrintableAuditEvent {
  readonly id: string;
  readonly entityReference: string;
  readonly label: string;
  readonly eventType: string;
  readonly actorId: string | null;
  readonly reason: string | null;
  readonly createdAt: string;
  readonly changes: string;
}

export function summarizeAuditEvent(event: BusinessEvent): PrintableAuditEvent {
  return {
    id: event.id,
    entityReference: `${event.entityType} / ${event.entityId}`,
    label: event.eventLabel,
    eventType: event.eventType,
    actorId: event.actorId,
    reason: event.reason,
    createdAt: event.createdAt,
    changes: JSON.stringify(redactBusinessEventValue(event.changes), null, 2),
  };
}

export function printAuditDocument(print: () => void): void {
  print();
}

@Component({
  selector: 'app-audit-print',
  imports: [DatePipe, PrintActionsComponent],
  templateUrl: './audit-print.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class AuditPrintComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly memberService = inject(WorkspaceMemberService);
  private readonly eventsService = inject(BusinessEventService);
  private readonly preparedReads = inject(PreparedReadService);

  readonly generatedAt = signal(new Date().toISOString());
  readonly events = signal<readonly PrintableAuditEvent[]>([]);
  readonly isLoading = signal(false);
  readonly error = signal<string | null>(null);
  readonly workspace = computed(() => this.workspaceService.currentWorkspace());
  readonly filters = auditFiltersFromQueryParams(this.route.snapshot.queryParamMap);
  private loadSequence = 0;

  constructor() {
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id;
      if (!workspaceId) return;
      // Vor den Mitgliedern steht die Rolle nicht fest; sonst erschiene kurz eine falsche Sperre.
      if (!this.memberService.isCurrentWorkspaceLoaded()) {
        this.isLoading.set(true);
        return;
      }
      void this.load(workspaceId);
    });
  }

  print(): void {
    printAuditDocument(() => window.print());
  }

  back(): void {
    this.location.back();
  }

  actorLabel(actorId: string | null): string {
    if (!actorId) return 'System';
    const member = this.memberService.members().find((candidate) => candidate.user_id === actorId);
    return member?.full_name || member?.email || actorId;
  }

  private async load(workspaceId: string): Promise<void> {
    const sequence = ++this.loadSequence;
    const selection = auditPrintSelection(this.route.snapshot.queryParamMap);
    if (!mayPrintAudit(selection, this.memberService.currentUserRole())) {
      this.isLoading.set(false);
      this.error.set(
        'Für die globale Druckansicht ist eine Inhaber-, Admin- oder Buchhaltungsrolle erforderlich.',
      );
      this.events.set([]);
      return;
    }
    this.error.set(null);
    const key = auditPrintKey(workspaceId, selection);
    const prepared = this.preparedReads.take<PrintedAuditEvents>(key);
    if (prepared) {
      this.isLoading.set(false);
      this.show(prepared.value);
      return;
    }
    this.isLoading.set(true);
    try {
      const printed = await this.preparedReads.read(key, () =>
        readPrintedAuditEvents(this.eventsService, workspaceId, selection),
      );
      if (
        sequence !== this.loadSequence ||
        this.workspaceService.currentWorkspace()?.id !== workspaceId
      ) {
        return;
      }
      this.show(printed);
    } catch (error) {
      if (sequence !== this.loadSequence) return;
      this.error.set(
        error instanceof Error ? error.message : 'Die Druckansicht konnte nicht geladen werden.',
      );
      this.events.set([]);
    } finally {
      if (sequence === this.loadSequence) this.isLoading.set(false);
    }
  }

  private show({ events, truncated }: PrintedAuditEvents): void {
    if (truncated)
      this.error.set(
        'Die Druckansicht ist auf 5.000 Vorgänge begrenzt. Nutze für vollständige Daten das ZIP-Archiv.',
      );
    this.events.set(events.map(summarizeAuditEvent));
    this.generatedAt.set(new Date().toISOString());
  }
}
