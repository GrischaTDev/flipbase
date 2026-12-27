import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SalesService } from '../../../core/services/sales.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { SalesListCriteria, SalesPage } from '../models/sales-page.models';
import { SalesListStore } from './sales-list.store';

interface PageResponse {
  data: SalesPage | null;
  error: Error | null;
}

const page = (number: number, total = 3000): SalesPage => ({
  page: number,
  pageSize: 50,
  total,
  revenue: 0,
  result: 0,
  returnCount: 0,
  rows: [],
});

const criteria: SalesListCriteria = {
  search: '',
  platform: null,
  platformGroup: null,
  returnedOnly: false,
  range: null,
  sort: { field: 'sale_date', direction: 'desc' },
  linkedEntryId: null,
};

describe('SalesListStore', () => {
  const workspace = signal<{ id: string } | null>(null);
  const changeCount = signal(0);
  const requested = signal(criteria);
  const rpc = vi.fn<(name: string, parameters: Record<string, unknown>) => unknown>();
  let respond: (parameters: Record<string, unknown>) => PageResponse | Promise<PageResponse>;

  beforeEach(() => {
    workspace.set({ id: 'ws-a' });
    changeCount.set(0);
    requested.set(criteria);
    respond = (parameters) => ({ data: page(Number(parameters['p_page'])), error: null });
    rpc.mockReset().mockImplementation((_name, parameters) => ({
      abortSignal: async () => respond(parameters),
    }));
    TestBed.configureTestingModule({
      providers: [
        SalesListStore,
        SyncStatusService,
        { provide: SupabaseService, useValue: { client: { rpc } } },
        { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
        { provide: SalesService, useValue: { changeCount } },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  function open(): SalesListStore {
    const store = TestBed.inject(SalesListStore);
    store.connect(requested);
    TestBed.tick();
    return store;
  }
  const lastRequest = () => rpc.mock.lastCall?.[1];

  it('lädt zuerst genau eine Seite mit 50 Einträgen und blättert gezielt weiter', async () => {
    const store = open();
    await vi.waitFor(() => expect(store.page()?.total).toBe(3000));
    expect(rpc).toHaveBeenCalledOnce();
    expect(lastRequest()).toMatchObject({ p_workspace_id: 'ws-a', p_page: 1, p_page_size: 50 });

    store.goToPage(60);
    TestBed.tick();
    expect(store.pageNumber()).toBe(60);
    expect(store.page()?.page).toBe(1);
    await vi.waitFor(() => expect(store.page()?.page).toBe(60));
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('sucht nach einer Tipppause einmal in der Datenbank und beginnt wieder auf Seite 1', async () => {
    const store = open();
    await vi.waitFor(() => expect(store.page()).not.toBeNull());
    store.goToPage(5);
    TestBed.tick();
    await vi.waitFor(() => expect(store.page()?.page).toBe(5));
    rpc.mockClear();

    for (const search of ['V', 'VK', ' VK-1 ']) {
      requested.set({ ...criteria, search });
      TestBed.tick();
    }
    await vi.waitFor(() => expect(store.page()?.page).toBe(1));

    expect(rpc).toHaveBeenCalledOnce();
    expect(lastRequest()).toMatchObject({ p_search: 'VK-1', p_page: 1 });
  });

  it('öffnet mit einer gemerkten Suche sofort das passende Ergebnis', async () => {
    requested.set({ ...criteria, search: ' VK-1 ' });
    const store = open();
    await vi.waitFor(() => expect(store.page()).not.toBeNull());

    expect(rpc).toHaveBeenCalledOnce();
    expect(lastRequest()).toMatchObject({ p_search: 'VK-1' });
  });

  it('springt zum verlinkten Verkauf und lässt danach freies Blättern zu', async () => {
    requested.set({ ...criteria, linkedEntryId: 'sale-9' });
    respond = (parameters) => ({
      data: page(parameters['p_sale_id'] ? 42 : Number(parameters['p_page'])),
      error: null,
    });
    const store = open();
    await vi.waitFor(() => expect(store.pageNumber()).toBe(42));
    expect(lastRequest()).toMatchObject({ p_sale_id: 'sale-9' });

    store.goToPage(43);
    TestBed.tick();
    await vi.waitFor(() => expect(store.page()?.page).toBe(43));
    expect(lastRequest()?.['p_sale_id']).toBeUndefined();
  });

  /** Eine erneut geöffnete Ansicht hat einen eigenen Store; die Seiten teilt sie sich. */
  function reopen(): SalesListStore {
    const store = Injector.create({
      providers: [SalesListStore],
      parent: TestBed.inject(Injector),
    }).get(SalesListStore);
    store.connect(requested);
    TestBed.tick();
    return store;
  }

  it('zeigt beim erneuten Öffnen sofort den letzten Stand und liest den neuen im Hintergrund', async () => {
    const first = open();
    await vi.waitFor(() => expect(first.page()?.total).toBe(3000));
    let finish!: (response: PageResponse) => void;
    respond = () => new Promise((resolve) => (finish = resolve));

    const second = reopen();
    expect(second.page()?.total).toBe(3000);
    expect(second.isLoading()).toBe(true);
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    finish({ data: page(1, 3001), error: null });
    await vi.waitFor(() => expect(second.page()?.total).toBe(3001));
  });

  it('nutzt die vorgeladene erste Seite unabhängig von der Reihenfolge der Auswahl', async () => {
    const reversed = Object.fromEntries(
      Object.entries(criteria).reverse(),
    ) as unknown as SalesListCriteria;
    await TestBed.inject(SalesListStore).preload(reversed);
    respond = () => new Promise(() => undefined);
    expect(reopen().page()?.total).toBe(3000);
  });

  it('übernimmt nach einem Kontowechsel keine Seite des vorherigen Kontos', async () => {
    const first = open();
    await vi.waitFor(() => expect(first.page()?.total).toBe(3000));
    let finish: ((response: PageResponse) => void) | undefined;
    respond = () => new Promise((resolve) => (finish ??= resolve));
    const preloading = TestBed.inject(SalesListStore).preload({ ...criteria, returnedOnly: true });
    await vi.waitFor(() => expect(finish).toBeDefined());
    workspace.set({ id: 'ws-b' });
    TestBed.tick();
    finish?.({ data: page(1, 7), error: null });
    await preloading;

    respond = () => new Promise(() => undefined);
    expect(reopen().page()).toBeNull();
    workspace.set({ id: 'ws-a' });
    TestBed.tick();
    expect(reopen().page()).toBeNull();
    requested.set({ ...criteria, returnedOnly: true });
    expect(reopen().page()).toBeNull();
  });

  it('liest nach einer Buchung dieselbe Seite neu', async () => {
    const store = open();
    store.goToPage(3);
    TestBed.tick();
    await vi.waitFor(() => expect(store.page()?.page).toBe(3));
    respond = () => ({ data: page(3, 3001), error: null });

    changeCount.set(1);
    TestBed.tick();

    await vi.waitFor(() => expect(store.page()?.total).toBe(3001));
    expect(lastRequest()).toMatchObject({ p_page: 3 });
  });

  it('zeigt nach einem Kontowechsel während des Ladens nie die Seite des alten Kontos', async () => {
    const answers = new Map<unknown, (response: PageResponse) => void>();
    respond = (parameters) =>
      new Promise((resolve) => answers.set(parameters['p_workspace_id'], resolve));
    const store = open();
    await vi.waitFor(() => expect(answers.has('ws-a')).toBe(true));
    workspace.set({ id: 'ws-b' });
    TestBed.tick();
    await vi.waitFor(() => expect(answers.has('ws-b')).toBe(true));

    answers.get('ws-a')!({ data: page(1, 111), error: null });
    await Promise.resolve();
    expect(store.page()).toBeNull();
    answers.get('ws-b')!({ data: page(1, 222), error: null });
    await vi.waitFor(() => expect(store.page()?.total).toBe(222));
  });

  it('meldet einen Ladefehler und lädt auf Wunsch neu', async () => {
    respond = () => ({ data: null, error: new Error('offline') });
    const store = open();
    await vi.waitFor(() => expect(store.loadError()).not.toBeNull());
    expect(store.page()).toBeNull();

    respond = () => ({ data: page(1), error: null });
    store.reload();
    TestBed.tick();
    await vi.waitFor(() => expect(store.page()?.total).toBe(3000));
    expect(store.loadError()).toBeNull();
  });
});
