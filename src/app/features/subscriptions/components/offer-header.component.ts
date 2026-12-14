import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideDynamicIcon, type LucideIconInput } from '@lucide/angular';
import { PremiumEffectComponent } from '../../../shared/components/premium-effect/premium-effect.component';

export type OfferHeaderTone = 'yellow' | 'blue' | 'green' | 'purple' | 'sniper';

@Component({
  selector: 'app-offer-header',
  imports: [LucideDynamicIcon, PremiumEffectComponent],
  templateUrl: './offer-header.component.html',
  styleUrl: './offer-header.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tone]': 'tone()',
    '[class.compact]': 'headingLevel() === 3',
  },
})
export class OfferHeaderComponent {
  readonly title = input.required<string>();
  readonly icon = input.required<LucideIconInput>();
  readonly tone = input.required<OfferHeaderTone>();
  readonly paused = input(false);
  readonly headingLevel = input<2 | 3>(2);
  readonly headingId = input('');
}
