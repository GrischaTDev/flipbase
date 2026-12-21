import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideDynamicIcon, LucideIconInput } from '@lucide/angular';

@Component({
  selector: 'app-summary-metric',
  imports: [LucideDynamicIcon],
  templateUrl: './summary-metric.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block min-w-0',
    '[class]':
      "accent() !== null ? 'px-3 py-4 @2xl:px-5' : compact() ? 'p-2.5 @lg:p-4' : 'px-4 py-5 sm:px-6 sm:py-6'",
  },
})
export class SummaryMetricComponent {
  readonly accent = input<number | null>(null);
  readonly compact = input(false);
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly icon = input.required<LucideIconInput>();
  readonly negative = input(false);
}
