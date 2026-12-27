import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LastOverviewStartService } from '../core/services/last-overview-start.service';
import { PlatformFeatureSwitchService } from '../core/services/platform-feature-switch.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { PagePreloadService } from './page-preload.service';

const preloads = vi.hoisted(() => ({ purchases: vi.fn(), sales: vi.fn(), vinted: vi.fn() }));
vi.mock('../features/purchases/preload-purchases-page', () => ({
  preloadPurchasesPage: preloads.purchases,
}));
vi.mock('../features/sales/preload-sales-page', () => ({ preloadSalesPage: preloads.sales }));
vi.mock('../features/marketplaces/preload-vinted-pages', () => ({
  preloadVintedPages: preloads.vinted,
}));
vi.mock('../features/purchases/purchases.component', () => ({}));
vi.mock('../features/sales/sales.component', () => ({}));
vi.mock('../features/marketplaces/marketplaces.routes', () => ({}));
vi.mock('../features/marketplaces/vinted-workspace.component', () => ({}));
vi.mock(
  '../features/marketplaces/components/vinted-listings/vinted-listings.component',
  () => ({}),
);
vi.mock(
  '../features/marketplaces/components/vinted-listing-drafts/vinted-listing-drafts.component',
  () => ({}),
);
vi.mock(
  '../features/marketplaces/components/vinted-media-library/vinted-media-library.component',
  () => ({}),
);

describe('Seiten im Hintergrund vorbereiten', () => {
  const readContext = signal<object | null>(null);
  const currentRole = signal<string | null>('owner');
  const permissions = signal<readonly string[]>([]);
  const locked = signal(false);
  const isEnabled = vi.fn<(feature: string) => Promise<boolean>>();
  const called = () =>
    Object.entries(preloads)
      .filter(([, preload]) => preload.mock.calls.length > 0)
      .map(([page]) => page);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    Object.values(preloads).forEach((preload) => preload.mockReset().mockResolvedValue(undefined));
    readContext.set({});
    currentRole.set('owner');
    permissions.set([]);
    locked.set(false);
    isEnabled.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { readContext, currentRole, permissions } },
        { provide: LastOverviewStartService, useValue: { locked } },
        { provide: PlatformFeatureSwitchService, useValue: { isEnabled } },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function start(milliseconds = 1_200): Promise<void> {
    TestBed.inject(PagePreloadService);
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(milliseconds);
    await vi.dynamicImportSettled();
  }

  it('lässt der geöffneten Seite Vorrang und bereitet jedes Konto nur einmal vor', async () => {
    await start(1_199);
    expect(called()).toEqual([]);
    await start(1);
    expect(called()).toEqual(['purchases', 'sales', 'vinted']);
    locked.set(true);
    TestBed.tick();
    locked.set(false);
    await start();
    expect(preloads.sales).toHaveBeenCalledOnce();
    readContext.set({});
    await start();
    expect(preloads.sales).toHaveBeenCalledTimes(2);
  });

  it('wartet, solange nur der gespeicherte Stand angezeigt wird oder kein Konto feststeht', async () => {
    locked.set(true);
    await start(10_000);
    expect(called()).toEqual([]);
    locked.set(false);
    readContext.set(null);
    await start(10_000);
    expect(called()).toEqual([]);
  });

  it('bereitet für ein Teammitglied nur freigegebene Seiten vor', async () => {
    currentRole.set('member');
    permissions.set(['vinted']);
    await start();
    expect(called()).toEqual(['vinted']);
  });

  it('lässt abgeschaltete Vinted-Seiten aus', async () => {
    isEnabled.mockResolvedValue(false);
    await start();
    expect(called()).toEqual(['purchases', 'sales']);
  });

  it('lädt bei eingeschaltetem Datensparmodus keine Bilder vor', async () => {
    await start();
    expect(preloads.sales.mock.lastCall?.[1]).toBe(true);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    readContext.set({});
    await start();
    expect(preloads.sales.mock.lastCall?.[1]).toBe(false);
  });
});
