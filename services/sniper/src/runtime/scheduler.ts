import type { MarketplaceListing } from '../domain/listing.js';
import type { QueryStatus, SniperQuery } from '../domain/query.js';
import type { Logger } from '../log.js';
import type { OriginState } from '../store/origin-state.store.js';
import type { SearchFilterRunResult, SearchFilterRunDiagnostics } from '../store/listing.store.js';
import { RequestBudgetUnavailableError, type RequestBudget } from './budget.js';
import { createTitleKeywordMatcher } from '../domain/title-keywords.js';
import { listingFeedFingerprint } from '../domain/listing-feed-fingerprint.js';
import { searchFilterRequest } from '../domain/search-filter-request.js';
import {
  brandKey,
  bundleBrandSources,
  coversPriceRange,
  planSearchRequests,
  type SearchRequestPlan,
} from './search-request-planner.js';
import { RequestPausedError } from './request-start-guard.js';
import { evaluateFailure, type RetryDecision } from './retry-policy.js';
import { VintedCollectorError, VintedHttpError } from '../vinted/errors.js';
import { MAX_CATALOG_PAGE, type CatalogRequest } from '../vinted/collector.js';
import { BrowserRestartPendingError } from '../browser/vinted-browser.js';

export interface QueryStoreLike {
  dueQueries(now: Date): Promise<SniperQuery[]>;
  recordSuccess?(id: string, now?: Date): Promise<void>;
  recordFailure?(
    id: string,
    decision: RetryDecision,
    now?: Date,
    revision?: number,
    cursor?: number,
  ): Promise<void>;
  markSeeded(id: string): Promise<void>;
  markPolled?(id: string, status: QueryStatus): Promise<void>;
  deactivate?(id: string): Promise<void>;
}

export interface OriginStateStoreLike {
  getState(origin: string): Promise<OriginState>;
  setCooldown(origin: string, blockedUntil: Date, reason: string): Promise<void>;
  setBlocked(origin: string, reason: string, notBefore?: Date): Promise<void>;
  tryAcquireProbe(origin: string, now: Date): Promise<boolean>;
  releaseProbe(origin: string, success: boolean): Promise<void>;
  reset(origin: string): Promise<void>;
}

class InMemoryOriginStateStore implements OriginStateStoreLike {
  private state: 'ready' | 'cooldown' | 'blocked' = 'ready';
  private blockedUntil: string | null = null;
  private reason: string | null = null;
  private probeInFlight = false;

  async getState(origin: string): Promise<OriginState> {
    return {
      origin,
      state: this.state,
      blockedUntil: this.blockedUntil,
      reason: this.reason,
      probeInFlight: this.probeInFlight,
      updatedAt: new Date().toISOString(),
    };
  }

  async setCooldown(origin: string, blockedUntil: Date, reason: string): Promise<void> {
    this.state = 'cooldown';
    this.blockedUntil = blockedUntil.toISOString();
    this.reason = reason;
    this.probeInFlight = false;
  }

  async setBlocked(origin: string, reason: string, notBefore?: Date): Promise<void> {
    this.state = 'blocked';
    this.blockedUntil = notBefore?.toISOString() ?? null;
    this.reason = reason;
    this.probeInFlight = false;
  }

  async tryAcquireProbe(_origin: string): Promise<boolean> {
    if (this.probeInFlight) return false;
    this.probeInFlight = true;
    return true;
  }

  async releaseProbe(_origin: string, success: boolean): Promise<void> {
    this.probeInFlight = false;
    if (success) {
      this.state = 'ready';
      this.blockedUntil = null;
      this.reason = null;
    }
  }

  async reset(_origin: string): Promise<void> {
    this.state = 'ready';
    this.blockedUntil = null;
    this.reason = null;
    this.probeInFlight = false;
  }
}

export interface CollectorLike {
  collect(query: SniperQuery, options?: { allowRetries?: boolean }): Promise<MarketplaceListing[]>;
  collectSource?(query: SniperQuery, options?: CatalogRequest): Promise<MarketplaceListing[]>;
}

export interface ListingStoreLike {
  notifyFeedUpdates?(queryId: string): Promise<void>;
  completeRun?(
    listings: MarketplaceListing[],
    query: SniperQuery,
    diagnostics?: SearchFilterRunDiagnostics,
  ): Promise<SearchFilterRunResult>;
  saveNew(
    listings: MarketplaceListing[],
    discoveredByQueryId: string,
  ): Promise<MarketplaceListing[]>;
  /**
   * Meldet bekannte Artikel, deren Feed-Angaben sich seit dem letzten Abruf geändert
   * haben, und liefert die Zahl der neu eingereihten Karten.
   */
  refreshChanged?(listings: MarketplaceListing[], query: SniperQuery): Promise<number>;
}

function readExternalId(externalId: string): bigint | null {
  return /^[1-9]\d{0,17}$/.test(externalId) ? BigInt(externalId) : null;
}

