import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardSaleRow } from '../../../core/models/flipbase.models';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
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
  const rpc = vi.fn();
  const melde = vi.fn((_: string, cause: unknown) => cause);
  let store: DashboardOverviewStore;

  beforeEach(() => {
    currentWorkspace.set({ id: 'workspace-1' });
    rpc.mockReset();
    melde.mockClear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { currentWorkspace } },
        { provide: SupabaseService, useValue: { client: { rpc } } },
        { provide: SyncStatusService, useValue: { melde } },
      ],
    });
    store = TestBed.inject(DashboardOverviewStore);
  });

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
    expect(melde).toHaveBeenCalledWith('Laden der Übersicht', expect.any(Error));
  });

  it('verwirft Werte und laufende Antworten bei einem Kontowechsel', async () => {
    let finish!: (value: unknown) => void;
    rpc.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const pending = store.load(month);
    currentWorkspace.set({ id: 'workspace-2' });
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
});
