import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { AppDisplayPreferencesService } from '../../../../../core/services/app-display-preferences.service';
import type { AccountScope } from '../../../shared/models/marketplace.models';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import { describeVintedAction, type VintedAction } from '../models/vinted-action-overview';
import {
  canDiscardFailedRelisting,
  canReconcileListingPublication,
  isRelistingAwaitingDecision,
  isVintedListingConfirmationPending,
  vintedListingJobLabel,
  type VintedListingJob,
} from '../../listings/models/vinted-listing-job';
import {
  MarketplaceApiError,
  MarketplaceApiService,
} from '../../../shared/services/marketplace-api.service';
import { VintedBuyerOfferStore } from './vinted-buyer-offer.store';
import { VintedActionOverviewApiService } from './vinted-action-overview-api.service';
import { VintedListingOperationStore } from '../../listings/services/vinted-listing-operation.store';
import { VintedListingJobService } from '../../listings/services/vinted-listing-job.service';

export interface VintedListingActionEntry {
  readonly job: VintedListingJob;
  readonly accountName: string;
}

export interface VintedRunningActionGroup {
  readonly scope: AccountScope;
  readonly accountName: string;
  readonly actions: readonly VintedAction[];
}

/** Appweite Leseansicht; die kontogebundenen Chatbelege bleiben unabhängig davon erhalten. */
@Injectable({ providedIn: 'root' })
export class VintedActionOverviewHeaderStore {
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly preferences = inject(AppDisplayPreferencesService);
  private readonly accounts = inject(MarketplaceApiService);
  private readonly api = inject(VintedActionOverviewApiService);
  private readonly listingApi = inject(VintedListingJobService);
  private readonly toast = inject(ToastService);
  private readonly listingOperations = inject(VintedListingOperationStore);
  readonly enabled = this.preferences.actionOverviewEnabled;
  private readonly workspaceContext = computed(() => {
    const userId = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return userId && workspace && !workspace.archived_at
      ? JSON.stringify([userId, workspace.id])
      : null;
  });
  /** Auch direkte Aktionen öffnen das Menü, wenn die dauerhafte Übersicht aus ist. */
  readonly menuState = signal<'hidden' | 'idle' | 'active'>('hidden');
  readonly context = computed(() => {
    const workspace = this.workspaceContext();
    if (!workspace || this.enabled()) return workspace;
    return this.menuState() === 'hidden' ? null : `listings:${workspace}`;
  });
  private readonly historyClock = signal(Date.now());
  private readonly clearedHistory = signal<ReadonlyMap<string, number>>(new Map());
  readonly actionHistoryCutoff = computed(() => {
    const expiresBefore = this.historyClock() - actionHistoryWindowMs;
    const context = this.workspaceContext();
    if (!context) return expiresBefore;
    const cleared = this.clearedHistory().get(context) ?? this.readHistoryClearTime(context);
    return Math.max(expiresBefore, cleared);
  });
  private readonly snapshot = signal<{
    context: string;
    groups: readonly VintedRunningActionGroup[];
    listings: readonly (VintedListingActionEntry & { readonly awaitingRelistingView: boolean })[];
    error: string | null;
  } | null>(null);
  private readonly reading = signal<string | null>(null);
  private activeRead: { context: string; repeat: boolean } | null = null;
  /** Zuletzt gelesener Stand der Kontoabgleiche; sie erscheinen nicht in der Kopfzeile. */
  private syncStates: {
    context: string;
    states: ReadonlyMap<string, VintedAction['state']>;
  } | null = null;
  private destroyed = false;
  /** Weggeklickte Fehlermeldungen; nur eine Ansichtshilfe je Browser, kein Auftragsstatus. */
  private readonly dismissed = signal<ReadonlySet<string>>(readDismissedActions());
  private readonly listingSubscriptions = computed(() => {
    const context = this.context();
    return context ? JSON.stringify([context, this.listingDraftIds()]) : null;
  });
  private readonly buyerOffers = inject(VintedBuyerOfferStore);
  private readonly remoteGroups = computed(() => {
    return this.context() && this.snapshot()?.context === this.context()
      ? (this.snapshot()?.groups ?? [])
      : [];
  });
  readonly groups = computed(() => {
    const dismissed = this.dismissed();
    return [...this.buyerOffers.groups(), ...this.remoteGroups()].flatMap((group) => {
      const actions = group.actions.filter(
        (action) => !dismissed.has(vintedActionDismissKey(group.scope.connectionId, action)),
      );
      return actions.length ? [{ ...group, actions }] : [];
    });
  });
  readonly listings = computed<readonly VintedListingActionEntry[]>(() => {
    const dismissed = this.dismissed();
    return this.context() && this.snapshot()?.context === this.context()
      ? (this.snapshot()?.listings ?? []).filter(
          ({ job }) =>
            job.state === 'confirmed' ||
            isRelistingAwaitingDecision(job) ||
            !dismissed.has(vintedListingDismissKey(job)),
        )
      : [];
  });
  readonly count = computed(
    () =>
      this.groups().reduce(
        (count, group) =>
          count +
          group.actions.filter((action) => action.state === 'running' || action.state === 'queued')
            .length,
        0,
      ) +
      this.listings().filter(
        ({ job }) =>
          ['queued', 'paused', 'claimed', 'writing'].includes(job.state) ||
          isVintedListingConfirmationPending(job),
      ).length,
  );
  readonly hasRunning = computed(
    () =>
      this.groups().some((group) => group.actions.some((action) => action.state === 'running')) ||
      this.listings().some(
        ({ job }) =>
          isVintedListingConfirmationPending(job) ||
          job.state === 'claimed' ||
          job.state === 'writing' ||
          (job.state === 'queued' && !job.scheduledAt),
      ),
  );
  readonly loading = computed(() => this.context() !== null && this.reading() === this.context());
  /** Erst der erste Abruf je Kontext zeigt einen Ladehinweis; Folgeabrufe behalten den Stand. */
  readonly loaded = computed(
    () => this.context() !== null && this.snapshot()?.context === this.context(),
  );
  readonly error = computed(() =>
    this.context() && this.snapshot()?.context === this.context()
      ? (this.snapshot()?.error ?? null)
      : null,
  );

