import { CardComponent } from '../../../../shared/components/card/card.component';
import { SALES_LABELS } from '../../../../core/config/sales-table.config';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { Sale } from '../../../../core/models/flipbase.models';
import { SaleMetrics } from '../../../../core/models/sale-metrics.models';
import { RecordHistoryContainer } from '../../../audit/components/record-history/record-history.container';

@Component({
  selector: 'app-sale-detail-summary',
  imports: [CurrencyPipe, DecimalPipe, RouterLink, CardComponent, RecordHistoryContainer],
  templateUrl: './sale-detail-summary.component.html',
  host: { class: 'block space-y-4' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaleDetailSummaryComponent {
  readonly sale = input.required<Sale>();
  readonly metrics = input.required<SaleMetrics>();
  readonly quantity = input.required<number>();
  readonly salesLabels = SALES_LABELS;
}
