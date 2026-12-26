import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { StockService } from '../../../core/services/stock.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { ArticlesListCriteria } from '../models/articles-page.models';
import { ArticlesListStore } from './articles-list.store';

afterEach(() => TestBed.resetTestingModule());

it('fragt genau eine Artikelseite mit Filter und Sortierung ab und liest nach einer Buchung neu', async () => {
  const changeCount = signal(0);
  const rpc = vi.fn((_name: string, parameters: { p_page: number }) => ({
    abortSignal: async () => ({
      data: { page: parameters.p_page, pageSize: 50, total: 3000, rows: [] },
      error: null,
    }),
  }));
  TestBed.configureTestingModule({
    providers: [
      ArticlesListStore,
      SyncStatusService,
      { provide: SupabaseService, useValue: { client: { rpc } } },
      { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-a' }) } },
      { provide: StockService, useValue: { changeCount } },
    ],
  });
  const store = TestBed.inject(ArticlesListStore);
  store.connect(
    signal<ArticlesListCriteria>({
      search: '',
      view: 'stock',
      sort: { field: 'title', direction: 'desc' },
      linkedEntryId: null,
    }),
  );
  TestBed.tick();

  await vi.waitFor(() => expect(store.page()?.total).toBe(3000));
  expect(rpc).toHaveBeenCalledExactlyOnceWith('read_articles_page', {
    p_workspace_id: 'ws-a',
    p_search: undefined,
    p_view: 'stock',
    p_sort: 'title',
    p_ascending: false,
    p_page: 1,
    p_page_size: 50,
  });

  changeCount.set(1);
  TestBed.tick();
  await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
});
