import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import type { SubscriptionTeamMember } from '../account-subscription.service';
import { requiredTeamRemovals, type SubscriptionPlan } from '../models/subscription-plans';

@Component({
  selector: 'app-subscription-team-selection',
  imports: [BadgeComponent, CustomCheckboxComponent],
  templateUrl: './subscription-team-selection.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class SubscriptionTeamSelectionComponent {
  readonly members = input.required<readonly SubscriptionTeamMember[]>();
  readonly plan = input.required<SubscriptionPlan>();
  readonly disabled = input(false);
  readonly removalIds = model.required<readonly string[]>();

  protected readonly requiredCount = computed(() =>
    requiredTeamRemovals(this.members(), this.plan()),
  );
  protected readonly candidates = computed(() =>
    this.members()
      .filter((member) => member.role === 'member' || member.role === 'admin')
      .map((member) => {
        const name = member.name.trim();
        const person =
          name &&
          member.email &&
          name !== member.email &&
          this.members().some(
            (other) =>
              other.id !== member.id && other.name.trim().toLowerCase() === name.toLowerCase(),
          )
            ? `${name} (${member.email})`
            : name || member.email || 'Teammitglied';
        const label = member.invitation ? `Einladung an ${member.email}` : person;
        return {
          id: member.id,
          invitation: member.invitation,
          label,
          action: member.invitation ? `${label} zurückziehen` : `${label} entfernen`,
        };
      }),
  );
  protected readonly selected = computed(() => {
    const ids = new Set(this.removalIds());
    return this.candidates()
      .filter((candidate) => ids.has(candidate.id))
      .map((candidate) => candidate.id);
  });

  protected selectAll(checked: boolean): void {
    if (this.disabled() || this.plan().teamMembers !== 1) return;
    this.removalIds.set(checked ? this.candidates().map((candidate) => candidate.id) : []);
  }

  protected select(id: string, checked: boolean): void {
    if (this.disabled() || !this.candidates().some((candidate) => candidate.id === id)) return;
    const ids = this.selected().filter((selectedId) => selectedId !== id);
    if (checked && ids.length >= this.requiredCount()) return;
    this.removalIds.set(checked ? [...ids, id] : ids);
  }
}
