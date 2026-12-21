import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { LucideIconInput } from '@lucide/angular';
import { CardComponent } from '../card/card.component';
import { SummaryMetricComponent } from '../summary-metric/summary-metric.component';

export interface MerchandiseMetric {
  label: string;
  value: number | null;
  icon: LucideIconInput;
  currency?: boolean;
  suffix?: string;
  help?: string;
  testId?: string;
}

@Component({
  selector: 'app-merchandise-summary',
  imports: [CardComponent, SummaryMetricComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './merchandise-summary.component.html',
  host: { class: 'block min-w-0 @container' },
})
export class MerchandiseSummaryComponent {
  readonly metrics = input.required<MerchandiseMetric[]>();
  readonly pending = input(false);
  private readonly currency = new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
  });
  private readonly number = new Intl.NumberFormat('de-DE');
  format(item: MerchandiseMetric): string {
    if (this.pending()) return '–';
    if (item.value === null) return 'Zu prüfen';
    return (item.currency ? this.currency : this.number).format(item.value) + (item.suffix ?? '');
  }
}
