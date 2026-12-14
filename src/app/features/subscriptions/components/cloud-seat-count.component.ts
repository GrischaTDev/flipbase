import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { LucideMinus, LucidePlus } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { NumberInputComponent } from '../../../shared/components/number-input/number-input.component';
import { betaTotal } from '../models/subscription-plans';
@Component({
  selector: 'app-cloud-seat-count',
  imports: [ButtonComponent, NumberInputComponent],
  templateUrl: './cloud-seat-count.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'inline-grid grid-cols-[auto_minmax(2.5rem,1fr)_auto] items-center w-32 shrink-0 gap-0.5 pointer-coarse:w-34',
  },
})
export class CloudSeatCountComponent {
  readonly value = model<number | null>(1);
  readonly minimum = input.required<0 | 1>();
  readonly maximum = input(Number.MAX_SAFE_INTEGER);
  readonly label = input.required<string>();
  readonly fieldId = input.required<string>();
  readonly minus = LucideMinus;
  readonly plus = LucidePlus;
  readonly valid = computed(() => {
    const n = this.value();
    return n !== null && betaTotal(n + 1 - this.minimum()) !== null;
  });
  step(delta: number) {
    const n = this.value() ?? this.minimum();
    const next = n + delta;
    if (next <= this.maximum() && betaTotal(next + 1 - this.minimum()) !== null)
      this.value.set(next);
  }
}
