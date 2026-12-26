import { inject, Injectable } from '@angular/core';
import {
  LIST_PAGE_SIZE,
  PagedListStore,
  type PagedListPosition,
  type PagedListRequest,
} from '../../../core/services/paged-list.store';
import { PurchaseService } from '../../../core/services/purchase.service';
import type { PurchasesListCriteria, PurchasesPage } from '../models/purchases-page.models';

/** Seitenweise Einkaufsliste einer geöffneten Ansicht. */
@Injectable()
export class PurchasesListStore extends PagedListStore<PurchasesListCriteria, PurchasesPage> {
  protected readonly changeCount = inject(PurchaseService).changeCount;
  protected readonly operation = 'Laden der Einkäufe';

  protected queryPage(
    request: PagedListRequest<PurchasesListCriteria>,
    position: PagedListPosition,
  ) {
    return this.supabase.client.rpc('read_purchases_page', {
      p_workspace_id: request.workspaceId,
      p_search: request.search || undefined,
      p_status: request.status,
      p_supplier_id: request.supplierId ?? undefined,
      p_sort: request.sort.field,
      p_ascending: request.sort.direction === 'asc',
      p_page: position.page,
      p_page_size: LIST_PAGE_SIZE,
      p_purchase_id: position.linkedEntryId ?? undefined,
    });
  }
}