function readCatalogBaseline(externalIds: Iterable<string>): string {
  let highest = 0n;
  for (const externalId of externalIds) {
    const id = readExternalId(externalId);
    if (id === null) throw new Error('Invalid Vinted listing ID in filter baseline');
    if (id > highest) highest = id;
  }
  return String(highest);
}

export interface CycleReport {
  polled: number;
  skippedForBudget: number;
  newListings: number;
  seeded: number;
  failed: number;
  rateLimitedFailures?: number;
  failureKinds?: Record<string, number>;
  /** Quellen mit neuen sichtbaren Treffern; nur deren Feeds bekommen einen Hinweis. */
  updatedQueryIds?: string[];
  originPause?: { reason: string; until: string | null };
}

function recordFailureKind(report: CycleReport, kind: string): void {
  if (kind === 'rate_limited') return;
  report.failureKinds ??= {};
  report.failureKinds[kind] = (report.failureKinds[kind] ?? 0) + 1;
}

export interface SchedulerDeps {
  queries: QueryStoreLike;
  collector: CollectorLike;
  listings: ListingStoreLike;
  budget: RequestBudget;
  remainingDelay?: () => number;
  originState?: OriginStateStoreLike;
  log: Logger;
  origin?: string;
  now?: () => Date;
  maxRequestsPerCycle?: number;
  /** Höchstzahl gleichzeitiger unabhängiger Quellabrufe je Zyklus (Standard 1). */
  concurrency?: number;
  sharePriceRanges?: boolean;
  onOriginPause?: () => void;
}

interface ConsumerSourceWindow {
  checkpointKey: string;
  previousIds: ReadonlySet<string> | undefined;
  /** Feed-Angaben je Artikel aus dem letzten bestätigten Abruf; nur im Speicher. */
  previousFingerprints: ReadonlyMap<string, string> | undefined;
  received: Map<string, MarketplaceListing>;
  coverage: SearchFilterRunDiagnostics['coverage'];
  pages: number;
  needsMore: boolean;
}

interface SharedPriceWindow {
  listings: MarketplaceListing[];
  filterCount: number;
}

interface CatchUp {
  page: number;
  head: Map<string, string>;
  boundary: Set<string>;
}

function sourceKey(query: SniperQuery, key: string): string {
  return JSON.stringify([query.id, query.filterRevision, key]);
}

const MAX_CONSUMER_SOURCE_WINDOWS = 2048;
const MAX_PERSISTED_SOURCE_IDS = 288;

export class QueryScheduler {
  private readonly origin: string;
  private readonly originStore: OriginStateStoreLike;
  private readonly previousConsumerSourceIds = new Map<string, Set<string>>();
  private readonly previousConsumerFingerprints = new Map<string, Map<string, string>>();
  private readonly busyUntil = new Map<string, number>();
  private readonly pendingPages = new Map<string, CatchUp>();
  private separateBrandsUntil = 0;

  constructor(private readonly deps: SchedulerDeps) {
    this.origin = deps.origin ?? 'vinted';
    this.originStore = deps.originState ?? new InMemoryOriginStateStore();
  }

  private canSchedule(): boolean {
    return this.deps.budget.hasCapacity(this.deps.remainingDelay?.());
  }

  private async notifyFeed(query: SniperQuery, report: CycleReport): Promise<void> {
    if (report.updatedQueryIds?.includes(query.id)) return;
    report.updatedQueryIds?.push(query.id);
    try {
      await this.deps.listings.notifyFeedUpdates?.(query.id);
    } catch {
      this.deps.log.error('feed_notification_failed', { queryId: query.id });
    }
  }

  private async refreshChangedListings(
    changed: MarketplaceListing[],
    query: SniperQuery,
  ): Promise<{ count: number; failed: MarketplaceListing[] }> {
    const refreshChanged = this.deps.listings.refreshChanged;
    if (changed.length === 0 || !refreshChanged) return { count: 0, failed: [] };
    try {
      const count = await refreshChanged.call(this.deps.listings, changed, query);
      return { count, failed: [] };
    } catch (error) {
      this.deps.log.error('changed_listing_refresh_failed', {
        queryId: query.id,
        listings: changed.length,
        reason: error instanceof Error ? error.message : String(error),
      });
      return { count: 0, failed: changed };
    }
  }

