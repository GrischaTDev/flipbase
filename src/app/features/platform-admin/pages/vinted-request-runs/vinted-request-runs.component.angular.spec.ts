import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import {
  parseVintedRequestRuns,
  parseVintedRequestSummary,
} from '../../models/vinted-request-runs';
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
  methods: {
    direct: { runs: 4, succeeded: 3, durationMs: 2000, cpuMs: 300, serverLoadPercent: 4 },
    browser: { runs: 2, succeeded: 2, durationMs: 24000, cpuMs: 30000, serverLoadPercent: 31 },
  },
  blocks: [
    { accountLabel: 'Konto A', startedAt: '2026-12-18T14:20:52Z', endedAt: null, attempts: 1 },
  ],
});

describe('VintedRequestRunsComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: VintedRequestRunsComponent,
        path: 'src/app/features/platform-admin/pages/vinted-request-runs/vinted-request-runs.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => TestBed.resetTestingModule());

  async function render(list = vi.fn().mockResolvedValue({ runs, total: 1 })) {
    await TestBed.configureTestingModule({
      imports: [VintedRequestRunsComponent],
      providers: [
        {
          provide: VintedRequestRunsService,
          useValue: { list, summary: vi.fn().mockResolvedValue(summary) },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VintedRequestRunsComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();
    return { fixture, list, element: fixture.nativeElement as HTMLElement };
  }

  it('stellt beide Wege gegenüber und zeigt Blockade, Last und Einzelabrufe', async () => {
    const { fixture, element } = await render();
    const comparison = element.querySelector('[data-request-comparison]')?.textContent;
    expect(comparison).toContain('12× weniger');
    expect(comparison).toContain('3 von 4');
    expect(element.querySelector('[data-request-blocks]')?.textContent).toContain('Noch blockiert');
    expect(element.querySelector('[data-request-runs]')?.textContent).toContain('10 %');
    fixture.componentInstance.toggle(7);
    fixture.detectChanges();
    expect(element.querySelector('[data-request-runs]')?.textContent).toContain('HTTP 403');
    const result = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations).toEqual([]);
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

  it('zeigt einen Ladefehler', async () => {
    const { element } = await render(vi.fn().mockRejectedValue(new Error('offline')));
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'konnten nicht geladen werden',
    );
  });
});
