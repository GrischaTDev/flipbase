import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prepareMarketplaceRendering } from '../../../../../../e2e/support/marketplace-rendering';
import { BrowserPoolService } from '../../services/browser-pool.service';
import { BrowserPoolCardComponent } from './browser-pool-card.component';

const sampleMetrics = {
  measuredAt: '2026-12-21T16:00:00.000Z',
  hostCapacity: 4,
  activeBrowsers: 1,
  totalBrowserCpuPercent: 15.2,
  totalBrowserMemoryBytes: 410 * 1024 * 1024,
  hostCpuCores: 4,
  hostLoad1m: 0.72,
  hostMemoryTotalBytes: 8 * 1024 ** 3,
  hostMemoryAvailableBytes: 3.2 * 1024 ** 3,
  browsers: [
    {
      index: 1,
      cpuPercent: 15.2,
      memoryBytes: 410 * 1024 * 1024,
      memoryLimitBytes: 2 * 1024 ** 3,
      pids: 48,
    },
  ],
};

describe('BrowserPoolCardComponent', () => {
  let restoreBindings: (() => void) | undefined;
  beforeAll(async () => {
    restoreBindings = await prepareMarketplaceRendering([
      {
        type: BrowserPoolCardComponent,
        path: 'src/app/features/platform-admin/components/browser-pool-card/browser-pool-card.component.ts',
      },
    ]);
  });
  afterAll(() => restoreBindings?.());
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('zeigt aktive Browserplätze samt Live-Leistungsdaten und speichert eine neue Obergrenze', async () => {
    const readPoolLimit = vi.fn(async () => 2);
    const setPoolLimit = vi.fn(async (value: number) => value);
    const readMetrics = vi.fn(async () => sampleMetrics);

    await TestBed.configureTestingModule({
      imports: [BrowserPoolCardComponent],
      providers: [
        {
          provide: BrowserPoolService,
          useValue: { readPoolLimit, setPoolLimit, readMetrics },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(BrowserPoolCardComponent);
    fixture.detectChanges();
    await fixture.componentInstance.load();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-metric="active-browsers"]')?.textContent).toContain('1 / 2');
    expect(el.querySelector('[data-metric="browser-usage"]')?.textContent).toContain('410 MB');
    expect(el.querySelector('[data-browser-pool-instances]')?.textContent).toContain('Browser #1');

    fixture.componentInstance.settingsForm.controls.maxBrowsers.setValue(3);
    await fixture.componentInstance.saveLimit();
    fixture.detectChanges();

    expect(setPoolLimit).toHaveBeenCalledWith(3);
    expect(fixture.componentInstance.configuredLimit()).toBe(3);
    expect(el.textContent).toContain('bis zu 3 parallele Browserplätze');
  });

  it('verhindert Werte oberhalb der aktuellen Host-Kapazität', async () => {
    const setPoolLimit = vi.fn(async (value: number) => value);
    await TestBed.configureTestingModule({
      imports: [BrowserPoolCardComponent],
      providers: [
        {
          provide: BrowserPoolService,
          useValue: {
            readPoolLimit: vi.fn(async () => 2),
            setPoolLimit,
            readMetrics: vi.fn(async () => ({ ...sampleMetrics, hostCapacity: 3 })),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(BrowserPoolCardComponent);
    await fixture.componentInstance.load();
    fixture.componentInstance.settingsForm.controls.maxBrowsers.setValue(4);
    await fixture.componentInstance.saveLimit();

    expect(setPoolLimit).not.toHaveBeenCalled();
    expect(fixture.componentInstance.saveError()).toContain('zwischen 1 und 3');
  });
});
