import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideEye, LucideHeart } from '@lucide/angular';
import type { MarketplaceMetrics } from '../../../../shared/models/marketplace.models';
import type { VintedListingMetricChange } from '../../models/vinted-listing-metric-change';

@Component({
  selector: 'app-vinted-listing-metrics',
  imports: [LucideEye, LucideHeart],
  templateUrl: './vinted-listing-metrics.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]':
      "layout() === 'spread' ? 'flex w-full items-center justify-between gap-2 whitespace-nowrap' : layout() === 'card' ? 'flex w-full items-center justify-between gap-2 whitespace-nowrap sm:w-auto sm:justify-end' : 'flex flex-wrap gap-2'",
  },
})
export class VintedListingMetricsComponent {
  readonly metric = input<'all' | 'views' | 'favorites'>('all');
  readonly metrics = input.required<MarketplaceMetrics>();
  readonly change = input<VintedListingMetricChange | null>(null);
  readonly highlighted = input(false);
  readonly periodLabel = input('Letzter Abruf');
  readonly layout = input<'inline' | 'card' | 'spread'>('inline');
}
