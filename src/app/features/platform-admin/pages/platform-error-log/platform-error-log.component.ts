import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { TableSortHeaderComponent } from '../../../../shared/components/table-sort-header/table-sort-header.component';
import type { TableSortState } from '../../../../core/models/table-preferences.models';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { LucideActivity as Activity, LucideRefreshCw as RefreshCw } from '@lucide/angular';
import { map } from 'rxjs';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import {
  PlatformErrorEvent,
  groupListingErrors,
  platformErrorAreaBySlug,
  platformErrorSeverity,
  platformErrorSourceLabel,
} from '../../models/platform-error-log';
import {
  PLATFORM_ERROR_PAGE_SIZE,
  PlatformErrorLogService,
} from '../../services/platform-error-log.service';

/** Detailanalyse eines Bereichs: jeder protokollierte Abbruch als Tabellenzeile. */
@Component({
  selector: 'app-platform-error-log',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    CustomSelectComponent,
    TableSortHeaderComponent,
    BadgeComponent,
    ButtonComponent,
    DataTableComponent,
    PageHeaderComponent,
  ],
  templateUrl: './platform-error-log.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformErrorLogComponent {
  private readonly log = inject(PlatformErrorLogService);
  private readonly route = inject(ActivatedRoute);
  private readonly slug = toSignal(this.route.paramMap.pipe(map((params) => params.get('area'))), {
    initialValue: null,
  });

  readonly systemIcon = Activity;
  readonly refreshIcon = RefreshCw;
  readonly area = computed(() => platformErrorAreaBySlug(this.slug()));
  readonly events = signal<PlatformErrorEvent[]>([]);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly hasMore = signal(false);
  readonly error = signal<string | null>(null);
  private revision = 0;

  readonly sourceLabel = platformErrorSourceLabel;
  readonly expanded = signal<number | null>(null);
  toggle(id: number) {
    this.expanded.update((current) => (current === id ? null : id));
  }
  readonly query = signal('');
  readonly level = signal('all');
  readonly source = signal('all');
  readonly page = signal(1);
  readonly pageSize = 15;
  readonly sort = signal<TableSortState<string>>({ field: 'occurredAt', direction: 'desc' });
  readonly levels = [
    { label: 'Alle Meldungen', value: 'all' },
    { label: 'Fehler', value: 'error' },
    { label: 'Hinweise', value: 'warning' },
  ];
  readonly sources = computed(() => [
    { label: 'Alle Quellen', value: 'all' },
    ...[...new Set(this.events().map((event) => event.source))].map((value) => ({
      value,
      label: this.sourceLabel(value),
    })),
  ]);
  readonly filtered = computed(() => {
    const query = this.query().trim().toLowerCase();
    const level = this.level(),
      source = this.source(),
      sort = this.sort();
    const events = this.events().filter((event) => {
      if (
        (level !== 'all' && event.severity !== level) ||
        (source !== 'all' && event.source !== source)
      )
        return false;
      if (/^#\d+$/.test(query)) return '#' + event.referenceId === query;
      return (
        !query ||
        [
          event.areaLabel,
          event.code,
          event.diagnosis,
          event.message,
          event.accountLabel,
          event.userEmail,
          event.referenceId,
          event.resolution,
          this.sourceLabel(event.source),
          ...event.detail.map((entry) => entry.value),
          ...event.fields.map((entry) => entry.label + ' ' + entry.value),
        ]
          .join(' ')
          .toLowerCase()
          .includes(query)
      );
    });
    const sign = sort.direction === 'asc' ? 1 : -1;
    return groupListingErrors(events, this.expanded()).sort(
      (left, right) =>
        sign *
        (sort.field === 'occurredAt'
          ? Date.parse(left.occurredAt) - Date.parse(right.occurredAt) || left.id - right.id
          : left.diagnosis.localeCompare(right.diagnosis, 'de')),
    );
  });
  readonly visible = computed(() =>
    this.filtered().slice((this.page() - 1) * this.pageSize, this.page() * this.pageSize),
  );
  changeSort(sort: TableSortState<string>) {
    this.sort.set(sort);
    this.page.set(1);
  }

  readonly severity = platformErrorSeverity;

  constructor() {
    effect(() => {
      if (this.area()) {
        const params = this.route.snapshot?.queryParamMap;
        const level = params?.get('severity');
        this.level.set(level === 'error' || level === 'warning' ? level : 'all');
        this.source.set('all');
        this.query.set('');
        this.expanded.set(params?.get('id') ? Number(params.get('id')) : null);
        this.events.set([]);
        this.hasMore.set(false);
        void this.load();
      }
    });
  }

  async load(): Promise<void> {
    const area = this.area();
    if (!area) return;
    const revision = ++this.revision;
    this.page.set(1);
    this.loading.set(true);
    this.error.set(null);
    try {
      const events = await this.log.list(area.area);
      if (revision !== this.revision) return;
      this.events.set(events);
      this.hasMore.set(events.length >= PLATFORM_ERROR_PAGE_SIZE);
    } catch {
      if (revision === this.revision) {
        this.events.set([]);
        this.error.set('Das Fehlerprotokoll konnte nicht geladen werden.');
      }
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }

  async loadMore(): Promise<void> {
    const area = this.area();
    const last = this.events().at(-1);
    if (!area || !last || this.loadingMore()) return;
    const revision = this.revision;
    this.error.set(null);
    this.loadingMore.set(true);
    try {
      const older = await this.log.list(area.area, last.id);
      if (revision !== this.revision) return;
      this.events.update((events) => [...events, ...older]);
      this.hasMore.set(older.length >= PLATFORM_ERROR_PAGE_SIZE);
    } catch {
      if (revision === this.revision)
        this.error.set('Ältere Einträge konnten nicht geladen werden.');
    } finally {
      this.loadingMore.set(false);
    }
  }
}
