import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { LucideChevronLeft, LucideChevronRight, LucideDownload } from '@lucide/angular';
import type { TableSortState } from '../../../../core/models/table-preferences.models';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { TableSortHeaderComponent } from '../../../../shared/components/table-sort-header/table-sort-header.component';
import {
  type DsaDay,
  change,
  date,
  level,
  levels,
  mean,
  number,
  percent,
  reason,
} from './vinted-monitor';

const series = [
  { key: 'bans', label: 'Sperrmeldungen', color: 'var(--fb-color-brand-text)' },
  { key: 'products', label: 'Löschmeldungen', color: 'var(--fb-color-success-text)' },
] as const;
type Metric = (typeof series)[number]['key'];
type Field = Metric | 'day';

@Component({
  selector: 'app-vinted-moderation',
  templateUrl: './vinted-moderation.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonComponent,
    CardComponent,
    SegmentedChoiceComponent,
    DataTableComponent,
    TableSortHeaderComponent,
  ],
  host: { class: 'block space-y-4' },
})
export class VintedModerationComponent {
  readonly days = input.required<DsaDay[]>();
  readonly number = number;
  readonly percent = percent;
  readonly change = change;
  readonly date = date;
  readonly reason = reason;
  readonly levels = levels;
  readonly series = series;
  readonly left = LucideChevronLeft;
  readonly right = LucideChevronRight;
  readonly download = LucideDownload;
  readonly columns: { field: Field; label: string }[] = [
    { field: 'day', label: 'Eingangstag' },
    { field: 'bans', label: 'Sperren' },
    { field: 'products', label: 'Löschungen' },
  ];
  readonly sort = signal<TableSortState<Field>>({ field: 'day', direction: 'desc' });
  readonly ranges = computed(() =>
    [7, 14, 21, 30]
      .filter((n) => n <= this.days().length)
      .map((n) => ({ value: String(n), label: n + ' T.' })),
  );
  readonly range = linkedSignal(() => String(Math.min(this.days().length, 21)));
  readonly filter = signal('both');
  readonly chart = signal('area');
  readonly reference = signal(true);
  readonly baseline = computed(() => this.days().slice(-21));
  readonly latest = computed(() => this.days()[this.days().length - 1]);
  readonly previous = computed(() => this.days().at(-2));
  readonly averages = computed(() => ({
    bans: mean(this.baseline(), 'bans'),
    products: mean(this.baseline(), 'products'),
  }));
  readonly status = computed(() =>
    this.baseline().length >= 7 && this.averages().bans
      ? level(this.latest().bans, this.averages().bans)
      : -1,
  );
  readonly visible = computed(() => this.days().slice(-Number(this.range())));
  readonly page = linkedSignal(() => {
    this.sort();
    this.visible();
    return 1;
  });
  readonly rows = computed(() => {
    const { field, direction } = this.sort();
    return [...this.visible()].sort(
      (a, b) =>
        (direction === 'asc' ? 1 : -1) *
        (field === 'day' ? a.day.localeCompare(b.day) : a[field] - b[field]),
    );
  });
  readonly pageRows = computed(() => this.rows().slice((this.page() - 1) * 7, this.page() * 7));
  readonly max = computed(() => ({
    bans: Math.max(...this.visible().map((d) => d.bans)),
    products: Math.max(...this.visible().map((d) => d.products)),
  }));
  readonly active = linkedSignal(() => this.visible().length - 1);
  readonly selected = computed(() => this.visible()[this.active()]);
  readonly priorDay = computed(() => this.days()[this.days().indexOf(this.selected()) - 1]);
  readonly monthHigh = computed(() => {
    const month = this.selected().day.slice(0, 7);
    const rows = this.days().filter((d) => d.day.startsWith(month));
    return {
      bans: Math.max(...rows.map((d) => d.bans)),
      products: Math.max(...rows.map((d) => d.products)),
    };
  });
  readonly shortcuts = computed(() => {
    const key = this.filter() === 'products' ? 'products' : 'bans';
    const values = this.visible().map((d) => d[key]);
    return [
      { label: 'Spitze', index: values.indexOf(Math.max(...values)) },
      { label: 'Ruhigster Tag', index: values.indexOf(Math.min(...values)) },
      { label: 'Letzter Tag', index: values.length - 1 },
    ];
  });
  readonly width = computed(() => 700 / this.visible().length);
  readonly lines = computed(() => {
    const keys = series.filter((s) => this.filter() === 'both' || this.filter() === s.key);
    const upper =
      Math.ceil(
        Math.max(1, ...keys.map((k) => Math.max(this.max()[k.key], this.averages()[k.key]))) /
          40000,
      ) * 40000;
    const y = (n: number) => 200 - (200 * n) / upper;
    const gap = this.width();
    const plots = keys.map((s, index) => {
      const points = this.visible().map((d, i) => ({ x: (i + 0.5) * gap, y: y(d[s.key]) }));
      const path = 'M' + points.map((p) => p.x + ',' + p.y).join(' L');
      return {
        ...s,
        points,
        path,
        average: y(this.averages()[s.key]),
        offset: (index - keys.length / 2) * gap * 0.36,
      };
    });
    return { plots, ticks: [upper, upper * 0.75, upper * 0.5, upper * 0.25, 0] };
  });
  readonly unknown = computed(() => {
    const d = this.latest();
    return d.total - d.automated - d.partial - d.unautomated;
  });

  exportCsv() {
    const data = [
      [
        'EU-Eingangstag',
        'Dauerhafte Sperrmeldungen',
        'Produktentfernungen',
        'Vollautomatisch (alle)',
        'Alle Meldungen',
        'Vollautomatische Sperren',
        'EU-Archiv-ID',
      ],
      ...this.rows().map((d) => [
        d.day,
        d.bans,
        d.products,
        d.automated,
        d.total,
        d.automated_bans,
        d.archive_id,
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob(['\ufeff' + data.map((row) => row.join(';')).join('\r\n')], {
        type: 'text/csv;charset=utf-8',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Vinted-UAB-' + this.latest().day + '-' + this.range() + 'T.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
