import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { LucideDownload, LucideFileText, LucideFilter, LucideRefreshCw } from '@lucide/angular';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import {
  BusinessEntityType,
  BusinessEvent,
  BusinessEventFilter,
  BusinessEventPage,
} from '../../../../core/models/business-event.models';
import { WorkspaceRole } from '../../../../core/models/flipbase.models';
import { AuditExportService } from '../../services/audit-export.service';
import {
  BusinessEventService,
  redactBusinessEventValue,
} from '../../../../core/services/business-event.service';
import { ExportService } from '../../services/export.service';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { InventoryService } from '../../../../core/services/inventory.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { SalesService } from '../../../../core/services/sales.service';
import { WorkspaceMemberService } from '../../../../core/services/workspace-member.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import {
  CustomSelectComponent,
  SelectOption,
} from '../../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { DatePickerComponent } from '../../../../shared/components/date-picker/date-picker.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';

export interface AuditFilterValue {
  readonly from: string;
  readonly to: string;
  readonly actorId: string;
  readonly entityType: BusinessEntityType | '';
  readonly eventType: string;
  readonly pageSize: number;
}

const ENTITY_TYPES: readonly BusinessEntityType[] = [
  'purchase',
  'inventory_item',
  'sale',
  'return',
  'expense',
  'export',
  'workspace',
];
export type AuditAccessState = 'loading' | 'authorized' | 'forbidden';

export function canExportAuditData(role: WorkspaceRole | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'accountant';
}

export function resolveAuditAccessState(
  membershipLoaded: boolean,
  role: WorkspaceRole | null,
): AuditAccessState {
  if (!membershipLoaded) return 'loading';
  return canExportAuditData(role) ? 'authorized' : 'forbidden';
}

export function auditFiltersFromQueryParams(params: ParamMap): AuditFilterValue {
  const entity = params.get('entity') ?? '';
  const requestedPageSize = Number(params.get('pageSize') ?? 50);
  return {
    from: /^\d{4}-\d{2}-\d{2}$/u.test(params.get('from') ?? '') ? params.get('from')! : '',
    to: /^\d{4}-\d{2}-\d{2}$/u.test(params.get('to') ?? '') ? params.get('to')! : '',
    actorId: params.get('actor') ?? '',
    entityType: ENTITY_TYPES.includes(entity as BusinessEntityType)
      ? (entity as BusinessEntityType)
      : '',
    eventType: (params.get('event') ?? '').trim(),
    pageSize: Number.isFinite(requestedPageSize)
      ? Math.min(100, Math.max(10, Math.trunc(requestedPageSize)))
      : 50,
  };
}

export function toBusinessEventFilter(
  workspaceId: string,
  value: AuditFilterValue,
  cursor?: string,
): BusinessEventFilter {
  return {
    workspaceId,
    ...(value.entityType ? { entityType: value.entityType } : {}),
    ...(value.eventType ? { eventType: value.eventType } : {}),
    ...(value.actorId ? { actorId: value.actorId } : {}),
    ...(value.from ? { from: localDayBoundaryAsUtc(value.from, false) } : {}),
    ...(value.to ? { to: localDayBoundaryAsUtc(value.to, true) } : {}),
    ...(cursor ? { cursor } : {}),
    pageSize: value.pageSize,
  };
}

export function auditPageKey(workspaceId: string, filters: AuditFilterValue): string {
  return `audit-page:${JSON.stringify([workspaceId, filters])}`;
}

function localDayBoundaryAsUtc(value: string, endOfDay: boolean): string {
  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const localStart = new Date(year, month - 1, day);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    localStart.getFullYear() !== year ||
    localStart.getMonth() !== month - 1 ||
    localStart.getDate() !== day
  ) {
    throw new Error('Das Filterdatum ist ungültig.');
  }
  const timestamp = endOfDay
    ? new Date(year, month - 1, day + 1).getTime() - 1
    : localStart.getTime();
  return new Date(timestamp).toISOString();
}

type CsvList = 'Einkäufe' | 'Artikel' | 'Verkäufe';

