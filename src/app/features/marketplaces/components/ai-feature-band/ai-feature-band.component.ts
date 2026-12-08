import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Darstellung: eigene Fläche um die KI-Buttons oder Hintergrund einer vorhandenen Karte. */
export type AiFeatureBandLayout = 'panel' | 'card';

const sparkleForms = ['dust', 'diamond', 'dust', 'star', 'dust'] as const;

/**
 * Farbiges Leuchtband für die KI-Funktionen im Inserat-Editor. Es übernimmt die
 * Ringe, das Punktraster und das Funkeln der Tarifköpfe in leiserer Form.
 */
@Component({
  selector: 'app-ai-feature-band',
  templateUrl: './ai-feature-band.component.html',
  styleUrl: './ai-feature-band.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative isolate block overflow-hidden',
    '[class.rounded-lg]': "layout() === 'panel'",
    '[class.border]': "layout() === 'panel'",
    '[class.p-2]': "layout() === 'panel'",
    '[attr.data-layout]': 'layout()',
  },
})
export class AiFeatureBandComponent {
  readonly layout = input<AiFeatureBandLayout>('panel');

  // Gleiche Verteilung wie im Tarifkopf, damit das Funkeln ruhig und gleichmäßig wirkt.
  protected readonly sparkles = computed(() => {
    const count = this.layout() === 'panel' ? 14 : 8;
    return Array.from({ length: count }, (_, i) => {
      const cycle = 7 + (i % 4) * 0.63;
      return {
        form: sparkleForms[i % sparkleForms.length],
        x: 7 + ((i * 37) % 91),
        rest: 12 + ((i * 43) % 76),
        cycle,
        delay: (-cycle * ((i * 31 + 3) % 100)) / 100,
        drift: (i % 2 === 0 ? 1 : -1) * (3 + (i % 8)),
      };
    });
  });
}
