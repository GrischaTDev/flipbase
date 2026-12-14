import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import type { CommunityPerson } from '../community-contracts';

@Component({
  selector: 'app-community-role-badge',
  imports: [BadgeComponent],
  templateUrl: './community-role-badge.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex shrink-0 align-middle' },
})
export class CommunityRoleBadgeComponent {
  readonly badge = input.required<NonNullable<CommunityPerson['badge']>>();
}