  async runOnce(now: Date): Promise<CycleReport> {
    const report: CycleReport = {
      polled: 0,
      skippedForBudget: 0,
      newListings: 0,
      seeded: 0,
      failed: 0,
      updatedQueryIds: [],
    };

    const origin = this.origin;
    const originState = await this.originStore.getState(origin);

    let isProbeCycle = false;

    if (originState.state === 'blocked' && originState.reason === 'interaction_required') {
      report.originPause = { reason: 'interaction_required', until: null };
      return report;
    }

    // Origin ist im Cooldown (z. B. nach 429 oder 403). Ein aelterer Zustand
    // 'blocked' ohne Ablaufzeit gilt als abgelaufener Cooldown, damit eine
    // bereits gespeicherte Dauersperre sich nach dem Deployment selbst loest.
    if (originState.state === 'cooldown' || originState.state === 'blocked') {
      report.originPause = {
        reason: originState.reason ?? 'unknown',
        until: originState.blockedUntil,
      };
      const blockedUntilMs = originState.blockedUntil
        ? new Date(originState.blockedUntil).getTime()
        : null;

      if (blockedUntilMs !== null && blockedUntilMs > now.getTime()) {
        this.deps.log.info('origin_in_cooldown', {
          origin,
          blockedUntil: originState.blockedUntil,
          reason: originState.reason,
        });
        return report;
      }

      // Cooldown ist abgelaufen: Genau ein Probe-Request zulaessig!
      const acquired = await this.originStore.tryAcquireProbe(origin, now);
      if (!acquired) {
        this.deps.log.info('origin_probe_already_in_flight', { origin });
        return report;
      }
      isProbeCycle = true;
    }

    let dueQueries: SniperQuery[];
    try {
      dueQueries = await this.deps.queries.dueQueries(now);
    } catch (error) {
      if (isProbeCycle) {
        await this.originStore.releaseProbe(origin, false);
      }
      report.failed += 1;
      recordFailureKind(report, 'due_queries');
      this.deps.log.error('due_queries_failed', {
        reason: error instanceof Error ? error.message : String(error),
      });
      return report;
    }

    if (dueQueries.length === 0) {
      if (isProbeCycle) {
        await this.originStore.releaseProbe(origin, false);
      }
      return report;
    }

    // Dieselbe fehlgeschlagene Abfrage pruefen: Der gespeicherte Fehlerzaehler
    // verlaengert dann die gemeinsame Pause auch nach einem Dienstneustart.
    // Sonst beginnen drei Marken nacheinander jeweils wieder bei fuenf Minuten.
    const previousFailure = dueQueries
      .filter(
        (query) => query.runState === 'cooldown' && query.lastErrorKind === originState.reason,
      )
      .sort((a, b) => (b.lastAttemptAt ?? '').localeCompare(a.lastAttemptAt ?? ''))[0];
    const queriesToRun = isProbeCycle ? [previousFailure ?? dueQueries[0]!] : dueQueries;

    if (this.deps.collector.collectSource) {
      let plans = planSearchRequests(queriesToRun);
      if (!isProbeCycle) {
        const time = now.getTime();
        for (const [id, until] of this.busyUntil) if (until <= time) this.busyUntil.delete(id);
        // Der begrenzte Vorsprung kann ältere ruhige Quellen nicht dauerhaft verdrängen.
        const priority = (plan: SearchRequestPlan) => {
          const query = plan.consumers[0]!;
          if (!query.lastPolledAt) return -Infinity;
          const due = query.nextAttemptAt
            ? Date.parse(query.nextAttemptAt)
            : Date.parse(query.lastPolledAt) + query.pollIntervalMs;
          return (
            due -
            (query.coverageStatus === 'limited' ? 10_000 : this.busyUntil.has(query.id) ? 5000 : 0)
          );
        };
        plans.sort((a, b) => priority(a) - priority(b));
        if (this.pendingPages.size)
          plans = plans.flatMap((plan) =>
            plan.consumers.some((q) => this.pendingPages.has(sourceKey(q, plan.key)))
              ? plan.consumers.map((query) => ({ ...plan, consumers: [query] }))
              : [plan],
          );
        if (time >= this.separateBrandsUntil) plans = bundleBrandSources(plans);
      }
      if (isProbeCycle && plans.length === 0) await this.originStore.releaseProbe(origin, false);
      const limit = this.deps.maxRequestsPerCycle ?? 1;
      const concurrency = isProbeCycle ? 1 : Math.max(1, this.deps.concurrency ?? 1);
      const hasPriceSharing =
        !isProbeCycle &&
        this.deps.sharePriceRanges !== false &&
        plans.some((plan, index) =>
          plans.slice(index + 1).some((target) => coversPriceRange(plan, target)),
        );
      if (concurrency <= 1 || plans.length <= 1 || hasPriceSharing) {
        let requests = 0;
        const reusable = new Map<string, SharedPriceWindow>();
        for (const [index, plan] of plans.entries()) {
          const cached = reusable.get(plan.key);
          if (!cached && requests >= limit) continue;
          if (!cached && !this.canSchedule()) {
            report.skippedForBudget += plan.consumers.length;
            if (isProbeCycle) await this.originStore.releaseProbe(origin, false);
            break;
          }
          if (!cached) requests++;
          const later =
            !isProbeCycle && !cached && this.deps.sharePriceRanges !== false
              ? plans.slice(index + 1).filter((target) => coversPriceRange(plan, target))
              : [];
          await this.pollShared(plan, report, isProbeCycle, cached, (listings) =>
            this.sharePriceWindows(later, listings, reusable, plan.consumers.length),
          );
          if (report.originPause) break;
        }
        return report;
      }

      const selected = plans.slice(0, limit);
      let cursor = 0;
      const workers = Array.from({ length: Math.min(concurrency, selected.length) }, async () => {
        while (cursor < selected.length) {
          if (report.originPause) return;
          const plan = selected[cursor++]!;
          if (!this.canSchedule()) {
            report.skippedForBudget += plan.consumers.length;
            return;
          }
          await this.pollShared(plan, report, false, undefined, () => plan.consumers.length);
        }
      });
      await Promise.all(workers);
      return report;
    }

    for (const query of queriesToRun) {
      if (!this.canSchedule()) {
        report.skippedForBudget += 1;
        if (isProbeCycle) {
          await this.originStore.releaseProbe(origin, false);
        }
        continue;
      }

      const failedBefore = report.failed;
      let cycleHalted = false;

      try {
        const result = await this.pollOne(query, report, now, isProbeCycle);
        if (result.haltedOrigin) {
          cycleHalted = true;
        }
      } catch (error) {
        cycleHalted = report.originPause !== undefined;
        if (report.failed === failedBefore) {
          report.failed += 1;
          recordFailureKind(report, 'unhandled');
        }
        if (isProbeCycle) {
          await this.originStore.releaseProbe(origin, false);
        }
        this.deps.log.error('cycle_failed_unhandled', {
          query: query.id,
          reason: error instanceof Error ? error.message : String(error),
        });
      }

      if (cycleHalted) {
        break; // Keine weiteren Abfragen in diesem Zyklus nach Origin-Cooldown / Block
      }
    }

    this.deps.log.info('cycle', {
      polled: report.polled,
      new: report.newListings,
      seeded: report.seeded,
      failed: report.failed,
      skipped: report.skippedForBudget,
      budget: this.deps.budget.usageRatio().toFixed(2),
    });

    return report;
  }

