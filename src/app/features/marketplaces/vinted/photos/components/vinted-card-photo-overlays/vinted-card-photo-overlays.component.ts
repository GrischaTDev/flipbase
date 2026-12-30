import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LucideBan } from '@lucide/angular';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';

@Component({
  selector: 'app-vinted-card-photo-overlays',
  imports: [BadgeComponent, LucideBan],
  templateUrl: './vinted-card-photo-overlays.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'pointer-events-none absolute inset-2 grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_1fr_auto] items-start gap-1.5',
  },
})
export class VintedCardPhotoOverlaysComponent {
  readonly accountLabel = input<string | null | undefined>(null);
  readonly accountBanned = input(false);
  readonly hidePrimaryOverlay = input(false);

  readonly bannedIcon = LucideBan;
}
