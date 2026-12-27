import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import {
  parseVintedRequestRuns,
  parseVintedRequestSummary,
} from '../../models/vinted-request-runs';
import { VintedRequestAccountCardsComponent } from '../../components/vinted-request-runs/vinted-request-account-cards.component';
import { VintedRequestLegendComponent } from '../../components/vinted-request-runs/vinted-request-legend.component';
import { VintedRequestRunDetailsComponent } from '../../components/vinted-request-runs/vinted-request-run-details.component';
import { VintedRequestTimelineComponent } from '../../components/vinted-request-runs/vinted-request-timeline.component';
import { VintedRequestVolumeChartComponent } from '../../components/vinted-request-runs/vinted-request-volume-chart.component';
import { parseVintedRequestAccounts } from '../../models/vinted-request-accounts';
import { PlatformOperatorService } from '../../../../core/services/platform-operator.service';
import { preloadRequestRuns } from '../../preload-platform-pages';
import { VintedRequestRunsService } from '../../services/vinted-request-runs.service';
import { VintedRequestRunsComponent } from './vinted-request-runs.component';

const runs = parseVintedRequestRuns([
  {
    id: 7,
    started_at: '2026-12-18T14:20:52Z',
    account_label: 'Konto A',
    method: 'direct',
    result: 'blocked',
    duration_ms: 2000,
    cpu_ms: 800,
    memory_bytes: 1048576,
    server_cores: 4,
    requests: [{ label: 'konto', status: 403, ms: 120, mitigated: 'challenge' }],
    detail: { lauf: 3 },
  },
]);
const summary = parseVintedRequestSummary({
  bucketMinutes: 60,
  buckets: [
    { startedAt: '2026-12-18T13:00:00Z', direct: 3, browser: 1, problems: 0 },
    { startedAt: '2026-12-18T14:00:00Z', direct: 6, browser: 1, problems: 1 },
  ],
  methods: {
    direct: { runs: 4, succeeded: 3, durationMs: 2000, cpuMs: 300, serverLoadPercent: 4 },
    browser: { runs: 2, succeeded: 2, durationMs: 24000, cpuMs: 30000, serverLoadPercent: 31 },
  },
  blocks: [
    { accountLabel: 'Konto A', startedAt: '2026-12-18T14:20:52Z', endedAt: null, attempts: 1 },
  ],
});

function accountsAt(nextDueAt: string, activity: string | null = null) {
  return parseVintedRequestAccounts([
    {
      id: 'b',
      label: 'Konto B',
      enabled: true,
      intervalMinutes: 5,
      nextDueAt,
      activity,
      runs: [
        {
          id: 6,
          started_at: '2026-12-18T14:19:00Z',
          account_label: 'Konto B',
          method: 'browser',
          result: 'ok',
          duration_ms: 14000,
        },
      ],
    },
    {
      id: 'a',
      label: 'Konto A',
      enabled: true,
      intervalMinutes: 5,
      nextDueAt,
      activity: null,
      runs: [
        {
          id: 7,
          started_at: '2026-12-18T14:20:52Z',
          account_label: 'Konto A',
          method: 'direct',
          result: 'blocked',
          duration_ms: 2000,
        },
      ],
    },
  ]);
}

