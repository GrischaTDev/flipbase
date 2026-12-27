import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../core/services/auth.service';
import { LastOverviewStartService } from '../core/services/last-overview-start.service';
import { PlatformFeatureSwitchService } from '../core/services/platform-feature-switch.service';
import { PreparedReadService } from '../core/services/prepared-read.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { PagePreloadService, type PreparePage } from './page-preload.service';

const preloads = vi.hoisted(() => ({
  purchases: vi.fn(),
  sales: vi.fn(),
  vinted: vi.fn(),
}));
vi.mock('../features/purchases/preload-purchases-page', () => ({
  preloadPurchasesPage: preloads.purchases,
}));
vi.mock('../features/sales/preload-sales-page', () => ({ preloadSalesPage: preloads.sales }));
vi.mock('../features/marketplaces/vinted/preload-vinted-pages', () => ({
  preloadVintedPages: preloads.vinted,
}));
vi.mock('../features/listings/pages/listing-overview/listing-overview.component', () => ({}));
vi.mock('../features/fulfillment/shipping.component', () => ({}));
vi.mock(
  '../features/marketplaces/vinted/accounts/components/vinted-account-grid/vinted-account-grid.component',
  () => ({}),
);
vi.mock(
  '../features/marketplaces/vinted/accounts/components/vinted-account-content/vinted-account-content.component',
  () => ({}),
);
vi.mock('../features/purchases/purchases.component', () => ({}));
vi.mock('../features/sales/sales.component', () => ({}));
vi.mock('../features/marketplaces/marketplaces.routes', () => ({}));
vi.mock('../features/marketplaces/vinted/vinted-workspace.component', () => ({}));
vi.mock(
  '../features/marketplaces/vinted/listings/components/vinted-listings/vinted-listings.component',
  () => ({}),
);
vi.mock(
  '../features/marketplaces/vinted/listings/components/vinted-listing-drafts/vinted-listing-drafts.component',
  () => ({}),
);
vi.mock(
  '../features/marketplaces/vinted/photos/components/vinted-media-library/vinted-media-library.component',
  () => ({}),
);

describe('Seiten im Hintergrund vorbereiten', () => {
  const readContext = signal<object | null>(null);
  const currentUser = signal<{ id: string } | null>(null);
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
    currentUser.set({ id: 'user-1' });
    currentRole.set('owner');
    permissions.set([]);
    locked.set(false);
    isEnabled.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { readContext, currentRole, permissions } },
        { provide: AuthService, useValue: { currentUser } },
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
    expect(preloads.sales.mock.lastCall?.[1].withImages).toBe(true);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    readContext.set({});
    await start();
    expect(preloads.sales.mock.lastCall?.[1].withImages).toBe(false);
  });

  describe('vor dem Anzeigen einer Seite', () => {
    const page = vi.fn<PreparePage>();
    async function prepare(path = '/settings/company', everyTime = false): Promise<() => boolean> {
      let ready = false;
      void TestBed.inject(PagePreloadService)
        .prepare({ path, load: async () => page, everyTime }, 700)
        .then(() => (ready = true));
      await vi.advanceTimersByTimeAsync(0);
      return () => ready;
    }
    beforeEach(() => {
      page.mockReset().mockResolvedValue(undefined);
    });

    it('wartet auf die Daten und öffnet dieselbe Seite danach sofort', async () => {
      let finish = () => undefined as void;
      page.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
      const ready = await prepare();
      expect(ready()).toBe(false);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(ready()).toBe(true);
      expect((await prepare())()).toBe(true);
      expect(page).toHaveBeenCalledOnce();
    });

    it('bereitet Formulare bei jedem Öffnen neu vor', async () => {
      await prepare('/sales/new', true);
      await prepare('/sales/new', true);
      expect(page).toHaveBeenCalledTimes(2);
    });

    it('verwendet den laufenden Hintergrundabruf, statt noch einmal zu lesen', async () => {
      let finish = () => undefined as void;
      preloads.vinted.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
      await start();
      const ready = await prepare('/marketplaces/vinted/listings');
      expect(ready()).toBe(false);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(ready()).toBe(true);
      expect(page).not.toHaveBeenCalled();
      expect(preloads.vinted).toHaveBeenCalledOnce();
      await prepare('/listings');
      expect(page).toHaveBeenCalledOnce();
    });

    it('zeigt die Seite nach Ablauf der Frist trotzdem', async () => {
      page.mockReturnValue(new Promise(() => undefined));
      const ready = await prepare();
      await vi.advanceTimersByTimeAsync(699);
      expect(ready()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ready()).toBe(true);
    });

    it('hinterlässt keinen alten Stand, wenn die Vorbereitung erst nach der Frist beginnt', async () => {
      page.mockImplementation(async (injector, { isCurrent }) => {
        await new Promise((resolve) => setTimeout(resolve, 900));
        await injector.get(PreparedReadService).prepare('rollen', async () => 'alt', isCurrent);
      });
      const ready = await prepare('/admin/team/roles', true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(ready()).toBe(true);
      expect(TestBed.inject(PreparedReadService).take('rollen')).toBeNull();
    });

    it('hält die Seite bei einem Fehler nicht auf und versucht es beim nächsten Öffnen erneut', async () => {
      page.mockRejectedValueOnce(new Error('offline'));
      expect((await prepare())()).toBe(true);
      await prepare();
      expect(page).toHaveBeenCalledTimes(2);
    });

    it('lädt nach einem Kontowechsel neu und ohne Konto gar nicht', async () => {
      await prepare();
      const [, preparation] = page.mock.lastCall ?? [];
      expect(preparation?.isCurrent()).toBe(true);
      readContext.set({});
      expect(preparation?.isCurrent()).toBe(false);
      await prepare();
      expect(page).toHaveBeenCalledTimes(2);
      readContext.set(null);
      currentUser.set(null);
      expect((await prepare())()).toBe(true);
      expect(page).toHaveBeenCalledTimes(2);
    });

    it('bereitet Teamseiten auch für ein Konto ohne Arbeitsbereich vor', async () => {
      readContext.set(null);
      await prepare('/team');
      const [, preparation] = page.mock.lastCall ?? [];
      expect(preparation?.isCurrent()).toBe(true);
      currentUser.set({ id: 'user-1' });
      expect(preparation?.isCurrent()).toBe(true);
      currentUser.set({ id: 'user-2' });
      expect(preparation?.isCurrent()).toBe(false);
    });
  });
});
