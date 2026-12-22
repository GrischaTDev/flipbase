import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { SegmentedChoiceComponent } from '../../../../shared/components/segmented-choice/segmented-choice.component';
import { activity, change, number, percent, type MarketRow } from './vinted-monitor';

@Component({
  selector: 'app-vinted-market',
  templateUrl: './vinted-market.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DataTableComponent, SegmentedChoiceComponent],
  host: { class: 'block min-w-0 space-y-4' },
})
export class VintedMarketComponent {
  readonly period = model.required<number>();
  readonly rows = input.required<MarketRow[]>();
  readonly loading = input.required<boolean>();
  readonly failed = input.required<boolean>();
  readonly retry = output();
  readonly search = signal('');
  readonly dimension = signal('brand');
  readonly mode = signal('sale');
  readonly weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  readonly hours = ['00', '03', '06', '09', '12', '15', '18', '21'];
  readonly change = change;
  readonly number = number;
  readonly percent = percent;
  readonly euros = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  readonly heat = computed(() => activity(this.rows(), this.mode()));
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
  readonly visible = computed(() =>
    this.filtered().slice((this.page() - 1) * 10, this.page() * 10),
  );
}
