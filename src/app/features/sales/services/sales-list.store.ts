import { inject, Injectable } from '@angular/core';
import { dateKey, windowFor } from '../../../core/models/sale-period';
import {
  LIST_PAGE_SIZE,
  PagedListStore,
  type PagedListPosition,
  type PagedListRequest,
} from '../../../core/services/paged-list.store';
import { SalesService } from '../../../core/services/sales.service';
import type { SalesListCriteria, SalesPage } from '../models/sales-page.models';

/** Seitenweise Verkaufsliste einer geöffneten Ansicht. */
@Injectable()
export class SalesListStore extends PagedListStore<SalesListCriteria, SalesPage> {
  protected readonly changeCount = inject(SalesService).changeCount;
  protected readonly operation = 'Laden der Verkäufe';

  protected queryPage(request: PagedListRequest<SalesListCriteria>, position: PagedListPosition) {
    const period = request.range ? windowFor(request.range, new Date()) : null;
    return this.supabase.client.rpc('read_sales_page', {
      p_workspace_id: request.workspaceId,
      p_search: request.search || undefined,
      p_platform: request.platform ?? undefined,
      p_platform_group: request.platformGroup ? [...request.platformGroup] : undefined,
      p_returned_only: request.returnedOnly,
      p_from: period ? dateKey(period.start) : undefined,
      p_to: period ? dateKey(period.end) : undefined,
      p_sort: request.sort.field,
      p_ascending: request.sort.direction === 'asc',
      p_page: position.page,
      p_page_size: LIST_PAGE_SIZE,
      p_sale_id: position.linkedEntryId ?? undefined,
    });
  }
}
