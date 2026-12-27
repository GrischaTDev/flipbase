import { Injectable, DestroyRef, signal, computed, inject } from '@angular/core';
import {
  LucideBot,
  LucideGlobe,
  LucideHardDrive,
  LucideListChecks,
  LucideSend,
  LucideServer,
} from '@lucide/angular';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { PlatformSystemService } from './platform-system.service';
import { PlatformDashboardService } from './platform-dashboard.service';
import { PLATFORM_HEALTH_KEY } from './platform-page-reads';
import {
  PlatformSystemHealth,
  cloudIpStatus,
  feedBotStatus,
  marketplaceWorkerStatus,
  operationsStatus,
  pushWorkerStatus,
  storageStatus,
  storageUsedPercent,
} from '../models/platform-system-health';

const gb = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
function capacity(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unit = 0;
  while (bytes >= 1000 && unit < units.length - 1) {
    bytes /= 1000;
    unit++;
  }
  return gb.format(bytes) + ' ' + units[unit];
}

@Injectable()
export class PlatformHealthMonitor {
  private readonly system = inject(PlatformSystemService);
  private readonly prepared = inject(PreparedReadService);
  private readonly dashboard = inject(PlatformDashboardService);
  private readonly destroy = inject(DestroyRef);
  private readonly last = signal(0);
  private readonly failed = signal(false);
  readonly health = signal<PlatformSystemHealth | null>(null);
  readonly loading = signal(false);
  readonly stale = computed(
    () =>
      this.failed() ||
      this.dashboard.revoked() ||
      !navigator.onLine ||
      this.dashboard.now() - this.last() > 60000,
  );
  /** Während eines Abrufs ist nur ein bereits gemeldeter Fehler ein Problem. */
  readonly problem = computed(() => this.stale() && (this.failed() || !this.loading()));
  readonly cards = computed(() => {
    const health = this.health();
    if (!health || this.dashboard.revoked()) return [];
    const now = this.dashboard.now();
    const {
      marketplaceWorker: worker,
      feedBot: feed,
      pushWorker: push,
      storage,
      operationsLastHour: jobs,
      cloudIps: ips,
    } = health;
    const percent = storageUsedPercent(health);
    const elapsed = worker ? this.dashboard.relative(worker.heartbeatAt) : '–';
    return [
      {
        id: 'worker',
        name: 'Vinted-Worker',
        icon: LucideServer,
        state: marketplaceWorkerStatus(health, now),
        label: 'Letztes Lebenszeichen',
        value: elapsed,
        sub: worker ? 'Letztes Signal ' + elapsed : 'Kein Signal',
        time: worker?.heartbeatAt,
      },
      {
        id: 'feed-bot',
        name: 'Vinted-Feed',
        icon: LucideBot,
        state: feedBotStatus(health, now),
        label: 'Anfragen pro Minute',
        value: feed ? feed.requestsLastMinute + ' / ' + feed.requestBudget : '–',
        sub: feed
          ? feed.requestsLastMinute + ' von ' + feed.requestBudget + ' Anfragen / Min.'
          : 'Kein Signal',
        percent: feed?.requestBudget
          ? Math.min(100, (feed.requestsLastMinute / feed.requestBudget) * 100)
          : null,
        detail: feed
          ? feed.rejectedLastMinute +
            ' abgewiesen' +
            (feed.vintedLastSuccessAt
              ? ' · Letzter Erfolg ' + this.dashboard.relative(feed.vintedLastSuccessAt)
              : '')
          : '',
        error: feed?.lastCycleError,
        time: feed?.reportedAt,
      },
      {
        id: 'push-worker',
        name: 'Push-Worker',
        icon: LucideSend,
        state: pushWorkerStatus(health, now),
        label: 'In der Warteschlange',
        value: push ? push.waiting + ' warten' : '–',
        sub: push ? push.waiting + ' warten · ' + push.retry + ' in Wiederholung' : 'Kein Signal',
        detail: push
          ? push.retry + ' in Wiederholung · ' + push.configurationError + ' Konfigurationsfehler'
          : '',
        time: push?.reportedAt,
      },
      {
        id: 'storage',
        name: 'Server-Speicher',
        icon: LucideHardDrive,
        state: storageStatus(health, now),
        label: 'Speicher belegt',
        value: percent === null ? '–' : gb.format(percent) + ' %',
        percent,
        sub: storage
          ? capacity(storage.usedBytes) + ' von ' + capacity(storage.totalBytes) + ' belegt'
          : 'Keine Messung',
        detail: storage
          ? capacity(storage.usedBytes) +
            ' belegt · ' +
            capacity(storage.totalBytes - storage.usedBytes) +
            ' frei'
          : '',
        link: '/admin/server-storage',
      },
      {
        id: 'cloud-ips',
        name: 'Proxy-IPs',
        icon: LucideGlobe,
        state: cloudIpStatus(health),
        label: 'Aktive IPs',
        value: String(ips.enabled),
        sub: ips.enabled + ' aktiv · ' + ips.expired + ' abgelaufen',
        detail: ips.expiringSoon + ' laufen in 7 Tagen ab · ' + ips.expired + ' abgelaufen',
      },
      {
        id: 'operations',
        name: 'Aufträge · 1 Std.',
        icon: LucideListChecks,
        state: operationsStatus(health),
        label: 'In der letzten Stunde',
        value: jobs.succeeded + ' erfolgreich',
        sub: jobs.succeeded + ' erfolgreich · ' + jobs.failed + ' fehlgeschlagen',
        detail:
          jobs.running +
          ' laufen · ' +
          jobs.queued +
          ' warten · ' +
          jobs.failed +
          ' fehlgeschlagen',
      },
    ];
  });
  readonly stable = computed(() => this.cards().filter((c) => c.state.tone === 'success').length);
  constructor() {
    const resume = () => {
      if (!document.hidden) void this.load();
    };
    const timer = setInterval(resume, 30000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    this.destroy.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    });
    const prepared = this.dashboard.revoked()
      ? null
      : this.prepared.take<PlatformSystemHealth>(PLATFORM_HEALTH_KEY);
    if (prepared) this.apply(prepared.value, prepared.readAt);
    else void this.load();
  }
  async load() {
    if (this.loading() || this.dashboard.revoked()) return;
    this.loading.set(true);
    try {
      const read = () => this.system.health();
      const health = await (this.last() ? read() : this.prepared.read(PLATFORM_HEALTH_KEY, read));
      if (this.destroy.destroyed || this.dashboard.revoked()) return;
      this.apply(health, Date.now());
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }
  private apply(health: PlatformSystemHealth, readAt: number) {
    this.health.set(health);
    this.last.set(readAt);
    this.failed.set(!health);
  }
}
