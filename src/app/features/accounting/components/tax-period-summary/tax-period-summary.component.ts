import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { TaxPeriodSummary } from '../../../../core/models/flipbase.models';
import { CardComponent } from '../../../../shared/components/card/card.component';

@Component({
  selector: 'app-tax-period-summary',
  imports: [CardComponent, CurrencyPipe],
  templateUrl: './tax-period-summary.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class TaxPeriodSummaryComponent {
  readonly summary = input.required<TaxPeriodSummary>();
  readonly salesCount = input.required<number>();
  readonly reviewCount = input.required<number>();
}
