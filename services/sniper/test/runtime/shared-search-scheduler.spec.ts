import { describe, expect, it, vi } from 'vitest';
import {
  QueryScheduler,
  type ListingStoreLike,
  type CollectorLike,
} from '../../src/runtime/scheduler.js';
import { RequestBudget } from '../../src/runtime/budget.js';
import { RequestStartGuard } from '../../src/runtime/request-start-guard.js';
import { pacedVintedFetch } from '../../src/runtime/paced-vinted-fetch.js';
import type { MarketplaceListing } from '../../src/domain/listing.js';
import { RateLimitedError } from '../../src/vinted/errors.js';
import { BrowserRestartPendingError } from '../../src/browser/vinted-browser.js';
import { catalogListing, searchFilter } from '../support/search-filter.js';
import { createClient } from '@supabase/supabase-js';
import { ListingStore } from '../../src/store/listing.store.js';
import { buildVintedCatalogUrl, VintedCollector } from '../../src/vinted/collector.js';
import { catalogPage } from '../vinted/support/catalog-page.js';
import catalogFixture from '../fixtures/vinted-catalog.json' with { type: 'json' };
import { VintedCatalogSchema } from '../../src/vinted/schema.js';
import { normalizeVintedItem } from '../../src/vinted/normalizer.js';

const NOW = new Date('2026-10-29T10:00:00Z');
const log = { info: vi.fn(), error: vi.fn() };

