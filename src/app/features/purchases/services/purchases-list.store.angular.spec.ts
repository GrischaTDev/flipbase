import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { PurchaseService } from '../../../core/services/purchase.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { PurchasesListCriteria } from '../models/purchases-page.models';
import { PurchasesListStore } from './purchases-list.store';

afterEach(() => TestBed.resetTestingModule());

it('öffnet die Seite des verlinkten Einkaufs und liest nach einer Änderung neu', async () => {
  const changeCount = signal(0);
  const rpc = vi.fn((_name: string, parameters: { p_page: number; p_purchase_id?: string }) => ({
    abortSignal: async () => ({
      data: {
        page: parameters.p_purchase_id ? 7 : parameters.p_page,
        pageSize: 50,
        total: 3000,
        rows: [],
      },
      error: null,
    }),
  }));
  TestBed.configureTestingModule({
    providers: [
      PurchasesListStore,
      SyncStatusService,
      { provide: SupabaseService, useValue: { client: { rpc } } },
      { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-a' }) } },
      { provide: PurchaseService, useValue: { changeCount } },
    ],
  });
  const store = TestBed.inject(PurchasesListStore);
  store.connect(
    signal<PurchasesListCriteria>({
      search: '',
      status: 'draft',
      supplierId: 'supplier-a',
      sort: { field: 'purchase_date', direction: 'desc' },
      linkedEntryId: 'purchase-a',
    }),
  );
  TestBed.tick();

  await vi.waitFor(() => expect(store.pageNumber()).toBe(7));
  expect(rpc.mock.calls[0]).toEqual([
    'read_purchases_page',
    {
      p_workspace_id: 'ws-a',
      p_search: undefined,
      p_status: 'draft',
      p_supplier_id: 'supplier-a',
      p_sort: 'purchase_date',
      p_ascending: false,
      p_page: 1,
      p_page_size: 50,
      p_purchase_id: 'purchase-a',
    },
  ]);

  const calls = rpc.mock.calls.length;
  changeCount.set(1);
  TestBed.tick();
  await vi.waitFor(() => expect(rpc.mock.calls.length).toBeGreaterThan(calls));
  expect(store.pageNumber()).toBe(7);
});
