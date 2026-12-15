import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  LucideHouse,
  LucideRefreshCw,
  LucideUserPlus,
  LucideMessagesSquare,
  LucideCircleAlert,
  LucideInfo,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { SummaryMetricComponent } from '../../../../shared/components/summary-metric/summary-metric.component';
import {
  PlatformErrorEvent,
  groupListingErrors,
  platformErrorSeverity,
  platformErrorSourceLabel,
} from '../../models/platform-error-log';
import { PlatformErrorLogService } from '../../services/platform-error-log.service';
import { PlatformSystemService } from '../../services/platform-system.service';
import {
  PlatformSystemHealth,
  marketplaceWorkerStatus,
  feedBotStatus,
  pushWorkerStatus,
  storageStatus,
  storageUsedPercent,
  operationsStatus,
  cloudIpStatus,
} from '../../models/platform-system-health';

@Component({
  selector: 'app-platform-overview',
  imports: [
    DatePipe,
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    PageHeaderComponent,
    SummaryMetricComponent,
  ],
  templateUrl: './platform-overview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformOverviewComponent implements OnInit {
  private readonly log = inject(PlatformErrorLogService);
  private readonly system = inject(PlatformSystemService);
  readonly overviewIcon = LucideHouse;
  readonly refreshIcon = LucideRefreshCw;
  readonly severity = platformErrorSeverity;
  readonly sourceLabel = platformErrorSourceLabel;
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly summary = signal<Awaited<ReturnType<PlatformErrorLogService['summary']>> | null>(null);
  readonly health = signal<PlatformSystemHealth | null>(null);
  readonly events = signal<PlatformErrorEvent[] | null>(null);
  readonly metrics = computed(() => {
    const counts = this.summary();
    return [
      {
        key: 'errors',
        label: 'Fehler · 24 Std.',
        value: counts?.errors,
        icon: LucideCircleAlert,
        path: '/admin/system/errors',
        filter: 'error',
      },
      {
        key: 'warnings',
        label: 'Hinweise · 24 Std.',
        value: counts?.warnings,
        icon: LucideInfo,
        path: '/admin/system/errors',
        filter: 'warning',
      },
      {
        key: 'applications',
        label: 'Offene Bewerbungen',
        value: counts?.applications,
        icon: LucideUserPlus,
        path: '/admin/users/applications',
      },
      {
        key: 'tickets',
        label: 'Offene Support-Tickets',
        value: counts?.tickets,
        icon: LucideMessagesSquare,
        path: '/admin/community/tickets',
      },
    ];
  });
  readonly services = computed(() => {
    const h = this.health();
    if (!h) return [];
    const now = Date.parse(h.checkedAt);
    const used = storageUsedPercent(h);
    const jobs = h.operationsLastHour;
    return [
      { name: 'Vinted-Worker', state: marketplaceWorkerStatus(h, now) },
      { name: 'Vinted-Feed', state: feedBotStatus(h, now) },
      { name: 'Push-Worker', state: pushWorkerStatus(h, now) },
      {
        name: 'Server-Speicher',
        state: storageStatus(h, now),
        value: used === null ? null : Math.round(used) + ' % belegt',
        link: '/admin/server-storage',
      },
      { name: 'Proxy-IPs', state: cloudIpStatus(h), value: h.cloudIps.enabled + ' aktiv' },
      {
        name: 'Aufträge · 1 Std.',
        state: operationsStatus(h),
        value: jobs.succeeded + ' erfolgreich · ' + jobs.failed + ' fehlgeschlagen',
      },
    ];
  });
  ngOnInit(): void {
    void this.load();
  }
  async load() {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set(null);
    const [health, summary, events] = await Promise.allSettled([
      this.system.health(),
      this.log.summary(),
      this.log.list('all', null, 6),
    ]);
    this.health.set(health.status === 'fulfilled' ? health.value : null);
    this.summary.set(summary.status === 'fulfilled' ? summary.value : null);
    this.events.set(events.status === 'fulfilled' ? groupListingErrors(events.value) : null);
    if ([health, summary, events].some((result) => result.status === 'rejected'))
      this.error.set('Die Übersicht konnte nicht vollständig geladen werden.');
    this.loading.set(false);
  }
}