  private async pollOne(
    query: SniperQuery,
    report: CycleReport,
    now: Date,
    isProbe: boolean,
  ): Promise<{ haltedOrigin: boolean }> {
    if (query.filterFormatVersion === 1 && !this.deps.listings.completeRun) {
      throw new Error('Updated search filter ingestion is unavailable');
    }
    let listings: MarketplaceListing[];

    try {
      listings = await this.deps.collector.collect(query, { allowRetries: !isProbe });
    } catch (error) {
      if (
        error instanceof RequestBudgetUnavailableError ||
        error instanceof RequestPausedError ||
        error instanceof BrowserRestartPendingError
      ) {
        if (!(error instanceof BrowserRestartPendingError)) report.skippedForBudget += 1;
        if (isProbe) await this.originStore.releaseProbe(this.origin, false);
        return { haltedOrigin: false };
      }
      const decision = await this.handleFailure(query, error, report, this.currentTime(), isProbe);
      return { haltedOrigin: decision.originUpdate !== undefined };
    }

    if (query.filterFormatVersion === 1) {
      const completeRun = this.deps.listings.completeRun;
      if (!completeRun) throw new Error('Updated search filter ingestion is unavailable');
      const completed = await completeRun.call(this.deps.listings, listings, query);
      report.polled += 1;
      if (completed.accepted) {
        if (completed.seeded) report.seeded += 1;
        else report.newListings += completed.created;
        if (!completed.seeded && completed.created > 0) await this.notifyFeed(query, report);
      } else {
        this.deps.log.info('outdated_search_filter_response_discarded', { queryId: query.id });
      }
      if (isProbe) {
        await this.originStore.releaseProbe(this.origin, completed.accepted);
        if (completed.accepted) delete report.originPause;
      }
      return { haltedOrigin: false };
    }
    const created = await this.deps.listings.saveNew(listings, query.id);
    report.polled += 1;

    if (query.isSeeded) {
      report.newListings += created.length;
    } else {
      await this.deps.queries.markSeeded(query.id);
      report.seeded += 1;
    }

    if (this.deps.queries.recordSuccess) {
      await this.deps.queries.recordSuccess(query.id, now);
    } else if (this.deps.queries.markPolled) {
      await this.deps.queries.markPolled(query.id, 'ok');
    }

    if (isProbe) {
      await this.originStore.releaseProbe(this.origin, true);
      delete report.originPause;
    }

    return { haltedOrigin: false };
  }

