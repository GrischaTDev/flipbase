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
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideActivity as Activity,
  LucideChevronDown,
  LucideChevronRight,
  LucideCheck,
  LucideDynamicIcon,
  LucideCheckCheck,
  LucideArrowLeft,
  LucideSearch,
} from '@lucide/angular';
import { map } from 'rxjs';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { PlatformDashboardService } from '../../services/platform-dashboard.service';
import { PlatformDashboardHeaderComponent } from '../../components/platform-dashboard/platform-dashboard-header.component';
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
import {
  loadPlatformErrors,
  platformErrorsKey,
  type PlatformErrorRows,
} from '../../services/platform-page-reads';

/** Detailanalyse eines Bereichs: jeder protokollierte Abbruch als Tabellenzeile. */
@Component({
  selector: 'app-platform-error-log',
  providers: [PlatformDashboardService],
  imports: [
    PlatformDashboardHeaderComponent,
    LucideDynamicIcon,
    RouterLink,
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
  private readonly prepared = inject(PreparedReadService);
  private readonly route = inject(ActivatedRoute);
  private readonly slug = toSignal(this.route.paramMap.pipe(map((params) => params.get('area'))), {
    initialValue: null,
  });

  readonly systemIcon = Activity;
  readonly dashboard = inject(PlatformDashboardService);
  private readonly params = toSignal(this.route.queryParamMap);
  readonly icons = {
    down: LucideChevronDown,
    right: LucideChevronRight,
    check: LucideCheck,
    read: LucideCheckCheck,
    back: LucideArrowLeft,
    search: LucideSearch,
  };
  readonly range = signal('month');
  readonly ranges = [
    { value: 'day', label: 'Letzte 24 Std.' },
    { value: 'month', label: 'Letzte 30 Tage' },
  ];
  readonly pending = signal<PlatformErrorEvent[] | null>(null);
  private pendingMore = false;
  readonly scoped = computed(() =>
    this.range() === 'day'
      ? this.events().filter(
          (e) => Date.parse(e.occurredAt) > (this.dashboard.last() || Date.now()) - 86400000,
        )
      : this.events(),
  );
  readonly hasNew = computed(() => this.filtered().some((e) => this.dashboard.isNew(e)));
  resetFilters() {
    this.query.set('');
    this.level.set('all');
    this.source.set('all');
    this.page.set(1);
  }
  changeRange(value: string | null) {
    this.range.set(value ?? 'month');
    this.page.set(1);
  }

  readonly area = computed(() => platformErrorAreaBySlug(this.slug()));
  readonly events = signal<PlatformErrorEvent[]>([]);
  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly hasMore = signal(false);
  readonly error = signal<string | null>(null);
  private revision = 0;
  private catchUp = false;
  private completeLoad() {
    if (!this.catchUp || this.loading() || this.loadingMore()) return;
    this.catchUp = false;
    void this.load(null, true);
  }

  readonly sourceLabel = platformErrorSourceLabel;
  readonly expanded = signal<number | null>(null);
  toggle(id: number) {
    this.expanded.update((current) => (current === id ? null : id));
    const event = this.filtered().find((e) => e.id === id);
    if (this.expanded() && event) void this.dashboard.mark([event]);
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
    { label: 'Bestätigt', value: 'confirmed' },
    { label: 'Ungelesen', value: 'unseen' },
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
    const events = this.scoped().filter((event) => {
      if (
        (level === 'confirmed'
          ? event.resolution !== 'Inzwischen bestätigt'
          : level === 'unseen'
            ? !this.dashboard.isNew(event) && this.expanded() !== event.id
            : level !== 'all' && event.severity !== level) ||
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
      const area = this.area(),
        params = this.params();
      if (!area) return;
      untracked(() => {
        this.resetFilters();
        const level = params?.get('severity');
        this.level.set(level === 'error' || level === 'warning' ? level : 'all');
        const id = Number(params?.get('id'));
        const target = Number.isSafeInteger(id) && id > 0 ? id : null;
        this.range.set(!target && params?.get('range') === 'day' ? 'day' : 'month');
        this.expanded.set(target);
        this.events.set([]);
        this.pending.set(null);
        this.loaded.set(false);
        this.error.set(null);
        this.hasMore.set(false);
        void this.load(target);
      });
    });
    let started = false;
    effect(() => {
      if (this.dashboard.revoked()) {
        ++this.revision;
        this.events.set([]);
        this.pending.set(null);
        this.hasMore.set(false);
        this.loading.set(false);
        this.error.set('Der Betreiberzugriff wurde beendet.');
        return;
      }
      if (!this.dashboard.revision()) return;
      untracked(() => {
        if (started) void this.load(null, true);
        else {
          started = true;
          const row = this.filtered().find((e) => e.id === this.expanded());
          if (row) void this.dashboard.mark([row]);
        }
      });
    });
  }

  private show(events: PlatformErrorEvent[], more: boolean) {
    this.events.set(events);
    this.hasMore.set(more);
    this.pending.set(null);
    this.page.set(
      Math.min(this.page(), Math.max(1, Math.ceil(this.filtered().length / this.pageSize))),
    );
  }
  acceptPending() {
    const rows = this.pending();
    if (!rows) return;
    this.show(rows, this.pendingMore);
    this.page.set(1);
    this.expanded.set(null);
  }

  async load(target: number | null = null, background = false): Promise<void> {
    const area = this.area();
    if (!area || this.dashboard.revoked()) return;
    if (background && (this.loading() || this.loadingMore())) {
      this.catchUp = true;
      return;
    }
    const revision = ++this.revision;
    const key = platformErrorsKey(area.area, target);
    const opening = !this.loaded();
    const prepared = opening ? this.prepared.take<PlatformErrorRows | null>(key)?.value : null;
    if (prepared) {
      this.loading.set(false);
      this.receive(prepared, target, background);
      return;
    }
    this.loading.set(true);
    try {
      const read = () =>
        loadPlatformErrors(
          this.log,
          area.area,
          [target, this.events().at(-1)?.id],
          () => revision === this.revision,
        );
      const result = await (opening ? this.prepared.read(key, read) : read());
      if (result && revision === this.revision) this.receive(result, target, background);
    } catch {
      if (revision === this.revision)
        this.error.set('Das Fehlerprotokoll konnte nicht geladen werden.');
    } finally {
      if (revision === this.revision) this.loading.set(false);
      this.completeLoad();
    }
  }

  private receive({ rows, more }: PlatformErrorRows, target: number | null, background: boolean) {
    const previous = this.events();
    this.error.set(null);
    this.loaded.set(true);
    const reading =
      this.expanded() ||
      this.page() > 1 ||
      this.query() ||
      this.source() !== 'all' ||
      this.level() !== 'all' ||
      this.sort().field !== 'occurredAt' ||
      this.sort().direction !== 'desc' ||
      window.scrollY > 80 ||
      (document.querySelector('[data-shell-main]')?.scrollTop ?? 0) > 80;
    if (
      background &&
      reading &&
      previous.length &&
      (rows.length !== previous.length ||
        rows.some((e, i) => e.id !== previous[i]?.id || e.resolution !== previous[i]?.resolution))
    ) {
      this.pendingMore = more;
      this.pending.set(rows);
      return;
    }
    this.show(rows, more);
    const focusId = target ?? (!background ? this.expanded() : null);
    if (!focusId) return;
    const index = this.filtered().findIndex((e) => e.id === focusId);
    if (index < 0) {
      this.error.set('Diese Meldung ist im Protokoll nicht mehr verfügbar.');
      return;
    }
    this.page.set(Math.floor(index / this.pageSize) + 1);
    if (!target) return;
    void this.dashboard.mark([this.filtered()[index]]);
    window.requestAnimationFrame?.(() =>
      Array.from(document.querySelectorAll('[data-event-diagnosis]'))
        .find((el) => el.getClientRects().length)
        ?.scrollIntoView?.({ block: 'nearest' }),
    );
  }

  async loadMore(): Promise<void> {
    const area = this.area();
    const last = this.events().at(-1);
    if (!area || !last || this.loadingMore() || this.loading() || this.dashboard.revoked()) return;
    const revision = this.revision;
    this.error.set(null);
    this.loadingMore.set(true);
    try {
      const older = await this.log.list(area.area, last.id);
      if (revision !== this.revision) return;
      this.events.update((events) => [...events, ...older]);
      this.pending.update((rows) =>
        rows ? [...new Map([...rows, ...older].map((row) => [row.id, row])).values()] : null,
      );
      this.pendingMore = older.length >= PLATFORM_ERROR_PAGE_SIZE;
      this.hasMore.set(older.length >= PLATFORM_ERROR_PAGE_SIZE);
    } catch {
      if (revision === this.revision)
        this.error.set('Ältere Einträge konnten nicht geladen werden.');
    } finally {
      this.loadingMore.set(false);
      this.completeLoad();
    }
  }
}
