import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  LucideArrowUp,
  LucideChevronLeft,
  LucideChevronRight,
  LucideChartColumn,
  LucideChartLine,
  LucideDynamicIcon,
  LucideBan,
  LucideTrash2,
  LucideBot,
  LucideTag,
} from '@lucide/angular';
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
  banTrend,
  levels,
  number,
  percent,
  reason,
} from './vinted-monitor';

const series = [
  {
    key: 'bans',
    label: 'Sperrmeldungen',
    icon: LucideBan,
    color: 'var(--fb-nav-0, var(--fb-chart-1))',
  },
  {
    key: 'products',
    icon: LucideTrash2,
    label: 'Löschmeldungen',
    color: 'var(--fb-nav-1, var(--fb-color-success-text))',
  },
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
    LucideDynamicIcon,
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
  readonly peakIcon = LucideArrowUp;
  readonly left = LucideChevronLeft;
  readonly right = LucideChevronRight;
  readonly columns: { field: Field; label: string }[] = [
    { field: 'day', label: 'Datum' },
    { field: 'bans', label: 'Sperren' },
    { field: 'products', label: 'Löschungen' },
  ];
  readonly sort = signal<TableSortState<Field>>({ field: 'day', direction: 'desc' });
  readonly ranges = computed(() =>
    [7, 14, 21, 30]
      .filter((n) => n <= this.days().length)
      .map((n) => ({ value: String(n), label: n + ' Tage' })),
  );
  readonly range = linkedSignal(() =>
    String([21, 14, 7].find((n) => n <= this.days().length) ?? this.days().length),
  );
  readonly filter = signal('both');
  readonly chart = signal('area');
  readonly trend = computed(() => banTrend(this.days(), this.selected()));
  readonly levelColors = [
    'var(--fb-nav-1, var(--fb-color-success-text))',
    'var(--fb-nav-0, var(--fb-chart-1))',
    'var(--fb-chart-4)',
    'var(--fb-nav-2, var(--fb-accent-purple))',
  ];
  readonly bot = LucideBot;
  readonly tag = LucideTag;
  readonly charts = [
    { value: 'area', label: 'Linie', icon: LucideChartLine },
    { value: 'bar', label: 'Balken', icon: LucideChartColumn },
  ];
  readonly visible = computed(() => this.days().slice(-Number(this.range())));
  readonly rows = computed(() => {
    const { field, direction } = this.sort();
    return [...this.visible()].sort(
      (a, b) =>
        (direction === 'asc' ? 1 : -1) *
        (field === 'day' ? a.day.localeCompare(b.day) : a[field] - b[field]),
    );
  });
  readonly max = computed(() => ({
    bans: Math.max(...this.visible().map((d) => d.bans)),
    products: Math.max(...this.visible().map((d) => d.products)),
  }));
  readonly active = linkedSignal(() => this.visible().length - 1);
  readonly selected = computed(() => this.visible()[this.active()]);
  readonly priorDay = computed(() => this.days()[this.days().indexOf(this.selected()) - 1]);
  readonly axisDays = computed(() => {
    const days = this.visible();
    const ticks = days.length <= 7 ? days.length : 5;
    return Array.from({ length: ticks }, (_, i) => {
      const index = Math.round((i * (days.length - 1)) / Math.max(ticks - 1, 1));
      return {
        label: date(days[index].day).slice(0, 6),
        left: ((index + 0.5) * 100) / days.length,
      };
    });
  });
  readonly width = computed(() => 700 / this.visible().length);
  readonly lines = computed(() => {
    const keys = series.filter((s) => this.filter() === 'both' || this.filter() === s.key);
    const reference = this.filter() === 'products' ? 0 : (this.trend()?.mean ?? 0);
    const upper =
      Math.ceil(Math.max(1, reference, ...keys.map((k) => this.max()[k.key])) / 40000) * 40000;
    const y = (n: number) => 200 - (200 * n) / upper;
    const gap = this.width();
    const plots = keys.map((s, index) => {
      const points = this.visible().map((d, i) => ({ x: (i + 0.5) * gap, y: y(d[s.key]) }));
      const path = 'M' + points.map((p) => p.x + ',' + p.y).join(' L');
      return {
        ...s,
        points,
        path,
        offset: (index - keys.length / 2) * gap * 0.36,
      };
    });
    return {
      plots,
      meanY: reference ? y(reference) : null,
      ticks: [upper, upper * 0.75, upper * 0.5, upper * 0.25, 0],
    };
  });
}
