import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { ToastService } from '../../../../../shared/components/toast/toast.service';
import {
  isVisibleVintedAccountAction,
  isVintedAccountActionPending,
  isVintedAccountActionReconciling,
  vintedAccountActionTitle,
  type VintedAccountAction,
} from '../models/vinted-account-action';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedAccountActionApiService } from './vinted-account-action-api.service';
import { VintedActionOverviewHeaderStore } from './vinted-action-overview-header.store';
import { VintedListingOperationStore } from '../../listings/services/vinted-listing-operation.store';
import {
  claimVintedAccountActionNotification,
  releaseVintedAccountActionRequest,
} from './vinted-account-action-transport';

const CONNECTED_REFRESH_DELAY_MS = 500;

export interface VintedAccountActionEntry {
  readonly action: VintedAccountAction;
  readonly accountName: string;
  readonly reconciliation?: VintedAccountAction;
}
@Injectable({ providedIn: 'root' })
export class VintedAccountActionStore {
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly accounts = inject(MarketplaceApiService);
  private readonly api = inject(VintedAccountActionApiService);
  private readonly toast = inject(ToastService);
  private readonly overview = inject(VintedActionOverviewHeaderStore);
  private readonly listingOperations = inject(VintedListingOperationStore);
  private readonly context = computed(() => {
    const user = this.auth.currentUser(),
      workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at
      ? JSON.stringify([user.id, workspace.id])
      : null;
  });
  private readonly snapshot = signal<{
    context: string;
    entries: readonly VintedAccountActionEntry[];
  } | null>(null);
  private readonly failure = signal<{ context: string; message: string } | null>(null);
  private reading: { context: string; repeat: boolean } | null = null;
  private readonly subscriptions = new Map<string, () => void>();
  private connectedTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private readonly reconciliations = signal<ReadonlyMap<string, VintedAccountAction>>(new Map());
  private readonly allEntries = computed(() =>
    this.snapshot()?.context === this.context() ? (this.snapshot()?.entries ?? []) : [],
  );
  readonly entries = computed(() =>
    this.allEntries()
      .filter(
        ({ action }) =>
          isVisibleVintedAccountAction(action.kind) &&
          (['queued', 'running', 'outcome_unknown'].includes(action.state) ||
            !this.overview.isDismissed(`direct:${action.id}`)),
      )
      .map((entry) => {
        const requested = this.reconciliations().get(entry.action.id);
        const latest =
          requested && this.allEntries().find(({ action }) => action.id === requested.id)?.action;
        return requested
          ? {
              ...entry,
              reconciliation: latest && latest.version >= requested.version ? latest : requested,
            }
          : entry;
      }),
  );
  readonly error = computed(() =>
    this.failure()?.context === this.context() ? (this.failure()?.message ?? null) : null,
  );
  readonly count = computed(
    () =>
      this.entries().filter(({ action, reconciliation }) =>
        isVintedAccountActionPending(action, reconciliation),
      ).length,
  );
  readonly hasRunning = computed(() =>
    this.entries().some(
      ({ action, reconciliation }) =>
        action.state === 'running' ||
        (reconciliation?.state !== 'queued' &&
          isVintedAccountActionReconciling(action, reconciliation)),
    ),
  );
  readonly hasFailure = computed(
    () =>
      !!this.error() ||
      this.entries().some(
        ({ action, reconciliation }) =>
          action.state === 'failed' ||
          (action.state === 'outcome_unknown' &&
            !isVintedAccountActionReconciling(action, reconciliation)),
      ),
  );
  readonly busy = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.context();
      untracked(() => {
        this.reading = null;
        this.busy.set(null);
        this.reconciliations.set(new Map());
        this.disconnect();
        void this.refresh();
      });
    });
    effect(() => {
      const token = this.auth.session()?.access_token;
      if (token && this.context()) this.api.authenticate(token);
    });
    const visible = () => {
      if (document.visibilityState !== 'hidden') void this.refresh();
    };
    const timer = setInterval(visible, 5000);
    window.addEventListener('focus', visible);
    window.addEventListener('flipbase-account-actions-changed', visible);
    document.addEventListener('visibilitychange', visible);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.disconnect();
      clearInterval(timer);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('flipbase-account-actions-changed', visible);
    });
  }
  async refresh(): Promise<void> {
    const context = this.context(),
      workspaceId = this.workspace.currentWorkspace()?.id;
    if (!context || !workspaceId || this.destroyed) return;
    if (this.reading?.context === context) {
      this.reading.repeat = true;
      return;
    }
    const reading = { context, repeat: false };
    this.reading = reading;
    const current = () => !this.destroyed && this.context() === context && this.reading === reading;
    try {
      const connections = await this.accounts.listConnections(workspaceId);
      if (!current()) return;
      const accounts = connections.canManage
        ? connections.connections.filter((account) => account.marketplace === 'vinted')
        : [];
      const allowed = new Set(accounts.map((account) => account.connectionId));
      for (const [id, unsubscribe] of this.subscriptions)
        if (!allowed.has(id)) {
          unsubscribe();
          this.subscriptions.delete(id);
        }
      for (const account of accounts)
        if (!this.subscriptions.has(account.connectionId)) {
          this.subscriptions.set(
            account.connectionId,
            this.api.listen(
              { workspaceId, connectionId: account.connectionId },
              () => {
                if (this.context() === context) void this.refresh();
              },
              () => this.refreshAfterConnecting(context),
            ),
          );
        }
      const results = await Promise.allSettled(
        accounts.map((account) =>
          this.api.list({ workspaceId, connectionId: account.connectionId }),
        ),
      );
      if (!current()) return;
      const before = new Map(this.allEntries().map(({ action }) => [action.id, action]));
      const entries = accounts
        .flatMap((account, index) => {
          const result = results[index];
          if (result.status === 'rejected') {
            const reason: unknown = result.reason;
            if (reason && typeof reason === 'object' && 'code' in reason && reason.code === '42501')
              return [];
            return this.allEntries().filter(
              (entry) => entry.action.connectionId === account.connectionId,
            );
          }
          return result.value.map((incoming) => {
            const previous = before.get(incoming.id);
            const action = previous && previous.version > incoming.version ? previous : incoming;
            const userId = this.auth.currentUser()?.id;
            if (userId) releaseVintedAccountActionRequest(action, userId);
            if (
              action.state === 'succeeded' &&
              isVisibleVintedAccountAction(action.kind) &&
              action.kind !== 'cloud_setup_open' &&
              action.kind !== 'cloud_session_open' &&
              previous &&
              isVintedAccountActionPending(previous) &&
              claimVintedAccountActionNotification(action.id)
            )
              this.toast.success(
                vintedAccountActionTitle(action.kind) + ' erledigt',
                account.displayName,
              );
            return { action, accountName: account.displayName };
          });
        })
        .sort(
          (left, right) => Date.parse(right.action.createdAt) - Date.parse(left.action.createdAt),
        );
      const checks = new Map(this.reconciliations());
      for (const { action } of entries) {
        if (!isVisibleVintedAccountAction(action.kind)) continue;
        try {
          const key = this.reconciliationKey(action);
          if (action.state !== 'outcome_unknown') {
            localStorage.removeItem(key);
            checks.delete(action.id);
            continue;
          }
          const requestId = localStorage.getItem(key);
          const check =
            requestId &&
            entries.find(
              ({ action: candidate }) =>
                candidate.kind === 'outcome_reconcile' &&
                candidate.requestId === requestId &&
                candidate.workspaceId === action.workspaceId &&
                candidate.connectionId === action.connectionId,
            )?.action;
          if (check) checks.set(action.id, check);
        } catch {
          /* Ohne Browserspeicher bleibt der gespeicherte Hauptauftrag sichtbar. */
        }
      }
      this.reconciliations.set(checks);
      this.snapshot.set({ context, entries });
      this.listingOperations.updateAccountActions(
        this.auth.currentUser()?.id ?? '',
        entries.map(({ action }) => action),
      );
      this.failure.set(
        results.some((result) => result.status === 'rejected')
          ? {
              context,
              message: 'Die laufenden Aktionen konnten nicht vollständig aktualisiert werden.',
            }
          : null,
      );
    } catch {
      if (current())
        this.failure.set({
          context,
          message: 'Die laufenden Aktionen konnten nicht geladen werden.',
        });
    } finally {
      if (this.reading === reading) {
        const repeat = reading.repeat && current();
        this.reading = null;
        if (repeat) void this.refresh();
      }
    }
  }
  async cancel(action: VintedAccountAction): Promise<void> {
    if (action.state !== 'queued') return;
    await this.change(action, () => this.api.cancel(action));
  }
  dismiss(action: VintedAccountAction): void {
    if (['succeeded', 'failed', 'cancelled'].includes(action.state))
      this.overview.dismiss(`direct:${action.id}`);
  }
  async reconcile(action: VintedAccountAction): Promise<void> {
    if (action.state !== 'outcome_unknown') return;
    const entry = this.entries().find((entry) => entry.action.id === action.id);
    if (!entry || isVintedAccountActionReconciling(entry.action, entry.reconciliation)) return;
    const previous = entry.reconciliation;
    const context = this.context();
    const key = this.reconciliationKey(action);
    try {
      const requestId = previous
        ? crypto.randomUUID()
        : (localStorage.getItem(key) ?? crypto.randomUUID());
      localStorage.setItem(key, requestId);
      await this.change(action, async () => {
        const check = await this.api.reconcile(action, requestId);
        if (this.context() === context && check.kind === 'outcome_reconcile')
          this.reconciliations.update((checks) => new Map(checks).set(action.id, check));
        return check;
      });
    } catch {
      const context = this.context();
      if (context)
        this.failure.set({
          context,
          message: 'Die Nachprüfung konnte nicht beauftragt werden. Versuche es erneut.',
        });
    }
  }
  private reconciliationKey(action: VintedAccountAction): string {
    return `flipbase_reconcile:${this.auth.currentUser()?.id}:${action.workspaceId}:${action.connectionId}:${action.id}`;
  }
  private async change(
    action: VintedAccountAction,
    change: () => Promise<VintedAccountAction>,
  ): Promise<boolean> {
    const context = this.context();
    if (
      !context ||
      this.busy() ||
      !this.entries().some(
        (entry) =>
          (entry.action.id === action.id && entry.action.version === action.version) ||
          (entry.reconciliation?.id === action.id &&
            entry.reconciliation.version === action.version),
      )
    )
      return false;
    this.busy.set(action.id);
    try {
      await change();
      if (context === this.context()) await this.refresh();
      return true;
    } catch (error) {
      if (context === this.context())
        this.failure.set({
          context,
          message:
            error &&
            typeof error === 'object' &&
            'details' in error &&
            error.details === 'account_action_queue_full'
              ? 'Für dieses Konto warten bereits 50 Aktionen. Warte, bis ein Platz frei wird, oder brich einen wartenden Auftrag ab. Diese Aktion wurde nicht angenommen.'
              : 'Der Auftrag konnte nicht geändert werden. Aktualisiere den Status und versuche es erneut.',
        });
      return false;
    } finally {
      if (context === this.context()) this.busy.set(null);
    }
  }
  /** Alle Konten verbinden sich fast gleichzeitig; ein gemeinsamer Abruf holt Verpasstes nach. */
  private refreshAfterConnecting(context: string): void {
    if (this.connectedTimer) clearTimeout(this.connectedTimer);
    this.connectedTimer = setTimeout(() => {
      this.connectedTimer = null;
      if (this.context() === context) void this.refresh();
    }, CONNECTED_REFRESH_DELAY_MS);
  }
  private disconnect(): void {
    if (this.connectedTimer) clearTimeout(this.connectedTimer);
    this.connectedTimer = null;
    for (const unsubscribe of this.subscriptions.values()) unsubscribe();
    this.subscriptions.clear();
  }
}
