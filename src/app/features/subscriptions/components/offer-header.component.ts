import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LucideDynamicIcon, type LucideIconInput } from '@lucide/angular';

export type OfferHeaderTone = 'yellow' | 'blue' | 'green' | 'purple' | 'sniper';

// Leiseres Funkeln: etwa 60 % der früheren Partikel.
const weather = {
  yellow: { count: 13, cycle: 4.7, forms: ['trail', 'dust', 'diamond', 'trail', 'dust', 'star'] },
  blue: { count: 5, cycle: 10, forms: ['dust', 'dust', 'seed'] },
  green: { count: 10, cycle: 7.7, forms: ['dust', 'seed', 'diamond', 'dust'] },
  purple: {
    count: 15,
    cycle: 8.6,
    forms: ['dust', 'star', 'seed', 'diamond', 'dust', 'star', 'dust'],
  },
};
@Component({
  selector: 'app-offer-header',
  imports: [LucideDynamicIcon],
  templateUrl: './offer-header.component.html',
  styleUrls: ['./offer-header.component.scss', './offer-header-particles.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tone]': 'tone()',
    '[class.paused]': 'paused()',
    '[class.compact]': 'headingLevel() === 3',
  },
})
export class OfferHeaderComponent {
  readonly title = input.required<string>();
  readonly icon = input.required<LucideIconInput>();
  readonly tone = input.required<OfferHeaderTone>();
  readonly headingLevel = input<2 | 3>(2);
  readonly headingId = input('');
  readonly paused = input(false);
  readonly particles = computed(() => {
    const tone = this.tone();
    if (tone === 'sniper') return [];
    const effect = weather[tone];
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