  private async handleFailure(
    query: SniperQuery,
    error: unknown,
    report: CycleReport,
    now: Date,
    isProbe: boolean,
    updateOrigin = true,
  ): Promise<RetryDecision> {
    report.failed += 1;

    const decision = evaluateFailure(error, query, now);
    if (decision.errorKind === 'rate_limited') {
      report.rateLimitedFailures = (report.rateLimitedFailures ?? 0) + 1;
    } else {
      recordFailureKind(report, decision.errorKind);
    }

    this.deps.log.error('query_failed', {
      query: query.id,
      kind: decision.errorKind,
      runState: decision.runState,
      nextAttemptAt: decision.nextAttemptAt?.toISOString() ?? null,
      reason: decision.errorMessage,
      ...(error instanceof VintedCollectorError
        ? {
            httpStatus: error.status ?? null,
            phase: error.phase,
            challengeDetected: error.challengeDetected ?? false,
            retryAfterSeconds: error.retryAfterSeconds ?? null,
          }
        : {}),
    });

    if (decision.originUpdate && updateOrigin) {
      this.deps.onOriginPause?.();
      report.originPause = {
        reason: decision.originUpdate.reason,
        until: decision.originUpdate.blockedUntil?.toISOString() ?? null,
      };
      if (decision.originUpdate.state === 'cooldown' && decision.originUpdate.blockedUntil) {
        await this.originStore.setCooldown(
          this.origin,
          decision.originUpdate.blockedUntil,
          decision.originUpdate.reason,
        );
      } else if (decision.originUpdate.state === 'blocked') {
        await this.originStore.setBlocked(
          this.origin,
          decision.originUpdate.reason,
          decision.originUpdate.blockedUntil ?? undefined,
        );
      }
    }

    if (isProbe) await this.originStore.releaseProbe(this.origin, false);

    if (this.deps.queries.recordFailure) {
      if (query.filterFormatVersion === 1)
        await this.deps.queries.recordFailure(
          query.id,
          decision,
          now,
          query.filterRevision,
          query.requestCursor ?? 0,
        );
      else await this.deps.queries.recordFailure(query.id, decision, now);
    } else if (this.deps.queries.markPolled) {
      const status: QueryStatus =
        decision.errorKind === 'rate_limited'
          ? 'rate_limited'
          : decision.errorKind === 'forbidden'
            ? 'forbidden'
            : 'failed';
      await this.deps.queries.markPolled(query.id, status);
    }

    return decision;
  }

