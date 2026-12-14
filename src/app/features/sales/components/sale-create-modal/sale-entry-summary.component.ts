import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { SALES_LABELS, SALES_HELP } from '../../../../core/config/sales-table.config';

interface SaleEntryMetrics {
  costOfGoods: number | null;
  sellingCosts: number | null;
  profit: number | null;
  margin: number | null;
}

@Component({
  selector: 'app-sale-entry-summary',
  imports: [CurrencyPipe, DecimalPipe],
  templateUrl: './sale-entry-summary.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class SaleEntrySummaryComponent {
  readonly grossRevenue = input.required<number>();
  readonly purchaseSummary = input.required<'linked' | 'unlinked' | 'hidden'>();
  readonly liveMetrics = input.required<SaleEntryMetrics>();
  readonly salesLabels = SALES_LABELS;
  readonly salesHelp = SALES_HELP;
}
