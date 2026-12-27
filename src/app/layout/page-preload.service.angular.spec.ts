import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LastOverviewStartService } from '../core/services/last-overview-start.service';
import { PlatformFeatureSwitchService } from '../core/services/platform-feature-switch.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { PagePreloadService, type PreparedPage } from './page-preload.service';

const preloads = vi.hoisted(() => ({
  purchases: vi.fn(),
  sales: vi.fn(),
  listings: vi.fn(),
  shipping: vi.fn(),
  vinted: vi.fn(),
}));
const vintedPage = vi.hoisted(() => vi.fn());
vi.mock('../features/purchases/preload-purchases-page', () => ({
  preloadPurchasesPage: preloads.purchases,
}));
vi.mock('../features/sales/preload-sales-page', () => ({ preloadSalesPage: preloads.sales }));
vi.mock('../features/marketplaces/preload-vinted-pages', () => ({
  preloadVintedPages: preloads.vinted,
  preloadVintedPage: vintedPage,
}));
vi.mock('../features/listings/preload-listings-page', () => ({
  preloadListingsPage: preloads.listings,
}));
vi.mock('../features/fulfillment/preload-shipping-page', () => ({
  preloadShippingPage: preloads.shipping,
}));
vi.mock('../features/listings/pages/listing-overview/listing-overview.component', () => ({}));
vi.mock('../features/fulfillment/shipping.component', () => ({}));
vi.mock(
  '../features/marketplaces/components/vinted-account-grid/vinted-account-grid.component',
  () => ({}),
);
vi.mock(
  '../features/marketplaces/components/vinted-account-content/vinted-account-content.component',
  () => ({}),
);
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

  describe('vor dem Anzeigen einer Seite', () => {
    async function prepare(page: PreparedPage = 'vinted-accounts'): Promise<() => boolean> {
      let ready = false;
      void TestBed.inject(PagePreloadService)
        .prepare(page, 700)
        .then(() => (ready = true));
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(0);
      return () => ready;
    }
    beforeEach(() => {
      vintedPage.mockReset().mockResolvedValue(undefined);
    });

    it('wartet auf die Daten und öffnet dieselbe Seite danach sofort', async () => {
      let finish = () => undefined as void;
      vintedPage.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
      const ready = await prepare();
      expect(ready()).toBe(false);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(ready()).toBe(true);
      expect((await prepare())()).toBe(true);
      expect(vintedPage).toHaveBeenCalledOnce();
    });

    it('verwendet den laufenden Hintergrundabruf, statt noch einmal zu lesen', async () => {
      let finish = () => undefined as void;
      preloads.vinted.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
      await start();
      const ready = await prepare('vinted-listing-drafts');
      expect(ready()).toBe(false);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(ready()).toBe(true);
      expect(vintedPage).not.toHaveBeenCalled();
    });

    it('hält „Inserate“ und „Verkäufe“ von den gleichnamigen Vinted-Seiten getrennt', async () => {
      await start();
      await prepare('listings');
      expect(preloads.listings).toHaveBeenCalledOnce();
      readContext.set({});
      preloads.sales.mockClear();
      await prepare('vinted-sales');
      expect(vintedPage.mock.lastCall?.[0]).toBe('vinted-sales');
      expect(preloads.sales).not.toHaveBeenCalled();
    });

    it('zeigt die Seite nach Ablauf der Frist trotzdem', async () => {
      vintedPage.mockReturnValue(new Promise(() => undefined));
      const ready = await prepare();
      await vi.advanceTimersByTimeAsync(699);
      expect(ready()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ready()).toBe(true);
    });

    it('hält die Seite bei einem Fehler nicht auf und versucht es beim nächsten Öffnen erneut', async () => {
      vintedPage.mockRejectedValueOnce(new Error('offline'));
      expect((await prepare())()).toBe(true);
      await prepare();
      expect(vintedPage).toHaveBeenCalledTimes(2);
    });

    it('lädt nach einem Kontowechsel neu und ohne Konto gar nicht', async () => {
      await prepare();
      readContext.set({});
      await prepare();
      expect(vintedPage).toHaveBeenCalledTimes(2);
      readContext.set(null);
      expect((await prepare())()).toBe(true);
      expect(vintedPage).toHaveBeenCalledTimes(2);
    });
  });
});