  private currentTime(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private sharePriceWindows(
    targets: SearchRequestPlan[],
    listings: MarketplaceListing[],
    reusable: Map<string, SharedPriceWindow>,
    filterCount: number,
  ): number {
    if (
      !targets.length ||
      listings.some(
        ({ itemPrice, hasExactItemPrice }) =>
          !hasExactItemPrice || itemPrice.currency !== 'EUR' || !Number.isFinite(itemPrice.amount),
      )
    )
      return filterCount;
    const matchesByTarget = new Map<string, MarketplaceListing[]>();
    for (const target of targets) {
      if (reusable.has(target.key)) continue;
      const { priceFrom, priceTo } = target.sourceQuery;
      const matches = listings.filter(
        ({ itemPrice }) =>
          (priceFrom === null || itemPrice.amount >= priceFrom) &&
          (priceTo === null || itemPrice.amount <= priceTo),
      );
      // Jede Teilabfrage muss ihren eigenen exakt abgerufenen Ausschnitt wiederfinden.
      const caughtUp = target.consumers.every((query) => {
        const key = sourceKey(query, target.key);
        if (this.pendingPages.has(key)) return false;
        const previous = this.previousConsumerSourceIds.get(key);
        return previous && matches.some(({ externalId }) => previous.has(externalId));
      });
      if (caughtUp) {
        matchesByTarget.set(target.key, matches);
        filterCount += target.consumers.length;
      }
    }
    for (const [key, matches] of matchesByTarget)
      reusable.set(key, { listings: matches, filterCount });
    return filterCount;
  }

  private async pollBrands(members: SearchRequestPlan[], report: CycleReport): Promise<void> {
    let rows: MarketplaceListing[];
    try {
      rows = await this.deps.collector.collectSource!(members[0]!.sourceQuery, {
        bundleBrandIds: members.map((member) => member.sourceQuery.brandId!),
      });
    } catch (error) {
      if (!(error instanceof VintedHttpError && (error.status === 400 || error.status === 422)))
        throw error;
      rows = [];
    }
    const groups = new Map(
      members.map((member) => [
        brandKey(member.sourceQuery.brandNames?.[0]),
        [] as MarketplaceListing[],
      ]),
    );
    for (const listing of rows) {
      const group = groups.get(brandKey(listing.brand));
      if (!group) {
        groups.clear();
        break;
      }
      group.push(listing);
    }
    // Ein Treffer einer anderen Marke beweist keinen Anschluss der eigenen Quelle.
    const misses: SearchRequestPlan[] = [];
    for (const member of members) {
      const query = member.consumers[0]!;
      const listings = groups.get(brandKey(query.brandNames?.[0]));
      const known =
        this.previousConsumerSourceIds.get(sourceKey(query, member.key)) ??
        new Set(query.lastSourceExternalIds);
      if (!listings?.some((item) => known.has(item.externalId))) {
        misses.push(member);
        continue;
      }
      await this.pollShared(
        member,
        report,
        false,
        { listings, filterCount: members.length },
        () => members.length,
      );
    }
    if (misses.length) this.separateBrandsUntil = this.currentTime().getTime() + 60_000;
    for (const member of misses) {
      if (report.originPause) break;
      if (!this.canSchedule()) {
        report.skippedForBudget++;
        continue;
      }
      await this.pollShared(member, report, false, undefined, () => 1);
    }
  }

  private async pollShared(
    plan: SearchRequestPlan,
    report: CycleReport,
    isProbe: boolean,
    cached: SharedPriceWindow | undefined,
    share: (listings: MarketplaceListing[]) => number,
  ): Promise<void> {
    if (plan.sourceQuery.filterFormatVersion !== 1) {
      const failedBefore = report.failed;
      try {
        await this.pollOne(plan.sourceQuery, report, this.currentTime(), isProbe);
      } catch (error) {
        if (report.failed === failedBefore) {
          try {
            await this.handleFailure(plan.sourceQuery, error, report, this.currentTime(), isProbe);
          } catch {
            this.deps.log.error('legacy_search_failure_record_failed', {
              queryId: plan.sourceQuery.id,
            });
          }
        } else if (isProbe) await this.originStore.releaseProbe(this.origin, false);
      }
      return;
    }
    const collectSource = this.deps.collector.collectSource;
    const completeRun = this.deps.listings.completeRun;
    if (!collectSource || !completeRun) {
      report.failed += plan.consumers.length;
      recordFailureKind(report, 'storage_unavailable');
      if (isProbe) await this.originStore.releaseProbe(this.origin, false);
      this.deps.log.error('shared_search_storage_unavailable');
      return;
    }
    const isSeed = (query: SniperQuery) =>
      !(query.seededRequests ?? []).includes(searchFilterRequest(query).index);
    const readPreviousIds = (
      query: SniperQuery,
      checkpointKey: string,
    ): ReadonlySet<string> | undefined => {
      const inMemory = this.previousConsumerSourceIds.get(checkpointKey);
      if (inMemory) return inMemory;
      if (
        !plan.validationError &&
        !isSeed(query) &&
        searchFilterRequest(query).count === 1 &&
        query.lastSourceExternalIds &&
        query.lastSourceExternalIds.length > 0
      ) {
        return new Set(query.lastSourceExternalIds);
      }
      return undefined;
    };
    const started = this.currentTime().getTime();
    const windows = new Map<SniperQuery, ConsumerSourceWindow>();
    for (const query of plan.consumers) {
      const checkpointKey = sourceKey(query, plan.key);
      const previousIds = readPreviousIds(query, checkpointKey);
      const seededLane =
        !plan.validationError &&
        (query.seededRequests ?? []).includes(searchFilterRequest(query).index);
      windows.set(query, {
        checkpointKey,
        previousIds,
        previousFingerprints: this.previousConsumerFingerprints.get(checkpointKey),
        received: new Map(),
        coverage: previousIds || seededLane ? 'unknown' : 'initial',
        pages: 0,
        needsMore: true,
      });
    }
    const continuation =
      !isProbe && !cached && windows.size === 1
        ? this.pendingPages.get(sourceKey(plan.consumers[0]!, plan.key))
        : undefined;
    const firstPage = continuation?.page ?? 1;
    let head: MarketplaceListing[] = [];
    let boundary = new Set<string>();
    let page = 0;
    let filterCount = cached?.filterCount ?? plan.consumers.length;
    const titleMatchesByQuery = new Map<SniperQuery, MarketplaceListing[]>();
    const changedByQuery = new Map<SniperQuery, MarketplaceListing[]>();
    const resetBaselines = new Map<SniperQuery, string>();
    try {
      if (plan.validationError) throw plan.validationError;
      if (plan.brandMembers) {
        await this.pollBrands(plan.brandMembers, report);
        return;
      }
      let more = true;
      while (more) {
        page++;
        const catalogPage = firstPage + page - 1;
        const listings =
          cached?.listings ??
          (await collectSource.call(this.deps.collector, plan.sourceQuery, {
            page: catalogPage,
            allowRetries: !isProbe,
          }));
        const ids = listings.map((item) => item.externalId);
        if (page === 1) head = listings;
        if (continuation && page === 1 && !ids.some((id) => continuation.boundary.has(id))) {
          // Die Seite ist verrutscht. Die nächste Runde beginnt wieder am Kopf.
          this.pendingPages.delete(sourceKey(plan.consumers[0]!, plan.key));
          this.deps.log.info('catch_up_boundary_moved', { page: catalogPage });
          return;
        }
        boundary = new Set(ids);
        for (const window of windows.values()) {
          if (!window.needsMore) continue;
          window.pages = page;
          for (const listing of listings) {
            if (!continuation?.boundary.has(listing.externalId))
              window.received.set(listing.externalId, listing);
          }
          const overlap =
            window.previousIds !== undefined &&
            listings.some((listing) => window.previousIds!.has(listing.externalId));
          if (overlap) window.coverage = 'caught_up';
          // Vinted liefert auch volle Seiten oft mit nur 83–96 Einträgen (am 20.11.2026 gemessen).
          // Ohne Überschneidung lädt deshalb jede nicht leere Seite die nächste nach.
          window.needsMore = window.previousIds !== undefined && !overlap && listings.length > 0;
        }
        const needsCatchup = [...windows.values()].some((window) => window.needsMore);
        if (
          !cached &&
          !continuation &&
          page === 1 &&
          [...windows.values()].every(({ coverage }) => coverage === 'caught_up')
        )
          filterCount = share(listings);
        more =
          needsCatchup &&
          page < 3 &&
          catalogPage < MAX_CATALOG_PAGE &&
          this.canSchedule() &&
          !isProbe;
        if (needsCatchup && !more) {
          for (const window of windows.values()) if (window.needsMore) window.coverage = 'limited';
        }
      }
      for (const [query, window] of windows) {
        if (query.resultsResetAt && query.resetBaselineExternalId == null) {
          resetBaselines.set(query, readCatalogBaseline(window.received.keys()));
          continue;
        }
        const baseline = query.resetBaselineExternalId ?? null;
        const minimumExclusive = baseline === null ? null : BigInt(baseline);
        const matches = createTitleKeywordMatcher(
          query.titleKeywords ?? [],
          query.keywordMode ?? 'all',
          query.excludedTitleKeywords ?? [],
        );
        const received = [...window.received.values()];
        // Bei laufenden Abrufen trennt der letzte bekannte Eintrag der Seite echte
        // Neuheiten oberhalb (auch spät veröffentlichte Entwürfe mit älterer ID) von
        // bloßen Nachrückern am unteren Seitenende, wenn weiter oben Anzeigen entfallen.
        let candidates = received;
        if (!isSeed(query) && window.previousIds && window.previousIds.size > 0) {
          let lastKnownIndex = -1;
          for (let index = received.length - 1; index >= 0; index -= 1) {
            if (window.previousIds.has(received[index]!.externalId)) {
              lastKnownIndex = index;
              break;
            }
          }
          if (lastKnownIndex >= 0) {
            candidates = received
              .slice(0, lastKnownIndex + 1)
              .filter((listing) => !window.previousIds!.has(listing.externalId));
          }
        }
        const acceptable = (listing: MarketplaceListing) => {
          if (!matches(listing.title)) return false;
          const externalId = readExternalId(listing.externalId);
          if (minimumExclusive !== null && (externalId === null || externalId <= minimumExclusive))
            return false;
          return true;
        };
        titleMatchesByQuery.set(query, candidates.filter(acceptable));
        // Ein schon bekannter Artikel kann nach einer Änderung von Preis, Größe oder Marke
        // zu einem Feed passen. Verglichen wird nur mit dem letzten Abruf derselben Quelle.
        const previousFingerprints = window.previousFingerprints;
        if (!isSeed(query) && previousFingerprints && previousFingerprints.size > 0) {
          const candidateIds = new Set(candidates.map((listing) => listing.externalId));
          changedByQuery.set(
            query,
            received.filter((listing) => {
              if (candidateIds.has(listing.externalId)) return false;
              const previous = previousFingerprints.get(listing.externalId);
              return (
                previous !== undefined &&
                previous !== listingFeedFingerprint(listing) &&
                acceptable(listing)
              );
            }),
          );
        }
      }
    } catch (error) {
      if (
        error instanceof RequestBudgetUnavailableError ||
        error instanceof RequestPausedError ||
        error instanceof BrowserRestartPendingError
      ) {
        if (!(error instanceof BrowserRestartPendingError))
          report.skippedForBudget += plan.consumers.length;
        if (isProbe) await this.originStore.releaseProbe(this.origin, false);
        return;
      }
      const rejectedAt = this.currentTime();
      // Gemeinsame Pause nur einmal setzen, mit der längsten erforderlichen Frist.
      const severity = (query: SniperQuery) => {
        const decision = evaluateFailure(error, query, rejectedAt);
        if (decision.originUpdate?.reason === 'interaction_required') return Infinity;
        return decision.originUpdate?.blockedUntil?.getTime() ?? 0;
      };
      const leader = [...plan.consumers].sort((a, b) => severity(b) - severity(a))[0]!;
      for (const query of [leader, ...plan.consumers.filter((q) => q !== leader)]) {
        try {
          await this.handleFailure(query, error, report, rejectedAt, isProbe, query === leader);
        } catch {
          this.deps.log.error('shared_search_failure_record_failed', { queryId: query.id });
        }
      }
      return;
    }

    let accepted = false;
    // Bereits laufende Teilabfragen erhalten neue Funde vor dem stillen
    // Ersteinlesen weiterer Filter derselben Rohantwort.
    const consumers = [...plan.consumers].sort((a, b) => Number(isSeed(a)) - Number(isSeed(b)));
    for (const query of consumers) {
      try {
        const resetBaseline = resetBaselines.get(query);
        const window = windows.get(query)!;
        const singleSource = !plan.validationError && searchFilterRequest(query).count === 1;
        // Erst nach dem Anschluss vorrücken. Ohne IDs behält die Datenbank den alten Stand.
        const checkpoint =
          window.coverage === 'limited'
            ? []
            : [...(continuation?.head ?? window.received).keys()].slice(
                0,
                MAX_PERSISTED_SOURCE_IDS,
              );
        const sourceExternalIds = singleSource && checkpoint.length ? checkpoint : undefined;
        const diagnostics: SearchFilterRunDiagnostics = {
          coverage: resetBaseline !== undefined ? 'initial' : window.coverage,
          source_pages: window.pages,
          shared_filter_count: filterCount,
          duration_ms: Math.min(86_400_000, Math.max(0, this.currentTime().getTime() - started)),
          ...(resetBaseline === undefined ? {} : { baseline_external_id: resetBaseline }),
          ...(sourceExternalIds === undefined ? {} : { source_external_ids: sourceExternalIds }),
        };
        const titleMatches = titleMatchesByQuery.get(query) ?? [];
        const completed = await completeRun.call(
          this.deps.listings,
          titleMatches,
          query,
          diagnostics,
        );
        report.polled += 1;
        if (completed.accepted) {
          accepted = true;
          if (!completed.seeded && (window.pages > 1 || titleMatches.length >= 24))
            this.busyUntil.set(query.id, this.currentTime().getTime() + 60_000);
          if (completed.seeded) report.seeded += 1;
          else report.newListings += completed.created;
          const refreshed = completed.seeded
            ? { count: 0, failed: [] as MarketplaceListing[] }
            : await this.refreshChangedListings(changedByQuery.get(query) ?? [], query);
          report.newListings += refreshed.count;
          // Auch ein schon global bekannter Artikel kann in dieser Quelle erstmals auftauchen.
          if (
            !completed.seeded &&
            (titleMatches.length > 0 || completed.created + refreshed.count > 0)
          )
            await this.notifyFeed(query, report);
          // Jede Revision und Teilabfrage behält ihren eigenen bestätigten Stand.
          // Ein schneller anderer Filter kann diesen Ausschnitt nicht vorziehen.
          this.pendingPages.delete(window.checkpointKey);
          if (
            window.coverage === 'limited' &&
            !isProbe &&
            page > 1 &&
            head.length > 0 &&
            firstPage + page - 1 < MAX_CATALOG_PAGE
          ) {
            this.pendingPages.set(window.checkpointKey, {
              page: firstPage + page - 1,
              head:
                continuation?.head ??
                new Map(head.map((item) => [item.externalId, listingFeedFingerprint(item)])),
              boundary,
            });
            if (this.pendingPages.size > MAX_CONSUMER_SOURCE_WINDOWS)
              this.pendingPages.delete(this.pendingPages.keys().next().value!);
          }
          if (checkpoint.length > 0) {
            this.previousConsumerSourceIds.delete(window.checkpointKey);
            this.previousConsumerSourceIds.set(window.checkpointKey, new Set(checkpoint));
            if (this.previousConsumerSourceIds.size > MAX_CONSUMER_SOURCE_WINDOWS)
              this.previousConsumerSourceIds.delete(
                this.previousConsumerSourceIds.keys().next().value!,
              );
            const fingerprints =
              continuation?.head ??
              new Map(
                [...window.received.values()].map((listing) => [
                  listing.externalId,
                  listingFeedFingerprint(listing),
                ]),
              );
            // Nicht gemeldete Änderungen bleiben für den nächsten Abruf erkennbar.
            for (const listing of refreshed.failed) {
              const previous = window.previousFingerprints?.get(listing.externalId);
              if (previous !== undefined) fingerprints.set(listing.externalId, previous);
            }
            this.previousConsumerFingerprints.delete(window.checkpointKey);
            this.previousConsumerFingerprints.set(window.checkpointKey, fingerprints);
            if (this.previousConsumerFingerprints.size > MAX_CONSUMER_SOURCE_WINDOWS)
              this.previousConsumerFingerprints.delete(
                this.previousConsumerFingerprints.keys().next().value!,
              );
          }
        } else {
          this.deps.log.info('outdated_search_filter_response_discarded', { queryId: query.id });
        }
      } catch (error) {
        this.deps.log.error('search_filter_completion_failed', {
          queryId: query.id,
          reason: error instanceof Error ? error.message : String(error),
        });
        try {
          await this.handleFailure(query, error, report, this.currentTime(), false, false);
        } catch {
          this.deps.log.error('search_filter_failure_record_failed', { queryId: query.id });
        }
      }
    }
    if (isProbe) {
      await this.originStore.releaseProbe(this.origin, accepted);
      if (accepted) delete report.originPause;
    }
    this.deps.log.info('cycle', {
      polled: report.polled,
      new: report.newListings,
      seeded: report.seeded,
      failed: report.failed,
      skipped: report.skippedForBudget,
      sharedFilters: filterCount,
      sourcePages: page,
      durationMs: Math.max(0, this.currentTime().getTime() - started),
      coverage: [...new Set([...windows.values()].map((window) => window.coverage))].join(','),
    });
  }
}
