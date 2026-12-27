import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { NotificationSoundService } from '../../../core/services/notification-sound.service';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { formatElapsedTime } from '../models/elapsed-time';
import { PlatformErrorEvent } from '../models/platform-error-log';
import { PlatformErrorLogService } from './platform-error-log.service';
import {
  PLATFORM_DASHBOARD_KEY,
  loadPlatformDashboard,
  type PlatformDashboardSnapshot,
} from './platform-page-reads';

/** So lange gilt ein beim Öffnen gelesener Stand ohne Verbindung noch als aktuell. */
const CONNECTING_MS = 5_000;

@Injectable()
export class PlatformDashboardService {
  private readonly log = inject(PlatformErrorLogService);
  private readonly prepared = inject(PreparedReadService);
  private readonly sound = inject(NotificationSoundService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly connected = signal(false);
  private readonly synced = signal(false);
  private readonly failed = signal(false);
  private readonly operator = this.log.operatorId;
  private disconnect?: () => void;
  private baseline = false;
  private closed = false;
  private followUp = false;
  private pendingBaseline?: ReadonlySet<number>;
  private readonly offline = signal(!navigator.onLine);
  private failures = 0;
  private retryAt = 0;
  private debounce?: ReturnType<typeof setTimeout>;
  private popupTimer?: ReturnType<typeof setTimeout>;
  private soundKey = '';
  private readonly marked = new Set<number>();
  private readonly marking = new Set<number>();
  private readonly connectingUntil = signal(0);
  readonly now = signal(Date.now());
  readonly last = signal(0);
  readonly loading = signal(false);
  readonly summary = signal<PlatformDashboardSnapshot['summary'] | null>(null);
  readonly recent = signal<PlatformErrorEvent[]>([]);
  readonly popup = signal<PlatformErrorEvent | null>(null);
  readonly audible = signal(false);
  readonly unavailable = this.failed.asReadonly();
  readonly outdated = computed(
    () => this.failed() || !this.last() || this.now() - this.last() > 90000 || this.offline(),
  );
  readonly live = computed(() => this.connected() && this.synced() && !this.outdated());
  /**
   * Ein gerade gelesener Stand ist auch dann aktuell, wenn die Verbindung für neue Meldungen noch
   * aufgebaut wird. Kommt sie nicht zustande, gilt sofort wieder der strenge Zustand.
   */
  readonly current = computed(
    () => this.live() || (this.now() < this.connectingUntil() && !this.outdated()),
  );
  readonly unseen = computed(() => new Set(this.summary()?.unseenIds ?? []));
  readonly revision = signal(0);
  readonly revoked = signal(false);
  readonly newGroups = computed(() => this.recent().filter((row) => this.isNew(row)).length);

  constructor() {
    const operator = this.operator();
    if (!operator) {
      this.revoke();
      return;
    }
    this.soundKey = 'flipbase:platform:sound:' + operator;
    try {
      this.audible.set(sessionStorage.getItem(this.soundKey) === 'on');
    } catch {
      /* Ohne Speicher nur bis zum Seitenwechsel. */
    }
    effect(() => {
      if (this.operator() !== operator) untracked(() => this.revoke());
    });
    const resume = () => {
      this.offline.set(!navigator.onLine);
      if (document.hidden || !navigator.onLine) {
        this.synced.set(false);
        this.pendingBaseline = undefined;
        this.popup.set(null);
        return;
      }
      this.now.set(Date.now());
      this.reconnect();
      void this.refresh();
    };
    const timer = setInterval(() => {
      if (document.hidden || this.closed) return;
      const time = Date.now();
      this.now.set(time);
      if (
        !this.loading() &&
        navigator.onLine &&
        time >= this.retryAt &&
        (this.failed() || time - this.last() >= 60000)
      ) {
        this.reconnect();
        void this.refresh();
      }
    }, 1000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('offline', resume);
    this.destroy.onDestroy(() => {
      this.stop();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', resume);
    });
    const prepared = this.prepared.take<PlatformDashboardSnapshot>(PLATFORM_DASHBOARD_KEY);
    if (prepared) {
      this.apply(prepared.value, prepared.readAt);
      this.connectingUntil.set(this.now() + CONNECTING_MS);
      // Was bis zum Aufbau der Verbindung dazukommt, wird wie eine neue Meldung angezeigt.
      this.pendingBaseline = this.unseen();
    }
    this.reconnect();
    // Sonst liest der Dienst nach, sobald die Verbindung steht.
    if (!prepared) void this.refresh();
  }
  private stop() {
    this.closed = true;
    this.disconnect?.();
    this.disconnect = undefined;
    clearTimeout(this.debounce);
    clearTimeout(this.popupTimer);
  }
  private revoke() {
    this.stop();
    this.summary.set(null);
    this.recent.set([]);
    this.popup.set(null);
    this.connected.set(false);
    this.failed.set(true);
    this.revoked.set(true);
  }
  private reconnect() {
    if (this.closed || this.disconnect) return;
    this.disconnect = this.log.connect(
      this.operator()!,
      (incoming) => {
        if (this.closed || document.hidden) return;
        if (incoming && this.live()) this.pendingBaseline ??= this.unseen();
        this.schedule();
      },
      (online) => {
        if (this.closed) return;
        this.connected.set(online);
        this.synced.set(false);
        if (online) this.schedule();
        else {
          this.pendingBaseline = undefined;
          this.connectingUntil.set(0);
        }
      },
    );
  }
  private schedule() {
    if (this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      void this.refresh();
    }, 200);
  }
  async refresh() {
    if (this.closed) return;
    if (this.loading()) {
      this.followUp = true;
      return;
    }
    this.loading.set(true);
    const beforeBroadcast = this.pendingBaseline;
    this.pendingBaseline = undefined;
    const connected = this.connected();
    try {
      if (!this.baseline) {
        await this.log.markSeen([]);
        this.baseline = true;
      }
      if (this.closed) return;
      const read = () => loadPlatformDashboard(this.log);
      const snapshot = await (this.last()
        ? read()
        : this.prepared.read(PLATFORM_DASHBOARD_KEY, read));
      if (this.closed) return;
      this.apply(snapshot, Date.now());
      this.synced.set(connected && this.connected());
      if (beforeBroadcast && this.live() && !document.hidden) {
        const row = snapshot.recent.find(
          (e) => !e.resolution && this.isNew(e) && !beforeBroadcast.has(e.id),
        );
        if (row) this.show(row);
      }
    } catch (error) {
      if ((error as { code?: string })?.code === '42501') {
        this.revoke();
        return;
      }
      this.failed.set(true);
      this.synced.set(false);
      this.connectingUntil.set(0);
      this.pendingBaseline = undefined;
      this.retryAt = Date.now() + Math.min(60000, 3000 * 2 ** this.failures++);
    } finally {
      this.loading.set(false);
      if (this.followUp && !this.closed) {
        this.followUp = false;
        this.schedule();
      }
    }
  }
  private apply({ summary, recent }: PlatformDashboardSnapshot, readAt: number) {
    const unseenIds = summary.unseenIds.filter((id) => !this.marked.has(id));
    this.summary.set({ ...summary, unseenIds });
    this.marked.clear();
    this.recent.set(recent);
    const popup = this.popup();
    if (popup && !this.isNew(popup)) this.popup.set(null);
    this.failed.set(false);
    this.failures = 0;
    this.retryAt = 0;
    this.last.set(readAt);
    this.revision.update((n) => n + 1);
  }
  isNew(row: PlatformErrorEvent) {
    const unseen = this.unseen();
    return (row.eventIds ?? [row.id]).some((id) => unseen.has(id));
  }
  async mark(rows: readonly PlatformErrorEvent[]) {
    const ids = rows
      .flatMap((row) => row.eventIds ?? [row.id])
      .filter((id) => this.unseen().has(id) && !this.marking.has(id));
    if (!ids.length || this.closed) return;
    for (const id of ids) this.marking.add(id);
    try {
      await this.log.markSeen(ids);
      if (this.closed) return;
      for (const id of ids) this.marked.add(id);
      this.summary.update(
        (current) =>
          current && {
            ...current,
            unseenIds: current.unseenIds.filter((id) => !this.marked.has(id)),
          },
      );
      if (this.popup() && !this.isNew(this.popup()!)) this.popup.set(null);
    } catch {
      this.toast.error('Lesestatus konnte nicht gespeichert werden.');
    } finally {
      for (const id of ids) this.marking.delete(id);
    }
  }
  relative(timestamp: string) {
    return formatElapsedTime(timestamp, this.now());
  }
  async toggleSound() {
    const enable = !this.audible();
    if (enable && (await this.sound.preview('general')) !== true) {
      this.toast.info('Ton konnte nicht aktiviert werden.');
      return;
    }
    this.audible.set(enable);
    try {
      sessionStorage.setItem(this.soundKey, enable ? 'on' : 'off');
    } catch {
      /* Nur in dieser Ansicht speichern. */
    }
  }
  private show(row: PlatformErrorEvent) {
    this.popup.set(row);
    clearTimeout(this.popupTimer);
    this.popupTimer = setTimeout(() => this.popup.set(null), 7000);
    if (!this.audible()) return;
    const key = this.soundKey + ':last';
    const play = () => {
      if (document.hidden || this.closed || !this.audible()) return;
      try {
        const last = JSON.parse(localStorage.getItem(key) ?? 'null') as {
          id: number;
          time: number;
        } | null;
        if (last && (last.id === row.id || Date.now() - last.time < 2500)) return;
        if (this.sound.play('general')) {
          try {
            localStorage.setItem(key, JSON.stringify({ id: row.id, time: Date.now() }));
          } catch {
            /* Speicher ist deaktiviert. */
          }
        }
      } catch {
        this.sound.play('general');
      }
    };
    if (navigator.locks) void navigator.locks.request(key, play);
    else play();
  }
}