  constructor() {
    effect(() => {
      this.context();
      untracked(() => {
        this.activeRead = null;
        this.reading.set(null);
        this.snapshot.set(null);
        void this.refresh();
      });
    });
    effect(() => {
      const token = this.auth.session()?.access_token;
      if (this.context() && token) untracked(() => this.listingApi.authenticate(token));
    });
    effect((onCleanup) => {
      const subscriptions = this.listingSubscriptions();
      if (!subscriptions) return;
      const context = this.context();
      const refresh = () => {
        if (context === this.context()) void this.refresh();
      };
      const workspaceId = this.workspace.currentWorkspace()?.id;
      if (!workspaceId) return;
      const draftIds = untracked(() => this.listingDraftIds());
      const cleanups = draftIds.map((draftId) =>
        this.listingApi.listen(workspaceId, draftId, refresh, refresh),
      );
      onCleanup(() => cleanups.forEach((cleanup) => cleanup()));
    });
    const refreshVisible = () => {
      if (document.visibilityState !== 'hidden') {
        this.historyClock.set(Date.now());
        void this.refresh();
      }
    };
    const timer = setInterval(() => {
      // Ein reiner Verlauf löst bei ausgeschalteter Übersicht keinen Dauerabruf aus.
      if (this.enabled() || this.menuState() === 'active' || this.error()) refreshVisible();
    }, 5_000);
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    });
  }

  private listingDraftIds(): string[] {
    return [
      ...new Set(
        this.listings()
          .filter(({ job }) => job.state !== 'confirmed' || job.providerState === 'processing')
          .map(({ job }) => job.draftId),
      ),
    ].sort();
  }

  async refresh(): Promise<void> {
    const context = this.context();
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!context || !workspaceId || this.destroyed) return;
    if (this.activeRead?.context === context) {
      this.activeRead.repeat = true;
      return;
    }
    const read = { context, repeat: false };
    this.activeRead = read;
    this.reading.set(context);
    const isCurrent = () =>
      !this.destroyed && this.context() === context && this.activeRead === read;
    try {
      const connections = await this.accounts.listConnections(workspaceId);
      if (!isCurrent()) return;
      const accounts = connections.canManage
        ? connections.connections.filter((account) => account.marketplace === 'vinted')
        : [];
      const overviewAccounts = this.enabled() ? accounts : [];
      const [results, listingResult] = await Promise.all([
        Promise.allSettled(
          overviewAccounts.map((account) =>
            this.api.read({ workspaceId, connectionId: account.connectionId }),
          ),
        ),
        accounts.length
          ? this.listingApi.list(workspaceId).then(
              (jobs) => ({ jobs, failed: false }),
              () => ({ jobs: [] as readonly VintedListingJob[], failed: true }),
            )
          : Promise.resolve({ jobs: [] as readonly VintedListingJob[], failed: false }),
      ]);
      if (!isCurrent()) return;
      let hasError = false;
      const previous = this.remoteGroups();
      const previousSyncStates =
        this.syncStates?.context === context ? this.syncStates.states : null;
      const syncStates = new Map(previousSyncStates ?? []);
      const groups = overviewAccounts.flatMap((account, index): VintedRunningActionGroup[] => {
        const result = results[index];
        if (result.status === 'rejected') {
          if (result.reason instanceof MarketplaceApiError && result.reason.code === 'forbidden')
            return [];
          hasError = true;
          return previous.filter((group) => group.scope.connectionId === account.connectionId);
        }
        const previousActions =
          previous.find((group) => group.scope.connectionId === account.connectionId)?.actions ??
          [];
        const actions = result.value.actions.filter((action) => {
          if (action.kind === 'sync') {
            // Kontoabgleiche laufen alle paar Minuten und stehen auf der Kontoseite.
            // Nur ein neu beobachteter Fehler erscheint kurz als Toast.
            const key = `${account.connectionId}:${action.id}`;
            const before = previousSyncStates?.get(key);
            syncStates.set(key, action.state);
            if (
              previousSyncStates &&
              (action.state === 'failed' || action.state === 'outcome_unknown') &&
              before !== 'failed' &&
              before !== 'outcome_unknown' &&
              recentFailure(action.updatedAt)
            )
              this.toast.error(describeVintedAction(action), account.displayName);
            return false;
          }
          if (action.state === 'running' || action.state === 'queued') return true;
          if (action.state === 'failed' || action.state === 'outcome_unknown')
            return recentFailure(action.updatedAt);
          if (
            action.state !== 'succeeded' ||
            !previousActions.some((previousAction) => previousAction.id === action.id)
          )
            return false;
          this.toast.success(describeVintedAction(action), account.displayName);
          return false;
        });
        return actions.length
          ? [
              {
                scope: { workspaceId, connectionId: account.connectionId },
                accountName: account.displayName,
                actions,
              },
            ]
          : [];
      });
      this.syncStates = { context, states: syncStates };
      if (listingResult.failed) hasError = true;
      const availableAccounts = new Map(
        accounts.map((account) => [account.connectionId, account.displayName]),
      );
      const previousListings =
        this.snapshot()?.context === context ? this.snapshot()!.listings : [];
      const previousListingsById = new Map(previousListings.map((entry) => [entry.job.id, entry]));
      const hasUnreportedCompletion = (job: VintedListingJob) => {
        const previous = previousListingsById.get(job.id);
        return (
          previous !== undefined &&
          (previous.job.state !== 'confirmed' || previous.awaitingRelistingView)
        );
      };
      const confirmedViews = new Map<string, boolean>();
      if (!listingResult.failed) {
        const completed = listingResult.jobs.filter(
          (job) =>
            job.state === 'confirmed' &&
            job.relistExternalId &&
            job.connectionId !== null &&
            availableAccounts.has(job.connectionId) &&
            hasUnreportedCompletion(job),
        );
        const ready = await Promise.all(
          completed.map(
            async (job) =>
              [job.id, await this.listingOperations.synchronizeRelisting(job)] as const,
          ),
        );
        if (!isCurrent()) return;
        ready.forEach(([id, loaded]) => confirmedViews.set(id, loaded));
      }
      const awaitingRelistingView = (job: VintedListingJob) =>
        listingResult.failed
          ? previousListingsById.get(job.id)?.awaitingRelistingView === true
          : confirmedViews.get(job.id) === false;
      let completedCount = 0;
      let otherCount = 0;
      const listings = latestListingAttempts(
        listingResult.failed ? previousListings.map((entry) => entry.job) : listingResult.jobs,
      )
        .filter((job) => job.connectionId !== null && availableAccounts.has(job.connectionId))
        .filter((job) => {
          if (job.state === 'cancelled') return false;
          if (job.state === 'failed' || job.state === 'outcome_unknown')
            return (
              isVintedListingConfirmationPending(job) ||
              canDiscardFailedRelisting(job) ||
              isRelistingAwaitingDecision(job) ||
              canReconcileListingPublication(job) ||
              recentFailure(job.updatedAt)
            );
          if (job.state !== 'confirmed') return true;
          if (awaitingRelistingView(job)) {
            hasError = true;
            return true;
          }
          // Bereits bestätigte Aufträge bleiben im Verlauf, ohne beim Abrufen erneut zu melden.
          if (
            !listingResult.failed &&
            job.providerState !== 'processing' &&
            hasUnreportedCompletion(job)
          ) {
            const description = [availableAccounts.get(job.connectionId ?? ''), job.itemTitle]
              .filter(Boolean)
              .join(' · ');
            this.toast.success(vintedListingJobLabel(job), description);
          }
          return true;
        })
        .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
        // Bestätigte Aufträge dürfen laufende und ungeklärte Aufträge nicht verdrängen.
        .filter((job) =>
          job.state === 'confirmed' && !awaitingRelistingView(job)
            ? ++completedCount <= listingGroupLimit
            : ++otherCount <= listingGroupLimit,
        )
        .flatMap((job) => {
          const accountName = job.connectionId
            ? availableAccounts.get(job.connectionId)
            : undefined;
          return accountName
            ? [{ job, accountName, awaitingRelistingView: awaitingRelistingView(job) }]
            : [];
        });
      this.snapshot.set({ context, groups, listings, error: hasError ? this.readError : null });
    } catch (error) {
      if (isCurrent())
        this.snapshot.set({
          context,
          groups:
            error instanceof MarketplaceApiError && error.code === 'forbidden'
              ? []
              : this.remoteGroups(),
          listings:
            this.snapshot()?.context === context &&
            !(error instanceof MarketplaceApiError && error.code === 'forbidden')
              ? (this.snapshot()?.listings ?? [])
              : [],
          error: this.readError,
        });
    } finally {
      if (this.activeRead === read) {
        this.activeRead = null;
        this.reading.set(null);
        if (read.repeat && !this.destroyed && this.context() === context) void this.refresh();
      }
    }
  }

  isDismissed(key: string): boolean {
    return this.dismissed().has(key);
  }

  clearActionHistory(latestVisible: number): void {
    const context = this.workspaceContext();
    if (!context) return;
    const clearedAt = Math.max(Date.now(), latestVisible);
    this.clearedHistory.update((current) => new Map(current).set(context, clearedAt));
    try {
      localStorage.setItem(actionHistoryClearPrefix + context, String(clearedAt));
    } catch {
      // Ohne Browserspeicher gilt das Leeren nur bis zum Neuladen.
    }
  }

  private readHistoryClearTime(context: string): number {
    try {
      const saved = Number(localStorage.getItem(actionHistoryClearPrefix + context));
      return Number.isFinite(saved) ? saved : 0;
    } catch {
      return 0;
    }
  }

  /** Blendet eine abgeschlossene Fehlermeldung aus; laufende Aufträge bleiben unberührt. */
  dismiss(key: string): void {
    const next = new Set(this.dismissed());
    next.add(key);
    const kept = [...next].slice(-200);
    this.dismissed.set(new Set(kept));
    try {
      localStorage.setItem(dismissedStorageKey, JSON.stringify(kept));
    } catch {
      // Ohne Browserspeicher gilt das Ausblenden nur bis zum Neuladen.
    }
  }

  private readonly readError =
    'Die laufenden Aktionen konnten nicht aktualisiert werden. Ein vorhandener Stand bleibt sichtbar.';
}

