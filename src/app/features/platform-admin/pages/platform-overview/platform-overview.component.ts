import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  LucideHouse,
  LucideUserPlus,
  LucideMessagesSquare,
  LucideCircleAlert,
  LucideInfo,
  LucideDynamicIcon,
  LucideChevronRight,
  LucideCheckCheck,
  LucideUsers,
  LucideEuro,
  LucideNetwork,
} from '@lucide/angular';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { SummaryMetricComponent } from '../../../../shared/components/summary-metric/summary-metric.component';
import { platformErrorSeverity, platformErrorSourceLabel } from '../../models/platform-error-log';
import { CustomerCloudAccountsService } from '../../services/customer-cloud-accounts.service';
import { PlatformDashboardService } from '../../services/platform-dashboard.service';
import { PlatformHealthMonitor } from '../../services/platform-health-monitor.service';
import { PlatformDashboardHeaderComponent } from '../../components/platform-dashboard/platform-dashboard-header.component';
import { PlatformErrorAreasComponent } from '../../components/platform-dashboard/platform-error-areas.component';
import type { ProxyCostSummary } from '../proxy-admin/proxy-admin.component';

const eurFormat = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const usdFormat = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'code',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

@Component({
  selector: 'app-platform-overview',
  providers: [PlatformDashboardService, PlatformHealthMonitor, CustomerCloudAccountsService],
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
  private readonly cloud = inject(CustomerCloudAccountsService);
  private readonly destroy = inject(DestroyRef);
  private proxyAbort = new AbortController();

  readonly dashboard = inject(PlatformDashboardService);
  readonly monitor = inject(PlatformHealthMonitor);
  readonly overviewIcon = LucideHouse;
  readonly arrow = LucideChevronRight;
  readonly read = LucideCheckCheck;
  readonly severity = platformErrorSeverity;
  readonly sourceLabel = platformErrorSourceLabel;
  readonly proxyCosts = signal<ProxyCostSummary | null>(null);
  readonly proxyCostsFailed = signal(false);

  constructor() {
    this.destroy.onDestroy(() => this.proxyAbort.abort());
    void this.loadProxyCosts();
  }

  refreshOverview(): void {
    void this.monitor.load();
    void this.loadProxyCosts();
  }

  private async loadProxyCosts(): Promise<void> {
    if (this.dashboard.revoked()) return;
    this.proxyAbort.abort();
    const controller = new AbortController();
    this.proxyAbort = controller;
    try {
      const response = await this.cloud.proxy<{ costs?: ProxyCostSummary | null }>(
        { action: 'list' },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      this.proxyCosts.set(response.costs ?? null);
      this.proxyCostsFailed.set(false);
    } catch {
      if (controller.signal.aborted) return;
      this.proxyCosts.set(null);
      this.proxyCostsFailed.set(true);
    }
  }

  readonly performanceMetrics = computed(() => {
    const subs = this.dashboard.summary()?.subscriptions ?? null;
    const costs = this.proxyCosts();
    const subParts: string[] = [];
    if (subs) {
      if (subs.addonSeats > 0) {
        subParts.push(subs.addonSeats === 1 ? '1 Zusatzplatz' : subs.addonSeats + ' Zusatzplätze');
      }
      if (subs.cancelingCount > 0) {
        subParts.push(subs.cancelingCount + ' gekündigt');
      }
    }
    const expiringContracts = costs
      ? Math.max(costs.activeContracts - costs.renewingContracts, 0)
      : 0;
    const proxyExtra = costs
      ? costs.incomplete
        ? 'Anbieterabgleich läuft'
        : expiringContracts > 0
          ? costs.renewingContracts + ' verlängern sich · ' + expiringContracts + ' laufen aus'
          : costs.renewingContracts === 1
            ? '1 laufende Verlängerung'
            : costs.renewingContracts + ' laufende Verlängerungen'
      : this.proxyCostsFailed()
        ? 'Anbieterstand derzeit nicht verfügbar'
        : 'Laufende IPRoyal-Verlängerungen';
    return [
      {
        key: 'active-subscriptions',
        label: 'Aktive Abos',
        value: subs ? String(subs.activeCount) : '–',
        extra: subs ? (subParts.length ? subParts.join(' · ') : 'Keine Kündigungen') : null,
        icon: LucideUsers,
        path: '/admin/users',
      },
      {
        key: 'monthly-revenue',
        label: 'Abo-Umsatz / Monat',
        value: subs ? eurFormat.format(subs.monthlyRevenueCents / 100) : '–',
        extra: 'Laufende Tarife inkl. bezahlter Zusatzplätze',
        icon: LucideEuro,
        path: '/admin/users',
      },
      {
        key: 'proxy-costs',
        label: 'Proxy-Kosten / 30 Tage',
        value:
          costs && costs.nextRenewalCents !== null
            ? usdFormat.format(costs.nextRenewalCents / 100)
            : '–',
        extra: proxyExtra,
        icon: LucideNetwork,
        path: '/admin/proxy-ips',
      },
    ];
  });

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
