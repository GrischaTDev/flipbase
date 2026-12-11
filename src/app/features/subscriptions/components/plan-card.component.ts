import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { LucideArrowRight, LucideCheck, LucideDynamicIcon } from '@lucide/angular';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { OfferHeaderComponent, type OfferHeaderTone } from './offer-header.component';
import { CloudSeatCountComponent } from './cloud-seat-count.component';
import { features, featureOrder, type FeatureKey } from '../models/subscription-features';
import {
  includesFeature,
  money,
  subscriptionTotal,
  type FeatureSelection,
  type SubscriptionPlan,
  type SubscriptionPlanKey,
} from '../models/subscription-plans';

export interface FeatureInteraction extends FeatureSelection {
  trigger: HTMLElement;
  keyboard: boolean;
}

const planHeaderTones: Record<SubscriptionPlanKey, OfferHeaderTone> = {
  beta: 'yellow',
  standard: 'blue',
  pro: 'green',
  ultra: 'purple',
};

@Component({
  selector: 'app-plan-card',
  imports: [OfferHeaderComponent, ButtonComponent, CloudSeatCountComponent, LucideDynamicIcon],
  templateUrl: './plan-card.component.html',
  styleUrl: './plan-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tier]': 'plan().id' },
})
export class PlanCardComponent {
  readonly plan = input.required<SubscriptionPlan>();
  readonly paid = input(false);
  readonly currentPlanKey = input<SubscriptionPlanKey | null>(null);
  readonly canSelect = input(false);
  readonly additionalSeatPrice = input<number | null>(null);
  readonly paused = input(false);
  readonly selected = input.required<FeatureSelection>();
  readonly seats = model<number | null>(1);
  readonly preview = output<FeatureInteraction>();
  readonly inspect = output<FeatureInteraction>();
  readonly leave = output<void>();
  readonly book = output<void>();
  readonly markets = ['vinted', 'ebay', 'kleinanzeigen'] as const;
  readonly features = features;
  readonly rows = featureOrder;
  readonly included = includesFeature;
  readonly arrow = LucideArrowRight;
  readonly check = LucideCheck;
  readonly headerTone = computed(() => planHeaderTones[this.plan().id]);
  readonly price = computed(() =>
    this.plan().id === 'beta' && !this.paid()
      ? subscriptionTotal(
          this.plan(),
          this.seats() === null ? null : this.seats()! - 1,
          this.additionalSeatPrice(),
        )
      : this.plan().price,
  );
  readonly money = money;
  show(key: FeatureKey, event: Event, open = false) {
    const trigger = event.currentTarget;
    if (trigger instanceof HTMLElement)
      (open ? this.inspect : this.preview).emit({
        key,
        plan: this.plan(),
        trigger,
        keyboard: event instanceof MouseEvent && event.detail === 0,
      });
  }
}