const dismissedStorageKey = 'flipbase_dismissed_vinted_actions';
const actionHistoryClearPrefix = 'flipbase:action-history-cleared:';
const actionHistoryWindowMs = 7 * 24 * 60 * 60 * 1000;
const listingGroupLimit = 20;

function recentFailure(updatedAt: string): boolean {
  return Date.now() - Date.parse(updatedAt) < actionHistoryWindowMs;
}

function latestListingAttempts(jobs: readonly VintedListingJob[]): VintedListingJob[] {
  const latest = new Map<string, VintedListingJob>();
  // Auch ein späterer Erfolg oder Abbruch ersetzt die alten Fehlversuche des Entwurfs.
  // updatedAt kann sich nachträglich ändern und bestimmt deshalb nicht die Reihenfolge.
  for (const job of [...jobs].sort(
    (left, right) =>
      Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
      right.id.localeCompare(left.id, 'en', { numeric: true }),
  )) {
    const key = JSON.stringify([
      job.workspaceId,
      job.connectionId,
      job.externalAccountId,
      job.draftId,
    ]);
    if (!latest.has(key)) latest.set(key, job);
  }
  return [...latest.values()];
}

function readDismissedActions(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(dismissedStorageKey) ?? '[]');
    return new Set(
      Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

export function vintedActionDismissKey(connectionId: string, action: VintedAction): string {
  return `action:${connectionId}:${action.id}`;
}

export function vintedListingDismissKey(job: VintedListingJob): string {
  return `listing:${job.id}`;
}
