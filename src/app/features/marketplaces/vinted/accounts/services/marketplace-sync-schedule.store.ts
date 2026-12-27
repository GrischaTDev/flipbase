import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type { MarketplaceConnection } from '../../../shared/models/marketplace.models';
import type {
  MarketplaceSyncInterval,
  MarketplaceSyncSchedule,
  ScheduledSyncAvailability,
} from '../models/marketplace-sync-schedule';
import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
import {
  MarketplaceSyncScheduleApiService,
  MarketplaceSyncScheduleError,
} from './marketplace-sync-schedule-api.service';
import { VintedWorkspaceCacheService } from '../../services/vinted-workspace-cache.service';

function errorText(error: unknown): string {
  return error instanceof MarketplaceSyncScheduleError || error instanceof MarketplaceResponseError
    ? error.message
    : 'Die automatische Aktualisierung konnte nicht geladen werden. Bitte lade den Stand erneut.';
}

/** Eigener Zustand für das sichtbare Konto; sämtliche Zeitsteuerung läuft auf dem Server. */
@Injectable()
export class MarketplaceSyncScheduleStore {
  private readonly api = inject(MarketplaceSyncScheduleApiService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaceCache = inject(VintedWorkspaceCacheService);
  readonly account = signal<MarketplaceConnection | null>(null);
  readonly manageAllowed = signal(false);
  private readonly contextKey = computed(() => {
    const userId = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    const account = this.account();
    return userId &&
      workspace &&
      !workspace.archived_at &&
      account?.workspaceId === workspace.id &&
      this.manageAllowed()
      ? JSON.stringify([
          userId,
          workspace.id,
          account.connectionId,
          account.externalAccountId,
          account.status,
        ])
      : null;
  });
  private readonly loadedContext = signal<string | null>(null);
  private readonly current = computed(
    () => this.contextKey() !== null && this.contextKey() === this.loadedContext(),
  );
  private readonly savedSchedule = signal<MarketplaceSyncSchedule | null>(null);
  private readonly capability = signal<ScheduledSyncAvailability>({
    enabled: false,
    allowedIntervals: [],
  });
  private readonly fetching = signal(false);
  private readonly writing = signal(false);
  private readonly loadError = signal<string | null>(null);
  private readonly needsReload = signal(false);
  private readonly denied = signal(false);
  private readonly availabilityChecked = signal(false);
  private availabilityFailures = 0;
  private availabilityRetry: ReturnType<typeof setTimeout> | undefined;
  private revision = 0;
  private destroyed = false;

  readonly accessDenied = this.denied.asReadonly();
  readonly schedule = computed(() =>
    this.current() && !this.denied() ? this.savedSchedule() : null,
  );
  readonly availability = computed(() =>
    this.current() && !this.denied() ? this.capability() : { enabled: false, allowedIntervals: [] },
  );
  readonly loading = computed(
    () =>
      this.contextKey() !== null && (!this.current() || (this.fetching() && !this.savedSchedule())),
  );
  readonly busy = computed(() => this.current() && this.writing());
  /** Erst nach zwei Fehlschlägen in Folge; ein einzelner Aussetzer nach dem Aufwecken zählt nicht. */
  readonly serviceUnreachable = computed(
    () =>
      this.current() &&
      !this.denied() &&
      !this.loading() &&
      this.availabilityChecked() &&
      !this.capability().enabled,
  );
  readonly error = computed(() => (this.current() ? this.loadError() : null));
  readonly canEnable = computed(
    () =>
      this.current() &&
      !this.loading() &&
      !this.busy() &&
      !this.needsReload() &&
      this.account()?.status === 'connected' &&
      !!this.account()?.externalAccountId &&
      this.availability().enabled &&
      this.schedule() !== null &&
      this.availability().allowedIntervals.includes(this.schedule()!.intervalMinutes) &&
      !this.schedule()?.enabled,
  );
  readonly canDisable = computed(
    () =>
      this.current() &&
      !this.loading() &&
      !this.busy() &&
      !this.needsReload() &&
      this.schedule()?.enabled === true,
  );

  constructor() {
    effect(() => {
      // Eine bestätigte Neuanmeldung kann denselben Verbindungsstatus behalten.
      // Auch dann muss der vom Server bereinigte Pausengrund neu geladen werden.
      const account = this.account();
      const key = this.contextKey();
      untracked(() => {
        if (key && key === this.loadedContext()) {
          void this.reload(true);
          return;
        }
        this.revision++;
        this.loadedContext.set(key);
        // Der letzte bekannte Stand erscheint sofort; der aktuelle folgt aus dem Hintergrund.
        const known = key && account ? this.workspaceCache.getSyncSchedule(account) : null;
        this.savedSchedule.set(known);
        this.capability.set({ enabled: false, allowedIntervals: [] });
        this.resetAvailabilityCheck();
        this.fetching.set(false);
        this.writing.set(false);
        this.loadError.set(null);
        this.needsReload.set(false);
        this.denied.set(false);
        if (key) void this.reload(known !== null);
      });
    });
    const statusTimer = setInterval(() => {
      if (this.current() && !this.fetching() && !this.busy()) void this.reload(true);
    }, 30_000);
    // Nach dem Aufwecken eines Handys sofort neu prüfen, statt auf den gedrosselten Takt zu warten.
    const reloadOnReturn = () => {
      if (document.visibilityState === 'visible' && this.current() && !this.busy())
        void this.reload(true);
    };
    document.addEventListener('visibilitychange', reloadOnReturn);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(statusTimer);
      document.removeEventListener('visibilitychange', reloadOnReturn);
      this.resetAvailabilityCheck();
      this.destroyed = true;
      this.revision++;
    });
  }

  private isCurrent(key: string, revision: number): boolean {
    return (
      !this.destroyed && this.current() && this.contextKey() === key && this.revision === revision
    );
  }

  private confirmSchedule(schedule: MarketplaceSyncSchedule | null): void {
    this.savedSchedule.set(schedule);
    const account = this.account();
    if (account) this.workspaceCache.setSyncSchedule(account, schedule);
  }

  private handleError(error: unknown): void {
    this.loadError.set(errorText(error));
    if (error instanceof MarketplaceSyncScheduleError && error.code === 'forbidden') {
      this.confirmSchedule(null);
      this.capability.set({ enabled: false, allowedIntervals: [] });
      this.denied.set(true);
    }
  }

  private resetAvailabilityCheck(): void {
    clearTimeout(this.availabilityRetry);
    this.availabilityRetry = undefined;
    this.availabilityFailures = 0;
    this.availabilityChecked.set(false);
  }

  private async refreshAvailability(key: string, revision: number): Promise<void> {
    let capability: ScheduledSyncAvailability;
    try {
      capability = await this.api.availability();
    } catch {
      capability = { enabled: false, allowedIntervals: [] };
    }
    if (!this.isCurrent(key, revision) || this.denied()) return;
    if (capability.enabled) {
      this.availabilityFailures = 0;
      this.capability.set(capability);
      this.availabilityChecked.set(true);
      await this.activateDefault();
      return;
    }
    // Nach dem Aufwecken fehlt oft kurz das Netz. Den letzten Stand behalten und bald erneut fragen.
    if (++this.availabilityFailures < 2) {
      clearTimeout(this.availabilityRetry);
      this.availabilityRetry = setTimeout(() => {
        this.availabilityRetry = undefined;
        if (this.isCurrent(key, revision)) void this.refreshAvailability(key, revision);
      }, 3_000);
      return;
    }
    this.capability.set(capability);
    this.availabilityChecked.set(true);
  }

  async reload(keepVisible = false): Promise<void> {
    const key = this.contextKey();
    const account = this.account();
    if (!key || !account || !this.current() || this.fetching() || this.busy()) return;
    const revision = ++this.revision;
    this.fetching.set(true);
    if (!keepVisible) {
      this.loadError.set(null);
      this.savedSchedule.set(null);
      this.capability.set({ enabled: false, allowedIntervals: [] });
      this.resetAvailabilityCheck();
    }
    this.denied.set(false);
    void this.refreshAvailability(key, revision);
    try {
      const schedule = await this.api.read({
        workspaceId: account.workspaceId,
        connectionId: account.connectionId,
      });
      if (!this.isCurrent(key, revision)) return;
      this.confirmSchedule(schedule);
      this.loadError.set(null);
      this.needsReload.set(false);
    } catch (error) {
      if (this.isCurrent(key, revision)) this.handleError(error);
    } finally {
      if (this.isCurrent(key, revision)) {
        this.fetching.set(false);
        await this.activateDefault();
      }
    }
  }

  private async activateDefault(): Promise<void> {
    if (!this.fetching() && this.schedule()?.authorizationVersion === 0 && this.canEnable())
      await this.setEnabled(true);
  }

  async setIntervalMinutes(interval: MarketplaceSyncInterval | null): Promise<void> {
    const schedule = this.schedule();
    if (
      !schedule ||
      interval === null ||
      interval === schedule.intervalMinutes ||
      this.loading() ||
      this.busy() ||
      this.needsReload() ||
      !this.availability().enabled ||
      !this.availability().allowedIntervals.includes(interval)
    )
      return;
    await this.save(schedule.enabled, interval);
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (!(enabled ? this.canEnable() : this.canDisable())) return;
    await this.save(enabled, this.schedule()!.intervalMinutes);
  }

  private async save(enabled: boolean, interval: MarketplaceSyncInterval): Promise<void> {
    const key = this.contextKey();
    const schedule = this.schedule();
    if (!key || !schedule) return;
    const revision = ++this.revision;
    // Eine bewusste Änderung ersetzt einen noch laufenden stillen Abruf.
    this.fetching.set(false);
    this.writing.set(true);
    this.loadError.set(null);
    try {
      if (enabled) {
        const capability = await this.api.availability();
        if (!this.isCurrent(key, revision)) return;
        this.capability.set(capability);
        if (!capability.enabled || !capability.allowedIntervals.includes(interval)) {
          this.loadError.set(
            'Der Browserdienst unterstützt die automatische Aktualisierung derzeit nicht. Lade den Stand später erneut.',
          );
          return;
        }
      }
      const result = await this.api.set(
        { workspaceId: schedule.workspaceId, connectionId: schedule.connectionId },
        enabled,
        interval,
        schedule.authorizationVersion,
      );
      if (this.isCurrent(key, revision)) this.confirmSchedule(result);
    } catch (error) {
      if (this.isCurrent(key, revision)) {
        this.handleError(error);
        this.needsReload.set(true);
      }
    } finally {
      if (this.isCurrent(key, revision)) this.writing.set(false);
    }
  }
}
