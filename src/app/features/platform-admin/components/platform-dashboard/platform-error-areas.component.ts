import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideCheck, LucideWifiOff, LucideDynamicIcon } from '@lucide/angular';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { PlatformDashboardService } from '../../services/platform-dashboard.service';

@Component({
  selector: 'app-platform-error-areas',
  imports: [RouterLink, CardComponent, LucideDynamicIcon],
  templateUrl: './platform-error-areas.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformErrorAreasComponent {
  readonly dashboard = inject(PlatformDashboardService);
  readonly check = LucideCheck;
  readonly offline = LucideWifiOff;
}
