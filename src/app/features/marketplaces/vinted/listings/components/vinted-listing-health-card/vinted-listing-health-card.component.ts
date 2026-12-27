import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import type {
  VintedListingHealthItem,
  VintedListingHealthSummary,
} from '../../models/vinted-listing-health';

const RING_RADIUS = 19;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

@Component({
  selector: 'app-vinted-listing-health-card',
  imports: [CardComponent, ButtonComponent, BadgeComponent],
  templateUrl: './vinted-listing-health-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class VintedListingHealthCardComponent {
  readonly summary = input.required<VintedListingHealthSummary>();
  readonly fieldSelected = output<string>();

  protected readonly expanded = signal(false);
  protected readonly checklistId = 'vinted-listing-health-checklist';
  protected readonly ringCircumference = RING_CIRCUMFERENCE;

  protected readonly ringDashOffset = computed(() => {
    const clamped = Math.max(0, Math.min(100, this.summary().score));
    return RING_CIRCUMFERENCE * (1 - clamped / 100);
  });

  protected readonly ringStroke = computed(() => {
    switch (this.summary().tone) {
      case 'critical':
        return 'var(--fb-badge-on-critical)';
      case 'caution':
        return 'var(--fb-color-warning)';
      case 'success':
        return 'var(--fb-badge-on-success)';
    }
  });

  protected readonly headlineClasses = computed(() => {
    switch (this.summary().tone) {
      case 'critical':
        return 'text-fb-badge-on-critical';
      case 'caution':
        return 'text-fb-text-secondary';
      case 'success':
        return 'text-fb-badge-on-success';
    }
  });

  protected toggle(): void {
    this.expanded.update((open) => !open);
  }

  protected selectField(item: VintedListingHealthItem): void {
    if (!item.field) return;
    this.fieldSelected.emit(item.field);
  }
}