describe('VintedRequestRunsComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: VintedRequestRunsComponent,
        path: 'src/app/features/platform-admin/pages/vinted-request-runs/vinted-request-runs.component.ts',
      },
      ...[
        { type: VintedRequestAccountCardsComponent, name: 'account-cards' },
        { type: VintedRequestLegendComponent, name: 'legend' },
        { type: VintedRequestRunDetailsComponent, name: 'run-details' },
        { type: VintedRequestTimelineComponent, name: 'timeline' },
        { type: VintedRequestVolumeChartComponent, name: 'volume-chart' },
      ].map(({ type, name }) => ({
        type,
        path: `src/app/features/platform-admin/components/vinted-request-runs/vinted-request-${name}.component.ts`,
      })),
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  async function render(list = vi.fn().mockResolvedValue({ runs, total: 1 }), prepared = false) {
    const accounts = vi.fn().mockResolvedValue(accountsAt('2026-12-18T14:23:00Z'));
    const live = { changed: vi.fn(), status: vi.fn(), disconnect: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [VintedRequestRunsComponent],
      providers: [
        { provide: PlatformOperatorService, useValue: { operator: signal(true) } },
        {
          provide: VintedRequestRunsService,
          useValue: {
            list,
            summary: vi.fn().mockResolvedValue(summary),
            accounts,
            run: vi.fn().mockResolvedValue(runs[0]),
            connect: (changed: () => void, status: (online: boolean) => void) => {
              Object.assign(live, { changed, status });
              return live.disconnect;
            },
          },
        },
      ],
    }).compileComponents();
    if (prepared)
      await preloadRequestRuns(TestBed.inject(Injector), {
        withImages: true,
        isCurrent: () => true,
        params: {},
      });
    const fixture = TestBed.createComponent(VintedRequestRunsComponent);
    fixture.detectChanges();
    if (prepared)
      return { fixture, list, accounts, live, element: fixture.nativeElement as HTMLElement };
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();
    return { fixture, list, accounts, live, element: fixture.nativeElement as HTMLElement };
  }

  it('zeigt vorbereitete Läufe beim ersten Zeichnen und verliert ohne Verbindung „Live“', async () => {
    const { fixture, element, list, live } = await render(undefined, true);
    expect(list).toHaveBeenCalledOnce();
    expect(element.querySelector('[data-request-metrics]')?.textContent).toContain('91,6 %');
    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.componentInstance.liveStatus()).toBe('Live');
    live.status(false);
    expect(fixture.componentInstance.liveStatus()).toBe('Pausiert');
  });

  it('stellt beide Wege gegenüber und zeigt Blockade, Last und Einzelabrufe', async () => {
    const { fixture, element } = await render();
    const comparison = element.querySelector('[data-request-comparison]')?.textContent;
    expect(comparison).toContain('12× weniger');
    // Für Chrome fehlt der Speicherwert, daher gibt es dort nichts zu vergleichen.
    expect(comparison).not.toContain('Speicher');
    const metrics = element.querySelector('[data-request-metrics]')?.textContent;
    expect(metrics).toContain('91,6 %');
    expect(metrics).toContain('11 von 12');
    expect(metrics).toContain('81,8 %');
    expect(element.querySelector('[data-request-blocks]')?.textContent).toContain('Noch blockiert');
    expect(element.querySelector('[data-request-runs]')?.textContent).toContain('10 %');
    fixture.componentInstance.toggle(7);
    fixture.detectChanges();
    expect(element.querySelector('[data-request-runs]')?.textContent).toContain('HTTP 403');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });

  it('stellt auffällige Konten voran und filtert die Liste per Klick auf eine Karte', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-18T14:21:02Z'), shouldAdvanceTime: true });
    const { fixture, element, list } = await render();
    fixture.componentInstance.tab.set('accounts');
    fixture.detectChanges();
    const cards = element.querySelectorAll<HTMLButtonElement>('[data-request-account]');
    expect([...cards].map((card) => card.textContent)).toEqual([
      expect.stringContaining('Konto A'),
      expect.stringContaining('Konto B'),
    ]);
    expect(cards[0]!.textContent).toContain('Blockiert');
    expect(cards[1]!.textContent).toMatch(/1:5[678]/);
    cards[1]!.click();
    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ account: 'Konto B' })),
    );
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
  });

  it('liest den Kontostand öfter, solange ein Abgleich ansteht', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-18T14:23:01Z'), shouldAdvanceTime: true });
    const { fixture, element, list, accounts } = await render();
    fixture.componentInstance.tab.set('accounts');
    accounts.mockResolvedValue(accountsAt('2026-12-18T14:28:00Z', 'running'));
    await vi.advanceTimersByTimeAsync(5_000);
    fixture.detectChanges();
    expect(element.textContent).toContain('Läuft gerade');
    expect(list).toHaveBeenCalledOnce();
    accounts.mockResolvedValue(accountsAt('2026-12-18T14:28:00Z'));
    await vi.advanceTimersByTimeAsync(5_000);
    const calls = accounts.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(accounts).toHaveBeenCalledTimes(calls);
  });

  it('zeigt auf der Zeitachse den neuesten und danach den gewählten Lauf', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-18T14:21:02Z'), shouldAdvanceTime: true });
    const { fixture, element } = await render();
    fixture.componentInstance.tab.set('timeline');
    fixture.detectChanges();
    const selected = () => element.querySelector('[data-request-selected-run]')?.textContent;
    expect(selected()).toContain('Konto A');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(selected()).toContain('HTTP 403');
    });
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
    element.querySelector<HTMLButtonElement>('[aria-label^="Konto B"]')!.click();
    fixture.detectChanges();
    expect(selected()).toContain('Konto B');
  });

  it('gibt Filter an die Abfrage weiter', async () => {
    const { fixture, list } = await render();
    fixture.componentInstance.method.set('browser');
    fixture.componentInstance.resultFilter.set('problems');
    fixture.componentInstance.range.set('6');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ hours: 6, method: 'browser', onlyProblems: true, page: 1 }),
    );
  });

  it('lädt neue Läufe bei einem Hinweis ohne Ladeanzeige nach und trennt beim Verlassen', async () => {
    const { fixture, list, live, element } = await render();
    expect(fixture.componentInstance.liveStatus()).toBe('Pausiert');
    live.status(true);
    live.changed();
    live.changed();
    list.mockResolvedValue({ runs: [{ ...runs[0]!, id: 8, accountLabel: 'Konto B' }], total: 2 });
    await vi.waitFor(() => expect(fixture.componentInstance.total()).toBe(2));
    expect(list).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.componentInstance.freshAfterId()).toBe(7);
    fixture.detectChanges();
    expect(element.textContent).toContain('Live');
    expect(element.querySelector('[data-request-runs]')?.textContent).toContain('Konto B');
    fixture.destroy();
    expect(live.disconnect).toHaveBeenCalledOnce();
  });

  it('zählt die vergangene Zeit jede Sekunde weiter und gleicht ohne Hinweis selbst ab', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-18T14:21:02Z'), shouldAdvanceTime: true });
    const { fixture, list, element } = await render();
    const table = () => element.querySelector('[data-request-runs]')?.textContent;
    expect(table()).toContain('vor 10 Sek.');
    await vi.advanceTimersByTimeAsync(5_000);
    fixture.detectChanges();
    expect(table()).toMatch(/vor 1[56] Sek\./);
    const calls = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(61_000);
    expect(list.mock.calls.length).toBeGreaterThan(calls);
  });

  it('zeigt einen Ladefehler', async () => {
    const { element } = await render(vi.fn().mockRejectedValue(new Error('offline')));
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'konnten nicht geladen werden',
    );
  });
});
