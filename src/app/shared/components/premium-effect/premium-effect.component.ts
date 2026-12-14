import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { PremiumEffectMotionService } from '../../../core/services/premium-effect-motion.service';

/**
 * Farbton des Effekts. `on-accent` ist für Flächen in Logo-Gelb (Tarif-Link,
 * Kaufknöpfe), `ai` folgt den KI-Farbrollen aus flipbase-theme.css.
 */
export type PremiumEffectTone =
  'yellow' | 'blue' | 'green' | 'purple' | 'sniper' | 'ai' | 'on-accent';

/** `regular`: Kopfzeilen und Bänder; `compact`: Knöpfe und Links in Zeilenhöhe. */
export type PremiumEffectSize = 'regular' | 'compact';

interface SparkleWeather {
  count: number;
  cycle: number;
  forms: readonly string[];
}

// Funkeln je Farbton: Anzahl, Dauer eines Durchlaufs und Formen.
const weather: Record<Exclude<PremiumEffectTone, 'sniper'>, SparkleWeather> = {
  yellow: { count: 13, cycle: 4.7, forms: ['trail', 'dust', 'diamond', 'trail', 'dust', 'star'] },
  blue: { count: 5, cycle: 10, forms: ['dust', 'dust', 'seed'] },
  green: { count: 10, cycle: 7.7, forms: ['dust', 'seed', 'diamond', 'dust'] },
  purple: {
    count: 15,
    cycle: 8.6,
    forms: ['dust', 'star', 'seed', 'diamond', 'dust', 'star', 'dust'],
  },
  ai: { count: 18, cycle: 7, forms: ['dust', 'diamond', 'dust', 'star', 'dust'] },
  'on-accent': { count: 12, cycle: 4.4, forms: ['diamond', 'dust', 'dust', 'dust'] },
};

/**
 * Gemeinsamer Premium-Effekt: Ringe, Punktraster und Funkeln. Liegt als
 * dekorative Ebene im positionierten Elternelement; Inhalte darüber brauchen
 * eine eigene Ebene (`relative`). Bewegung folgt „Bewegung reduzieren“ und der
 * gemeinsamen Pause.
 */
@Component({
  selector: 'app-premium-effect',
  templateUrl: './premium-effect.component.html',
  styleUrl: './premium-effect.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'pointer-events-none absolute inset-0 overflow-hidden',
    'aria-hidden': 'true',
    '[attr.data-tone]': 'tone()',
    '[attr.data-size]': 'size()',
    '[class.paused]': 'isPaused()',
    '[class.once]': '!loop()',
  },
})
export class PremiumEffectComponent {
  readonly tone = input.required<PremiumEffectTone>();
  readonly size = input<PremiumEffectSize>('regular');
  /** `subtle` zeigt etwa 60 % der Funken, etwa auf kleineren Flächen. */
  readonly intensity = input<'normal' | 'subtle'>('normal');
  readonly sparkles = input(true);
  readonly rings = input(true);
  /** Ohne Wiederholung läuft das Funkeln einmal durch, etwa beim nicht aktiven Tarif-Link. */
  readonly loop = input(true);
  readonly paused = input(false);

  private readonly motion = inject(PremiumEffectMotionService);
  protected readonly isPaused = computed(() => this.paused() || this.motion.paused());
  protected readonly radar = computed(() => this.tone() === 'sniper');

  protected readonly particles = computed(() => {
    const tone = this.tone();
    if (tone === 'sniper' || !this.sparkles()) return [];
    const effect = weather[tone];
    const count = this.intensity() === 'subtle' ? Math.round(effect.count * 0.6) : effect.count;
    return Array.from({ length: count }, (_, i) => {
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
