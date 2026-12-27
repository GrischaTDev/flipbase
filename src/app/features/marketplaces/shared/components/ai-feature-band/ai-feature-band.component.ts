import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { PremiumEffectComponent } from '../../../../../shared/components/premium-effect/premium-effect.component';

/** Darstellung: eigene Fläche um die KI-Buttons oder Hintergrund einer vorhandenen Karte. */
export type AiFeatureBandLayout = 'panel' | 'card';

/**
 * Farbiges Leuchtband für die KI-Funktionen im Inserat-Editor mit dem gemeinsamen
 * Premium-Effekt im KI-Farbton.
 */
@Component({
  selector: 'app-ai-feature-band',
  imports: [PremiumEffectComponent],
  templateUrl: './ai-feature-band.component.html',
  styleUrl: './ai-feature-band.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'layoutClasses()',
    '[attr.data-layout]': 'layout()',
  },
})
export class AiFeatureBandComponent {
  readonly layout = input<AiFeatureBandLayout>('panel');

  protected readonly layoutClasses = computed(
    () =>
      'relative isolate block overflow-hidden' +
      (this.layout() === 'panel' ? ' rounded-xl border p-2.5' : ''),
  );
}
