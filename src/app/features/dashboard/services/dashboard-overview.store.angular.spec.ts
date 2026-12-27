import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardSaleRow } from '../../../core/models/flipbase.models';
import { LastOverviewStartService } from '../../../core/services/last-overview-start.service';
import { MarketplaceSettingsService } from '../../../core/services/marketplace-settings.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { type LastOverview, readLastOverview } from '../../../core/utils/last-overview-storage';
import type { DashboardOverviewRequest } from '../models/dashboard-overview-data';
import { dashboardOverviewFromRecords } from '../testing/dashboard-overview-from-records';
import { DashboardOverviewStore } from './dashboard-overview.store';

const today = new Date(2026, 11, 24);
const month: DashboardOverviewRequest = { range: 'month', platform: 'all', today };
const year: DashboardOverviewRequest = { range: 'year', platform: 'all', today };

function rows(from: number, count: number): DashboardSaleRow[] {
  return Array.from({ length: count }, (_, index) => ({
    saleId: `sale-${from + index}`,
    date: '2026-12-20',
    articles: 'Artikel',
    platform: 'vinted',
    revenue: 10,
    resultAfterDirectCosts: 5,
    imagePath: null,
    shippingStatus: null,
  }));
}

function overview(sales = 0, shown = Math.min(sales, 20)) {
  const empty = dashboardOverviewFromRecords(month, {});
  return {
    ...empty,
    current: { ...empty.current, sales },
    rows: rows(0, shown),
    soldPlatforms: ['vinted'],
  };
}

