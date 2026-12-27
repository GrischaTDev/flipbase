import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { DataTableComponent } from '../../../../../../shared/components/data-table/data-table.component';
import { SegmentedChoiceComponent } from '../../../../../../shared/components/segmented-choice/segmented-choice.component';
import { change, number, percent, type MarketRow } from '../vinted-monitor/vinted-monitor';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { VintedMonitorService } from '../../services/vinted-monitor.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';

const times = ['00–03', '03–06', '06–09', '09–12', '12–15', '15–18', '18–21', '21–24'];
function activity(rows: MarketRow[], kind: string, weekday: string) {
  const values = times.map(() => 0);
  for (const row of rows) {
    if (row.kind !== kind) continue;
    const index = Number(row.label);
    if (!Number.isInteger(index) || index < 0 || index >= 56) continue;
    if (weekday === 'all' || Math.floor(index / 8) === Number(weekday))
      values[index % 8] += row.recent;
  }
  const peak = Math.max(...values);
  return { peak, slots: times.map((label, i) => ({ label, count: values[i] })) };
}

@Component({
  selector: 'app-vinted-market',
  templateUrl: './vinted-market.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonComponent,
    CardComponent,
    DataTableComponent,
    SegmentedChoiceComponent,
    CustomSelectComponent,
  ],
  host: { class: 'block min-w-0 space-y-4' },
})
export class VintedMarketComponent {
  private readonly workspace = inject(WorkspaceService);
  private readonly monitor = inject(VintedMonitorService);
  readonly period = signal('7');
  readonly market = resource({
    params: () => {
      const current = this.workspace.currentWorkspace();
      return current && !current.archived_at && this.workspace.canManageMarketplaceAccounts()
        ? { id: current.id, days: Number(this.period()) }
        : undefined;
    },
    loader: ({ params, abortSignal }) => this.monitor.market(params.id, params.days, abortSignal),
  });
  readonly rows = computed(() => (this.market.hasValue() ? this.market.value() : []));
  readonly search = signal('');
  readonly dimension = signal('brand');
  readonly mode = signal('sale');
  readonly weekday = signal<string | null>('all');
  readonly weekdays = [
    { value: 'all', label: 'Alle Wochentage' },
    ...['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'].map(
      (label, i) => ({ label, value: String(i) }),
    ),
  ];
  readonly number = number;
  readonly euros = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  readonly activity = computed(() => activity(this.rows(), this.mode(), this.weekday() ?? 'all'));
  readonly filtered = computed(() => {
    const term = this.search().trim().toLocaleLowerCase('de');
    return this.rows()
      .filter(
        (row) => row.kind === this.dimension() && row.label.toLocaleLowerCase('de').includes(term),
      )
      .sort((a, b) => b.recent - a.recent || a.label.localeCompare(b.label, 'de'));
  });
  readonly page = linkedSignal(() => {
    this.filtered();
    return 1;
  });
  readonly columns = ['Verkauft', 'Ø Preis', 'Ø Verkaufsdauer', 'In 7 Tagen verkauft'];
  readonly visible = computed(() =>
    this.filtered()
      .slice((this.page() - 1) * 10, this.page() * 10)
      .map((row) => ({
        label: row.label,
        values: [
          {
            value: number(row.recent),
            note: row.previous ? change(row.recent, row.previous) : null,
          },
          {
            value: row.price === null ? '–' : this.euros.format(row.price),
            note:
              row.price !== null && row.previous_price
                ? change(row.price, row.previous_price)
                : null,
          },
          {
            value:
              row.duration === null
                ? '–'
                : row.duration.toLocaleString('de-DE') + (row.duration === 1 ? ' Tag' : ' Tage'),
            note: null,
          },
          {
            value: percent(row.sold_fast, row.mature),
            note: row.mature ? number(row.sold_fast) + ' von ' + number(row.mature) : null,
          },
        ],
      })),
  );
}
