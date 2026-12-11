import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BadgeComponent } from '../badge/badge.component';

/**
 * Markiert eine Funktion, die für Nutzer noch gesperrt ist. Nutzer sehen „Noch gesperrt“
 * an der deaktivierten Aktion, Admins „Nur Admin“ an der nutzbaren Aktion, damit die
 * Sperre sichtbar bleibt und nicht vergessen wird.
 */
@Component({
  selector: 'app-locked-feature-badge',
  imports: [BadgeComponent],
  templateUrl: './locked-feature-badge.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'inline-flex shrink-0 align-middle',
  },
})
export class LockedFeatureBadgeComponent {
  /** Ob die angemeldete Person Plattform-Admin ist und die Funktion trotzdem nutzen darf. */
  readonly admin = input.required<boolean>();
}
