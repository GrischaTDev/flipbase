import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AppErrorReportService } from '../../../core/services/app-error-report.service';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { SelectOption } from '../../../shared/components/custom-select/custom-select.component';
import type { AccountScope } from '../models/marketplace.models';
import type { MarketplaceEntry } from '../models/marketplace-read.models';
import type { VintedListingMetricChange } from '../models/vinted-listing-metric-change';
import type {
  VintedListingStatisticsItem,
  VintedStatisticsPeriod,
} from '../models/vinted-listing-statistics';
import { MarketplaceAccountStore } from './marketplace-account.store';
import { MarketplaceApiService } from './marketplace-api.service';
import { VintedAccountViewService } from './vinted-account-view.service';

const DEFAULT_PERIOD: VintedStatisticsPeriod = 1440;

interface AccountStatisticsRequest extends AccountScope {
  readonly key: string;
  readonly period: VintedStatisticsPeriod;
}

interface AccountStatistics {
  readonly request: AccountStatisticsRequest;
  readonly observation?: {
    readonly items: ReadonlyMap<string, VintedListingStatisticsItem>;
    readonly latestAt: number;
  };
  readonly failed?: boolean;
}

/** Vergleicht die angezeigten Inserate mit der Historie ihres jeweiligen Kontos. */
@Injectable()
export class MarketplaceListingStatisticsStore {
  private readonly account = inject(MarketplaceAccountStore);
  private readonly accountView = inject(VintedAccountViewService);
  private readonly api = inject(MarketplaceApiService);
  private readonly auth = inject(AuthService);
  private readonly errorReports = inject(AppErrorReportService);
  private readonly workspace = inject(WorkspaceService);
  private readonly entries = signal<(() => readonly MarketplaceEntry[]) | null>(null);
  private readonly results = signal(new Map<string, AccountStatistics>());
  private readonly preference = signal<{ key: string; period: VintedStatisticsPeriod } | null>(
    null,
  );
  private readonly context = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    if (!user || !workspace || workspace.archived_at) return null;
    return {
      workspaceId: workspace.id,
      key: `flipbase:vinted:wardrobe-metric-period:${JSON.stringify([user.id, workspace.id])}`,
    };
  });
  private readonly dateFormat = new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  readonly options: readonly SelectOption<VintedStatisticsPeriod>[] = [
    { value: 5, label: 'Letzter Abruf' },
    { value: 60, label: 'Stunde' },
    { value: 1440, label: 'Tag' },
    { value: 10080, label: 'Woche' },
  ];
  readonly period = computed<VintedStatisticsPeriod>(() => {
    const context = this.context();
    if (!context) return DEFAULT_PERIOD;
    const preference = this.preference();
    if (preference?.key === context.key) return preference.period;
    try {
      const stored = localStorage.getItem(context.key);
      return (
        this.options.find((option) => String(option.value) === stored)?.value ?? DEFAULT_PERIOD
      );
    } catch {
      return DEFAULT_PERIOD;
    }
  });
  readonly periodLabel = computed(
    () => this.options.find((option) => option.value === this.period())!.label,
  );
  private readonly requests = computed(() => {
    const requests = new Map<string, AccountStatisticsRequest>();
    const context = this.context();
    if (!context || !this.account.canManage()) return requests;
    const period = this.period();
    const selected = this.account.selectedConnection();
    const allowed = new Set(
      this.accountView.showAllAccounts()
        ? this.account
            .connections()
            .filter((account) => account.workspaceId === context.workspaceId)
            .map((account) => account.connectionId)
        : selected?.workspaceId === context.workspaceId
          ? [selected.connectionId]
          : [],
    );
    const listings = new Map<string, string[]>();
    for (const entry of this.entries()?.() ?? []) {
      if (entry.workspaceId !== context.workspaceId || !allowed.has(entry.connectionId)) continue;
      const observed = listings.get(entry.connectionId) ?? [];
      observed.push(JSON.stringify([entry.id, entry.metrics.observedAt]));
      listings.set(entry.connectionId, observed);
    }
    for (const [connectionId, observed] of listings) {
      requests.set(connectionId, {
        workspaceId: context.workspaceId,
        connectionId,
        period,
        key: JSON.stringify([context.key, period, observed.sort()]),
      });
    }
    return requests;
  });
  readonly error = computed(() =>
    [...this.requests()].some(([accountId, request]) => {
      const state = this.results().get(accountId);
      return state?.request.key === request.key && state.failed;
    })
      ? 'Änderungszahlen konnten nicht vollständig geladen werden.'
      : null,
  );
  readonly missingHistory = computed(() =>
    (this.entries()?.() ?? []).some((entry) => {
      const observations = this.observations(entry);
      return !!observations && !observations.items.get(entry.id)?.baselineAt;
    }),
  );
  private destroyed = false;

  constructor() {
    effect(() => {
      const requests = this.requests();
      untracked(() => this.loadAccounts(requests));
    });
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
  }

  connect(entries: () => readonly MarketplaceEntry[]): void {
    this.entries.set(entries);
  }

  selectPeriod(value: VintedStatisticsPeriod | null): void {
    const context = this.context();
    if (!context || value === null || !this.options.some((option) => option.value === value))
      return;
    this.preference.set({ key: context.key, period: value });
    try {
      localStorage.setItem(context.key, String(value));
    } catch {
      // Bei gesperrtem Speicher gilt die Auswahl für die laufende Sitzung.
    }
  }

  change(entry: MarketplaceEntry): VintedListingMetricChange | null {
    const observations = this.observations(entry);
    const item = observations?.items.get(entry.id);
    if (!item || !observations) return null;
    const observedAt = Date.parse(item.observedAt);
    if (
      (this.period() === 5 && observedAt < observations.latestAt) ||
      observedAt !== Date.parse(entry.metrics.observedAt ?? '') ||
      (!item.views && !item.favorites)
    )
      return null;
    return { views: item.views ?? 0, favorites: item.favorites ?? 0, observedAt: item.observedAt };
  }

  comparisonLabel(entry: MarketplaceEntry): string | null {
    const item = this.observations(entry)?.items.get(entry.id);
    return item?.baselineAt &&
      Date.parse(item.observedAt) === Date.parse(entry.metrics.observedAt ?? '')
      ? `Vergleich vom ${this.dateFormat.format(new Date(item.baselineAt))} bis ${this.dateFormat.format(new Date(item.observedAt))}`
      : null;
  }

  private observations(entry: MarketplaceEntry) {
    const request = this.requests().get(entry.connectionId);
    const state = this.results().get(entry.connectionId);
    return request?.workspaceId === entry.workspaceId && state?.request.key === request.key
      ? state.observation
      : undefined;
  }

  private loadAccounts(requests: ReadonlyMap<string, AccountStatisticsRequest>): void {
    const previous = this.results();
    const next = new Map<string, AccountStatistics>();
    for (const [id, request] of requests) {
      const loaded = previous.get(id);
      next.set(id, loaded?.request.key === request.key && !loaded.failed ? loaded : { request });
    }
    this.results.set(next);
    for (const [id, state] of next) {
      if (state !== previous.get(id)) void this.loadAccount(state.request);
    }
  }

  private async loadAccount(request: AccountStatisticsRequest): Promise<void> {
    let state: AccountStatistics;
    try {
      const { workspaceId, connectionId, period } = request;
      const result = await this.api.readListingStatistics({ workspaceId, connectionId }, period);
      const items = new Map(result.items.map((item) => [item.entryId, item]));
      const latestAt = result.items.reduce(
        (latest, item) => Math.max(latest, Date.parse(item.observedAt)),
        0,
      );
      state = { request, observation: { items, latestAt } };
    } catch (error) {
      state = { request, failed: true };
      this.errorReports.reportReadDiagnostic(
        'vinted_listing_statistics_read_failed',
        'Änderungszahlen konnten nicht vollständig geladen werden.',
        error,
        `period=${request.period}`,
      );
    }
    // Ein Kontowechsel, ein neuer Abruf oder ein anderer Zeitraum kann die alte Antwort überholen.
    if (
      !this.destroyed &&
      this.results().get(request.connectionId)?.request === request &&
      this.requests().get(request.connectionId)?.key === request.key
    ) {
      this.results.update((current) => new Map(current).set(request.connectionId, state));
    }
  }
}
