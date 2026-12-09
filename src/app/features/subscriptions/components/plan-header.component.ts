import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LucideDynamicIcon } from '@lucide/angular';
import { type SubscriptionPlan } from '../models/subscription-plans';

// Leiseres Funkeln: etwa 60 % der früheren Partikel.
const weather = {
  beta: { count: 13, cycle: 4.7, forms: ['trail', 'dust', 'diamond', 'trail', 'dust', 'star'] },
  standard: { count: 5, cycle: 10, forms: ['dust', 'dust', 'seed'] },
  pro: { count: 10, cycle: 7.7, forms: ['dust', 'seed', 'diamond', 'dust'] },
  ultra: {
    count: 15,
    cycle: 8.6,
    forms: ['dust', 'star', 'seed', 'diamond', 'dust', 'star', 'dust'],
  },
};
@Component({
  selector: 'app-plan-header',
  imports: [LucideDynamicIcon],
  templateUrl: './plan-header.component.html',
  styleUrls: ['./plan-header.component.scss', './plan-header-particles.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tier]': 'plan().id', '[class.paused]': 'paused()' },
})
export class PlanHeaderComponent {
  readonly plan = input.required<SubscriptionPlan>();
  readonly paused = input(false);
  readonly particles = computed(() => {
    const effect = weather[this.plan().id];
    return Array.from({ length: effect.count }, (_, i) => {
      const cycle = effect.cycle + (i % 4) * 0.63;
      return {
        form: effect.forms[i % effect.forms.length],
        x: 7 + ((i * 37) % 91),
        rest: (i * 43) % 99,
        cycle,
        delay: (-cycle * ((i * 31 + 3) % 100)) / 100,
        drift: (i % 2 === 0 ? 1 : -1) * (3 + (i % 8)),
      };
    });
  });
}