describe('Werte der Übersicht', () => {
  const currentWorkspace = signal<{ id: string } | null>({ id: 'workspace-1' });
  const readContext = signal<{
    scope: { userId: string };
    workspaceId: string;
    role: string;
    permissions: string;
    shop: boolean;
  } | null>(null);
  const checking = signal(false);
  const unconfirmed = signal(false);
  const startOverview = signal<LastOverview | null>(null);
  const marketsReady = signal(true);
  const rpc = vi.fn();
  const report = vi.fn((_: string, cause: unknown) => cause);
  let store: DashboardOverviewStore;

  beforeEach(() => {
    currentWorkspace.set({ id: 'workspace-1' });
    checking.set(false);
    unconfirmed.set(false);
    startOverview.set(null);
    marketsReady.set(true);
    readContext.set({
      scope: { userId: 'user-1' },
      workspaceId: 'workspace-1',
      role: 'owner',
      permissions: '[]',
      shop: false,
    });
    localStorage.clear();
    sessionStorage.clear();
    rpc.mockReset();
    report.mockClear();
    openStore();
  });
  afterEach(() => vi.useRealTimers());

  function openStore(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { currentWorkspace, readContext } },
        {
          provide: LastOverviewStartService,
          useValue: { checking, unconfirmed, overview: startOverview },
        },
        {
          provide: MarketplaceSettingsService,
          useValue: {
            ready: marketsReady,
            settings: signal({ vinted: true, ebay: false, kleinanzeigen: true }),
          },
        },
        { provide: SupabaseService, useValue: { client: { rpc } } },
        { provide: SyncStatusService, useValue: { report } },
      ],
    });
    store = TestBed.inject(DashboardOverviewStore);
  }

  /** Lädt einmal und öffnet die App danach neu. */
  async function saveAndReopen(data = overview(9)): Promise<void> {
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 18), toFake: ['Date'] });
    rpc.mockResolvedValueOnce({ data, error: null });
    await store.load(month);
    TestBed.tick();
    openStore();
  }

  it('fragt Zeitraum und Vergleich als Kalendertage des Geräts ab', async () => {
    rpc.mockResolvedValue({ data: overview(3), error: null });
    await store.load({ ...month, platform: 'ebay' });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('read_dashboard_overview', {
      p_workspace_id: 'workspace-1',
      p_platform: 'ebay',
      p_from: '2026-12-01',
      p_to: '2026-12-24',
      p_previous_from: '2026-11-01',
      p_previous_to: '2026-11-24',
      p_monthly: false,
      p_row_limit: 20,
    });
    expect(store.data()?.current.sales).toBe(3);
    expect(store.soldPlatforms()).toEqual(['vinted']);
  });

  it('verwirft eine überholte Antwort und behält bis zur neuen die bisherige Auswahl', async () => {
    rpc.mockResolvedValueOnce({ data: overview(1), error: null });
    await store.load(month);
    let finishSlow!: (value: unknown) => void;
    rpc.mockReturnValueOnce(new Promise((resolve) => (finishSlow = resolve)));
    const slow = store.load({ ...month, platform: 'vinted' });
    expect(store.loaded()?.request).toBe(month);
    expect(store.loading()).toBe(true);
    rpc.mockResolvedValueOnce({ data: overview(7), error: null });
    await store.load(year);
    finishSlow({ data: overview(99), error: null });
    await slow;
    expect(store.loaded()?.request).toBe(year);
    expect(store.data()?.current.sales).toBe(7);
    expect(store.loading()).toBe(false);
  });

  it('behält bei gescheiterter Erneuerung bestätigte Werte, zeigt sie aber nie für eine andere Auswahl', async () => {
    rpc.mockResolvedValueOnce({ data: overview(1), error: null });
    await store.load(month);
    rpc.mockResolvedValue({ data: null, error: new Error('offline') });
    await store.load({ ...month });
    expect(store.data()?.current.sales).toBe(1);
    expect(store.error()).toBeTruthy();
    await store.load(year);
    expect(store.data()).toBeNull();
    expect(store.soldPlatforms()).toEqual(['vinted']);
    expect(report).toHaveBeenCalledWith('Laden der Übersicht', expect.any(Error));
  });

  it('verwirft Werte und laufende Antworten bei einem Kontowechsel', async () => {
    let finish!: (value: unknown) => void;
    rpc.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const pending = store.load(month);
    currentWorkspace.set({ id: 'workspace-2' });
    readContext.update((context) => ({ ...context!, workspaceId: 'workspace-2' }));
    finish({ data: overview(5), error: null });
    await pending;
    expect(store.data()).toBeNull();
    expect(store.soldPlatforms()).toBeNull();
  });

  it('lädt weitere Zeilen nur bei Bedarf, ohne verschobene Verkäufe doppelt aufzunehmen', async () => {
    rpc.mockResolvedValueOnce({ data: overview(45), error: null });
    await store.load(month);
    await store.ensureRows(20);
    expect(rpc).toHaveBeenCalledOnce();
    rpc.mockResolvedValueOnce({ data: rows(19, 20), error: null });
    await Promise.all([store.ensureRows(24), store.ensureRows(24)]);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith(
      'dashboard_sale_page',
      expect.objectContaining({ p_page: 2, p_page_size: 20 }),
    );
    expect(store.data()?.rows).toHaveLength(39);
    rpc.mockResolvedValueOnce({ data: rows(39, 6), error: null });
    await store.ensureRows(44);
    expect(rpc.mock.lastCall![1]).toMatchObject({ p_page: 3 });
    expect(store.data()?.rows).toHaveLength(45);
    // Erneuern derselben Auswahl behält geöffnete Folgeseiten.
    rpc.mockResolvedValueOnce({ data: overview(45, 45), error: null });
    await store.load({ ...month });
    expect(rpc.mock.lastCall![1]).toMatchObject({ p_row_limit: 60 });
  });

  it('zeigt nach dem Neustart den letzten Stand mit Zeitpunkt, bis die neuen Werte da sind', async () => {
    await saveAndReopen();
    expect(store.data()?.current.sales).toBe(9);
    expect(store.loaded()?.request).toEqual({
      range: 'month',
      platform: 'all',
      today: new Date(2026, 11, 24),
    });
    expect(store.storedAt()).toBe(new Date(2026, 11, 24, 18).getTime());
    expect(store.fetchedData()).toBeNull();
    await store.ensureRows(8);
    expect(rpc).toHaveBeenCalledOnce();

    rpc.mockResolvedValueOnce({ data: overview(10), error: null });
    await store.load(month);
    expect(store.data()?.current.sales).toBe(10);
    expect(store.storedAt()).toBeNull();
  });

  it('speichert nur die beim Öffnen sichtbaren Werte', async () => {
    await saveAndReopen({
      ...overview(45),
      purchaseDrafts: 3,
      openPackages: [
        { id: 'p1', platform: 'vinted', order_number: 'geheime-nummer', item_title: 'Schal' },
      ],
    });
    const saved = readLastOverview('user-1')!;
    expect(saved.data.rows).toHaveLength(4);
    expect(saved.marketplaces).toEqual(['vinted', 'kleinanzeigen']);
    expect(JSON.stringify(localStorage)).not.toContain('geheime-nummer');
  });

  it('verwendet beim Start den geöffneten Stand samt Auswahl, solange das Konto unbestätigt ist', async () => {
    await saveAndReopen();
    startOverview.set(readLastOverview('user-1'));
    readContext.set(null);
    expect(store.data()).toBeNull();
    checking.set(true);
    expect(store.data()?.current.sales).toBe(9);
    expect(store.startRequest()?.range).toBe('month');
    readContext.set({
      scope: { userId: 'user-1' },
      workspaceId: 'workspace-1',
      role: 'owner',
      permissions: '[]',
      shop: false,
    });
    expect(store.data()?.current.sales).toBe(9);
    expect(store.startRequest()).toBeNull();
  });

  it.each([
    ['Konto', { workspaceId: 'workspace-2' }],
    ['Rolle', { role: 'admin' }],
    ['Rechte', { permissions: '["finance"]' }],
    ['Shop', { shop: true }],
    ['Person', { scope: { userId: 'user-2' } }],
  ])('zeigt den Stand nicht nach einem Wechsel: %s', async (_name, change) => {
    await saveAndReopen();
    readContext.update((context) => ({ ...context!, ...change }));
    expect(store.data()).toBeNull();
  });

  it('gibt das Laden erst mit bestätigtem Zugang frei', () => {
    unconfirmed.set(true);
    expect(store.accessConfirmed()).toBe(false);
    unconfirmed.set(false);
    expect(store.accessConfirmed()).toBe(true);
  });

  it('behält den Stand bei einem Ladefehler nur für dieselbe Auswahl', async () => {
    await saveAndReopen();
    rpc.mockResolvedValue({ data: null, error: new Error('offline') });
    await store.load(month);
    expect(store.data()?.current.sales).toBe(9);
    expect(store.storedAt()).not.toBeNull();
    expect(store.error()).toBeTruthy();
    await store.load(year);
    expect(store.data()).toBeNull();
  });

  it('speichert erst, wenn die Marktplatzauswahl bekannt ist', async () => {
    marketsReady.set(false);
    rpc.mockResolvedValueOnce({ data: overview(9), error: null });
    await store.load({ ...month, today: new Date() });
    TestBed.tick();
    expect(localStorage).toHaveLength(0);
    marketsReady.set(true);
    TestBed.tick();
    expect(localStorage).toHaveLength(1);
  });
});
