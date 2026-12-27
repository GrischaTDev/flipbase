import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { EbayAccountApiService } from './ebay-account-api.service';

const scope = { workspaceId: 'workspace-a', connectionId: 'connection-a' };
const report = {
  ...scope,
  startDate: '2026-12-20',
  endDate: '2026-12-26',
  lastUpdatedDate: null,
};
const day = {
  impressions: 1,
  views: 1,
  externalViews: 0,
  transactions: 0,
  searchImpressions: 1,
  searchViews: 1,
  clickThroughRate: 1,
  conversionRate: 0,
};
const answers: Record<string, unknown> = {
  traffic_overview: {
    ...report,
    previousPeriod: null,
    days: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${20 + index}`, ...day })),
  },
  listing_performance: { ...report, limit: 200, items: [] },
};
const failure = (code: string, status = 409) => ({
  data: null,
  error: { context: Response.json({ error: code }, { status }) },
});
interface Answer {
  data: unknown;
  error: unknown;
}

describe('Statistikabrufe des eBay-Kontos', () => {
  const access = signal({ workspaceId: 'workspace-a' });
  const invoke = vi.fn<(name: string, options: { body: { action: string } }) => Promise<Answer>>();
  let api: EbayAccountApiService;
  const actions = () => invoke.mock.calls.map(([, { body }]) => body.action);

  beforeEach(() => {
    vi.useFakeTimers();
    access.set({ workspaceId: 'workspace-a' });
    invoke.mockReset().mockImplementation(async (_name, { body }) => ({
      data: answers[body.action],
      error: null,
    }));
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: { functions: { invoke } } } },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'workspace-a' }), readContext: access },
        },
      ],
    });
    api = TestBed.inject(EbayAccountApiService);
  });
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('stellt die Abrufe nacheinander und nutzt einen gleichen laufenden Abruf mit', async () => {
    let answer: (value: Answer) => void = () => undefined;
    invoke.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const overview = api.loadTrafficOverview(scope, 7);
    const sameOverview = api.loadTrafficOverview(scope, 7);
    const performance = api.loadListingPerformance(scope, 7);
    await vi.advanceTimersByTimeAsync(0);
    expect(actions()).toEqual(['traffic_overview']);
    answer({ data: answers['traffic_overview'], error: null });
    await Promise.all([overview, sameOverview, performance]);
    expect(actions()).toEqual(['traffic_overview', 'listing_performance']);
  });

  it('fragt eine beschäftigte Verbindung nach kurzer Zeit erneut', async () => {
    invoke.mockResolvedValueOnce(failure('connection_busy_or_unavailable'));
    const overview = api.loadTrafficOverview(scope, 7);
    await vi.advanceTimersByTimeAsync(999);
    expect(invoke).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await expect(overview).resolves.toMatchObject({ connectionId: 'connection-a' });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('meldet nach drei Wiederholungen den Fehler und gibt den nächsten Abruf frei', async () => {
    invoke.mockImplementation(async (_name, { body }) =>
      body.action === 'traffic_overview'
        ? failure('connection_busy_or_unavailable')
        : { data: answers[body.action], error: null },
    );
    const overview = expect(api.loadTrafficOverview(scope, 7)).rejects.toMatchObject({
      code: 'connection_busy_or_unavailable',
    });
    const performance = api.loadListingPerformance(scope, 7);
    await vi.advanceTimersByTimeAsync(7_000);
    await overview;
    await performance;
    expect(actions().filter((action) => action === 'traffic_overview')).toHaveLength(4);
  });

  it('wiederholt weder andere Fehler noch einen Abruf nach einem Kontowechsel', async () => {
    invoke.mockResolvedValueOnce(failure('needs_login'));
    await expect(api.loadTrafficOverview(scope, 7)).rejects.toMatchObject({ code: 'needs_login' });
    expect(invoke).toHaveBeenCalledOnce();

    invoke.mockResolvedValueOnce(failure('connection_busy_or_unavailable'));
    const overview = expect(api.loadTrafficOverview(scope, 7)).rejects.toMatchObject({
      code: 'connection_busy_or_unavailable',
    });
    await vi.advanceTimersByTimeAsync(0);
    access.set({ workspaceId: 'workspace-b' });
    await vi.advanceTimersByTimeAsync(1_000);
    await overview;
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