describe('bounded shared search scheduling', () => {
  it('schedules the next page at the rolling minute boundary without spending a slot early', async () => {
    let time = 0;
    const now = () => time;
    const budget = new RequestBudget(24, now);
    const guard = new RequestStartGuard(budget);
    const starts: number[] = [];
    const paced = pacedVintedFetch(
      async () => {
        starts.push(time);
        time += 900;
        return new Response();
      },
      {
        minimumIntervalMs: 2500,
        requestTimeoutMs: 20000,
        maxConcurrency: 2,
        now,
        sleep: async (ms) => {
          time += ms;
        },
        assertCanStart: (delay) => guard.assertCanStart(delay),
        recordStart: () => budget.record(),
      },
    );
    for (let i = 0; i < 23; i++) await paced('https://catalog.invalid');
    const query = searchFilter({
      seededRequests: [0],
      lastSourceExternalIds: ['known'],
      titleKeywords: [],
    });
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 2,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [query], markSeeded: vi.fn() },
      collector: {
        collect: vi.fn(),
        collectSource: async (_, options) => {
          await paced('https://catalog.invalid');
          if (options?.page === 1) {
            expect(budget.hasCapacity(1600)).toBe(true);
            expect(budget.hasCapacity()).toBe(false);
            return [catalogListing('first')];
          }
          return [catalogListing('second'), catalogListing('known')];
        },
      },
      listings: { saveNew: vi.fn(), completeRun },
      budget,
      remainingDelay: paced.remainingDelay,
      log,
    });
    expect(await scheduler.runOnce(NOW)).toMatchObject({ failed: 0, polled: 1 });
    expect(starts.slice(-2)).toEqual([57500, 60000]);
    expect(completeRun.mock.calls[0]?.[0].map((item) => item.externalId)).toEqual([
      'first',
      'second',
    ]);
    expect(completeRun.mock.calls[0]?.[2]?.coverage).toBe('caught_up');
  });

  it('gives a busy source a bounded lead without starving older due sources', async () => {
    const time = (age: number) => new Date(NOW.getTime() - age).toISOString();
    const quiet = searchFilter({ id: 'quiet', catalogId: 101, lastPolledAt: time(8000) });
    const busy = searchFilter({
      id: 'busy',
      catalogId: 102,
      lastPolledAt: time(6000),
      titleKeywords: [],
      seededRequests: [0],
    });
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(async () =>
      Array.from({ length: 25 }, (_, i) => catalogListing(String(i))),
    );
    let queries = [busy];
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => queries, markSeeded: vi.fn() },
      collector: { collect: vi.fn(), collectSource },
      listings: {
        saveNew: vi.fn(),
        completeRun: async () => ({ accepted: true, created: 25, seeded: false }),
      },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    queries = [quiet, busy];
    await scheduler.runOnce(NOW);
    queries = [{ ...quiet, lastPolledAt: time(14000) }, busy];
    await scheduler.runOnce(NOW);
    expect(collectSource.mock.calls.map(([q]) => q.id)).toEqual(['busy', 'busy', 'quiet']);
  });

  it('preserves the pre-pause checkpoint until a later page closes the gap after a probe', async () => {
    let now = NOW;
    const query = searchFilter({
      seededRequests: [0],
      lastSourceExternalIds: ['old'],
      titleKeywords: [],
    });
    const collectSource = vi
      .fn<NonNullable<CollectorLike['collectSource']>>()
      .mockRejectedValueOnce(new RateLimitedError())
      .mockResolvedValueOnce([catalogListing('first')])
      .mockResolvedValueOnce([catalogListing('second'), catalogListing('first')])
      .mockResolvedValueOnce([catalogListing('missed'), catalogListing('old')]);
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const notify = vi.fn();
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [query], markSeeded: vi.fn() },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun, notifyFeedUpdates: notify },
      budget: new RequestBudget(24),
      log,
      now: () => now,
    });
    await scheduler.runOnce(now);
    now = new Date(NOW.getTime() + 60000);
    await scheduler.runOnce(now);
    expect(completeRun.mock.calls[0]?.[2]?.coverage).toBe('limited');
    expect(completeRun.mock.calls[0]?.[2]?.source_external_ids).toBeUndefined();
    now = new Date(now.getTime() + 5000);
    await scheduler.runOnce(now);
    expect(collectSource.mock.calls.map(([, options]) => options?.page)).toEqual([1, 1, 1, 2]);
    expect(completeRun.mock.calls[1]?.[2]).toMatchObject({
      coverage: 'caught_up',
      source_external_ids: ['second', 'first', 'missed', 'old'],
    });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('resumes a longer gap at the last boundary and keeps the original head across overlapping pages', async () => {
    const query = searchFilter({
      seededRequests: [0],
      lastSourceExternalIds: ['known'],
      titleKeywords: [],
    });
    const calls: number[] = [];
    let round = 0;
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 1,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [query], markSeeded: vi.fn() },
      collector: {
        collect: vi.fn(),
        collectSource: async (_, options) => {
          const page = options!.page!;
          calls.push(page);
          const ids =
            round === 2
              ? ['fresh', 'head']
              : [['head'], ['middle'], ['edge'], ['edge', 'late', 'known', 'backfill']][page - 1]!;
          return ids.map((id) => catalogListing(id));
        },
      },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
    });
    for (round = 0; round < 3; round++) await scheduler.runOnce(NOW);
    expect(calls).toEqual([1, 2, 3, 3, 4, 1]);
    expect(completeRun.mock.calls[0]?.[2]?.source_external_ids).toBeUndefined();
    expect(completeRun.mock.calls[1]?.[2]).toMatchObject({
      source_external_ids: ['head'],
      coverage: 'caught_up',
    });
    expect(
      completeRun.mock.calls.flatMap(([items]) => items.map((item) => item.externalId)),
    ).toEqual(['head', 'middle', 'edge', 'late', 'fresh']);
  });

  it('notifies a saved source while the next source is still loading and isolates notification failure', async () => {
    const notified = vi.fn().mockRejectedValue(new Error('offline'));
    let finish!: (items: MarketplaceListing[]) => void;
    const pending = new Promise<MarketplaceListing[]>((resolve) => {
      finish = resolve;
    });
    const due = ['a', 'b'].map((id, i) =>
      searchFilter({ id, catalogId: 100 + i, titleKeywords: [], seededRequests: [0] }),
    );
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => due, markSeeded: vi.fn() },
      collector: {
        collect: vi.fn(),
        collectSource: async (q) => (q.id === 'b' ? pending : [catalogListing('first')]),
      },
      listings: {
        saveNew: vi.fn(),
        notifyFeedUpdates: notified,
        completeRun: async (items) => ({ accepted: true, created: items.length, seeded: false }),
      },
      concurrency: 2,
      maxRequestsPerCycle: 2,
      budget: new RequestBudget(24),
      log,
    });
    const done = scheduler.runOnce(NOW);
    await vi.waitFor(() => expect(notified).toHaveBeenCalledWith('a'));
    finish([]);
    expect(await done).toMatchObject({ polled: 2, failed: 0, updatedQueryIds: ['a'] });
    expect(notified).toHaveBeenCalledTimes(1);
  });

  it.each(['matched', 'displaced', 'unknown', 'limited'])(
    'keeps brand results and checkpoints separate for %s responses',
    async (mode) => {
      const due = ['Alpha', 'Beta'].map((name, i) =>
        searchFilter({
          id: name,
          queryKey: `vinted-source|brand|${i + 1}`,
          brandId: i + 1,
          brandIds: [i + 1],
          brandNames: [name],
          catalogId: null,
          titleKeywords: [],
          seededRequests: [0],
          lastSourceExternalIds: [name + '-old'],
          coverageStatus: 'caught_up',
        }),
      );
      const rows = (brand: string) =>
        ['new', 'old'].map((suffix) => ({ ...catalogListing(brand + '-' + suffix), brand }));
      const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
        async (q, options) => {
          if (!options?.bundleBrandIds) return rows(q.id);
          expect(options.bundleBrandIds).toEqual([1, 2]);
          if (mode === 'limited') throw new RateLimitedError();
          if (mode === 'unknown') return rows('Other');
          return [...rows('Alpha'), ...rows('Beta').slice(0, mode === 'matched' ? 2 : 1)];
        },
      );
      const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
        accepted: true,
        created: 1,
        seeded: false,
      }));
      const scheduler = new QueryScheduler({
        queries: { dueQueries: async () => due, markSeeded: vi.fn() },
        collector: { collect: vi.fn(), collectSource },
        listings: { saveNew: vi.fn(), completeRun },
        concurrency: 2,
        maxRequestsPerCycle: 4,
        budget: new RequestBudget(24),
        log,
      });
      const report = await scheduler.runOnce(NOW);
      expect(collectSource).toHaveBeenCalledTimes(
        mode === 'unknown' ? 3 : mode === 'displaced' ? 2 : 1,
      );
      if (mode === 'limited') {
        expect(report.originPause?.reason).toBe('rate_limited');
        expect(completeRun).not.toHaveBeenCalled();
        return;
      }
      expect(completeRun).toHaveBeenCalledTimes(2);
      for (const [items, q, d] of completeRun.mock.calls) {
        expect(items.map((item) => item.externalId)).toEqual([q.id + '-new']);
        expect(d?.source_external_ids).toEqual([q.id + '-new', q.id + '-old']);
      }
    },
  );
  it.each([0, 1])(
    'shares the same recorded Vinted arrival in both filters (%i)',
    async (arrivalIndex) => {
      const recorded = VintedCatalogSchema.parse(catalogFixture).items.map(normalizeVintedItem);
      const arrival = recorded[arrivalIndex]!;
      const broad = searchFilter({ id: 'broad', titleKeywords: [], seededRequests: [0] });
      const cheap = { ...broad, id: 'cheap', priceTo: 20 };

      async function replay(sharePriceRanges: boolean, exactPrice = true) {
        let elapsed = 0;
        let due = [broad];
        let current = recorded.filter((listing) => listing !== arrival);
        const requests: number[] = [];
        const found = new Map<string, { time: number; filters: number | undefined }>();
        const clock = () => new Date(NOW.getTime() + elapsed);
        const paced = pacedVintedFetch(
          async (input) => {
            requests.push(elapsed);
            elapsed += 250;
            const limited = new URL(String(input)).searchParams.has('price_to');
            return Response.json(
              current.filter(({ itemPrice }) => !limited || itemPrice.amount <= 20),
            );
          },
          {
            minimumIntervalMs: 2500,
            requestTimeoutMs: 20_000,
            now: () => elapsed,
            sleep: async (ms) => {
              elapsed += ms;
            },
          },
        );
        const scheduler = new QueryScheduler({
          queries: { dueQueries: async () => due, markSeeded: async () => undefined },
          collector: {
            collect: vi.fn(),
            collectSource: async (query) => {
              const url = buildVintedCatalogUrl(query, 'https://www.vinted.de');
              return (await (await paced(url)).json()) as MarketplaceListing[];
            },
          },
          listings: {
            saveNew: vi.fn(),
            completeRun: async (listings, query, diagnostics) => {
              if (listings.some(({ externalId }) => externalId === arrival.externalId))
                found.set(query.id, {
                  time: elapsed - 5000,
                  filters: diagnostics?.shared_filter_count,
                });
              return { accepted: true, created: 0, seeded: false };
            },
          },
          budget: new RequestBudget(24),
          log,
          now: clock,
          maxRequestsPerCycle: 1,
          sharePriceRanges,
        });
        await scheduler.runOnce(clock());
        due = [cheap];
        await scheduler.runOnce(clock());
        elapsed = 5000;
        requests.length = 0;
        current = [{ ...arrival, hasExactItemPrice: exactPrice }, ...current];
        due = [broad, cheap];
        await scheduler.runOnce(clock());
        if (!found.has(cheap.id)) {
          due = [cheap];
          await scheduler.runOnce(clock());
        }
        return {
          requests: requests.map((time) => time - 5000),
          found: [...found],
        };
      }

      expect(await replay(false)).toEqual({
        requests: [0, 2500],
        found: [
          ['broad', { time: 250, filters: 1 }],
          ['cheap', { time: 2750, filters: 1 }],
        ],
      });
      expect(await replay(true)).toEqual({
        requests: [0],
        found: [
          ['broad', { time: 250, filters: 2 }],
          ['cheap', { time: 250, filters: 2 }],
        ],
      });
      expect(await replay(true, false)).toEqual(await replay(false));
    },
  );

  it('captures a reset baseline and forwards only newer catalog listings on subsequent runs', async () => {
    let filter = searchFilter({
      catalogId: 1858,
      titleKeywords: [],
      seededRequests: [],
      resultsResetAt: NOW.toISOString(),
      resetBaselineExternalId: null,
    });
    const existing = [catalogListing('9007199254740994'), catalogListing('9007199254740993')];
    const newerFleece = catalogListing('9007199254740995');
    const newerSecond = catalogListing('9007199254740996');
    let catalog = existing;
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: !filter.seededRequests?.length,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [filter], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource: async () => catalog },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });

    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[0]?.[0]).toEqual([]);
    expect(completeRun.mock.calls[0]?.[2]).toMatchObject({
      coverage: 'initial',
      baseline_external_id: '9007199254740994',
    });

    filter = { ...filter, seededRequests: [0], resetBaselineExternalId: '9007199254740994' };
    catalog = [newerSecond, newerFleece, ...existing];
    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[1]?.[0]).toEqual([newerSecond, newerFleece]);
  });

  it('keeps older-ID items appearing above known listings while dropping page-2 backfills below them', async () => {
    const filter = searchFilter({
      catalogId: 1858,
      titleKeywords: [],
      seededRequests: [0],
      newestExternalId: '9000000000',
      lastSourceExternalIds: ['9000000010', '9000000009', '9000000008'],
    });
    const fresh = catalogListing('9000000100');
    const publishedDraft = catalogListing('8990000000');
    const knownTop = catalogListing('9000000010');
    const knownBottom = catalogListing('9000000008');
    const backfillFirst = catalogListing('8999999900');
    const backfillSecond = catalogListing('8999999800');
    let pageItems = [fresh, publishedDraft, knownTop, knownBottom, backfillFirst];
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 2,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [filter], markSeeded: async () => undefined },
      collector: {
        collect: vi.fn(),
        collectSource: async () => pageItems,
      },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });

    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[0]?.[0].map((listing) => listing.externalId)).toEqual([
      '9000000100',
      '8990000000',
    ]);
    expect(completeRun.mock.calls[0]?.[2]).toMatchObject({
      coverage: 'caught_up',
      source_external_ids: ['9000000100', '8990000000', '9000000010', '9000000008', '8999999900'],
    });

    // Im nächsten Lauf verschwindet ein Artikel weiter oben: backfillFirst ist bereits bekannt,
    // backfillSecond rutscht hinter backfillFirst neu herein und darf ebenfalls nicht als Fund gelten.
    pageItems = [fresh, publishedDraft, knownBottom, backfillFirst, backfillSecond];
    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[1]?.[0]).toEqual([]);
  });

  it('catches up across page 2 right after a restart using persisted source_external_ids', async () => {
    const filter = searchFilter({
      catalogId: 1858,
      titleKeywords: [],
      seededRequests: [0],
      lastSourceExternalIds: ['known-1', 'known-2'],
    });
    const page1 = [catalogListing('new-1'), catalogListing('new-2')];
    const page2 = [
      catalogListing('new-3'),
      catalogListing('known-1'),
      catalogListing('backfill-old'),
    ];
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 3,
      seeded: false,
    }));
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
      async (_query, options) => (options?.page === 1 ? page1 : page2),
    );
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [filter], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });

    await scheduler.runOnce(NOW);
    expect(collectSource).toHaveBeenCalledTimes(2);
    expect(completeRun.mock.calls[0]?.[0].map((listing) => listing.externalId)).toEqual([
      'new-1',
      'new-2',
      'new-3',
    ]);
    expect(completeRun.mock.calls[0]?.[2]).toMatchObject({
      coverage: 'caught_up',
      source_pages: 2,
      source_external_ids: ['new-1', 'new-2', 'new-3', 'known-1', 'backfill-old'],
    });
  });

  it('allows only one catalog attempt when probing after a rate limit', async () => {
    let now = NOW;
    const collectSource = vi
      .fn<NonNullable<CollectorLike['collectSource']>>()
      .mockRejectedValueOnce(new RateLimitedError())
      .mockResolvedValueOnce([]);
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [searchFilter({})], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      listings: {
        saveNew: vi.fn(),
        completeRun: async () => ({ accepted: true, created: 0, seeded: false }),
      },
      budget: new RequestBudget(24),
      log,
      now: () => now,
    });
    await scheduler.runOnce(now);
    now = new Date(NOW.getTime() + 60_000);
    await scheduler.runOnce(now);
    expect(collectSource.mock.calls[1]?.[1]).toEqual({ page: 1, allowRetries: false });
  });

  it('does not record a cooldown failure when a local browser restart is pending', async () => {
    const recordFailure = vi.fn();
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [searchFilter({ seededRequests: [0] })],
        markSeeded: async () => undefined,
        recordFailure,
      },
      collector: {
        collect: vi.fn(),
        collectSource: async () => {
          throw new BrowserRestartPendingError('Der Feed-Browser muss neu gestartet werden.');
        },
      },
      listings: { saveNew: vi.fn(), completeRun: vi.fn() },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });

    expect(await scheduler.runOnce(NOW)).toMatchObject({
      polled: 0,
      failed: 0,
      skippedForBudget: 0,
    });
    expect(recordFailure).not.toHaveBeenCalled();
  });

  it('polls a leaf-category filter with one catalog request and never opens individual item pages', async () => {
    const filter = searchFilter({
      catalogId: 1858,
      brandId: 362,
      brandIds: [362],
      titleKeywords: [],
      seededRequests: [0],
    });
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/catalog') {
        return new Response(
          catalogPage([
            { id: 1002, title: 'Carhartt Fleecejacke' },
            { id: 1003, title: 'Carhartt Polaire' },
          ]),
        );
      }
      throw new Error(`Unexpected detail request ${url.pathname}`);
    });
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 3,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [filter], markSeeded: async () => undefined },
      collector: new VintedCollector(
        { baseUrl: 'https://www.vinted.de', userAgent: 'test-agent' },
        fetch,
      ),
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });

    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[0]?.[0].map((listing) => listing.externalId)).toEqual([
      '1001',
      '1002',
      '1003',
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetch.mock.calls[0]?.[0])).pathname).toBe('/catalog');
  });

  it('reports an unknown window for an already seeded lane after losing its in-memory checkpoint', async () => {
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [searchFilter({ seededRequests: [0] })],
        markSeeded: async () => undefined,
      },
      collector: { collect: vi.fn(), collectSource: async () => [catalogListing('known')] },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[0]?.[2]).toMatchObject({ coverage: 'unknown', source_pages: 1 });
  });
  it('reports coverage separately when only the slow consumer reaches the page limit', async () => {
    const fast = searchFilter({ id: 'fast' });
    const slow = searchFilter({ id: 'slow' });
    let due = [fast, slow];
    let round = 0;
    const page = (prefix: string) =>
      Array.from({ length: 96 }, (_, i) => catalogListing(`${prefix}-${i}`));
    const old = page('old');
    const recent = page('recent');
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
      async (_query, options) => {
        const pages =
          round === 0
            ? [old]
            : round === 1
              ? [recent, old]
              : [recent, page('middle'), page('older'), old];
        return pages[(options?.page ?? 1) - 1] ?? [];
      },
    );
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => due, markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    round = 1;
    due = [fast];
    await scheduler.runOnce(NOW);
    round = 2;
    due = [fast, slow];
    const before = collectSource.mock.calls.length;
    await scheduler.runOnce(NOW);
    expect(collectSource.mock.calls.slice(before).map((call) => call[1]?.page)).toEqual([1, 2, 3]);
    expect(completeRun.mock.calls.at(-2)?.[2]).toMatchObject({
      coverage: 'caught_up',
      source_pages: 1,
    });
    expect(completeRun.mock.calls.at(-1)?.[2]).toMatchObject({
      coverage: 'limited',
      source_pages: 3,
    });
  });
  it('keeps a measured long source duration within the database contract instead of clipping it to four minutes', async () => {
    let clock = NOW.getTime();
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [searchFilter()], markSeeded: async () => undefined },
      collector: {
        collect: vi.fn(),
        collectSource: async () => {
          clock += 300_000;
          return [];
        },
      },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => new Date(clock),
    });
    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[0]?.[2]?.duration_ms).toBe(300_000);
  });
  it.each(['slower interval', 'failed storage'])(
    'catches up to each consumer’s own accepted window after %s',
    async (scenario) => {
      const a = searchFilter({ id: 'fast', titleKeywords: ['puffer', 'plain'] });
      const b = searchFilter({ id: 'slow', titleKeywords: ['puffer', 'needle'] });
      let due = [a, b];
      let round = 0;
      const old = Array.from({ length: 96 }, (_, i) => catalogListing(`old-${i}`, 'Puffer plain'));
      const middle = Array.from({ length: 96 }, (_, i) =>
        catalogListing(`middle-${i}`, i === 1 ? 'Puffer needle' : 'Puffer plain'),
      );
      const recent = Array.from({ length: 96 }, (_, i) =>
        catalogListing(`recent-${i}`, 'Puffer plain'),
      );
      const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
        async (_query, options) => {
          const pages = round === 0 ? [old] : round === 1 ? [middle, old] : [recent, middle, old];
          return pages[(options?.page ?? 1) - 1] ?? [];
        },
      );
      const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(
        async (_listings, query) => {
          if (scenario === 'failed storage' && round === 1 && query.id === b.id)
            throw new Error('temporary storage failure');
          return { accepted: true, created: 0, seeded: false };
        },
      );
      const scheduler = new QueryScheduler({
        queries: {
          dueQueries: async () => due,
          markSeeded: async () => undefined,
          recordFailure: async () => undefined,
        },
        collector: { collect: vi.fn(), collectSource },
        listings: { saveNew: vi.fn(), completeRun },
        budget: new RequestBudget(24),
        log,
        now: () => NOW,
      });
      await scheduler.runOnce(NOW);
      round = 1;
      due = scenario === 'failed storage' ? [a, b] : [a];
      await scheduler.runOnce(NOW);
      round = 2;
      due = [a];
      await scheduler.runOnce(NOW);
      round = 3;
      due = [a, b];
      const before = collectSource.mock.calls.length;
      await scheduler.runOnce(NOW);
      expect(collectSource.mock.calls.slice(before).map((call) => call[1]?.page)).toEqual([
        1, 2, 3,
      ]);
      const lastB = completeRun.mock.calls.filter((call) => call[1].id === b.id).at(-1);
      expect(lastB?.[0]).toEqual([catalogListing('middle-1', 'Puffer needle')]);
      expect(lastB?.[2]).toMatchObject({ coverage: 'caught_up', source_pages: 3 });
      const lastA = completeRun.mock.calls.filter((call) => call[1].id === a.id).at(-1);
      expect(lastA?.[0]).toHaveLength(96);
      expect(lastA?.[2]).toMatchObject({ coverage: 'caught_up', source_pages: 1 });
    },
  );
  it('starts a changed filter revision with its own initial source window', async () => {
    let query = searchFilter();
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: true,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [query], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource: async () => [catalogListing('same')] },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    query = { ...query, filterRevision: 2 };
    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls[1]?.[2]).toMatchObject({ coverage: 'initial' });
  });
  it('retains the last accepted source window when storing catch-up fails', async () => {
    let round = 0;
    const pages: number[] = [];
    const collectSource = async (_query: unknown, options?: { page?: number }) => {
      const page = options?.page ?? 1;
      pages.push(page);
      if (round === 0 || page === 3)
        return Array.from({ length: 96 }, (_, i) => catalogListing(`old-${i}`));
      return Array.from({ length: 96 }, (_, i) => catalogListing(`new-${page}-${i}`));
    };
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => {
      if (round === 1) throw new Error('storage unavailable');
      return { accepted: true, created: 0, seeded: false };
    });
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [searchFilter()],
        markSeeded: async () => undefined,
        recordFailure: async () => undefined,
      },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    round = 1;
    expect((await scheduler.runOnce(NOW)).failed).toBe(1);
    round = 2;
    await scheduler.runOnce(NOW);
    expect(pages).toEqual([1, 1, 2, 3, 1, 2, 3]);
    expect(completeRun.mock.calls[2]?.[0]).toHaveLength(288);
  });
  it.each(['Pufferjacken', 'Puffer Jacken', 'Puffer-Jacken', 'Pufferweste'])(
    'passes the explicit title variant %s through the actual collector and guarded storage',
    async (title) => {
      const bodies: { p_listings: unknown[] }[] = [];
      const client = createClient('https://unit.example.test', 'unit-service-role', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: async (_input, init) => {
            bodies.push(JSON.parse(String(init?.body)) as { p_listings: unknown[] });
            return Response.json({ accepted: true, created: 0, seeded: false });
          },
        },
      });
      const query = searchFilter({
        titleKeywords: ['puffer', 'pufferjacke', 'puffer jacke', 'pufferjacken', 'puffer jacken'],
        keywordMode: 'any',
        excludedTitleKeywords: ['pufferweste'],
      });
      const collector = new VintedCollector(
        { baseUrl: 'https://catalog.invalid', userAgent: 'test' },
        async () => new Response(catalogPage().replaceAll('Nike Air Max', title)),
      );
      const scheduler = new QueryScheduler({
        queries: { dueQueries: async () => [query], markSeeded: async () => undefined },
        collector,
        listings: new ListingStore(client),
        budget: new RequestBudget(24),
        log,
        now: () => NOW,
      });
      expect(await scheduler.runOnce(NOW)).toMatchObject({ failed: 0, polled: 1 });
      expect(bodies[0]?.p_listings).toHaveLength(title === 'Pufferweste' ? 0 : 1);
      expect(query.keywordMode).toBe('any');
    },
  );
  it('connects the actual collector, title rules and guarded RPC for one shared response', async () => {
    const source = vi.fn(async () => new Response(catalogPage()));
    const rpcBodies: Record<string, unknown>[] = [];
    const client = createClient('https://unit.example.test', 'unit-service-role', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          expect(String(input)).toContain('/rpc/complete_sniper_search_filter_run');
          rpcBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return Response.json({ accepted: true, created: 0, seeded: false });
        },
      },
    });
    const filters = [
      searchFilter({ titleKeywords: ['Nike'], searchText: 'Nike' }),
      searchFilter({
        id: 'excluded',
        titleKeywords: ['Nike'],
        searchText: 'Nike',
        excludedTitleKeywords: ['Air Max'],
      }),
    ];
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => filters, markSeeded: async () => undefined },
      collector: new VintedCollector(
        { baseUrl: 'https://catalog.invalid', userAgent: 'test' },
        source,
      ),
      listings: new ListingStore(client),
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    expect(await scheduler.runOnce(NOW)).toMatchObject({ polled: 2, failed: 0 });
    expect(source).toHaveBeenCalledOnce();
    expect(rpcBodies.map((body) => body['p_query_id'])).toEqual(['filter-1', 'excluded']);
    expect(rpcBodies[0]?.['p_listings']).toHaveLength(1);
    expect(rpcBodies[1]?.['p_listings']).toEqual([]);
    expect(rpcBodies[0]).toMatchObject({
      p_revision: 1,
      p_cursor: 0,
      p_diagnostics: { shared_filter_count: 2, source_pages: 1 },
    });
  });
  it('finishes an already seeded lane before a newly seeded consumer of the same packet', async () => {
    const first = searchFilter({ id: 'new', seededRequests: [] });
    const second = searchFilter({ id: 'existing', seededRequests: [0] });
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [first, second], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource: async () => [catalogListing('1')] },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    expect(completeRun.mock.calls.map((call) => call[1].id)).toEqual(['existing', 'new']);
  });
  it('backs off a failed legacy write instead of starving the next fresh tick', async () => {
    const recordFailure = vi.fn();
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [searchFilter({ filterFormatVersion: 0 })],
        markSeeded: async () => undefined,
        recordFailure,
      },
      collector: { collect: async () => [catalogListing('1')], collectSource: vi.fn() },
      listings: {
        saveNew: async () => {
          throw new Error('database unavailable');
        },
      },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    expect(await scheduler.runOnce(NOW)).toMatchObject({ failed: 1, polled: 0 });
    expect(recordFailure).toHaveBeenCalledOnce();
  });
  it('does not accept a partial catch-up or start a third page after a provider refusal', async () => {
    let round = 0;
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
      async (_query, options) => {
        if (round && options?.page === 2)
          throw new RateLimitedError('Synthetic rejection', { retryAfterSeconds: 120 });
        return Array.from({ length: 96 }, (_, i) => catalogListing(`${round}-${i}`));
      },
    );
    const recordFailure = vi.fn();
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [searchFilter()],
        markSeeded: async () => undefined,
        recordFailure,
      },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    round++;
    expect(await scheduler.runOnce(NOW)).toMatchObject({ failed: 1, polled: 0 });
    expect(collectSource).toHaveBeenCalledTimes(3);
    expect(completeRun).toHaveBeenCalledTimes(1);
    await scheduler.runOnce(NOW);
    expect(collectSource).toHaveBeenCalledTimes(3);
    expect(recordFailure.mock.calls[0]?.slice(3)).toEqual([1, 0]);
  });
  it.each([5, 10, 20])(
    'uses one raw request for %i matching filters and keeps local title rules',
    async (count) => {
      const queries = Array.from({ length: count }, (_, i) =>
        searchFilter({
          id: `filter-${i}`,
          titleKeywords: ['puffer', `term${i}`],
        }),
      );
      const collect = vi.fn();
      const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(async () => [
        catalogListing('0', 'Puffer term0'),
        catalogListing('1', 'Puffer term1'),
      ]);
      const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
        accepted: true,
        created: 0,
        seeded: false,
      }));
      const scheduler = new QueryScheduler({
        queries: { dueQueries: async () => queries, markSeeded: async () => undefined },
        collector: { collect, collectSource },
        listings: { saveNew: vi.fn(), completeRun },
        budget: new RequestBudget(24),
        log,
        now: () => NOW,
      });
      const report = await scheduler.runOnce(NOW);
      expect(collectSource).toHaveBeenCalledTimes(1);
      expect(collect).not.toHaveBeenCalled();
      expect(report.polled).toBe(count);
      expect(completeRun).toHaveBeenCalledTimes(count);
      expect(completeRun.mock.calls[0]?.[0]).toEqual([catalogListing('0', 'Puffer term0')]);
      expect(completeRun.mock.calls[1]?.[0]).toEqual([catalogListing('1', 'Puffer term1')]);
      expect(completeRun.mock.calls[2]?.[0]).toEqual([]);
      expect(completeRun.mock.calls[0]?.[2]).toMatchObject({
        shared_filter_count: count,
        coverage: 'initial',
        source_pages: 1,
      });
    },
  );
  it('does not begin a frozen twenty-request round before loading new due work', async () => {
    let queries = Array.from({ length: 20 }, (_, i) =>
      searchFilter({ id: `old-${i}`, catalogId: 1000 + i }),
    );
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(async () => []);
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => queries, markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
      listings: {
        saveNew: vi.fn(),
        completeRun: async () => ({ accepted: true, created: 0, seeded: false }),
      },
    });
    expect((await scheduler.runOnce(NOW)).polled).toBe(1);
    queries = [searchFilter({ id: 'new-priority', catalogId: 9999 }), ...queries.slice(1)];
    await scheduler.runOnce(NOW);
    expect(collectSource).toHaveBeenCalledTimes(2);
    expect(collectSource.mock.calls[1]?.[0].catalogId).toBe(9999);
  });
  it('starts the shared provider pause at the actual rejected response', async () => {
    let clock = NOW.getTime();
    const recordFailure = vi.fn();
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [searchFilter()],
        markSeeded: async () => undefined,
        recordFailure,
      },
      collector: {
        collect: vi.fn(),
        collectSource: async () => {
          clock += 20_000;
          throw new RateLimitedError('Synthetic rejection', { retryAfterSeconds: 120 });
        },
      },
      listings: { saveNew: vi.fn(), completeRun: vi.fn() },
      budget: new RequestBudget(24),
      log,
      now: () => new Date(clock),
    });
    const report = await scheduler.runOnce(NOW);
    expect(report.originPause).toEqual({
      reason: 'rate_limited',
      until: new Date(NOW.getTime() + 140_000).toISOString(),
    });
    expect(report.failed).toBe(1);
    expect(report.rateLimitedFailures).toBe(report.failed);
    expect(recordFailure.mock.calls[0]?.[2]).toEqual(new Date(NOW.getTime() + 20_000));
  });
  it('does not count a discarded paused response as a discovery', async () => {
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: false,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [searchFilter()], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource: async () => [catalogListing('1')] },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    expect(await scheduler.runOnce(NOW)).toMatchObject({ polled: 1, newListings: 0 });
  });
  it('catches up at most three pages and reports an unconfirmed window honestly', async () => {
    let round = 0;
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
      async (_query, options) => {
        const page = options?.page ?? 1;
        return Array.from({ length: 96 }, (_, i) => catalogListing(`${round}-${page}-${i}`));
      },
    );
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [searchFilter()], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    round++;
    await scheduler.runOnce(NOW);
    expect(collectSource).toHaveBeenCalledTimes(4);
    expect(completeRun.mock.calls[1]?.[0]).toHaveLength(288);
    expect(completeRun.mock.calls[1]?.[2]).toMatchObject({ coverage: 'limited', source_pages: 3 });
  });
  it('catches up after a short page that does not reach the previous run', async () => {
    let round = 0;
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
      async (_query, options) => {
        if (round === 0) return Array.from({ length: 90 }, (_, i) => catalogListing(`known-${i}`));
        if ((options?.page ?? 1) === 1)
          return Array.from({ length: 88 }, (_, i) => catalogListing(`new-${i}`));
        return [catalogListing('new-88'), catalogListing('known-0')];
      },
    );
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [searchFilter()], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    round++;
    await scheduler.runOnce(NOW);
    expect(collectSource).toHaveBeenCalledTimes(3);
    expect(completeRun.mock.calls[1]?.[0]).toHaveLength(90);
    expect(completeRun.mock.calls[1]?.[2]).toMatchObject({
      coverage: 'caught_up',
      source_pages: 2,
    });
  });
  it('stops bounded catch-up when the prior source page is reached', async () => {
    let round = 0;
    const first = Array.from({ length: 96 }, (_, i) => catalogListing(`known-${i}`));
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(
      async (_query, options) => {
        if (round === 0 || options?.page === 2) return first;
        return Array.from({ length: 96 }, (_, i) => catalogListing(`new-${i}`));
      },
    );
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 0,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: { dueQueries: async () => [searchFilter()], markSeeded: async () => undefined },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(24),
      log,
      now: () => NOW,
    });
    await scheduler.runOnce(NOW);
    round++;
    await scheduler.runOnce(NOW);
    expect(collectSource).toHaveBeenCalledTimes(3);
    expect(completeRun.mock.calls[1]?.[2]).toMatchObject({
      coverage: 'caught_up',
      source_pages: 2,
    });
  });

  it('polls independent source plans concurrently up to configured concurrency', async () => {
    let active = 0;
    let peakActive = 0;
    const resolvers: (() => void)[] = [];
    const first = searchFilter({ id: 'cat-a', catalogId: 1858, seededRequests: [0] });
    const second = searchFilter({ id: 'cat-b', catalogId: 2050, seededRequests: [0] });
    const third = searchFilter({
      id: 'brand-c',
      catalogId: null,
      brandId: 88,
      brandIds: [88],
      seededRequests: [0],
    });
    const collectSource = vi.fn<NonNullable<CollectorLike['collectSource']>>(async () => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
      active -= 1;
      return [catalogListing('5001')];
    });
    const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
      accepted: true,
      created: 1,
      seeded: false,
    }));
    const scheduler = new QueryScheduler({
      queries: {
        dueQueries: async () => [first, second, third],
        markSeeded: async () => undefined,
      },
      collector: { collect: vi.fn(), collectSource },
      listings: { saveNew: vi.fn(), completeRun },
      budget: new RequestBudget(40),
      log,
      now: () => NOW,
      maxRequestsPerCycle: 3,
      concurrency: 2,
    });

    const cycle = scheduler.runOnce(NOW);
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    expect(peakActive).toBe(2);
    resolvers[0]!();
    await vi.waitFor(() => expect(resolvers).toHaveLength(3));
    resolvers[1]!();
    resolvers[2]!();
    const report = await cycle;
    expect(report.polled).toBe(3);
    expect(report.failed).toBe(0);
    expect(collectSource).toHaveBeenCalledTimes(3);
  });
  describe('known listings whose feed details change', () => {
    function setup() {
      const filter = searchFilter({ catalogId: 1858, titleKeywords: [], seededRequests: [0] });
      const known = catalogListing('11076577840', 'Veste polaire The North Face');
      const other = catalogListing('11076504729', 'Polaire');
      let pageItems = [known, other];
      const completeRun = vi.fn<NonNullable<ListingStoreLike['completeRun']>>(async () => ({
        accepted: true,
        created: 0,
        seeded: false,
      }));
      const refreshChanged = vi.fn<NonNullable<ListingStoreLike['refreshChanged']>>(
        async (listings) => listings.length,
      );
      const scheduler = new QueryScheduler({
        queries: { dueQueries: async () => [filter], markSeeded: async () => undefined },
        collector: { collect: vi.fn(), collectSource: async () => pageItems },
        listings: { saveNew: vi.fn(), completeRun, refreshChanged },
        budget: new RequestBudget(24),
        log,
        now: () => NOW,
      });
      return {
        scheduler,
        completeRun,
        refreshChanged,
        known,
        other,
        setPage: (items: MarketplaceListing[]) => {
          pageItems = items;
        },
      };
    }

    it('reports a later size and price change once and notifies the feed', async () => {
      const { scheduler, completeRun, refreshChanged, known, other, setPage } = setup();
      await scheduler.runOnce(NOW);
      expect(refreshChanged).not.toHaveBeenCalled();

      const edited = { ...known, size: 'XXL', itemPrice: { amount: 28.9, currency: 'EUR' } };
      setPage([edited, { ...other, imageUrls: ['https://images.example.test/neu.webp'] }]);
      const report = await scheduler.runOnce(NOW);
      expect(completeRun.mock.calls[1]?.[0]).toEqual([]);
      expect(refreshChanged).toHaveBeenCalledTimes(1);
      expect(refreshChanged.mock.calls[0]?.[0]).toEqual([edited]);
      expect(report.newListings).toBe(1);
      expect(report.updatedQueryIds).toEqual([expect.any(String)]);

      await scheduler.runOnce(NOW);
      expect(refreshChanged).toHaveBeenCalledTimes(1);
    });

    it('retries a change whose refresh failed on the next poll', async () => {
      const { scheduler, refreshChanged, known, other, setPage } = setup();
      await scheduler.runOnce(NOW);
      const edited = { ...known, brand: 'The North Face' };
      setPage([edited, other]);
      refreshChanged.mockRejectedValueOnce(new Error('offline'));
      const failed = await scheduler.runOnce(NOW);
      expect(failed.newListings).toBe(0);
      expect(failed.failed).toBe(0);

      await scheduler.runOnce(NOW);
      expect(refreshChanged).toHaveBeenCalledTimes(2);
      expect(refreshChanged.mock.calls[1]?.[0]).toEqual([edited]);
    });

    it('does not report changes without an in-memory comparison after a restart', async () => {
      const filter = searchFilter({
        catalogId: 1858,
        titleKeywords: [],
        seededRequests: [0],
        lastSourceExternalIds: ['11076577840'],
      });
      const refreshChanged = vi.fn<NonNullable<ListingStoreLike['refreshChanged']>>(async () => 0);
      const scheduler = new QueryScheduler({
        queries: { dueQueries: async () => [filter], markSeeded: async () => undefined },
        collector: {
          collect: vi.fn(),
          collectSource: async () => [{ ...catalogListing('11076577840'), size: 'XXL' }],
        },
        listings: {
          saveNew: vi.fn(),
          completeRun: async () => ({ accepted: true, created: 0, seeded: false }),
          refreshChanged,
        },
        budget: new RequestBudget(24),
        log,
        now: () => NOW,
      });
      await scheduler.runOnce(NOW);
      expect(refreshChanged).not.toHaveBeenCalled();
    });
  });
});
