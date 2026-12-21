import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import type { LucideIconInput } from '@lucide/angular';
import { ButtonComponent } from '../button/button.component';

export interface SegmentedChoiceOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: LucideIconInput;
  /** Kleine Zahl hinter der Beschriftung, z. B. offene Hinweise; `critical` hebt sie rot hervor. */
  readonly count?: number;
  readonly countTone?: 'neutral' | 'critical';
}

/**
 * Knopfreihe, in der genau eine Möglichkeit gilt (Sprache, Filter, Erstattungsart).
 * Jede Möglichkeit ist ein Schalter mit „gedrückt“-Zustand in einer benannten Gruppe.
 * Für Ansichten mit eigener Inhaltsfläche bleibt `app-segmented-tabs` zuständig.
 */
@Component({
  selector: 'app-segmented-choice',
  imports: [ButtonComponent],
  templateUrl: './segmented-choice.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.block]': 'fullWidth()',
    '[class.inline-block]': '!fullWidth()',
    '[class.max-w-full]': 'true',
  },
})
export class SegmentedChoiceComponent<T extends string = string> {
  readonly appearance = input<'default' | 'navigation' | 'filter'>('default');
  readonly options = input.required<readonly SegmentedChoiceOption<T>[]>();
  /** Gewählte Möglichkeit; `null`, wenn gerade keine gilt (z. B. Widescreen statt Breite). */
  readonly value = model<T | null>(null);
  /** Zugänglicher Name der Gruppe, falls keine sichtbare Beschriftung verknüpft ist. */
  readonly label = input('');
  /** ID einer sichtbaren Beschriftung der Gruppe. */
  readonly labelledBy = input('');
  /** Gleich breite Möglichkeiten über die ganze Zeile. */
  readonly fullWidth = input(false);
  readonly iconOnly = input(false);
  readonly disabled = input(false);

  select(value: T): void {
    if (!this.disabled()) this.value.set(value);
  }
}
