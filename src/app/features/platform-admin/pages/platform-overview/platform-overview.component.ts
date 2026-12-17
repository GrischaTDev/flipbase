import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import {
  LucideHouse,
  LucideUserPlus,
  LucideMessagesSquare,
  LucideCircleAlert,
  LucideInfo,
  LucideDynamicIcon,
  LucideChevronRight,
  LucideCheckCheck,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { SummaryMetricComponent } from '../../../../shared/components/summary-metric/summary-metric.component';
import { platformErrorSeverity, platformErrorSourceLabel } from '../../models/platform-error-log';
import { PlatformDashboardService } from '../../services/platform-dashboard.service';
import { PlatformHealthMonitor } from '../../services/platform-health-monitor.service';
import { PlatformDashboardHeaderComponent } from '../../components/platform-dashboard/platform-dashboard-header.component';
import { PlatformErrorAreasComponent } from '../../components/platform-dashboard/platform-error-areas.component';

@Component({
  selector: 'app-platform-overview',
  providers: [PlatformDashboardService, PlatformHealthMonitor],
  imports: [
    DatePipe,
    RouterLink,
    LucideDynamicIcon,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    SummaryMetricComponent,
    PlatformDashboardHeaderComponent,
    PlatformErrorAreasComponent,
  ],
  templateUrl: './platform-overview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformOverviewComponent {
  readonly dashboard = inject(PlatformDashboardService);
  readonly monitor = inject(PlatformHealthMonitor);
  readonly overviewIcon = LucideHouse;
  readonly arrow = LucideChevronRight;
  readonly read = LucideCheckCheck;
  readonly severity = platformErrorSeverity;
  readonly sourceLabel = platformErrorSourceLabel;
  readonly metrics = computed(() => {
    const counts = this.dashboard.summary();
    return [
      {
        key: 'errors',
        label: 'Fehler · 24 Std.',
        value: counts?.errors,
        icon: LucideCircleAlert,
        path: '/admin/system/errors',
        filter: 'error',
        bars: counts?.history.errors,
      },
      {
        key: 'warnings',
        label: 'Hinweise · 24 Std.',
        value: counts?.warnings,
        icon: LucideInfo,
        path: '/admin/system/errors',
        filter: 'warning',
        bars: counts?.history.warnings,
      },
      {
        key: 'applications',
        extra:
          counts?.applicationsToday == null
            ? null
            : counts.applicationsToday + ' heute eingegangen',
        label: 'Offene Bewerbungen',
        value: counts?.applications,
        icon: LucideUserPlus,
        path: '/admin/users/applications',
      },
      {
        key: 'tickets',
        extra: counts?.newTickets == null ? null : counts.newTickets + ' neu',
        label: 'Offene Support-Tickets',
        value: counts?.tickets,
        icon: LucideMessagesSquare,
        path: '/admin/community/tickets',
      },
    ];
  });
}
