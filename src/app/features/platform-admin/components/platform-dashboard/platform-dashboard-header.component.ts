import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  LucideIconInput,
  LucideRefreshCw,
  LucideVolume2,
  LucideVolumeX,
  LucideX,
} from '@lucide/angular';
import { requestedLoading } from '../../../../core/utils/requested-loading';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { PlatformDashboardService } from '../../services/platform-dashboard.service';
import { platformErrorSeverity } from '../../models/platform-error-log';

@Component({
  selector: 'app-platform-dashboard-header',
  imports: [DatePipe, RouterLink, ButtonComponent, PageHeaderComponent, BadgeComponent],
  templateUrl: './platform-dashboard-header.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformDashboardHeaderComponent {
  readonly dashboard = inject(PlatformDashboardService);
  readonly title = input.required<string>();
  readonly icon = input.required<LucideIconInput>();
  readonly busy = input(false);
  readonly stale = input(false);
  readonly refresh = output<void>();
  readonly refreshing = requestedLoading(computed(() => this.busy() || this.dashboard.loading()));
  readonly icons = {
    on: LucideVolume2,
    off: LucideVolumeX,
    refresh: LucideRefreshCw,
    close: LucideX,
  };
  readonly severity = platformErrorSeverity;
  update() {
    void this.dashboard.refresh();
    this.refresh.emit();
    this.refreshing.start();
  }
}