@Component({
  selector: 'app-data-and-audit',
  imports: [
    ReactiveFormsModule,
    CustomSelectComponent,
    DataTableComponent,
    ButtonComponent,
    DatePickerComponent,
    TextFieldComponent,
    DatePipe,
  ],
  templateUrl: './data-and-audit.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class DataAndAuditComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly workspaceService = inject(WorkspaceService);
  readonly memberService = inject(WorkspaceMemberService);
  private readonly eventService = inject(BusinessEventService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly exportService = inject(AuditExportService);
  private readonly csvExportService = inject(ExportService);
  private readonly purchaseService = inject(PurchaseService);
  private readonly inventoryService = inject(InventoryService);
  private readonly salesService = inject(SalesService);
  private readonly toast = inject(ToastService);

  readonly filterIcon = LucideFilter;
  readonly refreshIcon = LucideRefreshCw;
  readonly downloadIcon = LucideDownload;
  readonly fileIcon = LucideFileText;

  readonly filters = new FormGroup({
    from: new FormControl('', { nonNullable: true }),
    to: new FormControl('', { nonNullable: true }),
    actorId: new FormControl('', { nonNullable: true }),
    entityType: new FormControl<BusinessEntityType | ''>('', { nonNullable: true }),
    eventType: new FormControl('', { nonNullable: true }),
    pageSize: new FormControl(50, { nonNullable: true }),
  });
  readonly entityOptions: readonly SelectOption<BusinessEntityType | ''>[] = [
    { value: '', label: 'Alle Datensatzarten' },
    { value: 'purchase', label: 'Einkauf' },
    { value: 'inventory_item', label: 'Inventarartikel' },
    { value: 'sale', label: 'Verkauf' },
    { value: 'return', label: 'Retoure' },
    { value: 'expense', label: 'Ausgabe' },
    { value: 'export', label: 'Export' },
    { value: 'workspace', label: 'Konto' },
  ];
  readonly pageSizeOptions: readonly SelectOption<number>[] = [
    { value: 25, label: '25 Einträge' },
    { value: 50, label: '50 Einträge' },
    { value: 100, label: '100 Einträge' },
  ];
  readonly actorOptions = computed<readonly SelectOption<string>[]>(() => [
    { value: '', label: 'Alle Benutzer' },
    ...this.memberService.members().map((member) => ({
      value: member.user_id,
      label: member.full_name || member.email || member.user_id,
    })),
  ]);

  readonly events = signal<readonly BusinessEvent[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly isLoading = signal(false);
  readonly confirmed = signal(false);
  private lastFilter?: string;
  readonly isLoadingMore = signal(false);
  readonly filtersExpanded = signal(false);
  readonly additionalExportsExpanded = signal(false);
  readonly error = signal<string | null>(null);
  readonly loadingCsv = signal<CsvList | null>(null);
  readonly isExporting = signal(false);
  readonly exportProgress = signal(0);
  readonly auditAccessState = computed(() =>
    resolveAuditAccessState(
      this.memberService.isCurrentWorkspaceLoaded(),
      this.memberService.currentUserRole(),
    ),
  );
  readonly isAuthorized = computed(() => this.auditAccessState() === 'authorized');
  private requestSequence = 0;
  private loadedAccessContext: string | null = null;
  private exportAbortController: AbortController | null = null;

  constructor() {
    this.filters.setValue(auditFiltersFromQueryParams(this.route.snapshot.queryParamMap));
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
      const accessState = this.auditAccessState();
      const role = this.memberService.currentUserRole();

      if (!workspaceId) {
        this.loadedAccessContext = null;
        this.requestSequence++;
        this.confirmed.set(false);
        this.events.set([]);
        this.nextCursor.set(null);
        this.error.set(null);
        return;
      }

      const accessContext = `${workspaceId}:${accessState}:${role ?? 'none'}`;
      if (accessContext === this.loadedAccessContext) return;
      this.loadedAccessContext = accessContext;
      this.requestSequence++;
      this.confirmed.set(false);
      this.events.set([]);
      this.nextCursor.set(null);
      this.isLoading.set(false);
      this.isLoadingMore.set(false);

      if (accessState === 'loading') {
        this.error.set(null);
        return;
      }

      if (accessState === 'forbidden') {
        this.error.set(
          'Für das globale Prüfprotokoll ist eine Inhaber-, Admin- oder Buchhaltungsrolle erforderlich.',
        );
        return;
      }

      void this.loadPage(true);
    });
  }

  async applyFilters(): Promise<void> {
    const value = this.filters.getRawValue();
    if (value.from && value.to && value.from > value.to) {
      this.error.set('Das Startdatum darf nicht nach dem Enddatum liegen.');
      return;
    }
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        from: value.from || null,
        to: value.to || null,
        actor: value.actorId || null,
        entity: value.entityType || null,
        event: value.eventType.trim() || null,
        pageSize: value.pageSize,
      },
      replaceUrl: true,
    });
    await this.loadPage(true);
  }

  async loadMore(): Promise<void> {
    if (!this.nextCursor() || this.isLoadingMore()) return;
    await this.loadPage(false);
  }

  async downloadArchive(): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || !this.isAuthorized() || this.isExporting()) return;
    this.exportAbortController = new AbortController();
    this.isExporting.set(true);
    this.exportProgress.set(0);
    this.error.set(null);
    try {
      const archive = await this.exportService.createArchive({
        workspaceId,
        pageSize: 100,
        signal: this.exportAbortController.signal,
        onProgress: (progress) => this.exportProgress.set(progress),
      });
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
      this.exportService.downloadArchive(archive);
      if (archive.documentFailures.length > 0) {
        this.toast.warning(
          'Datenarchiv wurde mit fehlenden Originalbelegen erstellt.',
          `${archive.documentFailures.length} Belegdatei(en) fehlen oder konnten nicht geladen werden. Details stehen in document-downloads.json.`,
        );
      } else {
        this.toast.success('Datenarchiv wurde erstellt.');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      this.error.set(
        error instanceof Error ? error.message : 'Das Datenarchiv konnte nicht erstellt werden.',
      );
    } finally {
      this.isExporting.set(false);
      this.exportAbortController = null;
    }
  }

  cancelExport(): void {
    this.exportAbortController?.abort();
  }

  async openPrintView(): Promise<void> {
    await this.router.navigate(['/settings/data/print'], {
      queryParams: this.route.snapshot.queryParams,
    });
  }

  downloadPurchasesCsv(): Promise<void> {
    return this.downloadCsv('Einkäufe', 'flipbase-einkaeufe.csv', async (workspaceId) =>
      this.csvExportService.generatePurchasesCsv([
        ...(await this.purchaseService.requireAllPurchases(workspaceId)),
      ]),
    );
  }

  downloadInventoryCsv(): Promise<void> {
    return this.downloadCsv('Artikel', 'flipbase-inventar.csv', async (workspaceId) =>
      this.csvExportService.generateInventoryCsv([
        ...(await this.inventoryService.requireAllItems(workspaceId)),
      ]),
    );
  }

  downloadSalesCsv(): Promise<void> {
    return this.downloadCsv('Verkäufe', 'flipbase-verkaeufe.csv', async (workspaceId) =>
      this.csvExportService.generateSalesCsv([
        ...(await this.salesService.requireAllSales(workspaceId)),
      ]),
    );
  }

  /** Lädt zuerst alle Einträge; bei einem Fehler oder Kontowechsel entsteht keine Datei. */
  private async downloadCsv(
    list: CsvList,
    fileName: string,
    createCsv: (workspaceId: string) => Promise<string>,
  ): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || this.loadingCsv()) return;
    this.loadingCsv.set(list);
    try {
      const csv = await createCsv(workspaceId);
      if (this.workspaceService.currentWorkspace()?.id !== workspaceId) return;
      this.csvExportService.downloadFile(csv, fileName, 'text/csv;charset=utf-8;');
    } catch {
      if (this.workspaceService.currentWorkspace()?.id === workspaceId)
        this.toast.error(
          `${list} konnten nicht exportiert werden.`,
          'Es wurde keine Datei erstellt. Bitte erneut versuchen.',
        );
    } finally {
      this.loadingCsv.set(null);
    }
  }

  actorLabel(actorId: string | null): string {
    if (!actorId) return 'System';
    const member = this.memberService.members().find((candidate) => candidate.user_id === actorId);
    return member?.full_name || member?.email || actorId;
  }

  entityLabel(type: BusinessEntityType): string {
    return this.entityOptions.find((option) => option.value === type)?.label ?? type;
  }

  formattedChanges(event: BusinessEvent): string {
    return JSON.stringify(redactBusinessEventValue(event.changes), null, 2);
  }

  private async loadPage(reset: boolean): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId) return;
    if (!this.memberService.isCurrentWorkspaceLoaded()) {
      this.error.set(null);
      return;
    }
    if (!this.isAuthorized()) {
      this.confirmed.set(false);
      this.events.set([]);
      this.nextCursor.set(null);
      this.error.set(
        'Für das globale Prüfprotokoll ist eine Inhaber-, Admin- oder Buchhaltungsrolle erforderlich.',
      );
      return;
    }
    const sequence = ++this.requestSequence;
    const filters = this.filters.getRawValue();
    const filter = auditPageKey(workspaceId, filters);
    if (reset && filter !== this.lastFilter) {
      this.confirmed.set(false);
      this.events.set([]);
      this.nextCursor.set(null);
    }
    const prepared = reset ? this.preparedReads.take<BusinessEventPage>(filter) : null;
    if (prepared) {
      this.error.set(null);
      this.showPage(prepared.value, reset, filter);
      return;
    }
    if (reset) this.isLoading.set(true);
    else this.isLoadingMore.set(true);
    this.error.set(null);
    try {
      const cursor = reset ? undefined : (this.nextCursor() ?? undefined);
      const read = () =>
        this.eventService.listEvents(toBusinessEventFilter(workspaceId, filters, cursor));
      const page = await (reset ? this.preparedReads.read(filter, read) : read());
      if (
        sequence !== this.requestSequence ||
        this.workspaceService.currentWorkspace()?.id !== workspaceId
      ) {
        return;
      }
      this.showPage(page, reset, filter);
    } catch (error) {
      if (sequence !== this.requestSequence) return;
      this.error.set(
        error instanceof Error ? error.message : 'Das Prüfprotokoll konnte nicht geladen werden.',
      );
    } finally {
      if (sequence === this.requestSequence) {
        this.isLoading.set(false);
        this.isLoadingMore.set(false);
      }
    }
  }

  private showPage(page: BusinessEventPage, reset: boolean, filter: string): void {
    this.events.update((current) => (reset ? page.events : [...current, ...page.events]));
    this.lastFilter = filter;
    this.confirmed.set(true);
    this.nextCursor.set(page.nextCursor);
  }
}
